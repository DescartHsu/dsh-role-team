import type { Context } from '@deepseek-ai/cordis'
import { getDomain, parse } from 'tldts'
import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import ipaddr from 'ipaddr.js'
import { extractDocument, maxBytes } from './documents.js'
import { words } from './storage.js'

export type Source = { url: string; excerpt: string; evidence?: 'page' | 'pdf'; page?: number }
export function site(url: string) {
  const host = new URL(url).hostname.replace(/\.$/, '')
  return getDomain(host, { allowPrivateDomains: true }) ?? host
}

export function official(url: URL, domains: string[]) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
  const host = url.hostname.replace(/\.$/, '')
  return domains.some(domain => {
    const parsed = parse(domain, { allowPrivateDomains: true })
    return parsed.isIcann && !!parsed.domain && (host === domain || host.endsWith('.' + domain))
  })
}

// The DSH fetch provider accepts HTML/text only. For explicitly allowed PDFs pin one
// public address to the connection, use normal TLS hostname checks and never follow redirects.
async function publicPdf(url: URL, signal: AbortSignal) {
  const addresses = await lookup(url.hostname, { all: true, family: 4 })
  signal.throwIfAborted()
  if (!addresses.length || addresses.some(a => ipaddr.parse(a.address).range() !== 'unicast')) throw new Error('Non-public PDF')
  return new Promise<Uint8Array>((resolve, reject) => {
    const request = get(url, {
      agent: false, family: 4, signal, headers: { Accept: 'application/pdf' },
      lookup: (_name, _opts, done) => done(null, addresses[0].address, 4),
    }, response => {
      if (response.statusCode !== 200 || !/^application\/pdf\b/i.test(response.headers['content-type'] ?? '')) {
        response.destroy()
        reject(new Error('PDF unavailable'))
        return
      }
      let length = 0
      const parts: Buffer[] = []
      response.on('data', (chunk: Buffer) => {
        length += chunk.length
        if (length > maxBytes) response.destroy(new Error('PDF too large'))
        else parts.push(chunk)
      })
      response.on('end', () => resolve(Buffer.concat(parts)))
      response.on('error', reject)
    })
    request.on('error', reject)
  })
}

export async function primaryEvidence(ctx: Context, input: Source[], topic: string, domains: string[], signal: AbortSignal) {
  if (!domains.length) return input
  const eligible = input.filter(item => official(new URL(item.url), domains)).slice(0, 3)
  const terms = words(topic)
  const result: Source[] = []
  for (const entry of eligible) {
    const url = new URL(entry.url)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(18000)])
    try {
      if (/\.pdf$/i.test(url.pathname)) {
        const pages = await extractDocument(await publicPdf(url, deadline), true, deadline)
        const scored = pages.map(p => ({
          ...p, score: terms.filter(t => p.body.toLowerCase().includes(t)).length,
        })).sort((a, b) => b.score - a.score)
        for (const page of scored.slice(0, 2)) result.push({ url: url.href, excerpt: page.body.slice(0, 4000),
          evidence: 'pdf', page: Number(page.location.slice(3)) })
      } else {
        const web = ctx.get('web')
        if (!web) continue
        const response = await web.fetch({ url: url.href }, deadline)
        if (response.statusCode !== 200 || !official(new URL(response.url), domains) || site(response.url) !== site(url.href)) continue
        const text = response.body.kind === 'html'
          ? (await import('html-to-text')).convert(response.body.content.slice(0, 500000), { wordwrap: false,
            selectors: ['img', 'nav', 'footer', 'script', 'style'].map(selector => ({ selector, format: 'skip' })) })
          : response.body.content
        if (text.trim().length >= 32) result.push({ url: response.url, excerpt: text.trim().slice(0, 4800), evidence: 'page' })
      }
    } catch { signal.throwIfAborted() }
  }
  // Never upgrade a failed extraction to verified evidence.
  return [...result, ...input.filter(item => !result.some(r => r.url === item.url))]
}
