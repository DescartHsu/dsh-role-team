import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'team-training-expired': { kind: 'team-training-expired'; form: 'notice'; summary: string }
  }
}

// DSH persists pre-step notices in the model history. At the next turn, shadow
// only our own lookup results, never the human transcript or intervening tools.
export class RecallNotices {
  private readonly pending = new Set<SessionSeq>()

  observe(e: SessionEvent) {
    if (e.type !== 'user/message' || e.surfaceOp !== 'append') return
    const kind = e.data.source.kind
    if (kind === 'team-training-study' || kind === 'team-training-workspace' || kind === 'team-role-exchange')
      this.pending.add(e.seq)
  }

  expire(session: Session, en: boolean) {
    if (!this.pending.size) return
    const summary = en ? 'Previous lookup expired.' : '上轮检索资料已过期。'
    // Snapshot positions before replacements. Compaction may already have removed some notices.
    const nodes = [...session.surface.nodes]
    for (let i = 0; i < nodes.length; i++) {
      if (!this.pending.has(nodes[i])) continue
      const start = i
      while (i + 1 < nodes.length && this.pending.has(nodes[i + 1])) i++
      session.append('user/message', createUserMessage({
        source: { kind: 'team-training-expired', form: 'notice', summary },
        content: [{ type: 'text', text: summary }],
      }), {
        surfaceOp: { op: 'replace', startSeq: nodes[start], endSeq: nodes[i] },
        sourceEventSeqs: nodes.slice(start, i + 1),
      })
    }
    this.pending.clear()
  }
}
