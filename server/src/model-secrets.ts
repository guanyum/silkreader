import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export type SealedKey = { version: 1; nonce: string; tag: string; ciphertext: string; lastFour: string }
const algorithm = 'aes-256-gcm'

// Keep the key outside the database and release directory. A mounted secret is read-only.
function masterKey(env: NodeJS.ProcessEnv, create: boolean) {
  const mounted = env.SILK_MODEL_KEY_FILE?.trim()
  const path = mounted || join(homedir(), '.config', 'silk-reader', 'model.key')
  if (create && !mounted) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    try {
      writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600, flush: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  const fd = openSync(path, constants.O_RDONLY | (mounted ? 0 : constants.O_NOFOLLOW))
  try {
    const stats = fstatSync(fd)
    if (
      !stats.isFile() ||
      stats.size !== 32 ||
      (!mounted && process.platform !== 'win32' && stats.mode & 0o077)
    ) {
      throw Error('主密钥文件不可用')
    }
    return readFileSync(fd)
  } finally {
    closeSync(fd)
  }
}

export function sealKey(key: string, binding: string, env: NodeJS.ProcessEnv): SealedKey {
  const nonce = randomBytes(12)
  const cipher = createCipheriv(algorithm, masterKey(env, true), nonce)
  cipher.setAAD(Buffer.from(binding))
  const encrypted = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()])
  return {
    version: 1,
    nonce: nonce.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: encrypted.toString('base64'),
    lastFour: key.slice(-4),
  }
}

export function openKey(key: SealedKey, binding: string, env: NodeJS.ProcessEnv) {
  if (key.version !== 1) throw Error('凭据版本不匹配')
  const decipher = createDecipheriv(algorithm, masterKey(env, false), Buffer.from(key.nonce, 'base64'), {
    authTagLength: 16,
  })
  decipher.setAAD(Buffer.from(binding))
  decipher.setAuthTag(Buffer.from(key.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(key.ciphertext, 'base64')), decipher.final()]).toString(
    'utf8',
  )
}
