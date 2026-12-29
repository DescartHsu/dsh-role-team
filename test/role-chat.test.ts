import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Aedes } from 'aedes'
import { Context } from '@deepseek-ai/cordis'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Storage from '@deepseek-ai/dsh-storage'
import * as Json from '@deepseek-ai/dsh-storage-json'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import { afterEach, expect, it, vi } from 'vitest'
import { repository, teamDomain } from '../src/host/storage/index.js'
import { TeamRuntime } from '../src/host/team-runtime/index.js'
import { RoleStore } from '../src/host/role-store/index.js'
import { identity, open, ready, seal } from '../src/host/role-chat/protocol.js'
import { endpoint, loadMqtt } from '../src/host/role-chat/transport.js'
import { chatStatus } from '../src/shared/role-chat.js'
import type { NativeTeam } from '../src/host/team-runtime/native.js'

const clean: (() => Promise<void>)[] = []
afterEach(async () => { while (clean.length) await clean.pop()!() })
const eventually = async (check: () => Promise<boolean>) => vi.waitFor(async () => {
  expect(await check()).toBe(true)
}, { interval: 35, timeout: 4000 })

async function network(inspect?: (broker: Aedes) => void) {
  const broker = await Aedes.createBroker()
  inspect?.(broker)
  const server = createServer(broker.handle)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const endpoint = server.address()
  if (!endpoint || typeof endpoint === 'string') throw new Error('Missing local broker')
  clean.push(async () => {
    await new Promise<void>(done => broker.close(done))
    await new Promise<void>(done => server.close(() => done()))
  })
  return 'mqtt://127.0.0.1:' + endpoint.port
}

// Real local DSH credential and storage providers. Only the model is simulated.
async function machine(name: string, existing?: string) {
  const root = existing ?? await mkdtemp(join(process.cwd(), 'node_modules', '.role-chat-'))
  if (!existing) clean.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  await ctx.plugin(Credentials, { dshHome: root, watch: false })
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root: join(root, 'db') })
  await ctx.plugin(Domains, { backend: 'json' })
  const domain = await ctx.storageDomain.open(teamDomain)
  const roles = await RoleStore.open(join(root, 'roles'))
  if (!existing) await roles.createRole(name, 'Public expertise', { defaultModel: { provider: 'fixture', model: 'demo' } })
  const id = (await roles.listRoles())[0].roleId
  const requests: unknown[] = []
  const llm = { async *stream(input: unknown) {
    requests.push(input)
    const text = 'Reply from ' + name
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } }
  const native = { ctx: { get: ctx.get.bind(ctx), llm } } as unknown as NativeTeam
  const runtime = new TeamRuntime(repository(domain), roles, native)
  const chat = runtime.chat
  chat.start()
  let stopped = false
  const close = async () => {
    if (stopped) return
    stopped = true
    await runtime.dispose()
    await roles.close()
    await domain.close()
    await ctx.fiber.dispose()
  }
  clean.push(close)
  const status = async () => chatStatus.parse(await chat.status(id))
  const address = (await status()).profile.address
  return {
    root, requests, close, chat, roles, address, status, id,
    allow: (peer: string, agent = true, group = true) =>
      chat.configure(id, { kind: 'contact', contact: { name: 'Peer', address: peer, group, agent } }),
    policy: (maxTurns = 6, daily = 6, enabled = true) => chat.configure(id, { kind: 'policy', enabled, daily, maxTurns }),
    connect: (url: string) => chat.configure(id, { kind: 'broker', enabled: true, url,
      username: 'fixture', brokerSecret: 'demo' }),
    send: (to: string, turns = 0) => chat.send(id, { to, text: 'Check the example', turns }),
    join: (members: string[]) => chat.configure(id, { kind: 'join', room: { name: 'Review', members } }),
    online: async (count: number) => (await status()).online.length === count,
  }
}

it('restores the host stream preference synchronously after loading MQTT', () => {
  const saved = process.env.READABLE_STREAM
  try {
    for (const previous of [undefined, 'custom']) {
      if (previous === undefined) delete process.env.READABLE_STREAM
      else process.env.READABLE_STREAM = previous
      expect(typeof loadMqtt().connect).toBe('function')
      expect(process.env.READABLE_STREAM).toBe(previous)
    }
  } finally {
    if (saved === undefined) delete process.env.READABLE_STREAM
    else process.env.READABLE_STREAM = saved
  }
})

it('authenticates both endpoints, rejects tampering, stale frames and non-TLS remote brokers', async () => {
  await ready
  const a = identity(), b = identity(), other = identity()
  const frame = seal(a, b.address, { type: 'ack', id: randomUUID() })
  const allow = new Set([a.address])
  expect(open(b, allow, frame)?.from).toBe(a.address)
  expect(open(other, allow, frame)).toBeUndefined()
  expect(open(b, new Set(), frame)).toBeUndefined()
  expect(frame.includes(Buffer.from('"type":"ack"'))).toBe(false)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 91_000)
  try { expect(open(b, allow, frame)).toBeUndefined() } finally { clock.mockRestore() }
  frame[frame.length - 1] ^= 1
  expect(open(b, allow, frame)).toBeUndefined()
  expect(endpoint('mqtts://broker.example.org:8883').protocol).toBe('mqtts')
  expect(() => endpoint('mqtt://broker.example.org:1883')).toThrow()
  expect(() => endpoint('mqtts://user:secret@broker.example.org')).toThrow()
})

it('keeps addresses across restarts, requires mutual contacts and limits agent calls across restarts', async () => {
  const url = await network()
  const a = await machine('First'), b = await machine('Second')
  expect(a.address).not.toBe(b.address)
  expect((await a.status()).profile).toMatchObject({ enabled: false, maxTurns: 0 })
  await a.roles.createRole('Third')
  const second = (await a.roles.listRoles()).find(r => r.roleId !== a.id)!
  expect((await a.chat.status(second.roleId)).profile.address).not.toBe(a.address)
  await a.allow(b.address)
  await a.policy()
  await b.policy(4, 1)
  await Promise.all([a.connect(url), b.connect(url)])
  await eventually(async () => (await b.status()).state === 'online')
  await expect(a.send(b.address)).rejects.toThrow()
  await b.allow(a.address, false)
  await eventually(async () => await a.online(1) && await b.online(1))
  await a.send(b.address, 6)
  await eventually(async () => (await a.status()).messages![0]?.received.length === 1)
  expect(b.requests).toHaveLength(0)
  await b.allow(a.address)
  await eventually(async () => await a.online(1) && await b.online(1))
  await a.send(b.address, 6)
  await eventually(async () => (await b.status()).messages?.length === 4)
  expect(a.requests).toHaveLength(1)
  expect(b.requests).toHaveLength(1)
  expect(b.requests[0]).not.toHaveProperty('tools')
  expect((await b.status()).broker).toEqual({ enabled: true, url, username: 'fixture', credentialSaved: true })
  await b.close()
  await eventually(() => a.online(0))
  const again = await machine('Second', b.root)
  expect(again.address).toBe(b.address)
  expect((await again.status()).remaining).toBe(0)
  await eventually(async () => await a.online(1) && await again.online(1))
  await a.send(again.address, 6)
  await eventually(async () => (await again.status()).messages?.length === 5)
  expect(again.requests).toHaveLength(0)
  await again.policy(0, 1, false)
  await eventually(() => a.online(0))
}, 20000)

it('does not repeat delivery or billing on MQTT replay and isolates sibling role connections', async () => {
  const frames: Buffer[] = []
  let broker!: Aedes
  const url = await network(server => {
    broker = server
    server.on('publish', (packet, client) => {
      if (client && packet.qos === 1) frames.push(Buffer.from(packet.payload))
    })
  })
  const a = await machine('Sender'), b = await machine('Recipient')
  await a.policy()
  await b.policy(1)
  await a.allow(b.address)
  await b.allow(a.address)
  await a.connect(url)
  await b.connect(url)
  await eventually(async () => await a.online(1) && await b.online(1))
  await a.send(b.address, 1)
  await eventually(async () => (await a.status()).messages?.length === 2 && frames.length >= 2)
  expect(frames[0].includes(Buffer.from('Check the example'))).toBe(false)
  const replay = () => new Promise<void>((resolve, reject) => broker.publish({
    cmd: 'publish', payload: frames[0], topic: 'dsh-role/v1/inbox/' + b.address, qos: 1, dup: false, retain: false,
  }, error => error ? reject(error) : resolve()))
  await replay()
  let disconnects = 0
  broker.on('clientDisconnect', () => disconnects++)
  await a.roles.createRole('Sibling')
  const sibling = (await a.roles.listRoles()).find(r => r.roleId !== a.id)!
  await a.chat.configure(sibling.roleId, { kind: 'policy', enabled: true, daily: 1, maxTurns: 0 })
  await eventually(async () => (await a.chat.status(sibling.roleId)).state === 'online')
  expect(disconnects).toBe(0)
  await a.send(b.address)
  await eventually(async () => (await b.status()).messages?.length === 3)
  expect(b.requests).toHaveLength(1)
  expect((await a.chat.status(sibling.roleId)).messages).toEqual([])
  await a.chat.remove(sibling.roleId)
  expect(await a.online(1)).toBe(true)
  await a.chat.configure(a.id, { kind: 'broker', enabled: false, url: 'mqtts://broker.example.org', username: 'fixture' })
  expect((await a.status()).broker.credentialSaved).toBe(false)
}, 20000)

it('delivers a group only to joined members, with one speaker per turn and no DM leakage', async () => {
  const url = await network()
  const all = await Promise.all(['First', 'Second', 'Third'].map(name => machine(name)))
  const [a, b, c] = all
  const addresses = all.map(m => m.address)
  await expect(a.join(addresses)).rejects.toThrow()
  await Promise.all(all.map(async m => {
    for (const p of all) if (m !== p) await m.allow(p.address)
    await m.policy(3)
    if (m !== c) await m.join(addresses)
    await m.connect(url)
  }))
  const online = async () => (await Promise.all(all.map(m => m.online(2)))).every(Boolean)
  await eventually(online)
  const target = (await a.status()).profile.rooms[0].id
  await a.send(b.address)
  await a.send(target)
  await eventually(async () => (await b.status()).messages?.length === 2)
  expect((await c.status()).messages).toEqual([])
  await c.join(addresses.reverse())
  await eventually(online)
  await a.send(target, 6)
  await eventually(async () => (await Promise.all(all.map(async m => (await m.status()).messages!.at(-1)?.step === 3))).every(Boolean))
  expect(all.map(m => m.requests.length)).toEqual([1, 1, 1])
  expect((await c.status()).messages!.map(m => m.step)).toEqual([0, 1, 2, 3])
  await a.chat.configure(a.id, { kind: 'forget', address: b.address })
  expect((await a.status()).profile.rooms).toEqual([])
  await expect(a.send(target)).rejects.toThrow()
}, 20000)
