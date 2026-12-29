import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Never print matching text. Keep personal project and customer names out of the rule set itself.
const rules = [
  ['credential', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[\w]{30,}|npm_[A-Za-z0-9]{30,}|sk-[\w-]{20,}|AKIA[A-Z0-9]{16})\b/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['embedded authentication', /https?:\/\/[^/\s@:]+:[^/\s@]+@|(?:_authToken|api[_-]?key|password|access[_-]?token)["']?\s*[:=]\s*["']?[\w+./=-]{12,}|\bBearer\s+[\w+./=-]{20,}/i],
  ['personal directory', /(?:\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]+|\/(?:Users|home)\/)(?!(?:demo|private|other|example|user|runner)\/)[\w.\p{L}-]+/iu],
  ['private network', /\b(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ['contact', /\b1[3-9]\d{9}\b|[\w.+-]{1,64}@(?!(?:[\w.-]*\.)?example\.(?:org|com|net|test)\b|[\w.-]*\.test\b|users\.noreply\.github\.com\b)[\w.-]+\.(?:com|net|org|cn|io|me|dev)\b/i],
]
export function detect(text, terms = []) {
  for (const [label, pattern] of rules) if (pattern.test(text)) return label
  if (terms.length) {
    const lower = text.toLowerCase()
    if (terms.some(term => lower.includes(term))) return 'local private term'
  }
}
const run = (cmd, args, input) => execFileSync(cmd, args, { input, maxBuffer: 128 * 1024 * 1024, windowsHide: true })
const git = (...args) => run('git', args).toString().trimEnd()
const list = str => str.split('\0').filter(Boolean)
const privatePath = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.dsh[^/]*|role\.md|memories|snapshots|sessions?|\.git|id_rsa|credentials\.json)(?:\/|$)|\.(?:key|pem|pfx|sqlite|db|log|tgz|zip)$/i
const allowed = /^package\/(?:(?:dist\/[\w./-]+\.(?:js|ts)|locales\/[\w-]+\.json)|README(?:\.zh-CN)?\.md|LICENSE|CHANGELOG\.md|icon\.svg|package\.json|cordis\.patch\.yml)$/

function main() {
  const { values } = parseArgs({ options: {
    staged: { type: 'boolean' }, archive: { type: 'string' }, notes: { type: 'string' },
  } })
  const local = git('rev-parse', '--git-path', 'role-team-private-terms')
  const terms = existsSync(local) ? readFileSync(local, 'utf8').split(/\r?\n/).map(s => s.trim().toLowerCase()).filter(Boolean) : []
  let count = 0, failures = 0
  function reject(label, file) {
    failures++
    console.error('Release blocked: ' + label + ' in ' + (detect(file, terms) ? '[redacted path]' : file))
  }
  function inspect(file, bytes) {
    count++
    const template = /^examples\/starter-roles\/[\w-]+\/(?:role|memories\/[\w-]+)\.md$/.test(file)
    if ((!template && privatePath.test(file)) || detect(file, terms)) return reject('private filename', file)
    if (file === 'icon.png' || file.startsWith('docs/') && file.endsWith('.png')) return // Visual review required for images.
    if (bytes.includes(0)) return reject('unreviewed binary', file)
    const text = bytes.toString('utf8')
    const result = detect(text, terms)
    if (result) reject(result, file)
  }
  if (values.staged) {
    // Read the index blobs even if the working copy was cleaned after staging.
    const rows = list(git('ls-files', '--stage', '-z')).map(s => s.split('\t'))
    const data = run('git', ['cat-file', '--batch'], rows.map(([meta]) => meta.split(' ')[1] + '\n').join(''))
    let offset = 0
    for (const [meta, file] of rows) {
      if (!meta.startsWith('100')) reject('unexpected Git mode', file)
      const end = data.indexOf(10, offset)
      const length = Number(data.subarray(offset, end).toString().split(' ')[2])
      if (!Number.isSafeInteger(length)) throw Error('Could not read staged blob')
      inspect(file, data.subarray(end + 1, end + 1 + length))
      offset = end + length + 2
    }
  } else {
    const files = list(git('ls-files', '-z', '--cached', '--others', '--exclude-standard'))
    if (existsSync('dist')) files.push(...readdirSync('dist', { recursive: true }).map(f => 'dist/' + f.replaceAll('\\', '/')))
    for (const file of files) {
      if (!existsSync(file) || values.archive && resolve(file) === resolve(values.archive)) continue
      const stat = lstatSync(file)
      if (stat.isSymbolicLink()) reject('symbolic link', file)
      else if (stat.isFile()) inspect(file, readFileSync(file))
    }
  }
  if (values.notes) inspect('release-notes', readFileSync(values.notes))
  if (values.archive) {
    const archive = resolve(values.archive)
    const names = run('tar', ['-tzf', archive]).toString().trimEnd().split(/\r?\n/)
    if (!names.includes('package/package.json') || new Set(names).size !== names.length ||
      names.some(n => !allowed.test(n) || n.includes('..') || privatePath.test(n) || detect(n, terms)))
      throw Error('Unexpected or private file in release archive')
    // Stream the actual packed content without extracting anything to the working tree.
    const listing = run('tar', ['-tvzf', archive]).toString().trimEnd().split(/\r?\n/)
    if (listing.some(row => !row.startsWith('-'))) throw Error('Unexpected file type in release archive')
    inspect('package-content', run('tar', ['-xOzf', archive]))
  }
  if (failures) process.exitCode = 1
  else console.log('Privacy check passed for ' + count + ' entries. Review images and examples manually.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
