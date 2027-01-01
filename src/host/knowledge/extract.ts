// Dedicated parser. The only input is file bytes. Never resolve external links or resources.
import { parentPort, workerData } from 'node:worker_threads'
import { posix } from 'node:path'
import { SaxesParser } from 'saxes'

let count = 0
function emit(location: string, body: string, chapter?: string) {
  if (!body.trim()) return
  count++
  parentPort!.postMessage({ location, body: body.trim(), ...(chapter ? { chapter } : {}) })
}

async function pdf(bytes: Uint8Array) {
  const { getDocumentProxy } = await import('unpdf')
  const doc = await getDocumentProxy(bytes)
  try {
    const bookmarks = new Map<number, string>()
    for (const item of (await doc.getOutline().catch(() => null)) ?? []) {
      try {
        const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest
        if (!dest?.length || !item.title) continue
        const page = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0])
        if (!bookmarks.has(page)) bookmarks.set(page, item.title)
      } catch {
        /* Missing destinations must not drop the page. */
      }
    }
    let heading: string | undefined
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      try {
        const { items } = await page.getTextContent()
        heading = bookmarks.get(n - 1) ?? heading
        const text = items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('')
        emit('p. ' + n, text, heading)
        if (text.trim()) heading = undefined
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await doc.loadingTask.destroy()
  }
}

async function archive(bytes: Uint8Array, format: 'epub' | 'docx' | false) {
  const { unzipSync, strFromU8 } = await import('fflate')
  // Limit expanded archive data independently of the size of a local book.
  let size = 0,
    entries = 0
  const files = unzipSync(bytes, {
    filter(file) {
      if (++entries > 50000) throw new Error('Archive entry count')
      const wanted =
        format === 'docx'
          ? file.name === 'word/document.xml'
          : format === 'epub'
            ? /\.(xml|opf|x?html?|xht)$/i.test(file.name)
            : true
      if (!wanted) return false
      size += file.originalSize
      if (size > (format ? 192 : 64) * 1024 * 1024) throw new Error('Unsafe archive expansion')
      return !!format
    },
  })
  function xml(path: string) {
    if (!Object.hasOwn(files, path)) throw new Error('Missing book section')
    return strFromU8(files[path])
  }
  if (format === 'docx') {
    let i = 0,
      text = '',
      inText = false,
      heading = false
    const parser = new SaxesParser()
    parser.on('opentag', (tag) => {
      if (tag.name === 'w:t') inText = true
      if (tag.name === 'w:pStyle') heading = /^(heading|title|标题)/i.test(tag.attributes['w:val'] ?? '')
      if (['w:tab', 'w:br'].includes(tag.name)) text += ' '
    })
    parser.on('text', (value) => {
      if (inText) text += value
    })
    parser.on('closetag', (tag) => {
      if (tag.name === 'w:t') inText = false
      if (tag.name === 'w:p') {
        emit('¶ ' + ++i, text, heading ? text : undefined)
        text = ''
        heading = false
      }
    })
    parser.write(xml('word/document.xml')).close()
    return
  }
  if (format === 'epub') {
    const { convert } = await import('html-to-text')
    let manifest = ''
    const items = new Map<string, string>(),
      order: string[] = []
    const container = new SaxesParser()
    container.on('opentag', (tag) => {
      if (tag.name.split(':').at(-1) === 'rootfile') manifest ||= tag.attributes['full-path']
    })
    container.write(xml('META-INF/container.xml')).close()
    const book = new SaxesParser()
    book.on('opentag', (tag) => {
      const name = tag.name.split(':').at(-1)
      if (name === 'item') items.set(tag.attributes.id, tag.attributes.href)
      if (name === 'itemref') order.push(tag.attributes.idref)
    })
    book.write(xml(manifest)).close()
    for (const [i, id] of order.entries()) {
      const href = items.get(id)
      if (!href) throw new Error('Broken spine')
      const path = posix.join(posix.dirname(manifest), decodeURIComponent(href.split('#')[0]))
      if (/\.(svg|png|jpe?g|gif|webp)$/i.test(path)) continue
      const html = xml(path)
      const body = convert(html, {
        wordwrap: false,
        limits: { maxInputLength: Infinity },
        selectors: [
          ...['script', 'style', 'img', 'head', 'nav'].map((selector) => ({ selector, format: 'skip' })),
          { selector: 'a', options: { ignoreHref: true } },
          ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
            selector,
            options: { uppercase: false },
          })),
        ],
      })
      const title = html.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1]
      emit('EPUB §' + (i + 1), body, title ? convert(title, { wordwrap: false }) : '§' + (i + 1))
    }
    return
  }
  const { default: read } = await import('read-excel-file/node')
  for (const { sheet, data } of await read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) {
    data.forEach((row, i) =>
      emit(
        sheet + ' #' + (i + 1),
        row.map((cell) => (cell instanceof Date ? cell.toISOString() : String(cell ?? ''))).join(' | '),
      ),
    )
  }
}

if (parentPort) {
  const { format, bytes } = workerData
  if (format === true) await pdf(bytes)
  else await archive(bytes, format)
  if (!count) throw new Error('Document has no readable text')
  parentPort.postMessage(null)
}
