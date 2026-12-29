import { createRequire } from 'node:module'
import type { MqttClient } from 'mqtt'
import type { Broker, ChatStatus } from '../../shared/role-chat.js'
import { open, seal, type Packet } from './protocol.js'

// DSH 0.4 cannot resolve readable-stream's process/ shim. Select its native
// Node mode for the synchronous require only, never across a network call.
const requireFromHost = createRequire(import.meta.url)
export function loadMqtt() {
  const previous = process.env.READABLE_STREAM
  try {
    process.env.READABLE_STREAM = 'disable'
    return requireFromHost('mqtt') as typeof import('mqtt')
  } finally {
    if (previous === undefined) delete process.env.READABLE_STREAM
    else process.env.READABLE_STREAM = previous
  }
}

const prefix = 'dsh-role/v1/inbox/'
export function endpoint(value: string) {
  const url = URL.parse(value)
  if (!url) throw new Error('Use mqtts://host:8883 or mqtt://127.0.0.1:1883')
  const secure = url.protocol === 'mqtts:'
  if (!url.hostname || url.username || url.password || url.search || url.hash || url.pathname ||
      (!secure && !(url.protocol === 'mqtt:' && url.hostname === '127.0.0.1')) ||
      url.port === '0' || !/^(mqtts|mqtt):\/\/[a-z0-9.[\]:-]+$/i.test(value)) {
    throw new Error('Use mqtts://host:8883 or mqtt://127.0.0.1:1883')
  }
  return { protocol: secure ? 'mqtts' as const : 'mqtt' as const,
    host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || (secure ? 8883 : 1883)) }
}

type Account = { address: string; secret: string; contacts: Set<string> }
type Inbox = (from: string, packet: Exclude<Packet, { type: 'presence' }>) => Promise<void>
export class Transport {
  state: ChatStatus['state'] = 'off'
  private client?: MqttClient
  private account?: Account
  private readonly seen = new Map<string, number>()
  private readonly arrivals = new Map<string, number[]>()
  constructor(private readonly receive: Inbox, private readonly failed: () => void) {}

  start(config: Broker, password: string | undefined, me: Account) {
    if (!config.enabled) return
    this.state = 'connecting'
    this.account = me
    const client = loadMqtt().connect({
      ...endpoint(config.url), username: config.username || undefined, password,
      rejectUnauthorized: true, clean: true, keepalive: 20, connectTimeout: 10_000,
      reconnectPeriod: 5000, resubscribe: false, queueQoSZero: false,
    })
    this.client = client
    client.on('connect', () => {
      if (this.client !== client) return
      client.subscribe(prefix + me.address, { qos: 1 }, (error, grants) => {
        if (this.client !== client || !client.connected) return
        if (error || !grants || grants.length !== 1 || grants.some(g => g.qos > 1)) {
          this.state = 'error'
          client.stream.destroy()
          return
        }
        this.state = 'online'
        this.announce('hello')
      })
    })
    const offline = () => {
      if (this.client !== client) return
      this.state = 'error'
      this.seen.clear()
      this.failed()
    }
    client.on('error', offline)
    client.on('close', offline)
    client.on('message', (topic, data, info) => {
      if (this.client !== client || this.state !== 'online' || info.retain || topic !== prefix + me.address) return
      const env = open(me, me.contacts, data)
      if (!env) return
      const { from, packet, at } = env
      if (packet.type === 'presence') {
        if (at <= Math.abs(this.seen.get(from) ?? 0)) return
        this.seen.set(from, packet.state === 'offline' ? -at : at)
        if (packet.state === 'hello') this.send(from, { type: 'presence', state: 'online' })
        return
      }
      const recent = (this.arrivals.get(from) ?? []).filter(t => t > Date.now() - 60_000)
      if (recent.length >= 60) return
      this.arrivals.set(from, [...recent, Date.now()])
      void this.receive(from, packet).catch(this.failed)
    })
  }

  online(peer: string) {
    return this.state === 'online' && (this.seen.get(peer) ?? 0) > Date.now() - 65_000
  }

  send(to: string, packet: Packet) {
    const me = this.account
    const client = this.client
    if (!client?.connected || this.state !== 'online' || !me?.contacts.has(to)) return false
    try {
      // Only an authenticated application receipt counts as delivered.
      const payload = seal(me, to, packet)
      const socket = client.stream
      const timer = setTimeout(() => {
        if (this.client === client && client.stream === socket) socket.destroy()
      }, 12_000)
      timer.unref()
      client.publish(prefix + to, payload, { qos: packet.type === 'chat' ? 1 : 0, retain: false }, error => {
        clearTimeout(timer)
        if (error && this.client === client) this.failed()
      })
      return true
    } catch { return false }
  }

  announce(state: 'hello' | 'online' | 'offline') {
    if (this.account) for (const to of this.account.contacts) this.send(to, { type: 'presence', state })
  }

  async stop() {
    const client = this.client
    this.announce('offline')
    this.client = undefined
    this.state = 'off'
    this.account = undefined
    this.seen.clear()
    this.arrivals.clear()
    if (!client) return
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { client.stream?.destroy(); resolve() }, 1200)
      client.end(!client.connected, {}, () => { clearTimeout(timer); resolve() })
    })
  }
}
