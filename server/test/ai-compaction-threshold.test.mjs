import assert from 'node:assert/strict'
import test from 'node:test'
import { buildExplainPrompt, runServerModelExplain } from '../src/llm.ts'

test('only GPT-6 Luna conversations use 200K compaction, including search and follow-ups', async t => {
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    bodies.push(JSON.parse(init.body))
    return new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed"}\n\n')
  })

  for (const [provider, model, threshold] of [
    ['chatgpt', 'gpt-6-luna', 200_000],
    ['openai', 'gpt-6-luna', 200_000],
    ['chatgpt', 'gpt-6.2-sol', 8_000],
    ['openai', 'gpt-6.3-astra', 8_000],
    ['deepseek', 'deepseek-flash', undefined],
  ]) {
    const target = { provider, model, effort: 'low', credential: () => 'fixture', file: '' }
    for (const followUp of [false, true]) {
      const history = followUp ? [{role:'user',content:'First'}, {role:'assistant',content:'OK'}] : []
      const question = followUp ? 'Next' : 'First'
      const prompt = buildExplainPrompt('Post', question, history, !followUp, provider)
      const currentPrompt = buildExplainPrompt('Post', question, [], !followUp, provider)
      const events = await Array.fromAsync(runServerModelExplain({
        target, prompt, webSearchEnabled: !followUp,
        conversation: {userSequence: followUp ? 3 : 1, currentPrompt, history},
      }))
      assert.equal(events.at(-1).done, true)
      const body = bodies.at(-1)
      assert.deepEqual(body.context_management, threshold ? [{type:'compaction',compact_threshold:threshold}] : undefined)
      assert.equal(Boolean(body.tools), !followUp)
      if (provider === 'deepseek') assert.equal(body.input.at(-1).content[0].text, prompt)
      else assert.deepEqual(body.input.slice(0, -1), history)
    }
  }
  assert.equal(bodies.length, 10)
})
