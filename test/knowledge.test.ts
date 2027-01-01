import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { it, expect, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { knowledge, putNote, journal, archive, passage } from '../src/host/knowledge/storage.js'
import { page, search } from '../src/host/knowledge/retrieval.js'
import { extractDocument } from '../src/host/knowledge/documents.js'
import { official, primaryEvidence, site } from '../src/host/knowledge/verification.js'
import { assess } from '../src/host/training/study-research.js'
import { completed } from '../src/host/training/study.js'
import { jobDue } from '../src/shared/background.js'

function pdf() {
  const text = 'BT /F1 12 Tf 72 720 Td (Sample rating 30 kg) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + text.length + ' >>\nstream\n' + text + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let file = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const n = file.length
    file += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'
    return n
  })
  const xref = file.length
  file += 'xref\n0 6\n0000000000 65535 f \n'
  for (const n of offsets) file += String(n).padStart(10, '0') + ' 00000 n \n'
  return Buffer.from(file + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF')
}

it('extracts a real text PDF with page labels in an isolated parser', async () => {
  const parts = await extractDocument(pdf(), true, new AbortController().signal)
  expect(parts).toEqual([{ location: 'p. 1', body: 'Sample rating 30 kg' }])
})

it('accepts a large local PDF and retains the physical page citation', async () => {
  const bytes = pdf()
  const offset = bytes.indexOf('xref\n')
  const gap = Buffer.alloc(25 * 1024 * 1024, 32)
  const trailer = bytes
    .subarray(offset)
    .toString()
    .replace('startxref\n' + offset, 'startxref\n' + (offset + gap.length))
  const file = Uint8Array.from(Buffer.concat([bytes.subarray(0, offset), gap, Buffer.from(trailer)]))
  const parts: unknown[] = []
  await extractDocument(file, true, new AbortController().signal, (section) => parts.push(section))
  expect(parts).toEqual([{ location: 'p. 1', body: 'Sample rating 30 kg' }])
}, 15000)

it('extracts an XLSX workbook with worksheet and row provenance', async () => {
  const ns = 'http://schemas.openxmlformats.org/'
  const spreadsheet = ns + 'spreadsheetml/2006/main'
  const relationships = ns + 'officeDocument/2006/relationships'
  const book = zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns="' + spreadsheet + '" xmlns:r="' + relationships + '"><sheets><sheet name="Rated" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="' + ns + 'package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="' + relationships + '/worksheet"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet xmlns="' + spreadsheet + '"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>QR1</t></is></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>'),
  })
  expect(await extractDocument(book, false, new AbortController().signal)).toEqual([{ location: 'Rated #1', body: 'QR1 | 42' }])
})

it('filters complete model identifiers before ranking pages of indexed web and local evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'role-exact-'))
  try {
    knowledge(join(dir, 'roles'), 'one', db => {
      const add = (fact: string, at: number, disputed = false) => putNote(db, {
        topic: '产品目录', fact, at, disputed,
        sources: [{ quote: 'Catalog', url: 'https://example.org/catalog' }],
      })
      add('DEMO-123456的额定值 is the verified base rating', 1)
      add('DEMO-123456B is the extended model', 2)
      add('DEMO-123456 disputed claim', 3, true)
      for (let i = 0; i < 25; i++) add('DEMO-123456-' + i, 4 + i)
      passage(db, 'local', 'test', 'p. 1', 'DEMO-123456B 10kg\nDEMO-123456 30kg\nDEMO-123456-2 50kg', 42)
      const ask = (query: string) => search(db, '', true, query, { recall: true, limit: 1 })
      expect(ask('请问 demo‑123456 的产品目录')[0]?.text).toContain('verified base')
      expect(ask('产品目录 DEMO-123456C')).toEqual([])
      expect(ask('What is the weather today?')).toEqual([])
      expect(ask('请问？')).toEqual([])
      expect(ask('DEMO-123456B')[0]?.text).toContain('extended model')
      expect(search(db, '', true, 'DEMO-123456 和 DEMO-123456B', { recall: true })).toHaveLength(2)
      expect(search(db, '', true, 'DEMO-123456', { recall: true, offset: 1 })).toHaveLength(0)
      expect(page(db, '', 'DEMO-123456').results).toHaveLength(2)
      const local = search(db, 'local', false, 'DEMO-123456', { recall: true })
      expect(local.map(r => r.text)).toEqual(['DEMO-123456 30kg'])
      expect(search(db, 'local', false, 'DEMO-123456C')).toHaveLength(0)
      expect(page(db, '', '').results).toHaveLength(12)
    })
  } finally { await rm(dir, { force: true, recursive: true }) }
})

it('keeps more than 32 notes, excludes disputed and superseded facts, and isolates roles and workspaces', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'role-knowledge-'))
  const root = join(dir, 'roles')
  const note = (n: number) => ({
    at: n + 1, topic: '产品规格', fact: '输送速度 MX' + n,
    sources: [{ quote: 'Example source', url: 'https://example.org/' + n }],
  })
  try {
    knowledge(root, 'one', db => {
      archive(db, { enabled: true, topics: [], notes: [note(0)], cursor: 0 })
      for (let i = 1; i < 60; i++) {
        putNote(db, note(i))
        journal(db, 'web', 'learned', 'MX' + i)
      }
      putNote(db, { ...note(42), disputed: true })
      putNote(db, note(70), note(52))
      journal(db, 'workspace-a', 'report', 'private example')
    })
    knowledge(root, 'one', db => {
      expect(page(db, 'workspace-b', '').facts).toBe(60)
      expect(page(db, 'workspace-b', '', 36).events).toHaveLength(12)
      expect(page(db, 'workspace-b', '').events.some(e => e.kind === 'report')).toBe(false)
      expect(search(db, '', true, 'MX0')[0].text).toContain('MX0')
      expect(search(db, '', true, 'MX52')).toHaveLength(0)
      expect(search(db, '', true, 'MX42', { recall: true })).toHaveLength(0)
      expect(search(db, '', true, '输送速度')).toHaveLength(12)
      expect(search(db, '', false, '输送速度')).toHaveLength(0)
    })
    expect(knowledge(root, 'two', db => page(db, '', '').facts)).toBe(0)
  } finally { await rm(dir, { force: true, recursive: true }) }
})

it('uses public suffixes and accepts page quotes only from configured official hosts', async () => {
  expect(site('https://docs.example.co.uk/a')).toBe('example.co.uk')
  expect(site('https://news.other.co.uk/b')).toBe('other.co.uk')
  expect(official(new URL('https://docs.example.org/data'), ['example.org'])).toBe(true)
  for (const url of ['https://notexample.org', 'https://example.org.example.com', 'http://example.org', 'https://example.org:445'])
    expect(official(new URL(url), ['example.org'])).toBe(false)
  expect(official(new URL('https://test.co.uk'), ['co.uk'])).toBe(false)
  const url = 'https://example.org/data'
  const excerpt = 'A demonstration article with a tested rating of 25 kg.'
  const fetch = vi.fn(async () => ({ statusCode: 200, url, body: { kind: 'html', content: '<article>' + excerpt + '</article>' } }))
  const ctx = { get: () => ({ fetch }) } as unknown as Context
  const source = { url, excerpt: 'Search result' }
  const signal = new AbortController().signal
  expect(await primaryEvidence(ctx, [source], 'rating', [], signal)).toEqual([source])
  expect(fetch).not.toHaveBeenCalled()
  const sources = await primaryEvidence(ctx, [source], 'rating', ['example.org'], signal)
  const assessed = assess('Model Q', undefined, sources, JSON.stringify({
    decision: 'learn', fact: 'Rated 25 kg', conditions: 'Model Q', evidence: [{ index: 0, quote: 'tested rating of 25 kg' }],
  }))
  expect(assessed.note).toMatchObject({ conditions: 'Model Q', sources: [{ evidence: 'page', url }] })
})

it('backs off failed attempts separately and resets the counter after success', () => {
  expect(completed({}, false, 23)).toEqual({ failureCount: 1, nextRetryAt: 300023 })
  expect(completed({ failureCount: 99 }, false, 0).nextRetryAt).toBe(180 * 60_000)
  expect(completed({ failureCount: 3 }, true, 45)).toEqual({ failureCount: 0, nextRetryAt: undefined, lastSuccessAt: 45 })
})

it('uses local calendar time for daily reports and honors retry deadlines instead of skipping a whole day', () => {
  const job = { id: 'job-test', enabled: true, goal: 'Check documents', minutes: 60, dailyAt: '09:30' }
  const at = (d: number, h: number, m: number) => new Date(2026, 2, d, h, m, 0, 0).getTime()
  expect(jobDue(job, undefined, at(2, 8, 30))).toBe(at(2, 9, 30))
  expect(jobDue(job, { lastSuccessAt: at(2, 9, 35) })).toBe(at(3, 9, 30))
  expect(jobDue(job, { nextRetryAt: at(2, 10, 30) })).toBe(at(2, 10, 30))
})
