import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { constants } from 'node:fs'
import { lstat, open, unlink } from 'node:fs/promises'
import type { Code } from '../../shared/backup.js'

const magic = Buffer.from('RTBACK01')
const limit = 256 * 1024 * 1024
export const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
export class Problem extends Error {
  constructor(readonly code: Code) {
    super(code)
  }
}
export function check(test: unknown, code: Code = 'invalid'): asserts test {
  if (!test) throw new Problem(code)
}
async function key(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, data) =>
      err ? reject(err) : resolve(data),
    ),
  )
}
// Fixed KDF parameters, authenticated version and random per-file salt and nonce.
// No publicly visible metadata, filenames, or externally supplied extraction paths.
export async function seal(text: string, password: string) {
  check(Buffer.byteLength(text) <= limit, 'size')
  const salt = randomBytes(16),
    iv = randomBytes(12)
  const header = Buffer.concat([magic, salt, iv])
  const secret = await key(password, salt)
  try {
    const cipher = createCipheriv('aes-256-gcm', secret, iv)
    cipher.setAAD(header)
    const data = await promisify(gzip)(text)
    const result = Buffer.concat([header, cipher.update(data), cipher.final(), cipher.getAuthTag()])
    check(result.length <= limit, 'size')
    return result
  } finally {
    secret.fill(0)
  }
}
export async function unseal(data: Buffer, password: string) {
  check(data.length <= limit, 'size')
  check(data.length > 52 && magic.equals(data.subarray(0, 8)), 'invalid')
  const secret = await key(password, data.subarray(8, 24))
  try {
    const cipher = createDecipheriv('aes-256-gcm', secret, data.subarray(24, 36))
    cipher.setAAD(data.subarray(0, 36))
    cipher.setAuthTag(data.subarray(-16))
    const plain = Buffer.concat([cipher.update(data.subarray(36, -16)), cipher.final()])
    return JSON.parse((await promisify(gunzip)(plain, { maxOutputLength: limit })).toString('utf8')) as unknown
  } catch {
    throw new Problem('locked')
  } finally {
    secret.fill(0)
  }
}
export async function readArchive(path: string) {
  const entry = await lstat(path)
  check(entry.isFile() && !entry.isSymbolicLink() && entry.nlink === 1)
  check(entry.size <= limit, 'size')
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    check(stat.isFile() && stat.dev === entry.dev && stat.ino === entry.ino && stat.size === entry.size)
    const data = await handle.readFile()
    check(data.length === stat.size)
    return data
  } finally {
    await handle.close()
  }
}
export async function writeArchive(path: string, data: Buffer) {
  const file = await open(path, 'wx', 0o600)
  try {
    try {
      await file.writeFile(data)
      await file.sync()
    } finally {
      await file.close()
    }
    check(sha(await readArchive(path)) === sha(data), 'damaged')
  } catch (err) {
    await unlink(path).catch(() => {})
    throw err
  }
}
