import assert from 'node:assert/strict'
import test from 'node:test'
import { client } from '../x.mjs'
import { diagnosis } from '../errors.mjs'

const row = id => ({id, text:'ok', author_id:'91', created_at:'2026-12-25T00:00:00Z'})
const problem = (id, type = 'resource-not-found', detail = 'private data') => ({
  type:'https://api.x.com/2/problems/'+type, resource_type:'tweet', resource_id:id, detail,
})
const api = body => client(async () => 'fixture', async () => Response.json(body))

test('normal data, missing targets, blocked resources and malformed entries are isolated by ID', async () => {
  const {items,failures} = await api({
    data:[row('1'), null, {id:'2'}, { ...row('3'), text:{} }, { ...row('4'), referenced_tweets:[null] },
      { ...row('5'), entities:{urls:[null]} }, row('88')],
    errors:[problem('6'),problem('7','not-authorized-for-resource'),{...problem('8'),resource_type:'user'}],
  }).lookupBatch(['1','2','3','4','5','6','7','8','9'])
  assert.deepEqual(items.map(x => x.xPostId), ['1'])
  for (const id of ['2','3','4','5']) assert.equal(failures.get(id).reason,'response_parse_failed')
  assert.deepEqual(failures.get('6'),{stage:'lookup',reason:'target_missing',httpStatus:200,scoped:true})
  assert.equal(failures.get('7').reason,'forbidden')
  assert.equal(failures.get('8').reason,'missing')
  assert.equal(failures.get('9').reason,'missing')
  assert.doesNotMatch(JSON.stringify([...failures]), /private data/)
})

test('only a matching explicit deletion is terminal, never an absent or contradictory response', async () => {
  const deletion = problem('2','resource-not-found','Tweet with id: [2] has been deleted.')
  const reason = async body => (await api(body).lookupBatch(['2'])).failures.get('2')?.reason
  assert.equal(await reason({errors:[deletion]}),'deleted')
  for (const error of [problem('2'),{...deletion, resource_id:'3'}, {...deletion,resource_type:'user'},
      {...deletion,detail:'Post [2 was deleted.'}, {...deletion,type:'other/resource-not-found'},
      {...deletion,detail:'Post 2 may have been deleted.'}, {...deletion,detail:'Post 3 was deleted.'}])
    assert.notEqual(await reason({errors:[error]}),'deleted')
  assert.notEqual(await reason({includes:{tweets:[row('2')]}, errors:[deletion]}),'deleted')
  assert.notEqual(await reason({errors:[deletion,problem('2','not-authorized-for-resource')]}),'deleted')
  assert.notEqual(await reason({data:[row('2')],errors:[deletion]}),'deleted')
  assert.notEqual(await reason({}),'deleted')
})

test('reuse only already expanded, directly linked and usable reply or quote parents', async () => {
  for (const type of ['replied_to','quoted']) {
    const calls = []
    const x = client(async ()=>'fixture', async url => {
      calls.push(url.pathname)
      return Response.json({data:[{...row('3'),referenced_tweets:[{id:'2',type}]}],includes:{tweets:[row('2'),row('1')]}, errors:[problem('4')]})
    })
    const {items,failures} = await x.lookupBatch(['3','2','1','4'])
    assert.deepEqual(items.map(o=>o.xPostId),['3','2'])
    assert.equal(failures.get('1').reason,'missing')
    assert.equal(failures.get('4').reason,'target_missing')
    assert.deepEqual(calls,['/2/tweets'])
  }
})

test('a failed dependency cannot poison another lookup result or declare a wrapper deleted', async () => {
  const data=[row('1'),{...row('2'),referenced_tweets:[{id:'4',type:'retweeted'}]}]
  for (const code of [200,401,402,403,404,429,503]) {
    const x = client(async ()=>'fixture', async u => u.searchParams.get('ids')==='4'
      ? Response.json({errors:[problem('4','resource-not-found','Tweet 4 was deleted.')]}, {status:code})
      : Response.json({data}))
    const {items, failures,gate} = await x.lookupBatch(['1','2'])
    assert.deepEqual(items.map(o=>o.xPostId),['1'])
    assert.equal(failures.get('2').stage,'repost')
    assert.notEqual(failures.get('2').reason,'deleted')
    assert.equal(failures.get('2').httpStatus,code)
    assert.equal(gate?.status, [401,402,429].includes(code) ? code : undefined)
  }
})

test('account errors take precedence over missing resource and preserve valid data', async () => {
  for (const [type,status] of [['credits-depleted',402],['usage-capped',429],['rate-limit-exceeded',429]]) {
    const {gate,items,failures} = await api({data:[row('1')],errors:[problem('2'),{type}]}).lookupBatch(['1','2'])
    assert.equal(gate.status,status)
    assert.equal(items[0].xPostId,'1')
    assert.equal(failures.get('2').scoped,undefined)
    assert.equal((await api({data:[row('1')],errors:[{type}]}).lookupBatch(['1'])).gate.status,status)
  }
  const {failures} = await api({errors:[{type:'about:blank'}]}).lookupBatch(['1'])
  assert.equal(failures.get('1').reason,'api_error')
})

test('article preserves embedded 200 errors, actual HTTP status and timeouts without raw upstream text', async () => {
  await assert.rejects(api({errors:[problem('2','not-authorized-for-resource')]}).article('2','99'),
    e=>diagnosis(e).reason==='forbidden' && diagnosis(e).httpStatus===200 && !e.message.includes('private data'))
  for (const code of [402,403,404,429,503]) {
    const x = client(async ()=>'fixture',async ()=>Response.json({detail:'private data'},{status:code}))
    await assert.rejects(x.article('2','99'),e=>diagnosis(e).httpStatus===code && !e.message.includes('private data'))
  }
  const x = client(async ()=>'fixture', async ()=>({json:async()=>{throw new DOMException('late','TimeoutError')}}))
  await assert.rejects(x.article('2','99'),e=>diagnosis(e).reason==='timeout')
})

test('a repost whose target was requested in this batch does not issue a duplicate paid lookup', async () => {
  const calls = []
  const x = client(async ()=>'fixture', async url => {
    calls.push(url.searchParams.get('ids'))
    return Response.json({data:[{...row('1'),referenced_tweets:[{id:'2',type:'retweeted'}]}], errors:[problem('2')]})
  })
  const {items,failures} = await x.lookupBatch(['1','2'])
  assert.deepEqual(calls,['1,2'])
  assert.equal(items.length,0)
  assert.equal(failures.get('1').stage,'repost')
  assert.equal(failures.get('2').stage,'lookup')
})

test('a malformed entry in a full lookup batch leaves all other targets intact', async () => {
  const ids=Array.from({length:100},(_,i)=>String(i+1))
  const data=ids.map(row)
  data[49]={id:'50'}
  const {items,failures}=await api({data}).lookupBatch(ids)
  assert.equal(items.length,99)
  assert.deepEqual([...failures.keys()],['50'])
})
