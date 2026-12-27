import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { generateKeyPairSync, sign, createHash } from 'node:crypto'
const dir = process.env.SILK_SETUP_FIXTURE
let publicJwk
const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
globalThis.fetch = async (url, init) => {
  // The browser test passes an artificial provider code containing its test nonce
  // and challenge. No login page or account is contacted.
  if (url === 'https://auth.openai.com/api/accounts/oauth/token') {
    const [nonce, challenge] = init.body.get('code').split('.')
    if (challenge !== createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'))
      throw Error('PKCE')
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture' }
    const now = Math.floor(Date.now() / 1000)
    const payload =
      encoded({ alg: 'RS256', kid: 'fixture' }) +
      '.' +
      encoded({
        iss: 'https://auth.openai.com',
        nonce,
        sub: 'test',
        aud: 'fixture',
        iat: now,
        exp: now + 600,
      })
    const id_token =
      payload + '.' + sign('RSA-SHA256', Buffer.from(payload), privateKey).toString('base64url')
    return Response.json({
      id_token,
      access_token: 'test-access',
      refresh_token: 'test-refresh',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'openid resource.invoke chatgpt.tokens.use.direct',
    })
  }
  if (url === 'https://auth.openai.com/.well-known/jwks.json') return Response.json({ keys: [publicJwk] })
  const deepseek = url === 'https://api.deepseek.com/responses'
  const openai = url === 'https://api.openai.com/v1/responses'
  if (
    deepseek
      ? init.headers.authorization !== 'Bearer synthetic-deepseek-91ab'
      : !openai || !['Bearer test-access', 'Bearer synthetic-openai-67ab'].includes(init.headers.authorization)
  )
    throw Error('unexpected external request')
  const body = JSON.parse(init.body)
  if (
    (deepseek
      ? !['deepseek-flash', 'deepseek-v4-flash'].includes(body.model) || Object.hasOwn(body, 'store')
      : body.store !== false) ||
    body.text?.format?.schema?.required?.[0] !== 'ok' ||
    body.tools
  )
    throw Error('unexpected probe')
  if (!deepseek && body.model === '2') {
    return Response.json({ error: { code: 'model_not_found', param: 'model' } }, { status: 404 })
  }
  if (existsSync(join(dir, 'refuse'))) return new Response('private-provider-body', { status: 401 })
  const delta = JSON.stringify({ ok: !existsSync(join(dir, 'invalid')) })
  return new Response(
    [
      { type: 'response.output_text.delta', delta },
      { type: 'response.completed', response: { status: 'completed' } },
    ]
      .map((e) => 'data: ' + JSON.stringify(e) + '\n\n')
      .join(''),
  )
}
