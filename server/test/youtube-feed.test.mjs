import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { openState } from '../../collector-youtube-api/account.mjs';
import { collectRound, collectChannelRefresh, createClients } from '../../collector-youtube-api/service.mjs';

const channel = 'UC' + 'x'.repeat(22);
const id = 'abcdefghijk';
const feed = new URL('../../collector-youtube-api/channel-feed.py', import.meta.url);
test('YouTube Atom parser matches entry identity, channel and alternate URL together', () => {
  const entry = (vid, path, source = channel) => `<entry><yt:videoId>${vid}</yt:videoId><yt:channelId>${source}</yt:channelId>
    <link rel="alternate" href="https://www.youtube.com/${path}"/></entry>`;
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
    <yt:channelId>${channel.slice(2)}</yt:channelId>
    ${entry(id,'shorts/'+id)}${entry('01234567890','watch?v=01234567890')}
    ${entry('01234567891','shorts/'+id)}${entry('01234567892','shorts/01234567892','other')}
    </feed>`;
  const parsed = spawnSync('python3', ['-c',
    'import runpy,sys,json; print(json.dumps(runpy.run_path(sys.argv[1])["video_formats"](sys.stdin.buffer.read(),sys.argv[2])))',
    feed.pathname, channel], { input: xml, encoding:'utf8' });
  assert.equal(parsed.status,0,parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout),{[id]:'short','01234567890':'video'});
});

test('manual channel collection accepts missing or unavailable Atom entries without dropping the post',async()=>{
  const item={id,snippet:{channelId:channel,channelTitle:'A',title:'B',publishedAt:'2020-01-01'},status:{privacyStatus:'public'}};
  for (const expected of ['short',undefined,'offline']) {
    let saved;
    await collectChannelRefresh({
      server:async (action, data)=>action==='claimChannelRefresh'?{job:{channelId:channel,runId:1,lease:'fixture'}}:(saved=data),
      youtube:async (resource)=>({items:resource==='channels'?[{id:channel,snippet:{title:'A'},contentDetails:{relatedPlaylists:{uploads:'UU'+channel.slice(2)}}}]:
        resource==='playlistItems'?[{contentDetails:{videoId:id}}]:[item]}),
      readFeed:async()=>{if(expected==='offline')throw Error('offline');return expected?{[id]:expected}:{};},
    });
    assert.equal(saved.videos[0].id,id);
    assert.equal(saved.videos[0].youtubeFormat,expected==='short'?'short':undefined);
  }
});

test('a newly seen video missing from Atom is reported immediately, retried once and then left alone',async t=>{
  const clock = () => new Date('2026-12-10T12:00:00Z');
  const store = openState(':memory:',clock);
  t.after(()=>store.close());
  const source = {id:1,revision:1,manual:true,enabled:1,channelId:channel,identifier:channel,
    channelCheckedAt:clock().toISOString(),enabledAt:'2026-12-09T12:00:00Z',pendingIds:[]};
  const observed = [];
  let feeds = 0;
  const clients = {clock,store,
    readFeed:async()=>{feeds++; return {};},
    server:async(action,data)=>{
      if(action==='plan')return {sources:[source],refresh:[]};
      if(action==='report')observed.push(data.result.videos.map(v=>v.id));
      return {accepted:true};
    },
    youtube:async(resource)=>{
      if(resource==='channels')return {items:[{id:channel,snippet:{title:'A'},statistics:{videoCount:'1'},
        contentDetails:{relatedPlaylists:{uploads:'UU'+channel.slice(2)}}}]};
      if(resource==='playlistItems')return {items:[{contentDetails:{videoId:id,videoPublishedAt:clock().toISOString()}}]};
      return {items:[{id,status:{privacyStatus:'public'},snippet:{channelId:channel,channelTitle:'A',title:'B',publishedAt:clock().toISOString()}}]};
    },
  };
  await collectRound(clients);
  await collectRound(clients);
  await collectRound(clients);
  assert.deepEqual(observed,[[id],[id]]);
  assert.equal(feeds,2);
});
function detail(videoId, channelId, seconds, width = 270, height = 480) {
  return {
    id:videoId, snippet:{channelId,channelTitle:'Fixture',title:'Test',publishedAt:'2026-12-19T10:00:00Z'},
    status:{privacyStatus:'public'}, contentDetails:{duration:seconds ? 'PT'+seconds+'S' : undefined},
    player:{embedWidth:String(width),embedHeight:String(height)},
  };
}

function membership(params, owner, mode='short') {
  const {playlistId,videoId}=params;
  const match=playlistId.startsWith('UUSH') ? 'short' : 'video';
  return {items:match===mode || mode==='both' ? [
    {snippet:{playlistId,videoOwnerChannelId:owner},contentDetails:{videoId}},
  ] : []};
}

test('scheduled 15s, 42s and 176s portrait uploads are confirmed before the first report even with Atom down',async t=>{
  const clock=()=>new Date('2026-12-19T11:00:00Z');
  const store=openState(':memory:',clock);
  t.after(()=>store.close());
  const items=[15,42,176].map((seconds,i)=>detail('short'.padEnd(10,'0')+i,'UC'+String(i).repeat(22),seconds));
  const sources=items.map(({snippet:{channelId}},i)=>({id:i+1,revision:1,manual:true,enabled:1,channelId,identifier:channelId,
    channelCheckedAt:clock().toISOString(),enabledAt:'2026-12-18T12:00:00Z',pendingIds:[]}));
  const reports=[],calls=[],feeds=[];
  const clients={clock,store,logger:{error:assert.fail},
    readFeed:async channelId=>{feeds.push(channelId);throw Error('Atom timeout');},
    server:async(action,data)=>{
      if(action==='plan')return {sources,refresh:[],formatRepair:true};
      if(action==='report')reports.push(...data.result.videos);
      if(action==='formatCandidates')return {version:2,candidates:[]};
      return {accepted:true};
    },
    youtube:async(resource,params)=>{
      store.reserve();
      calls.push([resource,params.videoId]);
      if(resource==='channels')return {items:sources.map(({channelId:id})=>({id,snippet:{title:'A'},
        statistics:{videoCount:'1'},contentDetails:{relatedPlaylists:{uploads:'UU'+id.slice(2)}}}))};
      if(resource==='videos')return {items};
      const owner='UC'+params.playlistId.slice(-22);
      if(params.videoId)return membership(params,owner);
      return {items:[{contentDetails:{videoId:items.find(v=>v.snippet.channelId===owner).id,videoPublishedAt:clock().toISOString()}}]};
    },
  };
  assert.deepEqual(await collectRound(clients),{succeeded:3,failed:0});
  assert.deepEqual(reports.map(v=>[v.preview.durationSeconds,v.youtubeFormat]),[[15,'short'],[42,'short'],[176,'short']]);
  assert.equal(calls.filter(([r])=>r==='videos').length,1);
  assert.equal(calls.filter(([,id])=>id).length,6);
  assert.equal(store.get('cost'),5);
  assert.equal(store.used(),11);
  assert.equal(feeds.length,3);
  for(const {channelId} of sources)assert.deepEqual(store.get(channelId).formatRetry,[]);
});

test('search, history and manual refresh use the same bounded exact checks without guessing from shape',async()=>{
  const make=(n,...args)=>detail(String(n).padStart(11,'0'),channel,...args);
  const items=[make(1,180,480),make(2,181),make(3,15,854),make(4,15,0),make(5,null),make(6,1),make(7,15),make(8,15)];
  for(const job of [{reader:true,query:'AI'},{reader:true,channelId:channel,beforeTime:'2026-12-20T00:00:00Z'},{channelId:channel}]){
    const probes=[];
    let saved;
    await collectChannelRefresh({
      clock:()=>new Date('2026-12-20T00:00:00Z'),
      server:async(action,data)=>action==='claimChannelRefresh'?{job}:(saved=data),
      readFeed:async()=>({[items[1].id]:'short',[items[7].id]:'video'}),
      youtube:async(resource,params)=>{
        if(resource==='search')return {items:items.map(({id:videoId})=>({id:{videoId}}))};
        if(resource==='channels')return {items:[{id:channel,snippet:{title:'A'},contentDetails:{relatedPlaylists:{uploads:'UU'+channel.slice(2)}}}]};
        if(resource==='videos')return {items};
        if(!params.videoId)return {items:items.map(({id:videoId})=>({contentDetails:{videoId}}))};
        const n=Number(params.videoId);
        probes.push(n);
        if(n===7)throw Error('failure');
        return membership(params,channel,n===6?'both':'short');
      },
    });
    assert.deepEqual(saved.videos.map(v=>v.youtubeFormat),
      ['short',job.channelId?'short':undefined,undefined,undefined,undefined,undefined,undefined,job.channelId?'video':'short']);
    assert.deepEqual(probes,job.channelId?[1,1,6,6,7]:[1,1,6,6,7,8,8]);
    assert.equal(saved.videos[0].squarePlayer,true);
  }
});

test('repair hydrates 50 IDs at once, joins by identity and shares a channel feed, leaving inaccessible rows untouched',async t=>{
  const clock=()=>new Date('2026-12-20T02:00:00Z');
  const store=openState(':memory:',clock);
  t.after(()=>store.close());
  const candidates=Array.from({length:50},(_,n)=>({id:String(n).padStart(11,'0'),postId:n+1,channelId:channel,missing:1}));
  let reports=[],feeds=0,details=0,probes=[];
  const clients={store,clock,logger:{error:assert.fail},
    readFeed:async()=>{feeds++;return {[candidates[2].id]:'short',[candidates[3].id]:'video'};},
    server:async(action,data)=>{
      if(action==='plan')return {sources:[],refresh:[],formatRepair:true};
      if(action==='formatCandidates')return {version:2,candidates};
      if(action==='reportFormats'){assert.equal(data.version,2); reports=data.formats;return {updated:reports.length};}
      return {};
    },
    youtube:async(resource,params)=>{
      store.reserve();
      if(resource==='videos'){
        details++;
        assert.equal(params.id.split(',').length,50);
        return {items:candidates.slice(1).map(({id})=>{
          const n=Number(id);
          return detail(id,n===1?'UC'+'z'.repeat(22):channel,n<6?60:181,n===5?854:270);
        }).reverse()};
      }
      probes.push(Number(params.videoId));
      return membership(params,channel);
    },
  };
  await collectRound(clients);
  assert.equal(details,1);
  assert.equal(feeds,1);
  assert.deepEqual(probes,[4,4]);
  assert.equal(store.used(),3);
  assert.deepEqual(reports.map(r=>r.postId),candidates.slice(2).map(r=>r.postId));
  assert.deepEqual(reports.slice(0,5).map(r=>r.youtubeFormat),['short','video','short',undefined,undefined]);
  assert.deepEqual(reports[3].preview,{durationSeconds:60,embedWidth:854,embedHeight:480});
  assert.equal(reports.at(-1).preview.durationSeconds,181);
  for (const row of candidates.slice(0,2)) assert.ok(store.get('formatRepair').retry[row.id]>clock().getTime());
});

function formatFixture(t, modes) {
  let now = Date.parse('2026-12-10T12:00:00Z');
  const clock = () => new Date(now);
  const store = openState(':memory:', clock);
  t.after(() => store.close());
  const pending = modes.map((mode, index) => ({
    postId: modes.length - index, id: String(index).padStart(11,'0'), channelId: channel,
  }));
  const calls = [], reports = [], errors = [];
  const { youtube } = createClients({
    serverUrl:'http://127.0.0.1', token:'x'.repeat(32), apiKey:'fixture', store,
    fetcher: async url => {
      const playlistId = url.searchParams.get('playlistId');
      const videoId = url.searchParams.get('videoId');
      const mode = modes[Number(videoId)];
      calls.push({ resource: url.pathname.split('/').at(-1), playlistId, videoId });
      if (mode === 'offline') throw Error('no connection');
      if (mode === 'quota') return Response.json({error:{errors:[{reason:'quotaExceeded'}]}},{status:403});
      const shorts = playlistId.startsWith('UUSH');
      if (mode === 'absent' && shorts)
        return Response.json({error:{errors:[{reason:'playlistNotFound'}]}},{status:404});
      if (mode === 'empty' || (mode === 'video' && shorts) || (mode === 'short' && !shorts))
        return Response.json({pageInfo:{totalResults:0}});
      return Response.json({items:[{
        snippet:{playlistId:mode==='wrongList'?'other':playlistId,videoOwnerChannelId:mode==='wrongOwner'?'other':channel},
        contentDetails:{videoId:mode==='wrongVideo'?id:videoId},
      }]});
    },
  });
  async function server(action, data) {
    if (action === 'plan') return {sources:[],refresh:[],formatRepair:data.formatRepair};
    if (action === 'account') return {};
    if (action === 'formatCandidates') return {
      version:2, candidates:pending.filter(row=>!data.skip.includes(row.id)).slice(0,50)
        .map(row=>({...row,embedWidth:270,embedHeight:480,durationSeconds:60,missing:0})),
    };
    if (action === 'reportFormats') {
      reports.push(...data.formats);
      for (const row of data.formats) pending.splice(pending.findIndex(item=>item.postId===row.postId),1);
      return {updated:data.formats.length};
    }
    throw Error('unexpected action');
  }
  const run = () => collectRound({store,clock,server,youtube,logger:{error:(...args)=>errors.push(args)}});
  return {calls,reports,errors,store,run,pending,advance:ms=>{now+=ms;}};
}

test('playlist repair checks both lists by exact ID and respects the per-round and daily budgets', async t=>{
  const f=formatFixture(t,[...Array(8).fill(['short','video']).flat(),'short']);
  assert.deepEqual(await f.run(),{succeeded:0,failed:0});
  assert.deepEqual(f.errors,[]);
  assert.deepEqual(f.reports.map(v=>v.youtubeFormat),Array(8).fill(['short','video']).flat());
  assert.equal(f.calls.length,32);
  for (const [i,call] of f.calls.entries()) {
    assert.equal(call.resource,'playlistItems');
    assert.equal(call.videoId,f.reports[Math.floor(i/2)].id);
    assert.equal(call.playlistId,(i%2?'UULF':'UUSH')+channel.slice(2));
  }
  assert.equal(f.store.used(),32);
  assert.equal(f.store.get('cost'),0);
  f.store.put('cost',200);
  await f.run();
  assert.equal(f.store.used(),32);
  f.store.put('cost',0);
  await f.run();
  assert.equal(f.reports.length,17);
  assert.equal(f.store.used(),34);
});

test('projected scheduled cost shrinks the repair share and the 200 unit reserve stops it',async t=>{
  const f=formatFixture(t,Array(12).fill('short'));
  // 80 Pacific rounds left, 110 units each. The smoothed cost after this
  // idle round is 102, leaving eight units for four two-list lookups.
  f.store.put('cost',136);
  await f.run();
  assert.equal(f.store.get('cost'),102);
  assert.equal(f.store.used(),8);
  assert.equal(f.reports.length,4);
  for(let i=8;i<8800;i++)f.store.reserve();
  f.store.put('cost',0);
  await f.run();
  assert.equal(f.store.used(),8800);
  assert.equal(f.reports.length,4);
});

test('empty, conflicting and mismatched playlist evidence stays unknown and does not starve history',async t=>{
  const f=formatFixture(t,['empty','conflict','wrongVideo','wrongOwner','wrongList','absent','short']);
  await f.run();
  assert.deepEqual(f.reports.map(v=>v.youtubeFormat),['video','short']);
  const used=f.store.used();
  await f.run();
  assert.equal(f.store.used(),used);
  f.advance(86400000);
  await f.run();
  assert.ok(f.store.used()>0);
  assert.deepEqual(f.errors,[]);
});

test('a failed lookup never changes regular collection success and later rounds make progress',async t=>{
  const f=formatFixture(t,['short','quota','video','offline','short']);
  assert.deepEqual(await f.run(),{succeeded:0,failed:0});
  assert.equal(f.calls.length,3);
  assert.deepEqual(f.reports.map(v=>v.youtubeFormat),['short']);
  await f.run();
  await f.run();
  assert.deepEqual(f.errors.map(e=>e[1]),['YOUTUBE_QUOTA','YOUTUBE_UNAVAILABLE']);
  assert.deepEqual(f.reports.map(v=>v.youtubeFormat),['short','video','short']);
  assert.equal(f.calls.length,8);
});

test('new arrivals and older pages both advance when one full page has no format evidence',async t=>{
  const modes=[...Array(50).fill('empty'),'short','video'];
  const f=formatFixture(t,modes);
  await f.run();
  modes.push('short','video');
  f.pending.unshift(...[53,52].map(i=>({postId:i+1,id:String(i).padStart(11,'0'),channelId:channel})));
  await f.run();
  assert.deepEqual(f.reports.map(row=>row.postId),[54,53]);
  for (let round=0;round<13;round++) {
    f.advance(15*60_000);
    await f.run();
  }
  assert.deepEqual(f.reports.map(row=>row.postId),[54,53,2,1]);
  assert.equal(f.calls.length,108);
  assert.deepEqual(f.errors,[]);
});

test('one YouTube reader task uses global search or a bounded channel page without modifying subscriptions',async()=>{
  for(const history of [true,false]){
    const job={reader:true,lease:'test',runId:1,...history?{channelId:channel,beforeTime:'2025-12-29T00:00:00Z'}:{query:'AI'}}
    const calls=[]
    let upload
    const youtube=async(resource,params)=>{
      calls.push({resource,params})
      if(resource==='search')return {items:[{id:{videoId:id}},{id:{videoId:id}}],nextPageToken:'more'}
      return {items:[{id,snippet:{channelId:channel,channelTitle:'Example',title:'Demo',publishedAt:'2025-11-01T00:00:00Z'},status:{privacyStatus:'public'}}]}
    }
    await collectChannelRefresh({server:async(action,data)=>{
      if(action==='claimChannelRefresh'){assert.equal(data.readerV1,true);return {job}}
      assert.equal(action,'submitReaderJob')
      upload=data
    },youtube})
    assert.deepEqual(calls.map(c=>c.resource),['search','videos'])
    assert.equal(calls[0].params.q,job.query)
    assert.equal(calls[0].params.channelId,job.channelId)
    assert.equal(calls[0].params.publishedBefore,job.beforeTime)
    assert.equal(upload.videos.length,1)
    assert.equal(upload.hasMore,true)
  }
})

test('a waiting scheduled YouTube round does not block an interactive request', async t => {
  const {mkdtemp,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const tmp=await mkdtemp(tmpdir()+'/yt-interactive-')
  t.after(()=>rm(tmp,{recursive:true,force:true}))
  // The real service loop runs with isolated state and no outbound network.
  const stub = `
    let release, waiting = false
    const blocked = new Promise(resolve => { release = resolve })
    globalThis.fetch = async (url, init) => {
      if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/search')) {
        return Response.json({pageInfo:{totalResults:0}})
      }
      const body = JSON.parse(init.body)
      if (body.action === 'beginRound') {
        waiting = true
        await blocked
        return Response.json({paused:true})
      }
      if (body.action === 'claimChannelRefresh') {
        return Response.json({job:{reader:true,runId:71,lease:'fixture',query:'news'}})
      }
      if (body.action === 'submitReaderJob') {
        if (waiting && body.runId===71 && body.videos?.length===0) console.log('served during round')
        release()
        process.emit('SIGTERM')
        return Response.json({accepted:true})
      }
      throw Error('unexpected action')
    }`
  const result=spawnSync(process.execPath,[
    '--import','data:text/javascript,'+encodeURIComponent(stub),
    new URL('../../collector-youtube-api/service.mjs',import.meta.url).pathname
  ],{encoding:'utf8',timeout:8000,env:{
    SILK_SERVER_URL:'http://127.0.0.1', COLLECTOR_YOUTUBE_API_TOKEN:'test'.repeat(10),
    COLLECTOR_YOUTUBE_API_KEY:'fixture', STATE_DIRECTORY:tmp,
  }})
  assert.equal(result.status,0,result.stderr)
  assert.match(result.stdout,/served during round/)
})
