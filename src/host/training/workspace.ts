import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { basename, dirname, join, relative } from 'node:path'
import type { IndexRecord } from '../../shared/index.js'
import { isHumanInputSource } from '../../shared/message-taxonomy.js'
import { trainingWorkspacePath } from '../isolation/index.js'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'team-training-workspace': { kind: 'team-training-workspace'; form: 'notice'; summary: string }
  }
}

const documents = /\.(md|markdown|txt|rst|csv|tsv|pdf|docx?|xlsx?|pptx?|odt|ods|rtf|html?)$/i
const plainText = /\.(md|markdown|txt|rst|csv|tsv)$/i
const excluded = /^(?:[.~]|node_modules$|vendor$|dist$|build$)|password|credential|secret|private[-_ ]?key|密码|密钥/i

// Bound each turn's search. Keep document data out of the system prompt and role memory.
async function references(fs: FileSystem, cwd: string, question: string, signal: AbortSignal) {
  const root = await fs.resolve(cwd, { signal })
  const folders = [{ path: '', target: root, depth: 0 }]
  const files: { path: string; target: FsTarget; score: number }[] = []
  const terms = new Set(question.toLowerCase().match(/[a-z0-9][a-z0-9_-]+|[\p{Script=Han}]{2,}/gu))
  for (const term of [...terms]) {
    if (/^\p{Script=Han}/u.test(term)) {
      for (let i = 0; i + 1 < term.length && terms.size < 48; i++) terms.add(term.slice(i, i + 2))
    }
  }
  const keywords = [...terms].slice(0, 48)
  const score = (text: string) => {
    const lower = text.toLowerCase()
    let hits = 0
    for (const term of keywords) if (lower.includes(term)) hits++
    return hits
  }
  for (const folder of folders) {
    if (files.length >= 160) break
    const entries = await fs.listDir(folder.target, signal).catch(error => {
      if (!folder.depth || signal.aborted) throw error
      return []
    })
    for (const entry of entries) {
      if (files.length >= 160) break
      if (excluded.test(entry.name) || !fs.contains(root, entry.target)) continue
      const path = join(folder.path, entry.name)
      if (relative(join(cwd, path), fs.processPath(entry.target))) continue
      if (entry.type === 'directory' && folder.depth < 3 && folders.length < 16) {
        folders.push({ path, target: entry.target, depth: folder.depth + 1 })
      } else if (entry.type === 'file' && documents.test(entry.name)) {
        files.push({ path, target: entry.target, score: score(path) })
      }
    }
  }
  files.sort((a, b) => b.score - a.score)
  const excerpts: { path: string; text: string; score: number }[] = []
  for (const file of files.filter(f => plainText.test(f.path)).slice(0, 8)) {
    signal.throwIfAborted()
    try {
      const bytes = await fs.readByteRange(file.target, { offset: 0, length: 16384 }, signal)
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true })
      if (!text.trim() || text.includes('\0')) continue
      const lines = text.split(/\r?\n/)
      let best = 0
      let relevance = 0
      for (const [i, line] of lines.entries()) {
        const hits = score(line)
        if (hits > relevance) {
          best = i
          relevance = hits
        }
      }
      if (file.score || relevance || /学习|了解|资料|阅读|目录|手册|study|learn|review|overview|summari[sz]e/i.test(question)) {
        excerpts.push({ path: file.path, text: lines.slice(best).join('\n').slice(0, 850), score: file.score + relevance })
      }
    } catch {
      signal.throwIfAborted()
      // Unavailable cloud placeholders and non-UTF-8 files remain discoverable by name.
    }
  }
  return {
    cwd,
    folders: folders.slice(1).map(f => f.path),
    documents: files.slice(0, 24).map(f => f.path),
    excerpts: excerpts.sort((a, b) => b.score - a.score).slice(0, 3).map(({ path, text }) => ({ path, text })),
  }
}

export function installTrainingWorkspace(
  scope: Context, agent: Agent, row: IndexRecord<'training_sessions'>, roles: string,
  selected: () => string | undefined,
  indexed: () => boolean = () => false,
) {
  if (row.explicitWorkspace) return
  const en = row.locale === 'en'
  scope.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || payload.agent !== agent || payload.step !== 1) return decision
    const user = decision.messages.findLast(m => isHumanInputSource(m.source))
    const configured = selected()
    if (!user || !configured) return decision
    const dirs = scope.get('workingDirectory')
    if (!dirs || dirs.host(agent.session)) return decision
    const current = dirs.get(agent.session)
    const signal = payload.signal
    let text: string
    try {
      const cwd = await trainingWorkspacePath(configured, roles)
      // Pre-upgrade sessions have no override flag. Only migrate the role's own generated sandbox.
      const original = agent.session.header.cwd ?? current
      const sandbox = dirname(original) === join(roles + '.training-sandboxes', row.roleId)
        && basename(original).startsWith('session-')
      if (relative(current, cwd) && !sandbox && row.explicitWorkspace === undefined) {
        text = en ? 'This older chat has a different workspace. Start a new chat to use the configured folder.'
          : '本对话已有其他工作目录，请新建对话以使用指定的培养目录。'
      } else {
        if (relative(current, cwd)) await dirs.set(agent, cwd, signal)
        const question = user.content.map(part => part.type === 'text' ? part.text : '').join(' ').slice(0, 1024)
        const fs = scope.get('fs')
        if (!fs) throw new Error('DSH filesystem unavailable')
        const scanSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)])
        // The persistent index already supplies verified passages and quarantines conflicting ones.
        // Avoid reintroducing a quarantined passage through the old just-in-time excerpt path.
        const data = indexed() ? { cwd, indexed: true } : await references(fs, cwd, question, scanSignal)
        text = (en
          ? 'Current training workspace, partial index and excerpts. File names alone are not evidence. Check the original documents and report unreadable files.'
          : '当前培养工作目录、部分文件索引及摘录。请核对相关原文，不能仅凭文件名推断内容。说明无法读取的文件，不得声称已读完整个目录。')
          + '\n' + JSON.stringify(data)
      }
    } catch (error) {
      signal.throwIfAborted()
      text = (en ? 'Could not access the training workspace. Tell the user before using another source. '
        : '无法访问指定的培养工作目录，请告知用户原因，不要将其他来源当作本地资料。') + String(error)
    }
    const notice = createUserMessage({
      source: { kind: 'team-training-workspace', form: 'notice', summary: en ? 'Training workspace' : '培养工作目录' },
      content: [{ type: 'text', text }],
    })
    return { ...decision, messages: [notice, ...decision.messages] }
  })
}
