import sodium from 'libsodium-wrappers'
import { z } from 'zod'
import { address, chatBody } from '../../shared/role-chat.js'

const packet = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('presence'), state: z.enum(['hello', 'online', 'offline']) }),
  z.strictObject({ type: z.literal('chat'), body: chatBody }),
  z.strictObject({ type: z.literal('ack'), id: z.uuid() }),
])
export type Packet = z.infer<typeof packet>
const envelope = z.strictObject({ from: address, to: address, at: z.int().positive(), packet })
export const ready = sodium.ready
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const decode = (value: string) => Buffer.from(value, 'base64url')
export function identity(secret = encode(sodium.crypto_box_keypair().privateKey)) {
  return { secret, address: 'rt1_' + encode(sodium.crypto_scalarmult_base(decode(secret))) }
}
type Identity = ReturnType<typeof identity>
function publicKey(value: string) {
  const key = decode(address.parse(value).slice(4))
  if ('rt1_' + encode(key) !== value) throw new Error('Invalid address')
  return key
}

// Each recipient has a separate authenticated box, even in a room. Authenticate
// both addresses inside it as well. No role metadata or secrets in the topic.
export function seal(me: Identity, to: string, packet: Packet) {
  const nonce = sodium.randombytes_buf(sodium.crypto_box_NONCEBYTES)
  const plain = JSON.stringify({ from: me.address, to, at: Date.now(), packet })
  const box = sodium.crypto_box_easy(plain, nonce, publicKey(to), decode(me.secret))
  return Buffer.concat([Buffer.from(me.address), nonce, box])
}

export function open(me: Identity, contacts: Set<string>, data: Buffer) {
  if (data.length > 20000 || data.length < 87) return
  const from = data.subarray(0, 47).toString('utf8')
  if (from === me.address || !contacts.has(from)) return
  try {
    const end = 47 + sodium.crypto_box_NONCEBYTES
    const plain = sodium.crypto_box_open_easy(data.subarray(end), data.subarray(47, end), publicKey(from), decode(me.secret))
    const message = envelope.parse(JSON.parse(sodium.to_string(plain)))
    if (message.from !== from || message.to !== me.address ||
        message.at < Date.now() - 90_000 || message.at > Date.now() + 15_000) return
    return message
  } catch {
    // Invalid, untrusted or wrong recipient. Never reflect data to the sender.
    return
  }
}
