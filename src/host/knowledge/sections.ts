import type { Section } from './documents.js'

// Build non-overlapping lessons from passages, without collecting a book in memory.
// Each physical PDF page or EPUB spine item remains a distinct source.
const heading =
  /^(?:#{1,6}\s+\S|第[零〇一二两三四五六七八九十百千万\d]+[章篇部节卷]|(?:chapter|part|section)\s+[\w.-]+\b)/iu
export function segment(emit: (chapter: string, location: string, body: string) => void) {
  let chapter = '',
    tail = '',
    line = 0,
    buffer = '',
    start = '',
    continuation = 0
  function flush() {
    const text = buffer.trim()
    if (text) emit(chapter, start, text)
    buffer = ''
  }
  function append(text: string, location: string) {
    if (text.includes('\0')) throw new Error('Unsupported text')
    if (!continuation && text.length <= 180 && heading.test(text.trim())) {
      flush()
      chapter = text
        .trim()
        .replace(/^#+\s*/, '')
        .slice(0, 140)
    }
    if (buffer && buffer.length + text.length + 1 > 1040) flush()
    let offset = 0
    while (text.length > 1040) {
      const prefix = text.slice(0, 1040)
      const boundary = Math.max(...['\n', '。', '！', '？', ' ', '，', ','].map((s) => prefix.lastIndexOf(s)))
      const end = boundary > 680 ? boundary + 1 : /[\ud800-\udbff]/.test(prefix.at(-1)!) ? 1039 : 1040
      start = location + ' +' + (continuation + offset)
      buffer = text.slice(0, end)
      flush()
      text = text.slice(end)
      offset += end
    }
    if (!buffer) start = location + (continuation + offset ? ' +' + (continuation + offset) : '')
    if (text.trim()) buffer += (buffer ? '\n' : '') + text
  }
  return {
    section({ location, body, chapter: title }: Section) {
      if (title) chapter = title.trim().replace(/\s+/g, ' ').slice(0, 140)
      for (const value of body.split(/\r?\n/)) append(value, location)
      flush()
    },
    text(part: string, last = false) {
      const lines = (tail + part).split(/\r?\n/)
      tail = last ? '' : lines.pop()!
      for (const value of lines) {
        append(value, 'L' + ++line)
        continuation = 0
      }
      // Even a one-line book never needs an unbounded carry buffer.
      if (tail.length > 8192) {
        const end = tail.length - (/[\udc00-\udfff]/.test(tail.at(-1)!) ? 2 : 1)
        append(tail.slice(0, end), 'L' + (line + 1))
        flush()
        continuation += end
        tail = tail.slice(end)
      }
      if (last) flush()
    },
  }
}
