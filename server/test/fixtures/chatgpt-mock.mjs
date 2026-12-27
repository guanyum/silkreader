import { writeFileSync, existsSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export function fixtureFile(dir) {
  const file = join(dir, 'session.json')
  writeFileSync(
    file,
    JSON.stringify({
      clientId: 'test',
      subject: 'test',
      hostId: 'fixture',
      accessToken: 'test-access',
      refreshToken: 'test-refresh',
      scope: 'openid resource.invoke chatgpt.tokens.use.direct',
      expiresAt: Date.now() + 3600000,
    }),
    { mode: 0o600 },
  )
  return file
}

export function mockResponses(handler) {
  globalThis.fetch = async (url, options) => {
    if (dir && String(url).startsWith('https://pbs.twimg.com/')) {
      appendFileSync(join(dir, 'media-requests'), String(url) + '\n')
      return new Response(null, { status: 404 })
    }
    const projectKey = dir && options.headers.authorization === 'Bearer synthetic-openai-search'
    if (url !== 'https://api.openai.com/v1/responses' || (!projectKey && options.headers.authorization !== 'Bearer test-access'))
      throw Error('unexpected fixture request')
    const body = JSON.parse(options.body)
    let output
    if (dir && body.text?.format?.schema?.required?.[0] === 'ok' && !body.tools) {
      output = JSON.stringify({ ok: true })
    } else {
      const prompt = body.input.at(-1).content[0].text
      const payload = JSON.parse(
        prompt.split('<untrusted_conversation_json>\n')[1].split('\n</untrusted_conversation_json>')[0],
      )
      output = await handler({ body, prompt, payload, projectKey, signal: options.signal })
    }
    const events =
      typeof output === 'string'
        ? [
            { type: 'response.output_text.delta', delta: output },
            { type: 'response.completed', response: { status: 'completed' } },
          ]
        : output
    return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''))
  }
}

const dir = process.env.SILK_CHAT_MOCK_DIR
if (dir) {
  process.env.SILK_CHATGPT_AUTH_FILE = fixtureFile(dir)
  mockResponses(async ({ body, prompt, payload, projectKey, signal }) => {
    const question = payload.user_question
    const live = body.tools?.[0]?.type === 'web_search'
    if (question === 'inline search' && projectKey && live && body.store === false) {
      const note = {type:'url_citation', url:'https://example.org/silk', title:'Silk', start_index:3, end_index:6}
      return [
        {type:'response.output_text.delta',delta:'依据 [1] 示例'},
        {type:'response.output_text.annotation.added',annotation:note},
        {type:'response.completed',response:{status:'completed'}},
      ]
    }
    appendFileSync(join(dir, 'invocations.jsonl'), JSON.stringify({ question, prompt, live, inputTypes: body.input.at(-1).content.map(item => item.type) }) + '\n')
    if (question.startsWith('hold:')) {
      while (!existsSync(join(dir, 'release-turn'))) await sleep(10, undefined, { signal })
    }
    if (question === 'hold:off' || question.startsWith('tool:'))
      return [
        {
          type: 'response.output_item.added',
          item: { type: question === 'hold:off' ? 'web_search_call' : 'function_call' },
        },
      ]
    if (prompt.includes('慢请求')) await sleep(1200, undefined, { signal })
    if (prompt.includes('ordinary tweet'))
      return JSON.stringify(body.input).includes('这是一段解释') ? '这是续聊回答' : '这是一段解释'
    if (payload.post_context.startsWith('{')) {
      const request = JSON.parse(payload.post_context)
      appendFileSync(join(dir, 'calls'), body.model + '\n')
      return JSON.stringify({
        translations: request.fragments.map((f) => ({ id: f.id, text: '译文 ' + f.text })),
      })
    }
    return live
      ? '先核查公开来源。\n\n已核实的说明 [1]\n[1] Example source: https://example.com/reference?q=silk&lang=zh#facts'
      : '离线解释'
  })
}
