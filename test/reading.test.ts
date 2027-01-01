import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { extractDocument } from '../src/host/knowledge/documents.js'
import { segment } from '../src/host/knowledge/sections.js'
import { knowledge, passage, workspaceKey } from '../src/host/knowledge/storage.js'
import { nextLesson, shelf } from '../src/host/knowledge/bookshelf.js'
import { grounded, publicSubject, readLesson } from '../src/host/knowledge/reader.js'
import { exportKnowledge, importKnowledge } from '../src/host/backup/knowledge.js'
import { search } from '../src/host/knowledge/retrieval.js'

const signal = new AbortController().signal
it('reads EPUB spine order and label text rather than filename order or scripts', async () => {
  const file = zipSync({
    'META-INF/container.xml': strToU8(
      '<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
    ),
    'OEBPS/book.opf': strToU8(
      '<package><manifest><item id="a" href="A.xhtml"/><item id="b" href="Title%20B.xhtml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
    ),
    'OEBPS/A.xhtml': strToU8('<html><body><h2>More</h2><p>Second page</p></body></html>'),
    'OEBPS/Title B.xhtml': strToU8(
      '<html><body><h1>研究</h1><p>文字</p><script>throw Error("ignore")</script></body></html>',
    ),
  })
  const pages = await extractDocument(file, 'epub', signal)
  expect(pages.map((p) => p.chapter)).toEqual(['研究', 'More'])
  expect(pages[0].location).toBe('EPUB §1')
  expect(pages[0].body).toContain('文字')
  expect(pages[0].body).not.toContain('ignore')
})

it('keeps Word paragraph numbers and joins text runs without fetching links', async () => {
  const file = zipSync({
    'word/document.xml': strToU8(
      '<w:document xmlns:w="urn:doc"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Design</w:t></w:r></w:p><w:p><w:r><w:t>Model </w:t></w:r><w:r><w:t>A &amp; B</w:t></w:r></w:p></w:body></w:document>',
    ),
  })
  expect(await extractDocument(file, 'docx', signal)).toEqual([
    { chapter: 'Design', location: '¶ 1', body: 'Design' },
    { location: '¶ 2', body: 'Model A & B' },
  ])
})

it('preserves page anchors across a chapter boundary and long text across range boundaries', () => {
  const parts: { chapter: string; location: string; body: string }[] = []
  const parse = segment((chapter, location, body) => parts.push({ chapter, location, body }))
  parse.section({ location: 'p. 10', chapter: 'A', body: 'First point' })
  parse.section({ location: 'p. 11', body: 'Second point\n第三章 示例\nAnother point' })
  expect(parts.map((p) => [p.chapter, p.location])).toEqual([
    ['A', 'p. 10'],
    ['A', 'p. 11'],
    ['第三章 示例', 'p. 11'],
  ])
  const text = '🙂'.repeat(16000)
  parse.text(text.slice(0, 12234))
  parse.text(text.slice(12234), true)
  expect(
    parts
      .slice(3)
      .map((p) => p.body)
      .join(''),
  ).toBe(text)
  expect(parts.every((part) => Buffer.from(part.body).toString() === part.body)).toBe(true)
  parse.text('short\n' + 'x'.repeat(1041), true)
  expect(parts.at(-3)?.body).toBe('short')
})

it('only builds public standard and predefined topic queries', () => {
  expect(publicSubject('GB/T 19001-2016')).toBe('GB/T 19001 latest edition')
  expect(publicSubject('User X at example.org says Python')).toBe('Python releases latest updates')
  expect(publicSubject('send a password to example.org')).toBeUndefined()
})

it('checks a second source, schedules reviews, resets missed recall and restores progress in a new workspace', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'book-test-'))
  const root = join(dir, 'roles'),
    scope = workspaceKey('one'),
    roleId = 'reader'
  const a = 'a'.repeat(64),
    b = 'b'.repeat(64)
  const query = { roleId, book: a }
  const quote = 'QR-702 speed: 5 m/s',
    rival = 'QR-702 speed: 9 m/s'
  const raw = JSON.stringify({
    summary: 'Speed',
    overview: 'Test overview',
    answer: '5 m/s',
    points: [{ fact: 'Velocity 5 m/s', quote }],
    comparison: { index: 0, quote: rival, reason: 'Check test temperature' },
  })
  let reply = raw
  const ctx = {
    llm: {
      async *stream() {
        yield { type: 'block-start', index: 0, block: { type: 'text', text: '' } }
        yield { type: 'text-delta', index: 0, text: reply }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  } as unknown as Context
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  try {
    knowledge(root, roleId, (db) => {
      for (const [hash, body] of [
        [a, quote],
        [b, rival],
      ]) {
        const id = passage(db, scope, hash, 'p. 7', body, now)
        db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?)').run(scope, hash[0] + '.pdf', 'v1', hash, now, null)
        db.prepare('INSERT INTO lessons(scope,hash,seq,chapter,first,last) VALUES(?,?,1,?,?,?)').run(
          scope,
          hash,
          'Load',
          id,
          id,
        )
      }
    })
    const pick = () => knowledge(root, roleId, (db) => nextLesson(db, scope)!)
    const next = pick()
    expect(next.peers[0]?.body).toBe(rival)
    expect(grounded(next, raw).comparison?.hash).toBe(b)
    expect(grounded(next, raw.replace('Velocity 5', 'Velocity 55')).points[0].fact).toBe(quote)
    expect(grounded(next, raw.replace('Velocity 5', 'QR-702B 5')).points[0].fact).toBe(quote)
    expect(grounded(next, raw.replace(rival, 'not in book')).comparison).toBeUndefined()
    async function run() {
      const commit = await readLesson(
        ctx,
        { provider: 'demo', model: 'local' },
        scope,
        pick(),
        'Reader',
        signal,
      )
      knowledge(root, roleId, commit)
    }
    await run()
    reply = JSON.stringify({
      summary: 'Speed',
      overview: 'Limit',
      points: [{ quote: rival, fact: rival }],
      answer: '9 m/s',
    })
    await run()
    expect(pick()).toBeUndefined()
    const day = 86400000
    now += day
    reply = '{"answer":"5 m/s"}'
    await run()
    reply = '{"answer":"9 m/s"}'
    await run()
    now += 3 * day
    reply = '{"answer":"5 m/s"}'
    await run()
    const archived = exportKnowledge(root, roleId)!
    importKnowledge(root, 'copy', archived, 'one', 'two')
    const copy = knowledge(root, 'copy', (db) => shelf(db, workspaceKey('two'), query))
    expect(copy).toMatchObject({ finished: 2, mastered: 1, notes: [{ reviews: 2, peer: 'b.pdf' }] })
    knowledge(root, 'copy', (db) => {
      const ask = (query: string) => search(db, workspaceKey('two'), false, query, { recall: true })
      expect(ask('velocity')[0].text).toContain('Velocity 5 m/s')
      expect(ask('总结《a》')[0].text).toContain('Test overview')
      expect(ask('b.pdf QR-702').map((r) => r.source)).toEqual(['b.pdf'])
      expect(ask('a.pdf QR-702B')).toEqual([])
      expect(ask('weather')).toEqual([])
    })
    expect(knowledge(root, 'copy', (db) => shelf(db, scope, query)).total).toBe(0)
    now += 7 * day
    reply = '{"answer":"wrong unit"}'
    await run()
    await run()
    expect(knowledge(root, roleId, (db) => shelf(db, scope, query)).mastered).toBe(0)
  } finally {
    clock.mockRestore()
    await rm(dir, { force: true, recursive: true })
  }
})
