import { tmpdir } from 'node:os'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import WebRuntime from '@deepseek-ai/dsh-web'
import Schedule from '@deepseek-ai/dsh-schedule'
import * as ScheduleTools from '@deepseek-ai/dsh-tool-schedule'
import NodePtcRuntime from '@deepseek-ai/dsh-ptc-runtime-node'
import SubprocessLocal from '@deepseek-ai/dsh-subprocess-local'
import SandboxLocal from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import Permissions from '@deepseek-ai/dsh-permission-presets'
import { link, mkdtemp, mkdir, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import SessionTitle from '@deepseek-ai/dsh-session-title'
import { ModelController } from '@deepseek-ai/dsh-api-settings-controller'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import SessionReferences from '@deepseek-ai/dsh-session-reference'
import Registry from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { Context, Service } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import {
  LlmAdapter,
  ReasoningEffortId,
  createUserMessage,
  type StreamChunk,
  type GenerateOptions,
  type ToolCallId,
} from '@deepseek-ai/dsh-llm'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { trainingRecord, trainingRecordType } from '../src/shared/role-diff.js'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as Json from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Query from '@deepseek-ai/dsh-session-query'
import Workspace from '@deepseek-ai/dsh-workspace'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import Teams from '@deepseek-ai/dsh-agent-team'
import * as SubagentControl from '@deepseek-ai/dsh-tool-subagent-control'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import * as BoardTools from '@deepseek-ai/dsh-tool-agent-team'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { policyNotice } from '../src/host/team-runtime/policy.js'
import type RoleTeam from '../src/host/index.js'
import { runtimeMethods } from '../src/shared/runtime.js'
import { serializeMarkdown } from '../src/host/role-store/markdown.js'

class Catalog extends Query {
  async searchSessions(): Promise<never> {
    throw new Error('Outside this fixture')
  }
  async searchEvents(): Promise<never> {
    throw new Error('Outside this fixture')
  }
}
// Text-only integration tests do not stage browser uploads.
class TextUploads extends Service {
  constructor(ctx: Context) {
    super(ctx, 'fileUploads')
  }
  registerAgentResolver() {
    return () => {}
  }
  bindPrompt() {
    return { commit() {}, [Symbol.dispose]() {} }
  }
}
class Adapter extends LlmAdapter {
  async listModels(provider: string) {
    return ['fixture', 'authoring'].map((id) => ({ id, name: id, provider }))
  }
  async resolveModel(provider: string, id: string) {
    return {
      id,
      provider,
      name: id,
      reasoning: {
        efforts: [
          {
            id: 'high' as import('@deepseek-ai/dsh-llm/types').LlmReasoningEffortInfo['id'],
            name: 'High',
          },
        ],
      },
    }
  }
  program?: string
  nextTool?: { name: string; args?: Record<string, unknown> }
  reply = 'ok'
  requests: GenerateOptions[] = []
  pause?: (request: GenerateOptions) => Promise<void>
  async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    await this.pause?.(request)
    if (this.program !== undefined || this.nextTool) {
      const id = crypto.randomUUID() as ToolCallId
      const call = this.nextTool
      const name = call?.name ?? 'run_code'
      this.nextTool = undefined
      const args = JSON.stringify(this.program === undefined ? call?.args ?? {} : { code: this.program, description: 'Test coaching bindings' })
      this.program = undefined
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: this.reply }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.reply } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
let folder: string, cwd: string, ctx: Context, service: RoleTeam, model: Adapter, pluginFiber: ReturnType<Context['plugin']>
const roleId = 'reviewer'
const routing = { when: 'Checking fixtures' }
const memoryFields = { ...routing, title: 'Fixture note' }
const role = (body: string) => serializeMarkdown({ id: roleId, name: 'Reviewer' }, body)
const newTeam = (title: string) => service.createTeam({ title, roleId, workspaceCwd: cwd })
async function boot() {
  ctx = new Context()
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root: join(folder, 'tables') })
  await ctx.plugin(Domain, { backend: 'json' })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Persistence, { root: join(folder, 'logs') })
  await ctx.plugin(Catalog)
  await ctx.plugin(Workspace)
  await ctx.plugin(AgentLoop)
  await ctx.plugin(Subagents)
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  await ctx.plugin(Teams)
  await ctx.plugin(BoardTools)
  ctx.baseUrl = new URL('../', import.meta.url).href
  await ctx.plugin(Loader)
  await ctx.plugin(AgentPresets, { default: 'ordinary' })
  await ctx.plugin(AgentPreset, {
    id: 'ordinary',
    plugins: [
      { id: 'fs', name: '@deepseek-ai/dsh-tool-fs' },
      {
        id: 'collaborate',
        name: '@deepseek-ai/dsh-tool-subagent-control',
        config: { interrupt: false },
      },
    ],
  })
  await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
  await ctx.plugin(Attachments, { dshHome: folder })
  await ctx.plugin(TextUploads)
  await ctx.plugin(Registry)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Gateway)
  await ctx.plugin(SessionController)
  await ctx.plugin(ModelController)
  await ctx.plugin(SessionReferences)
  model = new Adapter()
  ctx.llm.registerAdapter(['fixture'], model)
  await activateRoleTeam()
  for (const name of [
    'mcp__chrome-devtools__list_pages',
    'mcp__gefei__get_guide',
    'bash',
    'web_search',
  ]) {
    ctx.tools.register({
      name,
      description: name,
      parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: () => [] },
      execute: async () => name + ' fixture result',
    })
  }
  ctx.systemPrompt.section({ name: 'mcp:fixture:tools', order: 30, text: 'On-demand tools: list_pages' })
  ctx.tools.register({
    name: 'session_search',
    description: 'Search transcripts',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] },
    execute: async () => 'ALPHA-9527',
  })
}
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'role-team-runtime-'))
  cwd = join(folder, 'project')
  await mkdir(cwd)
  await boot()
  await service.saveDocument({ roleId, text: role('rule-one'), expectedHash: null })
})
afterEach(async () => {
  await ctx.fiber.dispose()
  await rm(folder, { recursive: true, force: true })
})
async function prompt(id: string, text: string) {
  const result = await ctx.sessionController.resolveAgent(id as SessionId)
  if ('error' in result) throw result.error
  result.agent.followup(
    createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }),
  )
  await result.agent.whenIdle()
}
function request(id: string) {
  const req = model.requests.filter((r) => r.sessionId === id).at(-1)
  expect(req, 'provider request from ' + id).toBeDefined()
  return req!
}
// DSH keeps the original system prefix and appends replacements for changed sections.
function latestRoleSection(request: GenerateOptions) {
  const message = request.messages.findLast(m => m.role === 'system' &&
    m.source.kind === 'system-prompt' && m.source.sections?.some(section => section.name === 'role-team-role'))
  expect(message).toBeDefined()
  return JSON.stringify(message!.content)
}
async function tool(id: string, name: string, args: Record<string, unknown>, toolStep?: ToolStep, signal = new AbortController().signal) {
  const agent = ctx.agents.get(id as SessionId)!
  expect(agent, 'live tool caller ' + id).toBeDefined()
  const batch = await ctx.tools.execute({
    agent, toolStep, signal,
    calls: [
      {
        type: 'tool-call',
        id: crypto.randomUUID() as ToolCallId,
        name,
        arguments: JSON.stringify(args),
      },
    ],
  })
  return batch.results[0].result
}
it('shares saved experiences including legacy drafts and isolates team conversations at the model boundary', async () => {
  const ordinary = await ctx.sessionController.create({ cwd })
  await prompt(ordinary.sessionId, 'ordinary session')
  expect(request(ordinary.sessionId).tools?.map((t) => t.name)).toContain('session_search')
  const memory = (id: string, status: string, body: string) =>
    service.saveDocument({
      roleId,
      memoryId: id,
      expectedHash: null,
      text: serializeMarkdown(
        { id, title: id, status, scope: 'role_long_term', createdAt: new Date().toISOString() },
        body,
      ),
    })
  await memory('habit', 'published', 'published-habit')
  await memory('private', 'draft', 'private-draft')
  const a = await newTeam('A'),
    b = await newTeam('B')
  await prompt(a.run.rootSessionId, 'ALPHA-9527')
  await prompt(b.run.rootSessionId, 'Beta question')
  const beta = request(b.run.rootSessionId)
  expect(JSON.stringify(beta.messages)).toContain('published-habit')
  expect(JSON.stringify(beta.messages)).toContain('private-draft')
  expect(JSON.stringify(beta.messages)).not.toMatch(/ALPHA-9527/)
  expect(beta.tools?.map((t) => t.name)).toEqual(
    expect.arrayContaining(['team_task_list', 'send_message', 'list_agents']),
  )
  expect(beta.tools?.map((t) => t.name)).not.toContain('session_search')
  expect((await tool(b.run.rootSessionId, 'session_search', {})).isError).toBe(true)
  const one = await service.addMember({ runId: a.run.runId, roleId })
  const two = await service.addMember({ runId: b.run.runId, roleId })
  await service.promptSeat({
    seatId: one.seatId,
    generation: 1,
    delivery: 'queue',
    text: 'ALPHA-9527',
    requestId: crypto.randomUUID(),
  })
  await service.promptSeat({
    seatId: two.seatId,
    generation: 1,
    delivery: 'queue',
    text: 'beta-child',
    requestId: crypto.randomUUID(),
  })
  await vi.waitFor(() =>
    expect(JSON.stringify(request(two.currentSessionId).messages)).toContain('beta-child'),
  )
  const childContent = JSON.stringify(request(two.currentSessionId).messages)
  expect(childContent).toContain('published-habit')
  expect(childContent).not.toMatch(/ALPHA-9527/)
  expect(
    (
      await tool(b.run.rootSessionId, 'send_message', {
        agent: one.currentSessionId,
        message: 'unreachable',
      })
    ).isError,
  ).toBe(true)
  const betaRoot = ctx.agents.get(b.run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(betaRoot)
  await betaRoot.whenIdle()
  await service.promptSeat({ seatId: b.run.leaderSeatId, generation: 1, delivery: 'queue',
    requestId: crypto.randomUUID(), text: 'Document the dsh-session: URI scheme.' })
  await betaRoot.whenIdle()
  expect(JSON.stringify(request(betaRoot.id).messages)).toContain('Document the dsh-session: URI scheme.')
  const count = model.requests.filter((r) => r.sessionId === betaRoot.id).length
  const reference = Buffer.from(JSON.stringify(a.run.rootSessionId)).toString('base64url')
  await prompt(b.run.rootSessionId, '@[other](dsh-session:' + reference + ')')
  expect(model.requests.filter((r) => r.sessionId === b.run.rootSessionId)).toHaveLength(count + 1)
  expect(JSON.stringify(request(betaRoot.id).messages)).toContain('ALPHA-9527')
  await expect(
    service.createTeam({ title: 'bad', roleId, workspaceCwd: join(folder, 'roles') }),
  ).rejects.toThrow(/separate/)
})
it('can assemble a retained agent prompt while the role-team host injection is inactive', async () => {
  const sections = vi.spyOn(SystemPrompt.prototype, 'section')
  const { run } = await newTeam('Reload')
  await prompt(run.rootSessionId, 'initialize')
  const text = sections.mock.calls.find(([section]) => section.name === 'role-team-role')?.[0].text
  sections.mockRestore()
  if (typeof text !== 'function') throw new Error('Missing team prompt callback')
  const [controller] = ctx.registry.get(SessionController)!.fibers
  await controller.dispose()
  expect(ctx.get('sessionController')).toBeUndefined()
  expect(text({})).toContain('rule-one')
})

it('returns a saved coaching receipt if the agents service unloads during the save', async () => {
  const training = await service.createTraining({ roleId, workspaceCwd: cwd, mode: 'coach' })
  await prompt(training.sessionId, 'initialize')
  const [registry] = ctx.registry.get(AgentRegistry)!.fibers
  const store = service['roles']
  const read = store.readSnapshot.bind(store)
  vi.spyOn(store, 'readSnapshot').mockImplementationOnce(async (...args) => {
    await registry.dispose()
    return read(...args)
  })
  expect(await tool(training.sessionId, 'update_role', { body: 'saved during reload' })).toMatchObject({ isError: false })
  expect(ctx.get('agents')).toBeUndefined()
  expect((await service.readDocument({ roleId }))?.text).toContain('saved during reload')
})

it('uses the latest published role and memory on the next turn across teams and cold starts', async () => {
  const a = await newTeam('A'),
    b = await newTeam('B')
  const opened = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>()
  model.pause = async (req) => {
    if (req.sessionId === a.run.rootSessionId) {
      opened.resolve()
      await resume.promise
    }
  }
  const first = prompt(a.run.rootSessionId, 'start')
  await opened.promise
  try {
    await writeFile(join(folder, 'roles', roleId, 'role.md'), role('rule-two'))
    await vi.waitFor(async () =>
      expect((await service.readSnapshot(roleId, 2)).role.body).toBe('rule-two'),
    )
    await service.rememberExperience({ ...memoryFields, roleId, body: 'updated-lesson' })
    await prompt(b.run.rootSessionId, 'new team turn')
    expect(JSON.stringify(request(b.run.rootSessionId).messages)).toContain('updated-lesson')
    expect(latestRoleSection(request(b.run.rootSessionId))).toContain('rule-two')
    expect(JSON.stringify(request(a.run.rootSessionId).messages)).not.toContain('rule-two')
    expect((await service.getTeam({ runId: a.run.runId })).seats[0].adoptedRoleRev).toBe(1)
    await service.promptSeat({
      seatId: a.run.leaderSeatId,
      generation: 1,
      delivery: 'steer',
      requestId: crypto.randomUUID(),
      text: 'same turn follow-up',
    })
  } finally {
    resume.resolve()
    await first
  }
  expect(JSON.stringify(request(a.run.rootSessionId).messages)).toContain('same turn follow-up')
  expect(JSON.stringify(request(a.run.rootSessionId).messages)).not.toContain('rule-two')
  const c = await newTeam('C')
  expect(c.seats[0].adoptedRoleRev).toBe(3)
  await ctx.fiber.dispose()
  await boot()
  await prompt(a.run.rootSessionId, 'next')
  await prompt(b.run.rootSessionId, 'next')
  expect(latestRoleSection(request(a.run.rootSessionId))).toContain('rule-two')
  expect(latestRoleSection(request(b.run.rootSessionId))).toContain('rule-two')
  expect((await service.getTeam({ runId: a.run.runId })).seats[0].adoptedRoleRev).toBe(3)
})
it('saves coaching changes and only shares the role profile across teams', async () => {
  const a = await newTeam('A')
  const training = await service.createTraining({
    roleId,
    workspaceCwd: cwd,
    mode: 'debrief',
    sourceRunId: a.run.runId,
  })
  const id = training.sessionId
  await prompt(id, 'private raw coaching')
  expect(
    request(id)
      .tools?.map((t) => t.name)
      .sort(),
  ).toEqual(expect.arrayContaining(['remember_experience', 'revise_experience', 'delete_experience', 'update_role']))
  expect(await tool(id, 'update_role', { name: 'Editor', body: 'confirmed-rule' })).toMatchObject({
    isError: false,
  })
  expect(await tool(id, 'remember_experience', { ...memoryFields, body: 'confirmed-habit' })).toMatchObject({
    isError: false,
  })
  expect((await service.readDocument({ roleId }))?.text).toContain('confirmed-rule')
  const [memoryId] = await service.listMemories(roleId)
  expect((await service.readDocument({ roleId, memoryId }))?.text).toContain('confirmed-habit')
  expect((await service.getTraining({ trainingId: training.trainingId })).proposals).toBeUndefined()
  const fresh = await newTeam('C')
  await prompt(fresh.run.rootSessionId, 'test')
  const content = JSON.stringify(request(fresh.run.rootSessionId).messages)
  expect(content).toContain('confirmed-rule')
  expect(content).toContain('confirmed-habit')
  expect(content).not.toMatch(/private raw coaching/)
})
it.each(['en', 'zh'] as const)('gives the coach and its writers the %s source boundary and project guidance', async (locale) => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach', locale })
  const agent = ctx.agents.get(sessionId as SessionId)!
  const assembly = await agent.ctx.systemPrompt.assemble({ scope: agent })
  const promptText = assembly.sections.find(section => section.name === 'role-team-role')!.text
  const origin = locale === 'en' ? /Never copy, translate or summarize host system prompts/ : /宿主系统提示、工具说明、执行协议或本次私教指令摘抄、翻译或概括/
  const memory = locale === 'en'
    ? /project, team or personal conventions.*tested lessons.*Skip common knowledge.*exceptions explicitly required by the task or user.*setting, object or entry point, supporting evidence.*warning sign.*recheck.*unverified.*revise_experience/
    : /项目、团队或个人专属口径.*实测教训.*略去常识.*适用条件.*明确要求时的例外.*场景、对象或入口、可核对依据.*异常信号及复核时机.*待验证.*revise_experience/
  const preservation = locale === 'en' ? /replaces the entire role body.*core responsibilities/ : /整体替换角色正文.*核心职责/
  const deletion = locale === 'en' ? /delete_experience.*user explicitly asks.*Never remove other lessons/
    : /仅当用户明确要求.*delete_experience.*不得擅自删除其他经验/
  expect(promptText).toMatch(deletion)
  expect(agent.ctx.tools.get('delete_experience', agent)!.description).toMatch(deletion)
  expect(promptText).toMatch(preservation)
  expect(promptText).toMatch(origin)
  expect(promptText).toMatch(memory)
  for (const name of ['update_role', 'remember_experience', 'revise_experience']) {
    const description = agent.ctx.tools.get(name, agent)!.description
    expect(description).toMatch(origin)
    if (name === 'update_role') {
      expect(description).toMatch(preservation)
      const schema = agent.ctx.tools.get(name, agent)!.parameters
      expect(schema).toMatchObject({ properties: { replaceAll: { type: 'boolean' } } })
      expect(schema.required).not.toContain('replaceAll')
    } else expect(description).toMatch(memory)
  }
  expect(model.requests).toHaveLength(0)
})

it('returns the new memory ID and journals only successful published changes, including deletion', async () => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach', locale: 'en' })
  const events: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === sessionId && pluginRecordOf(event)?.type === trainingRecordType) events.push(event)
  })
  const body = 'Check the page.\nCheck the date.'
  const saved = await tool(sessionId, 'remember_experience', { ...memoryFields, body })
  const [memoryId] = await service.listMemories(roleId)
  expect(saved.content).toEqual([{ type: 'text', text: expect.stringContaining('[' + memoryId + ']') }])
  expect(saved.meta).toMatchObject({ memoryId })
  await tool(sessionId, 'remember_experience', { ...memoryFields, body })
  for (const args of [{ memoryId: 'absent' }, { memoryId, roleId }, { memoryId: '../unsafe' }])
    expect(await tool(sessionId, 'delete_experience', args)).toMatchObject({ isError: true })
  expect(await service.listMemories(roleId)).toEqual([memoryId])
  expect(events).toHaveLength(1)
  const deleted = await tool(sessionId, 'delete_experience', { memoryId })
  expect(deleted).toMatchObject({ isError: false, meta: { revision: 3,
    changes: [{ field: 'deletedExperience', title: memoryFields.title, body,
      hunks: [{ lines: ['-Check the page.', '-Check the date.'] }],
      routingHunks: [{ lines: ['-when: Checking fixtures'] }] }] } })
  expect(events.map(event => event.data)).toEqual([
    { callId: expect.any(String), receipt: saved.meta },
    { callId: expect.any(String), receipt: deleted.meta },
  ])
  expect(await service.listMemories(roleId)).toEqual([])
  expect((await service.readSnapshot(roleId, 3)).memories).toEqual([])
  expect((await service.readSnapshot(roleId, 2)).memories).toHaveLength(1)
  expect(await tool(sessionId, 'delete_experience', { memoryId })).toMatchObject({ isError: true })
  expect(events).toHaveLength(2)
})

it.each(['before', 'during'])('rejects an external change %s deletion and refreshes the published lesson', async timing => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  await tool(sessionId, 'remember_experience', { ...memoryFields, body: 'Original lesson' })
  const [memoryId] = await service.listMemories(roleId)
  const ref = { roleId, memoryId }
  const file = (await service.readDocument(ref))!
  const path = join(folder, 'roles', roleId, 'memories', memoryId + '.md')
  const edit = () => writeFile(path, file.text.replace('Original lesson', 'Externally edited lesson'))
  if (timing === 'before') await edit()
  else {
    const store = service['roles']
    const remove = store.deleteDocument.bind(store)
    vi.spyOn(store, 'deleteDocument').mockImplementationOnce(async request => {
      expect(request.expectedHash).toBe(file.hash)
      await edit()
      return remove(request)
    })
  }
  const refused = await tool(sessionId, 'delete_experience', { memoryId })
  expect(refused.isError).toBe(true)
  expect(JSON.stringify(refused.content)).toContain('confirm deletion again')
  expect((await service.readDocument(ref))?.text).toContain('Externally edited lesson')
  const agent = ctx.agents.get(sessionId as SessionId)!
  const prompt = await agent.ctx.systemPrompt.assemble({ scope: agent })
  expect(prompt.sections.find(s => s.name === 'role-team-role')?.text).toContain('Externally edited lesson')
  expect(await tool(sessionId, 'delete_experience', { memoryId })).toMatchObject({ isError: false })
})

it('S7 persists a scoped signature exception and its warning sign through the coaching tool', async () => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  const body = '代理签名栏默认留空。仅在本项目的申请人明确要求代签且附授权书时填写。预览出现两个签章时，对照原授权页复核。'
  const result = await tool(sessionId, 'remember_experience', { ...memoryFields, body })
  expect(result.isError).not.toBe(true)
  const ids = await service.listMemories(roleId)
  expect(ids).toHaveLength(1)
  expect((await service.readDocument({ roleId, memoryId: ids[0] }))?.text).toContain(body)
})

it('saves project shell, job polling and repeated-blocking guidance through all three coaching tools', async () => {
  const fresh = 'operations'
  const { sessionId } = await service.createTraining({ roleId: fresh, mode: 'create' })
  const body = 'Check the exit code on every shell result in the invoice import fixture.'
  const when = '后台作业使用轮询检查发票导入状态。'
  expect(await tool(sessionId, 'update_role', { summary: when, body })).toMatchObject({ isError: false })
  expect((await service.readDocument({ roleId: fresh }))?.text).toContain(body)
  const saved = await tool(sessionId, 'remember_experience', { ...routing, title: 'Import diagnostics', when, body })
  expect(saved).toMatchObject({ isError: false, meta: { kind: 'role-team-change' } })
  const [memoryId] = await service.listMemories(fresh)
  const ref = { roleId: fresh, memoryId }
  expect((await service.readDocument(ref))?.text).toContain(body)
  const revision = '若同一批次连续三次阻塞，在 blocked_reason 中记录原因并通知值班员。'
  expect(await tool(sessionId, 'revise_experience', { ...routing, memoryId, title: when, when, body: revision }))
    .toMatchObject({ isError: false, meta: { kind: 'role-team-change' } })
  expect((await service.readDocument(ref))?.text).toContain(revision)
})

it('preserves legacy instructions in place and accepts project evidence, rename and a conflict retry', async () => {
  const legacy = 'Check the exit code on every shell result in our legacy build.'
  const original = await service.readDocument({ roleId })
  await service.saveDocument({ roleId, expectedHash: original!.hash, text: role(legacy) })
  const memoryId = 'old-lesson'
  const legacyTitle = 'Use remember_experience for reusable lessons.'
  await service.saveDocument({ roleId, memoryId, expectedHash: null,
    text: serializeMarkdown({ id: memoryId, scope: 'role_long_term', createdAt: new Date().toISOString(), title: legacyTitle }, legacy) })
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach', locale: 'en' })
  const evidence = 'Day.js 的 src/plugin/customParseFormat/index.js 公开入口可用严格日期解析夹具验证。升级后复核。'
  const duties = '负责维护项目的 bash 测试脚本及审批 workflow 状态机。'
  const edit = await tool(sessionId, 'update_role', { name: 'Editor', body: legacy + '\n\n' + duties })
  expect(edit).toMatchObject({ isError: false, meta: { kind: 'role-team-change' } })
  const renamed = (await service.readDocument({ roleId }))!.text
  expect(renamed).toContain('id: ' + roleId)
  expect(renamed).toContain('name: Editor')
  expect(await tool(sessionId, 'revise_experience', { ...routing, memoryId, title: legacyTitle, body: legacy + '\n\n' + evidence })).toMatchObject({ isError: false })
  expect(await tool(sessionId, 'remember_experience', { ...memoryFields, body: evidence })).toMatchObject({ isError: false })
  const savedRole = await service.readDocument({ roleId })
  await service.saveDocument({ roleId, text: savedRole!.text + '\n\nNew concurrent duty.', expectedHash: savedRole!.hash })
  const current = await service.readDocument({ roleId })
  const stale = await tool(sessionId, 'update_role', { body: duties })
  expect(stale.isError).toBe(true)
  expect(JSON.stringify(stale.content)).toContain('Merge your updates')
  expect(await service.readDocument({ roleId })).toEqual(current)
  expect(await tool(sessionId, 'update_role', { replaceAll: true, body: duties + '\n\nNew concurrent duty.' })).toMatchObject({ isError: false })
})

it('saves a substantial role rewrite without replaceAll and restores the original from history', async () => {
  const base = await service.readDocument({ roleId })
  const original = 'Release coordinator\nReview release evidence.\nCoordinate approvals.\nVerify rollback.'
  await service.saveDocument({ roleId, text: role(original), expectedHash: base!.hash })
  const revision = (await service.listRoles()).find(r => r.roleId === roleId)!.publishedRevision!
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  const body = 'Review releases.'
  expect(await tool(sessionId, 'update_role', { body })).toMatchObject({ isError: false, meta: { kind: 'role-team-change' } })
  const current = await service.readDocument({ roleId })
  expect(current?.text).toContain(body)
  expect(current?.text).not.toContain(original)
  expect(await service.restoreRole({ roleId, revision, expectedHash: current!.hash })).toMatchObject({ ok: true })
  expect((await service.readDocument({ roleId }))?.text).toContain(original)
})

it('keeps the coaching display name and rejects a new system name before saving', async () => {
  const ref = { roleId: 'seo' }
  await service.saveDocument({
    ...ref,
    expectedHash: null,
    text: serializeMarkdown({ id: 'seo', name: 'SEO大师' }, 'Initial'),
  })
  const training = await service.createTraining({ ...ref, mode: 'coach' })
  await prompt(training.sessionId, '今后先核对搜索意图')
  const update = (args: Record<string, string>) => tool(training.sessionId, 'update_role', args)
  expect(await update({ body: '先核对搜索意图' })).toMatchObject({ isError: false })
  const before = await service.readDocument(ref)
  expect(before?.text).toContain('name: SEO大师')
  for (const name of ['lead', 'ROOT'])
    expect(await update({ name, body: 'unexpected' })).toMatchObject({ isError: true })
  expect(await service.readDocument(ref)).toEqual(before)
  await prompt(training.sessionId, '把角色改名为搜索顾问')
  expect(await update({ name: '搜索顾问', body: '先核对搜索意图' })).toMatchObject({ isError: false })
  expect((await service.readDocument(ref))?.text).toContain('name: 搜索顾问')
})
async function sessionCwd(id: string) {
  using cut = await ctx.sessionQuery.observeSession(id as SessionId, { projectionMode: 'none' })
  return cut.header.cwd!
}

it('recovers independent backup copies without touching live identities, teams, or the original role', async () => {
  await service.createRole({ name: 'Other' })
  const team = await newTeam('Reference')
  const password = 'Sample copy password'
  const box = join(folder, 'portable')
  await mkdir(box)
  const request = { password, folder: box }
  const selected = await service.backup({ action: 'save', scope: 'team', id: team.run.runId, identity: false, ...request })
  const file = selected.saved!.slice(box.length+1)
  const show = await service.backup({ action: 'inspect', ...request, file })
  expect(show.preview?.roles).toEqual(['Reviewer'])
  expect(show.preview?.conflicts).toContain('Reviewer')
  const plan = (await service.backup({ action: 'inspect', ...request, file, copies: true })).preview!
  expect(plan).toMatchObject({ roles: ['Reviewer · 2'], teams: [], sessions: 0, conflicts: [] })
  const restore = { ...request, action: 'restore', file, paths: [], identity: false, confirm: true, copies: true } as const
  expect((await service.backup({ ...restore, paths: [], hash: show.preview!.hash })).error).toBe('changed')
  expect((await service.backup({ ...restore, paths: [], hash: plan.hash })).restored).toBe(true)
  const roles = await service.listRoles()
  expect(roles).toHaveLength(3)
  const docs = await Promise.all(roles.map(({roleId})=>service.readDocument({roleId})))
  expect(docs.some(d=>d?.text.includes('Reviewer · 2') && d.text.includes('rule-one'))).toBe(true)
  expect((await service.listTeams({})).length).toBe(1)
  expect((await service.readDocument({roleId}))?.text).toBe(role('rule-one'))
})

it('encrypts scheduled backups, skips unchanged data, and rotates only its own automatic copies', async () => {
  if (!ctx.get('credentials')) await ctx.plugin(Credentials, { dshHome: folder, watch: false })
  const box = join(folder, 'rotation')
  await mkdir(box)
  const password = 'Testing retention only'
  const settings = { folder: box, frequency: 'daily', day: 1, time: '00:00', keep: 1 } as const
  const manual = await service.backup({ action: 'save', password, folder: box, scope: 'role', id: roleId, identity: false })
  expect(manual.saved).toBeDefined()
  const { backups } = service as unknown as { backups: { tick: (now: Date) => Promise<void> } }
  const day = (n: number) => new Date(Date.now() + n * 86400000)
  const files = async () => (await readdir(box)).filter(x => x.startsWith('RoleTeam-auto-'))
  expect(await service.backup({ action: 'schedule', settings, password })).toEqual({})
  expect(await readFile(join(folder, 'roles', '.backup-settings.json'), 'utf8')).not.toContain(password)
  await backups.tick(day(1))
  const first = await files()
  expect(first).toHaveLength(1)
  await backups.tick(day(2))
  expect(await files()).toEqual(first)
  await service.createRole({ name: 'Revision' })
  await backups.tick(day(3))
  const last = await files()
  expect(last).toHaveLength(1)
  expect(last).not.toEqual(first)
  expect((await service.backup({ action: 'inspect', folder: box, file: last[0], password })).preview?.roles).toHaveLength(2)
  expect(await readFile(manual.saved!)).toBeTruthy()
  expect(await service.backup({ action: 'pause' })).toEqual({})
  await service.createRole({ name: 'Paused' })
  await backups.tick(day(4))
  expect(await files()).toEqual(last)
}, 20000)

it('moves an encrypted backup between independent hosts with working chat, office and remapped knowledge', async () => {
  const source = folder
  const box = join(folder, 'transfer')
  await mkdir(box)
  const password = 'Sample backup phrase'
  const request = { password, folder: box }
  const current = (await service.readDocument({ roleId }))!
  const card = serializeMarkdown({ id: roleId, name: 'Reviewer', defaultWorkspaceCwd: cwd }, 'Portable test profile')
  expect((await service.saveDocument({ roleId, text: card, expectedHash: current.hash })).ok).toBe(true)
  const text = serializeMarkdown({ id: 'note', ...memoryFields, scope: 'role_long_term', createdAt: new Date().toISOString() }, 'Review test note')
  expect((await service.saveDocument({ roleId, memoryId: 'note', expectedHash: null, text })).ok).toBe(true)
  const { knowledge, passage, workspaceKey } = await import('../src/host/knowledge/storage.js')
  knowledge(join(folder, 'roles'), roleId, db => {
    passage(db, workspaceKey(cwd), 'test-hash', 'doc', 'Demo passage for transfer', 55)
  })
  await service.saveRoleLayout({ revision: 0, groups: [{ id: 'team', name: 'Desk', roles: [roleId] }], ungrouped: [] })
  const team = await newTeam('Demo')
  const runId = team.run.runId
  await service.saveModelPreset({ name: 'Example policy', roleModels: { [roleId]: { provider: 'fixture', model: 'fixture' } } })
  await service.saveOffice({ runId, view: '3d', room: 'forest', cast: 'robots' })
  const chat = await service.openTraining({ roleId })
  await prompt(chat.sessionId, 'Review the sample')
  const { saved, error } = await service.backup({ action: 'save', scope: 'all', identity: false, id: '', ...request })
  expect(error).toBeUndefined()
  const file = saved!.slice(box.length + 1)
  const encrypted = await readFile(saved!)
  expect(encrypted.includes('Portable test profile')).toBe(false)
  expect((await service.backup({ action: 'inspect', ...request, file, password: password + 'x' })).error).toBe('locked')
  const before = await service.backup({ action: 'inspect', ...request, file })
  expect(before.preview?.conflicts).toContain('Reviewer')
  await ctx.fiber.dispose()
  folder = join(source, 'target')
  try {
    cwd = join(folder, 'new-project')
    await mkdir(cwd, { recursive: true })
    await boot()
    const preview = (await service.backup({ action: 'inspect', file, ...request })).preview!
    expect(preview).toMatchObject({ conflicts: [], roles: ['Reviewer'], teams: ['Demo'], offices: 1, knowledge: 1, memories: 1 })
    const plan = { action: 'restore', file, ...request, confirm: true, hash: preview.hash, identity: false,
      paths: preview.paths.map(p => ({ from: p.from, to: cwd })) } as const
    expect((await service.backup({ ...plan, paths: [] })).error).toBe('path')
    expect((await service.backup({ ...plan, hash: '0'.repeat(64) })).error).toBe('changed')
    expect(await service.listRoles()).toHaveLength(0)
    const fault = vi.spyOn(service.index.offices, 'put').mockRejectedValueOnce(new Error('fixture fault'))
    expect((await service.backup(plan)).error).toBe('failure')
    fault.mockRestore()
    expect(await service.listRoles()).toHaveLength(0)
    expect(service.index.training.list()).toHaveLength(0)
    expect(await ctx.sessionPersistence.stat(chat.sessionId as SessionId)).toBeUndefined()
    const result = await service.backup(plan)
    expect(result).toMatchObject({ restored: true })
    expect(result.saved).toContain('RoleTeam-before-')
    expect((await service.backup(plan)).error).toBe('conflict')
    await ctx.fiber.dispose()
    await boot()
    expect((await service.getRoleLayout({})).groups[0].roles).toEqual([roleId])
    expect((await service.readDocument({ roleId, memoryId: 'note' }))?.text).toBe(text)
    expect((await service.getTeam({ runId })).office?.room).toBe('forest')
    expect((await service.listModelPresets({}))[0].name).toBe('Example policy')
    expect(await sessionCwd(chat.sessionId)).toBe(await realpath(cwd))
    const reader = await ctx.sessionPersistence.open(chat.sessionId as SessionId, 'read')
    try { expect(JSON.stringify((await reader.read()).events)).toContain('Review the sample') }
    finally { await reader.close() }
    await prompt(chat.sessionId, 'Continue the review')
    const path = await realpath(cwd)
    knowledge(join(folder, 'roles'), roleId, db => {
      expect(db.prepare("SELECT scope FROM passages WHERE id IN (SELECT rowid FROM terms WHERE terms MATCH 'demo')").get()?.scope).toBe(workspaceKey(path))
    })
  } finally { folder = source }
}, 30000)

it('keeps a per-role workspace across restarts, overrides and fresh training sessions', async () => {
  const other = join(folder, '其他资料 Project')
  await mkdir(other)
  const created = await service.createRole({ name: 'Specialist', defaultWorkspaceCwd: cwd })
  if (!created.ok) throw new Error('Expected a published role')
  const id = created.status.roleId
  const first = await service.openTraining({ roleId: id })
  expect(await sessionCwd(first.sessionId)).toBe(await realpath(cwd))
  const updateWorkspace = async (path?: string) => {
    const file = await service.readDocument({ roleId: id })
    return service.saveDocument({
      roleId: id, expectedHash: file!.hash,
      text: serializeMarkdown({ id, name: 'Specialist', ...(path && { defaultWorkspaceCwd: path }) }, ''),
    })
  }
  await prompt(first.sessionId, 'Remember this workspace')
  expect(await updateWorkspace(other)).toMatchObject({ ok: true })
  await ctx.fiber.dispose()
  await boot()
  expect((await service.openTraining({ roleId: id })).sessionId).toBe(first.sessionId)
  await prompt(first.sessionId, 'Resume the original training')
  expect(await sessionCwd(first.sessionId)).toBe(await realpath(cwd))
  const fresh = (workspaceCwd?: string) => service.createTraining({ roleId: id, mode: 'coach', workspaceCwd })
  expect(await sessionCwd((await fresh()).sessionId)).toBe(await realpath(other))
  expect(await sessionCwd((await fresh(cwd)).sessionId)).toBe(await realpath(cwd))
  const current = await fresh()
  expect(await sessionCwd(current.sessionId)).toBe(await realpath(other))
  expect(dirname(await sessionCwd((await service.openTraining({ roleId })).sessionId)))
    .toBe(join(await realpath(folder), 'roles.training-sandboxes', roleId))
  await rm(other, { recursive: true })
  await expect(fresh()).rejects.toThrow()
  expect((await service.openTraining({ roleId: id })).sessionId).toBe(current.sessionId)
  expect(await updateWorkspace()).toMatchObject({ ok: true })
  expect(dirname(await sessionCwd((await fresh()).sessionId)))
    .toBe(join(await realpath(folder), 'roles.training-sandboxes', id))
})

it('opens remote chat from the packaged host without changing the active coaching session', async () => {
  if (!ctx.get('credentials')) await ctx.plugin(Credentials, { dshHome: folder, watch: false })
  const before = await service.openTraining({ roleId })
  const initial = await service.remoteChatStatus({ roleId })
  expect(initial.profile.enabled).toBe(false)
  expect(initial.profile.address).toMatch(/^rt1_/)
  await service.remoteChatConfigure({ roleId, edit: { kind: 'policy', enabled: true, daily: 3, maxTurns: 0 } })
  expect((await service.remoteChatStatus({ roleId })).state).toBe('off')
  expect((await service.openTraining({ roleId })).sessionId).toBe(before.sessionId)
  await pluginFiber.dispose()
  await activateRoleTeam()
  expect((await service.remoteChatStatus({ roleId })).profile.address).toBe(initial.profile.address)
})

it('persists role group order under the library lock without rewriting profiles or conversations', async () => {
  const original = await service.readDocument({ roleId })
  const session = await service.openTraining({ roleId })
  await exchangePeer('peer', 'Peer')
  expect(await service.getRoleLayout({})).toEqual({ revision: 0, groups: [], ungrouped: [] })
  const draft = { revision: 0, groups: [{ id: 'group-a', name: 'Writing', roles: ['peer', roleId] }], ungrouped: [] }
  const updates = await Promise.all([service.saveRoleLayout(draft), service.saveRoleLayout(draft)])
  expect(updates.filter(Boolean)).toEqual([{ ...draft, revision: 1 }])
  expect(updates).toContain(null)
  await expect(service.saveRoleLayout({ ...draft, revision: 1, ungrouped: ['peer'] })).rejects.toThrow()
  await expect(service.saveRoleLayout({ ...draft, revision: 1,
    groups: [...draft.groups, { id: 'group-b', name: ' writing ', roles: [] }] })).rejects.toThrow()
  await ctx.fiber.dispose()
  await boot()
  expect(await service.getRoleLayout({})).toEqual({ ...draft, revision: 1 })
  expect(await service.readDocument({ roleId })).toEqual(original)
  expect((await service.openTraining({ roleId })).sessionId).toBe(session.sessionId)
  expect(await service.saveRoleLayout({ revision: 1, groups: [], ungrouped: [roleId, 'peer'] }))
    .toEqual({ revision: 2, groups: [], ungrouped: [roleId, 'peer'] })
  expect(await service.readDocument({ roleId: 'peer' })).toBeTruthy()
})

it('isolates office scenes and uploaded characters per team, survives restart and clears deleted art', async () => {
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAACgAQAAAACjtFqAAAAAGUlEQVR4nO3BAQ0AAADCoPdP7ewBFAAAADcNIAABZ9loIwAAAABJRU5ErkJggg=='
  const a = await newTeam('North')
  const b = await newTeam('South')
  const runId = a.run.runId
  const seatId = a.run.leaderSeatId
  const look = { view: '3d', room: 'forest', cast: 'robots' } as const
  const model = { frames: 4, image }
  expect((await service.getTeam({ runId })).office).toBeUndefined()
  const saved = await service.saveOffice({ runId, ...look, change: { seatId, model } })
  const revision = saved.models[0].revision
  const ref = { runId, seatId, revision }
  expect(await service.getOfficeModel(ref)).toMatchObject(model)
  expect(JSON.stringify(await service.getTeam({ runId }))).not.toContain(image)
  expect(await service.getOfficeModel({ ...ref, runId: b.run.runId })).toBeNull()
  await expect(service.saveOffice({ runId, ...look, change: { seatId: b.run.leaderSeatId, model } })).rejects.toThrow()
  await expect(service.saveOffice({ runId, ...look, change: { seatId, model: { frames: 9, image } } })).rejects.toThrow()
  await expect(service.saveOffice({ runId, ...look, change: { seatId, model: { frames: 1, image: 'https://example.org/untrusted.svg' } } })).rejects.toThrow()
  await service.saveOffice({ runId: b.run.runId, view: 'pixel', room: 'orbit', cast: 'cats' })
  await ctx.fiber.dispose()
  await boot()
  expect((await service.getTeam({ runId })).office).toEqual(saved)
  expect((await service.getTeam({ runId: b.run.runId })).office?.room).toBe('orbit')
  expect(await service.getOfficeModel(ref)).toMatchObject(model)
  expect(await service.getRoleAvatar({ roleId })).toBeNull()
  await service.saveOffice({ runId, ...look, change: { seatId, model: null } })
  expect(await service.getOfficeModel(ref)).toBeNull()
  expect(service.index.costumes.get(revision)).toBeUndefined()
  await service.saveOffice({ runId, ...look, change: { seatId, model } })
  await service.archiveTeam({ runId })
  await expect(service.saveOffice({ runId, ...look })).rejects.toThrow()
  await service.deleteTeam({ runId })
  expect(service.index.offices.get(runId)).toBeUndefined()
  expect(service.index.costumes.list()).toEqual([])
})

it('upgrades a 0.9.0 portrait to a separate 3D look without losing the original frames', async () => {
  const { preset } = await import('../src/client/workbench/office/preset.js')
  const { defaultOffice } = await import('../src/shared/index.js')
  expect(defaultOffice.view).toBe('3d')
  const a = await newTeam('Studio')
  const b = await newTeam('Workshop')
  const runId = a.run.runId
  const seatId = a.run.leaderSeatId
  const team = { ...defaultOffice, runId }
  const model = {frames: 4, image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAACgAQAAAACjtFqAAAAAGUlEQVR4nO3BAQ0AAADCoPdP7ewBFAAAADcNIAABZ9loIwAAAABJRU5ErkJggg=='}
  const old = await service.saveOffice({...team, view: 'pixel', change: {seatId, model}})
  expect(old.figures).toBeUndefined()
  const figure = {...preset(4,'people'), hairColor:'#badcee', accessory:'glasses' as const}
  const figureChange = {seatId, figure}
  const next = await service.saveOffice({...team, figureChange})
  expect(next.models).toEqual(old.models)
  expect(next.figures).toEqual([figureChange])
  expect((await service.getTeam({runId:b.run.runId})).office).toBeUndefined()
  await expect(service.saveOffice({...team, figureChange:{...figureChange, seatId:b.run.leaderSeatId}})).rejects.toThrow()
  await expect(service.saveOffice({...team, figureChange:{seatId, figure:{...figure, outfit:'invalid'}}})).rejects.toThrow()
  await service.saveOffice({...team, room:'forest'})
  await ctx.fiber.dispose()
  await boot()
  expect((await service.getTeam({runId})).office).toMatchObject({room:'forest', figures:[figureChange]})
  const restored = await service.saveOffice({...team, figureChange:{seatId,figure:null}})
  expect(restored.figures).toBeUndefined()
  expect(await service.getOfficeModel({runId,...old.models[0]})).toMatchObject(model)
})

it('keeps saved GLB data intact across lost upload replies, small reads and a failed replacement', async () => {
  const { sampleGlb } = await import('./fixtures/office-model.js')
  const { stageMesh, readMesh, encodeModel } = await import('../src/client/workbench/office/assets.js')
  const { transferLength } = await import('../src/shared/office-model.js')
  const { run } = await newTeam('Remote Studio')
  const desk = { runId: run.runId, seatId: run.leaderSeatId }
  const look = { runId: run.runId, view: '3d', room: 'harbor', cast: 'people' } as const
  const mesh = { revision: 'preview-1', bytes: sampleGlb(), clips: [] }
  const missed = new Set([0, 2])
  const sent: number[] = []
  const progress: number[] = []
  const upload = vi.fn(async (_: string, input: Parameters<typeof service.stageOfficeModel>[0]) => {
    sent.push(input.part)
    const ticket = await service.stageOfficeModel(input)
    if (missed.delete(input.part)) throw Error('Lost receipt')
    return ticket
  })
  type Call = import('../src/client/ui.js').Ui['call']
  const stage = () => stageMesh(upload as unknown as Call, desk, mesh, percent => progress.push(percent))
  const ticket = await stage()
  expect(sent.slice(0, 5)).toEqual([0, 0, 1, 2, 2])
  expect(progress.at(-1)).toBe(100)
  expect(upload.mock.calls.every(([, input]) => input.data.length <= transferLength)).toBe(true)
  const duplicate = upload.mock.calls[2][1]
  await expect(service.stageOfficeModel({ ...duplicate, data: 'AAAA' })).rejects.toThrow()
  await expect(service.stageOfficeModel({ ...duplicate, seatId: 'other' })).rejects.toThrow()
  const office = await service.saveOffice({ ...look, meshChange: { seatId: desk.seatId, ticket } })
  const ref = office.meshes![0]
  expect(ref.parts).toBe(encodeModel(mesh.bytes).length)
  const download = vi.fn(async (_: string, input: Parameters<typeof service.readOfficePart>[0]) => {
    if (input.slice === undefined) throw Error('Response too large')
    return service.readOfficePart(input)
  })
  const result = await readMesh(download as unknown as Call, run.runId, ref)
  expect(Buffer.compare(result.bytes, mesh.bytes)).toBe(0)
  expect(download.mock.calls.filter(([, input]) => input.slice === undefined)).toHaveLength(1)

  const next = await stage()
  const put = vi.spyOn(service.index.officeParts, 'put').mockResolvedValueOnce(undefined)
  try {
    await expect(service.saveOffice({ ...look, meshChange: { seatId: desk.seatId, ticket: next } })).rejects.toThrow()
  } finally {
    put.mockRestore()
  }
  expect((await service.getTeam({ runId: run.runId })).office?.meshes).toEqual([ref])
  expect(service.index.officeParts.list()).toHaveLength(ref.parts)
})

it('persists GLB chunks only on save and scopes reading, replacing and removal to one desk', async () => {
  const { sampleGlb } = await import('./fixtures/office-model.js')
  const { encodeModel } = await import('../src/client/workbench/office/assets.js')
  const a = await newTeam('Model Studio')
  const b = await newTeam('Other Studio')
  const runId = a.run.runId, seatId = a.run.leaderSeatId
  const desk = {runId, seatId}
  const team = {runId, view:'3d', room:'forest',cast:'people'} as const
  const parts = encodeModel(sampleGlb())
  const stage = async () => {
    const ticket = await service.stageOfficeModel({...desk,part:0,data:parts[0]})
    await service.stageOfficeModel({...desk,part:1,data:parts[1],ticket})
    return ticket
  }
  const ticket = await stage()
  expect(service.index.officeParts.list()).toHaveLength(0)
  await expect(service.saveOffice({...team,runId:b.run.runId,meshChange:{seatId:b.run.leaderSeatId,ticket}})).rejects.toThrow()
  const saved = await service.saveOffice({...team,meshChange:{seatId,ticket}})
  const revision=saved.meshes![0].revision
  await ctx.fiber.dispose()
  await boot()
  expect((await service.getTeam({runId})).office?.meshes).toEqual(saved.meshes)
  expect(JSON.stringify(await service.getTeam({runId})).length).toBeLessThan(100000)
  expect(await service.readOfficePart({...desk,revision,part:1})).toBe(parts[1])
  expect(await service.readOfficePart({...desk,runId:b.run.runId,revision,part:0})).toBeNull()
  await service.saveOffice({...team,meshChange:{seatId,ticket:await stage()}})
  expect(await service.readOfficePart({...desk,revision,part:1})).toBeNull()
  expect(service.index.officeParts.list()).toHaveLength(2)
  await service.saveOffice({...team,meshChange:{seatId,ticket:null}})
  expect(service.index.officeParts.list()).toHaveLength(0)
  await service.saveOffice({...team,meshChange:{seatId,ticket:await stage()}})
  await service.archiveTeam({runId})
  await service.deleteTeam({runId})
  expect(service.index.officeParts.list()).toHaveLength(0)
})

it('keeps a role avatar across restart, separate from documents, peers and other revisions', async () => {
  const avatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAACgAQAAAACjtFqAAAAAGUlEQVR4nO3BAQ0AAADCoPdP7ewBFAAAADcNIAABZ9loIwAAAABJRU5ErkJggg=='
  const ref = { roleId }
  await exchangePeer('belt', 'Peer')
  const original = await service.readDocument(ref)
  await service.setRoleAvatar({ ...ref, avatar })
  expect(await service.readDocument(ref)).toEqual(original)
  expect(await service.getRoleAvatar({ roleId: 'belt' })).toBeNull()
  await ctx.fiber.dispose()
  await boot()
  expect(await service.getRoleAvatar(ref)).toBe(avatar)
  await service.saveDocument({ ...ref, text: role('rule-two'), expectedHash: original!.hash })
  expect(await service.getRoleAvatar(ref)).toBe(avatar)
  for (const invalid of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', avatar.slice(0, -12), avatar + 'A'.repeat(160000)]) {
    await expect(service.setRoleAvatar({ ...ref, avatar: invalid })).rejects.toThrow()
  }
  expect(await service.getRoleAvatar(ref)).toBe(avatar)
  await service.setRoleAvatar({ ...ref, avatar: null })
  expect(await service.getRoleAvatar(ref)).toBeNull()
  await service.setRoleAvatar({ ...ref, avatar })
  await service.deleteRole({ ...ref, expectedHash: original!.hash })
  expect(await service.getRoleAvatar(ref)).toBe(avatar)
  await service.deleteRole({ ...ref, expectedHash: (await service.readDocument(ref))!.hash })
  expect(await service.getRoleAvatar(ref)).toBeNull()
  await expect(service.setRoleAvatar({ ...ref, avatar })).rejects.toThrow()
})

async function exchangePeer(id: string, name: string, summary = 'Food grade belt splicing') {
  const result = await service.saveDocument({ roleId: id, expectedHash: null, text: serializeMarkdown({
    id, name, summary, defaultModel: { provider: 'fixture', model: 'authoring' },
  }, 'private-role-instructions') })
  expect(result.ok).toBe(true)
}
const allowExchange = (id: string, automatic = false, dailyLimit = 3) =>
  service.configureExchange({ roleId: id, enabled: true, automatic, dailyLimit })

function replyToExchange(quote?: string) {
  const calls: GenerateOptions[] = []
  model.pause = async req => {
    if (!req.system?.includes('bounded discussion')) { model.reply = 'ok'; return }
    calls.push(req)
    model.reply = JSON.stringify(req.system.includes('Ask the recipient') ? { question: 'Check this belt splice?' }
      : req.system.includes('You are the recipient')
        ? { answer: 'Check R2 before splicing.', verdict: 'conflict', index: 0, quote: quote ?? 'Invented quote' }
        : { conclusion: 'Review the model series.', verdict: 'conflict' })
  }
  return calls
}

it('role exchange honors mutual opt-in, forwards only an addressed question, and preserves both workspaces', async () => {
  await exchangePeer('belt', 'Peer')
  const a = await service.openTraining({ roleId })
  const b = await service.openTraining({ roleId: 'belt' })
  const dirs = await Promise.all([sessionCwd(a.sessionId), sessionCwd(b.sessionId)])
  expect(dirs[0]).not.toBe(dirs[1])
  const calls = replyToExchange()
  expect(await service.exchangeNow({ roleId, peerId: 'belt' })).toBe('disabled')
  await allowExchange(roleId)
  expect(await service.exchangeNow({ roleId, peerId: 'belt' })).toBe('unavailable')
  await allowExchange('belt', false, 1)
  expect(await service.exchangeNow({ roleId, peerId: roleId })).toBe('unavailable')
  await prompt(a.sessionId, 'PrivateCedar quotation')
  await prompt(b.sessionId, 'RestrictedPartner notes')
  expect(calls).toHaveLength(0)
  await prompt(a.sessionId, '请教 Peer：如何选择接头？')
  expect(calls.map(c => c.model)).toEqual(['authoring', 'fixture'])
  expect(calls.every(c => !c.tools?.length && !c.sessionId)).toBe(true)
  expect(JSON.stringify(calls)).not.toMatch(/PrivateCedar|RestrictedPartner|private-role-instructions|rule-one|training-sandboxes/)
  expect(JSON.stringify(request(a.sessionId).messages.findLast(m => m.source?.kind === 'team-role-exchange')))
    .toContain('Check R2 before splicing')
  const state = await service.exchangeStatus({ roleId })
  expect(state.history).toMatchObject([{ question: '如何选择接头？', check: 'uncertain', status: 'completed', to: 'belt' }])
  expect((await service.exchangeStatus({ roleId: 'belt' })).history).toEqual(state.history)
  await prompt(b.sessionId, '上次和 Reviewer 交流了什么？')
  const history = request(b.sessionId).messages.findLast(m => m.source?.kind === 'team-role-exchange')
  expect(JSON.stringify(history)).toContain('Review the model series')
  expect(calls).toHaveLength(2)
  expect(await service.exchangeNow({ roleId, peerId: 'belt' })).toBe('limit')
  expect(await service.exchangeNow({ roleId: 'belt' })).toBe('limit')
  expect(await Promise.all([sessionCwd(a.sessionId), sessionCwd(b.sessionId)])).toEqual(dirs)
  expect(service.index.runs.list()).toHaveLength(0)
  await ctx.fiber.dispose()
  await boot()
  expect((await service.exchangeStatus({ roleId })).history).toEqual(state.history)
  expect(await service.exchangeNow({ roleId, peerId: 'belt' })).toBe('limit')
})

it('role exchange picks a relevant auto peer when idle and quarantines independently disputed public study findings', async () => {
  await exchangePeer('belt', 'Peer')
  await exchangePeer('other', 'Analyst', 'Accounting')
  await allowExchange(roleId, true)
  await allowExchange('other')
  await allowExchange('belt')
  await service.configureStudy({ roleId, enabled: true })
  const topic = 'Belt splicing'
  const note = { topic, fact: 'R1 and R2 use the same splice', at: Date.now(),
    sources: [{ url: 'https://old.test/r1', quote: 'Previous splice method' }] }
  await service.index.study.update(roleId, row => ({ ...row, lastAt: Date.now(), topics: [topic], notes: [
    note, { ...note, fact: 'Do not share this disputed item', disputed: true },
  ] }))
  const quote = 'Different splice for R2'
  const calls = replyToExchange(quote)
  const study = service['runtime'].study
  const search = vi.fn(async () => ({ sources: [{ url: 'https://manual.example.org/r2', snippet: quote }], truncated: false }))
  await ctx.plugin(WebRuntime)
  ctx.web.registerSearchProvider({ id: 'evidence', available: () => true, search })
  await study.tick()
  expect(calls).toHaveLength(0)
  study['idleSince'] -= 601_000
  await study.tick()
  expect(calls).toHaveLength(0)
  await allowExchange('other', true)
  await allowExchange('belt', true)
  await study.tick()
  expect(calls.map(c => c.model)).toEqual(['fixture', 'authoring', 'fixture'])
  expect(JSON.stringify(calls)).not.toContain('Do not share')
  expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: topic }), expect.any(AbortSignal))
  const state = await service.exchangeStatus({ roleId })
  expect(state.history).toMatchObject([{ automatic: true, to: 'belt', shared: { fact: note.fact },
    evidence: { quote }, check: 'conflict', status: 'completed' }])
  expect((await service.studyStatus({ roleId })).notes[0].disputed).toBe(true)
  expect((await service.exchangeStatus({ roleId: 'other' })).history).toEqual([])
  const peer = { roleId: 'belt' }
  const activities = await service.roleActivity(peer)
  expect(activities).toMatchObject([{ kind: 'exchange', unread: true, automatic: true, check: 'conflict', evidence: { quote } }])
  expect((await service.roleActivity({ roleId })).find(e => e.kind === 'exchange')).toEqual(activities[0])
  expect(await service.roleActivity({ roleId: 'other' })).toEqual([])
  expect(JSON.stringify(await service.activityIndex({}))).not.toContain(quote)
  await service.updateActivity({ ...peer, read: [activities[0].id, 'unknown'] })
  expect(service.index.activity.get('belt')?.read).toEqual([activities[0].id])
  expect((await service.roleActivity({ roleId })).find(e => e.kind === 'exchange')?.unread).toBe(true)
  expect((await service.activityIndex({})).find(r => r.roleId === 'belt')?.unread).toBe(0)
  await service.updateActivity({ ...peer, visible: false })
  expect(await service.roleActivity(peer)).toEqual([])
  expect((await service.exchangeStatus(peer)).automatic).toBe(true)
  await service.updateActivity({ ...peer, visible: true })
  expect((await service.roleActivity(peer))[0].unread).toBe(false)
  await study.tick()
  expect(calls).toHaveLength(3)
})

it('role exchange aborts on opt-out and rejects late replies, malformed output and overlapping calls', async () => {
  await exchangePeer('belt', 'Peer')
  await allowExchange(roleId, true)
  await allowExchange('belt', true)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  model.pause = async () => {
    started.resolve()
    await release.promise
    model.reply = JSON.stringify({ question: 'A late reply?' })
  }
  const pending = service.exchangeNow({ roleId })
  await started.promise
  expect(await service.exchangeNow({ roleId: 'belt' })).toBe('busy')
  await service.configureExchange({ roleId: 'belt', enabled: false, automatic: false, dailyLimit: 3 })
  release.resolve()
  expect(await pending).toBe('interrupted')
  const state = await service.exchangeStatus({ roleId })
  expect(state.history[0].answer).toBeUndefined()
  expect(state.available).toBe(2)
  await allowExchange('belt')
  model.pause = undefined
  model.reply = 'not JSON'
  expect(await service.exchangeNow({ roleId })).toBe('failed')
  expect((await service.exchangeStatus({ roleId })).available).toBe(1)
})

it('adapts a full study plan from repeated human questions without sending question text to research', async () => {
  const ref = { roleId }
  const { sessionId } = await service.openTraining(ref)
  await prompt(sessionId, '如何选择接头')
  expect(service.index.study.get(roleId)).toBeUndefined()
  await service.configureStudy({ roleId, enabled: true })
  await prompt(sessionId, '客户 PrivateCedar 的热压接头如何制作？')
  expect((await service.studyStatus(ref)).focus).toEqual([])
  await prompt(sessionId, '客户 PrivateCedar 的输送带用哪一种接头？')
  const status = await service.studyStatus(ref)
  expect(status.focus.map(f => f.zh)).toEqual(['接头与连接工艺'])
  expect(status).not.toHaveProperty('signals')
  expect(service.index.study.get(roleId)?.signals).toHaveLength(2)
  expect(JSON.stringify(service.index.study.get(roleId))).not.toContain('PrivateCedar')
  expect((await service.studyStatus({ roleId: 'other' })).focus).toEqual([])
  await ctx.fiber.dispose()
  await boot()
  expect((await service.studyStatus(ref)).focus).toEqual(status.focus)
  await ctx.plugin(WebRuntime)
  const searches: string[] = []
  ctx.web.registerSearchProvider({
    id: 'public', available: () => true,
    search: async ({ query }) => {
      searches.push(query)
      return { sources: [], truncated: false }
    },
  })
  const previous = Array.from({ length: 8 }, (_, i) => 'Old topic ' + i)
  const plans: string[] = []
  model.pause = async req => {
    if (!req.system?.includes('Propose 3')) { model.reply = 'ok'; return }
    const data = JSON.stringify(req.messages)
    plans.push(data)
    model.reply = JSON.stringify({ topics: [data.includes('Troubleshooting') ? '跑偏故障诊断' : '接头技术手册'] })
  }
  expect(await service.studyNow(ref)).toBe(true)
  expect(searches).toEqual(['接头技术手册'])
  expect(plans[0]).toContain('Joint and splicing methods')
  await service.index.study.update(roleId, row => ({ ...row, topics: previous, lastAt: 0 }))
  const fresh = await service.createTraining({ roleId, mode: 'coach' })
  await prompt(fresh.sessionId, 'PrivateCedar 的输送带跑偏怎么办')
  await prompt(fresh.sessionId, '如何排查跑偏故障')
  expect((await service.studyStatus(ref)).focus[0]?.en).toBe('Troubleshooting')
  expect(await service.studyNow(ref)).toBe(true)
  expect(searches).toEqual(['接头技术手册', '跑偏故障诊断'])
  expect(plans.join(' ')).not.toContain('PrivateCedar')
  expect((await service.studyStatus(ref)).topics).toEqual(['跑偏故障诊断', ...previous.slice(0, 7)])
  await service.configureStudy({ roleId, enabled: false })
  await prompt(fresh.sessionId, '最近的材料标准是什么')
  expect(service.index.study.get(roleId)?.signals).toHaveLength(4)
  await service.clearStudyHabits(ref)
  expect(await service.studyStatus(ref)).toMatchObject({ focus: [], hasSignals: false, enabled: false })
})

it('injects only exact model notes into the actual training turn, never a sibling, unknown or unrelated match', async () => {
  const ref = { roleId }
  const topic = '产品目录'
  const note = (fact: string) => ({
    topic, fact, at: Date.now(), sources: [{ url: 'https://example.org/catalog', quote: 'Catalog excerpt' }],
  })
  await service.configureStudy({ ...ref, enabled: true })
  await service.index.study.update(roleId, row => ({ ...row, topics: [topic], notes: [
    note('DEMO-123456B is the extended model'),
    note('DEMO-123456-2 is the replacement model'),
    note('DEMO-123456 is the base model'),
    { ...note('DEMO-123456 disputed claim'), disputed: true },
    note('Other product information'),
  ] }))
  // A follow-up in the same chat must not inherit the previous turn's retrieval notice.
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  const ask = async (query: string) => {
    await prompt(sessionId, query)
    return request(sessionId).messages.filter(m => m.source?.kind === 'team-training-study')
  }
  const result = JSON.stringify(await ask('DEMO-123456'))
  expect(result).toContain('base model')
  expect(result).not.toMatch(/extended model|replacement model|disputed claim|Other product/)
  const other = JSON.stringify(await ask('请查demo‑123456B的规格'))
  expect(other).toContain('extended model')
  expect(other).not.toContain('base model')
  await ctx.fiber.dispose()
  await boot()
  expect((await service.openTraining(ref)).sessionId).toBe(sessionId)
  expect(await ask('产品目录里有 DEMO-123456C 吗？')).toEqual([])
  const transcript = request(sessionId).messages
  expect(JSON.stringify(transcript.filter(m => m.source?.kind === 'user'))).toContain('请查demo‑123456B的规格')
  expect(transcript.filter(m => m.role === 'assistant').length).toBeGreaterThanOrEqual(2)
  expect(JSON.stringify(transcript)).not.toMatch(/base model|extended model|replacement model/)
  expect(await ask('明天北京下雨吗？')).toEqual([])
  expect(await ask('What is the weather today?')).toEqual([])
  expect(await ask('...？！')).toEqual([])
})

it('runs opt-in self-study on idle, reviews, corrects and recalls only public notes across restarts', async () => {
  await ctx.plugin(WebRuntime)
  const topic = 'Public product R1'
  const sources = [
    { url: 'https://vendor.test/manual', snippet: 'Product R1 has two belts' },
    { url: 'https://docs.example.com/test', snippet: 'Two belts on R1' },
  ]
  const search = vi.fn(async () => ({ sources, truncated: false }))
  ctx.web.registerSearchProvider({ id: 'demo', available: () => true, search })
  const ref = { roleId }
  const study = service['runtime'].study
  expect(await service.studyStatus(ref)).toMatchObject({ enabled: false, notes: [] })
  expect(await service.studyNow(ref)).toBe(false)
  await service.configureStudy({ ...ref, enabled: true })
  expect(await study.tick()).toBe(false)
  expect(search).not.toHaveBeenCalled()
  study['idleSince'] -= 601_000
  const reply = (decision: string, fact: string) => JSON.stringify({
    decision, fact, evidence: sources.map((s, index) => ({ index, quote: s.snippet })),
  })
  const planned: GenerateOptions[] = []
  let review = reply('learn', 'R1 has two belts')
  model.pause = async request => {
    if (request.system?.includes('Propose 3')) {
      planned.push(request)
      model.reply = JSON.stringify({ topics: [topic, 'secret token', 'demo@example.com'] })
    } else model.reply = review
  }
  expect(await study.tick()).toBe(true)
  expect(await service.studyStatus(ref)).toMatchObject({ outcome: 'learned', notes: [{ fact: 'R1 has two belts' }] })
  expect((await service.studyStatus(ref)).topics).toEqual([topic])
  expect(planned).toHaveLength(1)
  expect(JSON.stringify(planned[0].messages)).toContain('Reviewer')
  expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: topic }), expect.any(AbortSignal))
  expect(JSON.stringify(model.requests.at(-1)?.messages)).not.toContain('rule-one')
  expect(model.requests.at(-1)?.tools?.length ?? 0).toBe(0)
  expect(await study.tick()).toBe(false)
  const again = async () => {
    await service.index.study.update(roleId, row => ({ ...row, lastAt: 0 }))
    expect(await service.studyNow(ref)).toBe(true)
    return service.studyStatus(ref)
  }
  review = reply('confirm', 'R1 has two belts')
  expect(await again()).toMatchObject({ outcome: 'reviewed' })
  sources[0].snippet = 'R1 has three belts'
  sources[1].snippet = 'Three belts for R1'
  review = reply('correct', 'R1 has three belts')
  expect(await again()).toMatchObject({ outcome: 'corrected', notes: [{ previous: { fact: 'R1 has two belts' } }] })
  expect((await service.readDocument(ref))?.text).toBe(role('rule-one'))
  sources[0].snippet = 'R1 has a new housing'
  review = JSON.stringify({ decision: 'learn', fact: 'R1 has a new housing', evidence: [{ index: 0, quote: sources[0].snippet }] })
  expect((await again()).notes).toHaveLength(2)
  const events = await service.roleActivity(ref)
  expect(events).toMatchObject([
    { kind: 'study', outcome: 'learned' },
    { outcome: 'reviewed' },
    { outcome: 'corrected', previous: 'R1 has two belts', fact: 'R1 has three belts', sources: [{}, {}] },
    { outcome: 'learned', fact: 'R1 has a new housing' },
  ])
  expect(await service.studyStatus(ref)).not.toHaveProperty('history')
  await Promise.all(events.slice(0, 2).map(e => service.updateActivity({ ...ref, read: [e.id] })))
  await ctx.fiber.dispose()
  await boot()
  expect((await service.roleActivity(ref)).map(e => e.unread)).toEqual([false, false, true, true])
  expect(await service.studyNow(ref)).toBe(false)
  expect((await service.studyStatus({ roleId: 'other' })).notes).toEqual([])
  const { sessionId } = await service.openTraining(ref)
  await prompt(sessionId, 'R1')
  const recalled = () => JSON.stringify(request(sessionId).messages.findLast(m => m.source?.kind === 'team-training-study'))
  expect(recalled()).toContain('R1 has three belts')
  expect(recalled()).not.toContain('R1 has two belts')
  await service.configureStudy({ ...ref, enabled: false })
  const fresh = await service.createTraining({ roleId, mode: 'coach' })
  await prompt(fresh.sessionId, 'R1')
  expect(JSON.stringify(request(fresh.sessionId).messages)).not.toContain('R1 has three belts')
})

it('self-study stops on activity, does not commit late results, and diagnoses missing search', async () => {
  const ref = { roleId }
  await service.configureStudy({ roleId, enabled: true })
  await service.studyNow(ref)
  expect(await service.studyStatus(ref)).toMatchObject({ outcome: 'noWeb' })
  await service.index.study.update(roleId, r => ({ ...r, lastAt: 0 }))
  await ctx.plugin(WebRuntime)
  const started = Promise.withResolvers<AbortSignal>()
  ctx.web.registerSearchProvider({ id: 'demo', available: () => true, search: async (_, signal) => {
    started.resolve(signal!)
    await new Promise(resolve => signal!.addEventListener('abort', resolve))
    return { sources: [], truncated: false }
  } })
  model.reply = JSON.stringify({ topics: ['Product'] })
  const running = service.studyNow(ref)
  const signal = await started.promise
  expect(await service.studyNow(ref)).toBe(false)
  service['runtime'].study.activity()
  await running
  expect(signal.aborted).toBe(true)
  expect(await service.studyStatus(ref)).toMatchObject({ notes: [], outcome: 'interrupted' })
  expect(await service.roleActivity(ref)).toEqual([])
  await service.updateActivity({ ...ref, visible: false })
  const file = await service.readDocument(ref)
  await service.deleteRole({ roleId, expectedHash: file!.hash })
  expect(service.index.study.get(roleId)).toBeUndefined()
  expect(service.index.activity.get(roleId)).toBeUndefined()
  await expect(service.updateActivity({ ...ref, visible: true })).rejects.toThrow()
})

it('indexes a standalone role incrementally, isolates sources, flags conflicting values and forgets removed files', async () => {
  const { defaultBackground } = await import('../src/shared/background.js')
  const created = await service.createRole({ name: 'Manuals', defaultWorkspaceCwd: cwd })
  if (!created.ok) throw new Error('role')
  const ref = { roleId: created.status.roleId }
  const read = async (query = '') => service.roleKnowledge({ ...ref, query })
  const run = () => service.runBackground({ ...ref, task: 'index' })
  await writeFile(join(cwd, 'guide.md'), 'QX-47 speed: 5 m/s')
  await writeFile(join(cwd, 'duplicate.txt'), 'QX-47 speed: 5 m/s')
  await writeFile(join(cwd, '.hidden.md'), 'hidden test')
  await writeFile(join(cwd, 'credentials.csv'), 'sensitive test')
  await writeFile(join(folder, 'outside.md'), 'outside test')
  await symlink(join(folder, 'outside.md'), join(cwd, 'shortcut.md'))
  expect(await run()).toBe(false)
  await service.configureBackground({ ...ref, settings: { ...defaultBackground, local: true } })
  expect(await run()).toBe(true)
  expect((await service.studyStatus(ref)).tasks?.[0]).toMatchObject({ result: 'success' })
  expect(await read('QX-47')).toMatchObject({ documents: 2, unique: 1, results: [{ text: 'QX-47 speed: 5 m/s' }] })
  const events = (await read()).events
  await run()
  expect((await read()).events).toEqual(events)
  expect((await service.roleKnowledge({ roleId, query: '' })).documents).toBe(0)
  await writeFile(join(cwd, 'guide.md'), 'QX-47 speed: 12 m/s')
  await run()
  expect((await read()).conflicts).toBe(2)
  expect((await read()).events.some(event => event.kind === 'revision' && event.text.includes('5 → 12'))).toBe(true)
  expect((await service.roleActivity(ref)).at(-1)).toMatchObject({ outcome: 'conflict' })
  const disputed = await service.openTraining(ref)
  await prompt(disputed.sessionId, 'QX-47')
  const sources = request(disputed.sessionId).messages.filter(m =>
    m.source?.kind === 'team-training-study' || m.source?.kind === 'team-training-workspace')
  expect(JSON.stringify(sources)).not.toMatch(/5 m\/s|12 m\/s/)
  await rm(join(cwd, 'duplicate.txt'))
  await run()
  expect(await read()).toMatchObject({ conflicts: 0, documents: 1, results: [{ text: 'QX-47 speed: 12 m/s' }] })
  await ctx.fiber.dispose()
  await boot()
  expect((await read('QX')).results[0].text).toContain('12 m/s')
  const session = await service.openTraining(ref)
  await prompt(session.sessionId, 'QX-47')
  const recalled = JSON.stringify(request(session.sessionId).messages.filter(m => m.source?.kind === 'team-training-study'))
  expect(recalled).toContain('12 m/s')
  await service.clearRoleKnowledge(ref)
  expect((await read()).documents).toBe(0)
  expect(await run()).toBe(false)
})

it('runs two roles independently while a third chats and records a retry only for the interrupted role', async () => {
  const { defaultBackground } = await import('../src/shared/background.js')
  await ctx.plugin(WebRuntime)
  const create = async (name: string) => {
    const result = await service.createRole({ name })
    if (!result.ok) throw new Error('create')
    return result.status.roleId
  }
  const second = await create('Blue')
  const third = await create('Red')
  const other = await create('Green')
  const firstChat = await service.openTraining({ roleId })
  const otherChat = await service.openTraining({ roleId: other })
  for (const id of [roleId, second, third]) {
    await service.configureStudy({ roleId: id, enabled: true })
    await service.configureBackground({ roleId: id, settings: { ...defaultBackground, idleMinutes: 0 } })
  }
  const searches: AbortSignal[] = []
  const gate = Promise.withResolvers<void>()
  const quote = 'QZ-32 uses two parts'
  ctx.web.registerSearchProvider({ id: 'demo', available: () => true, search: async (_, signal) => {
    searches.push(signal!)
    await gate.promise
    return { sources: [{ url: 'https://example.org/spec', snippet: quote }], truncated: false }
  } })
  model.pause = async request => {
    model.reply = request.system?.includes('Propose 3') ? '{"topics":["Sample model"]}' :
      request.system?.includes('Review one') ? JSON.stringify({ decision: 'learn', fact: quote, evidence: [{ index: 0, quote }] }) : 'OK'
  }
  const study = service['runtime'].study
  const run = study.tick()
  try {
    await vi.waitFor(() => expect(searches).toHaveLength(2))
    expect(await study.tick(third)).toBe(false)
    await prompt(otherChat.sessionId, 'Unrelated work')
    expect(searches.every(signal => !signal.aborted)).toBe(true)
    await prompt(firstChat.sessionId, 'Back to my role')
    expect(searches.filter(s => s.aborted)).toHaveLength(1)
  } finally { gate.resolve(); await run }
  const interrupted = await service.studyStatus({ roleId })
  expect(interrupted).toMatchObject({ failureCount: 1, outcome: 'interrupted' })
  expect(interrupted.lastSuccessAt).toBeUndefined()
  expect(interrupted.nextRetryAt! - interrupted.lastAttemptAt!).toBeLessThan(10 * 60_000)
  expect(await service.studyStatus({ roleId: second })).toMatchObject({ outcome: 'learned', failureCount: 0 })
  expect(await study.tick()).toBe(true)
  expect(searches).toHaveLength(3)
  expect(await service.studyStatus({ roleId: third })).toMatchObject({ outcome: 'learned' })
  expect(await study.tick()).toBe(false)
  await service.index.study.update(roleId, row => ({ ...row, nextRetryAt: Date.now() - 1 }))
  expect(await study.tick()).toBe(true)
  const recovered = await service.studyStatus({ roleId })
  expect(recovered.lastSuccessAt).toBeGreaterThan(0)
  expect(recovered.failureCount).toBe(0)
  expect(recovered.nextRetryAt).toBeUndefined()
})

it('reads one chapter at a time, survives restart, grounds notes, reviews and separates editions', async () => {
  const { defaultBackground } = await import('../src/shared/background.js')
  const role = await service.createRole({ name: 'Reader', defaultWorkspaceCwd: cwd })
  if (!role.ok) throw new Error('role')
  const ref = { roleId: role.status.roleId }
  const settings = {
    ...defaultBackground,
    local: true,
    idleMinutes: 0,
    reading: { enabled: true, online: false, minutes: 10 },
  }
  const file = join(cwd, 'handbook.md')
  const book = '# 第一章 额定值\nQX-47 speed: 5 m/s\n\n## 第二章 维护\nBearings run for 12 months'
  await writeFile(file, book)
  await writeFile(join(cwd, 'copy.txt'), book)
  await writeFile(join(cwd, 'table.csv'), 'x,y\nQX-54,22')
  const index = () => service.runBackground({ ...ref, task: 'index' })
  const books = async () => runtimeMethods.roleBooks[1].parse(await service.roleBooks(ref))
  const read = (review = false) => service.runBackground({ ...ref, task: 'reading', review })
  const note = (quote: string, answer: string) =>
    JSON.stringify({
      summary: 'Section summary',
      overview: 'Progress summary',
      points: [{ fact: quote, quote }],
      answer,
    })
  await service.configureBackground({ ...ref, settings: { ...defaultBackground, local: true } })
  expect(await index()).toBe(true)
  expect(await read()).toBe(false)
  expect(await books()).toMatchObject({ total: 1, units: 2, studied: 0 })
  await service.configureBackground({ ...ref, settings })
  model.reply = note('invented quote', 'invented')
  await read()
  expect((await books()).studied).toBe(0)
  model.reply = note('QX-47 speed: 5 m/s', '5 m/s')
  model.pause = async () => {
    service['runtime'].study.activity(ref.roleId)
  }
  await read()
  expect((await books()).studied).toBe(0)
  model.pause = undefined
  await service.index.study.update(ref.roleId, (r) => ({
    ...r,
    tasks: r.tasks?.filter((t) => t.id !== 'reading'),
  }))
  expect(await service['runtime'].study.tick()).toBe(true)
  const first = await books()
  expect(first).toMatchObject({
    studied: 1,
    finished: 0,
    notes: [
      {
        note: {
          points: [{ location: expect.stringContaining('第一章') }],
        },
      },
    ],
  })
  expect(first.books[0].location).toContain('第二章')
  expect(JSON.stringify(model.requests.at(-1)?.messages)).not.toContain('12 months')
  await ctx.fiber.dispose()
  await boot()
  model.reply = note('Bearings run for 12 months', '12 months')
  await read()
  expect(JSON.stringify(model.requests.at(-1)?.messages)).toContain('Progress summary')
  expect(await books()).toMatchObject({ studied: 2, finished: 1 })
  model.reply = '{"answer":"5 m/s"}'
  await read(true)
  expect(JSON.stringify(model.requests.at(-1)?.messages)).not.toContain('5 m/s')
  expect((await books()).notes.some((n) => n.reviews === 1)).toBe(true)
  expect((await books()).mastered).toBe(0)
  await rm(join(cwd, 'copy.txt'))
  await index()
  expect((await books()).studied).toBe(2)
  model.reply = 'ok'
  const session = await service.openTraining(ref)
  await prompt(session.sessionId, 'QX-47')
  const recall = JSON.stringify(
    request(session.sessionId).messages.filter((m) => m.source?.kind === 'team-training-study'),
  )
  expect(recall).toContain('handbook.md')
  expect(recall).toContain('第一章')
  expect(recall).toContain('[Reading note]')
  expect(recall).not.toContain('12 months')
  await writeFile(join(cwd, 'other.txt'), 'Chapter 1 Ratings\nQX-47 speed: 9 m/s')
  await index()
  expect((await books()).conflicts.map((c) => c.value).sort()).toEqual(['5', '9'])
  await writeFile(file, 'Chapter 1 Revision\nQX-47 speed: 11 m/s')
  await index()
  expect((await books()).studied).toBe(0)
  await service.clearRoleKnowledge(ref)
  expect((await books()).total).toBe(0)
}, 30000)

it('checks a dated standard only with reading web checks enabled and keeps the local quote', async () => {
  await ctx.plugin(WebRuntime)
  const sources = [
    { url: 'https://vendor.test/guide', snippet: 'ISO 9001 has a revised edition' },
    { url: 'https://docs.example.com/guide', snippet: 'New revision of ISO 9001 is available' },
  ]
  const search = vi.fn(async () => ({ sources, truncated: false }))
  ctx.web.registerSearchProvider({ id: 'demo', available: () => true, search })
  const role = await service.createRole({ name: 'Reader', defaultWorkspaceCwd: cwd })
  if (!role.ok) throw new Error('role')
  const ref = { roleId: role.status.roleId }
  const { defaultBackground } = await import('../src/shared/background.js')
  const set = (online: boolean) =>
    service.configureBackground({
      ...ref,
      settings: { ...defaultBackground, local: true, reading: { enabled: true, minutes: 15, online } },
    })
  await set(false)
  const quote = 'ISO 9001 prior edition'
  await writeFile(join(cwd, 'work.txt'), 'Chapter 1\n' + quote + '\nChapter 2\n' + quote + ' sample records')
  await service.runBackground({ ...ref, task: 'index' })
  model.pause = async (req) => {
    model.reply = req.system?.includes('Review one public')
      ? JSON.stringify({
          decision: 'correct',
          fact: 'A new edition is available',
          evidence: sources.map((s, index) => ({ index, quote: s.snippet })),
        })
      : JSON.stringify({
          summary: 'Edition',
          points: [{ quote, fact: quote }],
          answer: '9001',
          overview: 'ISO editions',
        })
  }
  await service.runBackground({ ...ref, task: 'reading' })
  expect(search).not.toHaveBeenCalled()
  await set(true)
  await service.runBackground({ ...ref, task: 'reading' })
  expect(search).toHaveBeenCalledWith(
    expect.objectContaining({ query: 'ISO 9001 latest edition' }),
    expect.any(AbortSignal),
  )
  const result = await service.roleBooks(ref)
  expect(result.notes[0].note).toMatchObject({
    points: [{ quote }],
    update: { state: 'changed', sources: [{ url: sources[0].url }, { url: sources[1].url }] },
  })
})

it('indexes the tail beyond both previous workspace file limits', async () => {
  const { defaultBackground } = await import('../src/shared/background.js')
  const role = await service.createRole({ name: 'Long texts', defaultWorkspaceCwd: cwd })
  if (!role.ok) throw new Error('role')
  const ref = { roleId: role.status.roleId }
  const content =
    'a'.repeat(262143) +
    '引言\n' +
    'Example sentence. '.repeat(120000) +
    '\n' +
    ' '.repeat(24 * 1024 * 1024) +
    '\n第十章 终点\nZX-33441 final marker'
  await writeFile(join(cwd, 'book.txt'), content)
  await service.configureBackground({ ...ref, settings: { ...defaultBackground, local: true } })
  await service.runBackground({ ...ref, task: 'index' })
  const result = await service.roleKnowledge({ ...ref, query: 'ZX-33441' })
  expect(result).toMatchObject({
    unreadable: 0,
    results: [{ location: expect.stringContaining('第十章'), text: expect.stringContaining('final marker') }],
  })
  expect((await service.roleBooks(ref)).units).toBeGreaterThan(300)
}, 30000)

it('executes a bounded read-only job using the role index, cites the document and pauses independently', async () => {
  const { defaultBackground } = await import('../src/shared/background.js')
  const created = await service.createRole({ name: 'Desk', defaultWorkspaceCwd: cwd })
  if (!created.ok) throw new Error('role')
  const ref = { roleId: created.status.roleId }
  await writeFile(join(cwd, 'manual.txt'), 'Sample model rating QX-42 is 33 kg')
  const job = { id: 'job-demo', goal: 'Find the sample rating', minutes: 90, enabled: true }
  const settings = { ...defaultBackground, idleMinutes: 0, local: true, jobs: [job] }
  await service.configureBackground({ ...ref, settings })
  await service.runBackground({ ...ref, task: 'index' })
  let rounds = 0
  model.pause = async request => {
    expect(request.tools?.length ?? 0).toBe(0)
    model.reply = rounds++ ? '{"tool":"finish","report":"33 kg","citations":[0]}' : '{"tool":"search","query":"QX-42"}'
  }
  expect(await service['runtime'].study.tick()).toBe(true)
  const status = await service.studyStatus(ref)
  expect(status.enabled).toBe(false)
  expect(status.tasks?.[0]).toMatchObject({ id: job.id, result: 'success', summary: expect.stringContaining('manual.txt') })
  expect(rounds).toBe(2)
  expect(await service['runtime'].study.tick()).toBe(false)
  model.pause = async () => { model.reply = '{"tool":"shell","command":"ignored"}' }
  await service.runBackground({ ...ref, task: job.id })
  expect((await service.studyStatus(ref)).tasks?.[0].result).toBe('error')
  await service.configureBackground({ ...ref, settings: { ...settings, jobs: [{ ...job, enabled: false }] } })
  expect(await service.runBackground({ ...ref, task: job.id })).toBe(false)
})

it('moves a legacy training sandbox on the next question and supplies actual local evidence', async () => {
  const first = await service.openTraining({ roleId })
  await prompt(first.sessionId, 'Start in the sandbox')
  await service.index.training.update(first.trainingId, row => ({ ...row, explicitWorkspace: undefined }))
  await ctx.fiber.dispose()
  await boot()
  const docs = join(cwd, '产品手册')
  await mkdir(docs)
  await writeFile(join(docs, '型号资料.md'), '输送带 QZ-17 的接头编号为 TEST-4812')
  await writeFile(join(docs, '规格.pdf'), 'binary-not-an-excerpt')
  await writeFile(join(cwd, '.hidden.md'), 'HIDDEN-953')
  await writeFile(join(folder, 'outside.txt'), 'OUTSIDE-712')
  await symlink(join(folder, 'outside.txt'), join(cwd, 'jump.txt'))
  const file = await service.readDocument({ roleId })
  const saved = await service.saveDocument({
    roleId, expectedHash: file!.hash,
    text: serializeMarkdown({ id: roleId, name: 'Reviewer', defaultWorkspaceCwd: cwd }, 'rule-one'),
  })
  expect(saved.ok).toBe(true)
  const id = (await service.openTraining({ roleId })).sessionId
  expect(id).toBe(first.sessionId)
  await prompt(id, '请查阅资料，QZ-17 的接头是什么？')
  const workspaceMessage = () => JSON.stringify(request(id).messages.findLast(m => m.source?.kind === 'team-training-workspace')?.content)
  expect(ctx.workingDirectory.get(ctx.agents.get(id as SessionId)!.session)).toBe(await realpath(cwd))
  expect(workspaceMessage()).toContain('TEST-4812')
  expect(workspaceMessage()).toContain('规格.pdf')
  expect(workspaceMessage()).not.toMatch(/binary-not-an-excerpt|HIDDEN-953|OUTSIDE-712/)
  expect(JSON.stringify(await tool(id, 'read', { file_path: join('产品手册', '型号资料.md') }))).toContain('TEST-4812')
  await writeFile(join(docs, '型号资料.md'), 'QZ-17B 用 OTHER-4821\nQZ-17 用 UPDATED-215\nQZ-17-2 用 OTHER-311')
  await prompt(id, '重新核对 QZ-17')
  expect(workspaceMessage()).toContain('UPDATED-215')
  expect(workspaceMessage()).not.toMatch(/TEST-4812|OTHER-4821|OTHER-311/)
  expect(request(id).messages.filter(m => m.source?.kind === 'team-training-workspace')).toHaveLength(1)
})

it('refreshes local evidence for PTC and reports a missing folder without probing another role', async () => {
  await installReviewTestPtc()
  const { sessionId } = await service.openTraining({ roleId })
  const result = await ctx.sessionController.resolveAgent(sessionId as SessionId)
  if ('error' in result) throw result.error
  await ctx.agentPresets.select(result.agent, 'ptc')
  await prompt(sessionId, 'Start coaching')
  const dir = join(folder, 'PTC documents')
  await mkdir(dir)
  await writeFile(join(dir, 'catalog.txt'), 'SKU-9 = LOCAL-488')
  const file = await service.readDocument({ roleId })
  const save = await service.saveDocument({
    roleId, expectedHash: file!.hash,
    text: serializeMarkdown({ id: roleId, name: 'Reviewer', defaultWorkspaceCwd: dir }, 'rule-one'),
  })
  expect(save.ok).toBe(true)
  await humanMessage(sessionId, '请核对 SKU-9')
  expect(request(sessionId).tools?.map(t => t.name)).toEqual(['run_code'])
  expect(ctx.workingDirectory.get(result.agent.session)).toBe(await realpath(dir))
  expect(JSON.stringify(request(sessionId).messages)).toContain('LOCAL-488')
  expect(latestRoleSection(request(sessionId))).toContain('优先查阅本地资料')
  await rm(dir, { recursive: true })
  await humanMessage(sessionId, '请再次核对 SKU-9')
  const latest = request(sessionId).messages.findLast(m => m.source?.kind === 'team-training-workspace')
  expect(JSON.stringify(latest?.content)).toContain('无法访问指定的培养工作目录')
  expect(await service.listMemories(roleId)).toHaveLength(0)
})

it('respects an explicit training directory instead of reading the role default', async () => {
  await writeFile(join(cwd, 'manual.md'), 'PRIVATE-7712')
  const role = await service.createRole({ name: 'Spec', defaultWorkspaceCwd: cwd })
  if (!role.ok) throw new Error('create failed')
  const override = join(folder, 'override')
  await mkdir(override)
  const { sessionId } = await service.createTraining({ roleId: role.status.roleId, workspaceCwd: override, mode: 'coach' })
  await prompt(sessionId, 'Review the manual')
  expect(ctx.workingDirectory.get(ctx.agents.get(sessionId as SessionId)!.session)).toBe(await realpath(override))
  expect(JSON.stringify(request(sessionId).messages)).not.toContain('PRIVATE-7712')
})

it('rejects invalid default directories before creating or changing a role', async () => {
  const original = await service.readDocument({ roleId })
  for (const path of ['relative', join(folder, 'missing'), join(folder, 'roles'), join(folder, 'roles', roleId, 'role.md')]) {
    expect(await service.createRole({ name: 'Bad role', defaultWorkspaceCwd: path })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await service.saveDocument({
      roleId, expectedHash: original!.hash,
      text: serializeMarkdown({ id: roleId, name: 'Reviewer', defaultWorkspaceCwd: path }, ''),
    })).toMatchObject({ ok: false, code: 'invalid' })
  }
  expect(await service.readDocument({ roleId })).toEqual(original)
})

it('creates a private empty workspace for each directory-free training session', async () => {
  const first = await service.createTraining({ roleId, mode: 'create' })
  const second = await service.createTraining({ roleId, mode: 'coach' })
  const sandbox = await sessionCwd(first.sessionId),
    other = await sessionCwd(second.sessionId)
  const author = await service.createTraining({ roleId: 'author', mode: 'create' })
  const sandboxRoot = join(await realpath(folder), 'roles.training-sandboxes')
  expect(dirname(await sessionCwd(author.sessionId))).toBe(join(sandboxRoot, 'author'))
  expect(dirname(sandbox)).toBe(join(sandboxRoot, roleId))
  expect(dirname(other)).toBe(dirname(sandbox))
  expect(sandbox).not.toBe(other)
  for (const path of [sandbox, other]) {
    expect(await realpath(path)).toBe(path)
    expect(await readdir(path)).toEqual([])
  }
  await prompt(second.sessionId, 'Coach me')
  expect(request(second.sessionId).messages).toBeDefined()
  const explicit = await service.createTraining({ roleId, mode: 'coach', workspaceCwd: cwd })
  expect(await sessionCwd(explicit.sessionId)).toBe(await realpath(cwd))
})

it('refuses an automatic sandbox redirected into the role library', async () => {
  await symlink(join(folder, 'roles'), join(folder, 'roles.training-sandboxes'), 'dir')
  await expect(service.createTraining({ roleId, mode: 'coach' })).rejects.toThrow(/refusing link/)
  expect(await service.listTrainings({ roleId })).toEqual([])
})

it('rejects traversal and a role sandbox linked to another role', async () => {
  await expect(service.createTraining({ roleId: '../escape', mode: 'create' })).rejects.toThrow()
  const root = join(folder, 'roles.training-sandboxes')
  await service.createTraining({ roleId, mode: 'coach' })
  await symlink(join(root, roleId), join(root, 'author'), 'dir')
  await expect(service.createTraining({ roleId: 'author', mode: 'create' })).rejects.toThrow(
    /refusing link/,
  )
  expect(await service.listTrainings({ roleId: 'author' })).toEqual([])
})

it('replaces only the selected role chat and carries its self-authored profile into a fresh context', async () => {
  const other = await service.createTraining({ roleId, mode: 'coach' })
  const apprentice = 'apprentice'
  const first = await service.createTraining({ roleId: apprentice, mode: 'create' })
  await prompt(first.sessionId, 'discard-old-dialog-9527')
  expect(
    await tool(first.sessionId, 'update_role', { name: 'Apprentice', body: 'Observe carefully.' }),
  ).toMatchObject({ isError: false })
  expect(
    await tool(first.sessionId, 'remember_experience', { ...memoryFields, body: 'Ask for evidence.' }),
  ).toMatchObject({ isError: false })
  await service.rememberExperience({ ...memoryFields, roleId: apprentice, body: 'Ask for evidence.' })
  const ids = await service.listMemories(apprentice)
  expect(ids).toHaveLength(1)
  expect(
    await tool(first.sessionId, 'revise_experience', {
      ...routing, memoryId: ids[0],
      title: 'Sources',
      body: 'Ask for primary evidence.',
    }),
  ).toMatchObject({ isError: false })
  expect(await service.listMemories(apprentice)).toEqual(ids)
  const second = await service.createTraining({ roleId: apprentice, mode: 'coach' })
  expect(second.sessionId).not.toBe(first.sessionId)
  expect(ctx.workspaceRegistry.archivedSessionIds).toContain(first.sessionId)
  expect(await service.listTrainings({ roleId: apprentice })).toMatchObject([
    { trainingId: second.trainingId },
  ])
  await expect(service.getTraining({ trainingId: first.trainingId })).rejects.toThrow()
  expect(await service.getTraining({ trainingId: other.trainingId })).toMatchObject(other)
  await prompt(second.sessionId, 'Hello')
  const messages = JSON.stringify(request(second.sessionId).messages)
  expect(messages).toContain('Observe carefully.')
  expect(messages).toContain('Ask for primary evidence.')
  expect(messages).not.toContain('Ask for evidence.')
  expect(messages).not.toContain('discard-old-dialog-9527')
})
it('reuses the current training across concurrent opens, cold start and an explicit replacement', async () => {
  const [a, b] = await Promise.all([service.openTraining({ roleId }), service.openTraining({ roleId })])
  expect(a.sessionId).toBe(b.sessionId)
  expect(await service.listTrainings({ roleId })).toHaveLength(1)
  await ctx.fiber.dispose()
  await boot()
  expect((await service.openTraining({ roleId })).sessionId).toBe(a.sessionId)
  const next = await service.createTraining({ roleId, mode: 'coach' })
  expect(next.sessionId).not.toBe(a.sessionId)
  expect((await service.openTraining({ roleId })).sessionId).toBe(next.sessionId)
  expect(await service.listTrainings({ roleId })).toHaveLength(1)
})
async function permissions() {
  ctx.provide('shell', { sandboxMode: 'workspace-write' } as never)
  ctx.provide('approval', {
    config: { policy: 'ask' },
    overrideOf: (session: Session) => session.ownEvents().findLast(e => e.type === 'approval/policy')?.data.policy,
  } as never)
  await ctx.plugin(Permissions, { presets: {
    'read-only': { sandbox: 'read-only', approval: 'ask' },
    'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
    'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
  } })
  return ctx.permissionPresets
}
it.each([true, false])('runs team tools under a custom leader policy (host exposes both controls: %s)', async hasControls => {
  const presets = await permissions()
  if (hasControls) await ctx.plugin(SandboxPolicy, { mode: 'workspace-write' })
  const { run } = await newTeam('Custom policy')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  root.session.append('approval/policy', { policy: 'never' })
  expect(presets.current(root.session)).toBe('custom')
  const member = await service.addMember({ runId: run.runId, roleId })
  const hold = Promise.withResolvers<void>()
  model.pause = async req => { if (req.sessionId === member.currentSessionId) await hold.promise }
  try {
    await service.promptSeat({ seatId: member.seatId, generation: 1, requestId: crypto.randomUUID(), delivery: 'queue', text: 'Use fixture tool' })
    await vi.waitFor(() => expect(ctx.agents.get(member.currentSessionId as SessionId)).toBeDefined())
    const child = ctx.agents.get(member.currentSessionId as SessionId)!
    expect((await tool(child.id, 'web_search', {})).isError).toBeFalsy()
    if (hasControls) {
      expect(presets.current(child.session)).toBe('custom')
      expect(ctx.approval.overrideOf(child.session)).toBe('never')
      root.session.append('sandbox/mode', { mode: 'read-only' })
      await vi.waitFor(() => expect(ctx.sandboxPolicy.resolve({ session: child.session }).mode).toBe('read-only'))
      expect(ctx.approval.overrideOf(child.session)).toBe('never')
      const knobCount = () => child.session.ownEvents().filter(e => e.type === 'sandbox/mode' || e.type === 'approval/policy').length
      const before = knobCount()
      expect((await tool(child.id, 'web_search', {})).isError).toBeFalsy()
      expect(knobCount()).toBe(before)
    } else {
      presets.set(child.session, 'read-only')
      expect((await tool(child.id, 'web_search', {})).isError).toBeFalsy()
      expect(presets.current(child.session)).toBe('read-only')
      expect(startupWarnings()).toContain('Could not mirror custom permissions')
    }
    await vi.waitFor(() => expect(service.index.runs.get(run.runId)?.permissionPreset).toBe('custom'))
  } finally {
    hold.resolve()
    await ctx.subagents.waitForTreeWork(root)
  }
})

it('starts coaching with full access and carries the native selection across restarts and replacements', async () => {
  const presets = await permissions()
  const first = await service.openTraining({ roleId })
  const session = ctx.agents.get(first.sessionId as SessionId)!.session
  expect(presets.current(session)).toBe('danger-full-access')
  presets.set(session, 'workspace-write')
  await ctx.fiber.dispose()
  await boot()
  const restored = await permissions()
  const second = await service.createTraining({ roleId, mode: 'coach', expectedTrainingId: first.trainingId })
  const next = ctx.agents.get(second.sessionId as SessionId)!.session
  expect(restored.current(next)).toBe('workspace-write')
  await expect(service.createTraining({ roleId, mode: 'coach', expectedTrainingId: first.trainingId })).rejects.toThrow(/already been replaced/)
  expect((await service.openTraining({ roleId })).trainingId).toBe(second.trainingId)
  restored.set(next, 'danger-full-access')
  const third = await service.createTraining({ roleId, mode: 'coach', expectedTrainingId: second.trainingId })
  expect(restored.current(ctx.agents.get(third.sessionId as SessionId)!.session)).toBe('danger-full-access')
})
it('finishes retiring an interrupted chat replacement on cold start', async () => {
  const first = await service.createTraining({ roleId, mode: 'coach' })
  const second = await service.createTraining({ roleId, mode: 'coach' })
  await service.index.training.put(first)
  await service.index.training.update(second.trainingId, (row) => ({
    ...row,
    replaces: [first.trainingId],
  }))
  await ctx.fiber.dispose()
  await boot()
  expect(await service.listTrainings({ roleId })).toMatchObject([{ trainingId: second.trainingId }])
  await expect(service.getTraining({ trainingId: first.trainingId })).rejects.toThrow()
  await vi.waitFor(() => {
    expect(service.index.training.get(first.trainingId)).toBeUndefined()
    expect(service.index.training.get(second.trainingId)?.replaces).toBeUndefined()
  })
})
it('only deletes archived team indexes and resumes interrupted deletion without touching shared roles', async () => {
  const a = await newTeam('Discard'), b = await newTeam('Keep')
  const runId = a.run.runId
  const child = await service.addMember({ runId, roleId })
  await service.resetSeat({ seatId: child.seatId, generation: 1, handoff: '' })
  const file = await service.readDocument({ roleId })
  const remaining = await service.getTeam({ runId: b.run.runId })
  await expect(service.deleteTeam({ runId })).rejects.toThrow(/Only archived teams/)
  expect(await service.listGenerations({ seatId: child.seatId })).toHaveLength(2)
  await service.archiveTeam({ runId })
  expect(await service.listTeams({ includeMemberCounts: true })).toEqual(expect.arrayContaining([
    expect.objectContaining({ runId, memberCount: 2 }),
    expect.objectContaining({ runId: b.run.runId, memberCount: 1 }),
  ]))
  const interrupted = vi.spyOn(service.index.seats, 'delete').mockRejectedValueOnce(new Error('disk offline'))
  await expect(service.deleteTeam({ runId })).rejects.toThrow('disk offline')
  interrupted.mockRestore()
  await ctx.fiber.dispose()
  await boot()
  await vi.waitFor(() => expect(service.index.runs.get(runId)).toBeUndefined())
  expect(await service.deleteTeam({ runId })).toBe(false)
  expect(service.index.seats.list().map(s => s.runId)).toEqual([b.run.runId])
  expect(service.index.generations.list().map(g => g.seatId)).toEqual([b.run.leaderSeatId])
  expect(await service.getTeam({ runId: b.run.runId })).toEqual(remaining)
  expect(await service.readDocument({ roleId })).toEqual(file)
  expect(await ctx.sessionPersistence.stat(a.run.rootSessionId as SessionId)).toBeUndefined()
  expect(await ctx.sessionPersistence.stat(child.currentSessionId as SessionId)).toBeUndefined()
  expect(await ctx.sessionPersistence.stat(b.run.rootSessionId as SessionId)).toBeDefined()
})
it('archives a child, transfers open tasks, preserves audit history and serializes resets', async () => {
  const a = await newTeam('A')
  const child = await service.addMember({ runId: a.run.runId, roleId })
  const oldId = child.currentSessionId as SessionId,
    root = ctx.agents.get(a.run.rootSessionId as SessionId)!
  const task = async (subject: string) => {
    const created = await ctx.agentTeams.createTask(root, { subject, description: subject })
    return ctx.agentTeams.updateTask(root, {
      taskId: created.id,
      expectedRevision: created.revision,
      action: 'reassign',
      owner: oldId,
    })
  }
  const open = await task('open'),
    done = await task('done')
  await ctx.agentTeams.updateTask(root, {
    taskId: done.id,
    expectedRevision: done.revision,
    action: 'complete',
  })
  let oldStopped = false
  model.pause = async (req) => {
    if (req.sessionId !== oldId || !JSON.stringify(req.messages).includes('old-task-noise')) return
    await new Promise<void>((resolve) =>
      req.signal!.addEventListener(
        'abort',
        () => {
          oldStopped = true
          resolve()
        },
        { once: true },
      ),
    )
  }
  await service.promptSeat({
    seatId: child.seatId,
    generation: 1,
    text: 'old-task-noise',
    delivery: 'queue',
    requestId: crypto.randomUUID(),
  })
  await vi.waitFor(() => expect(JSON.stringify(request(oldId).messages)).toContain('old-task-noise'))
  const reset = { seatId: child.seatId, generation: 1, handoff: 'only-handoff' }
  const results = await Promise.allSettled([service.resetSeat(reset), service.resetSeat(reset)])
  expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
  const updated = (await service.getTeam({ runId: a.run.runId })).seats.find(
    (s) => s.seatId === child.seatId,
  )!
  expect(updated.currentGeneration).toBe(2)
  expect(oldStopped).toBe(true)
  expect(ctx.workspaceRegistry.archivedSessionIds).toContain(oldId)
  expect(ctx.agentTeams.listTasks(root)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: open.id, ownerId: updated.currentSessionId }),
      expect.objectContaining({ id: done.id, ownerId: oldId }),
    ]),
  )
  expect(model.requests.filter((r) => r.sessionId === updated.currentSessionId)).toHaveLength(0)
  await service.promptSeat({
    seatId: updated.seatId,
    generation: updated.currentGeneration,
    text: 'resume with handoff',
    delivery: 'queue',
    requestId: crypto.randomUUID(),
  })
  await vi.waitFor(() =>
    expect(JSON.stringify(request(updated.currentSessionId).messages)).toContain('only-handoff'),
  )
  expect(JSON.stringify(request(updated.currentSessionId).messages)).not.toMatch(/old-task-noise/)
  expect(await service.listGenerations({ seatId: child.seatId })).toHaveLength(2)
  const nested = await service.addMember({ runId: a.run.runId, parentSeatId: child.seatId, roleId })
  expect(nested.parentSeatId).toBe(child.seatId)
  await expect(service.resetSeat({ ...reset, generation: 2 })).rejects.toThrow(/descendants/)
})
it('resumes a partially committed replacement after a host restart without spawning a third child', async () => {
  const { run } = await newTeam('recover')
  const seat = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const task = await ctx.agentTeams.createTask(root, { subject: 'handover', description: 'work' })
  await ctx.agentTeams.updateTask(root, {
    action: 'reassign',
    taskId: task.id,
    expectedRevision: task.revision,
    owner: seat.currentSessionId as SessionId,
  })
  const reset = { seatId: seat.seatId, generation: 1, handoff: 'durable handoff' }
  const fault = vi.spyOn(Teams.prototype, 'updateTask').mockRejectedValueOnce(new Error('board offline'))
  try {
    await expect(service.resetSeat(reset)).rejects.toThrow('board offline')
  } finally {
    fault.mockRestore()
  }
  const locked = (await service.getTeam({ runId: run.runId })).seats.find(
    (s) => s.seatId === seat.seatId,
  )!
  expect(locked.status).toBe('resetting')
  await expect(
    service.promptSeat({
      seatId: seat.seatId,
      generation: 1,
      text: 'late',
      requestId: crypto.randomUUID(),
      delivery: 'queue',
    }),
  ).rejects.toThrow('unavailable')
  await ctx.fiber.dispose()
  await boot()
  const restored = await service.resetSeat(reset)
  expect(restored.currentSessionId).toBe(locked.reset!.sessionId)
  expect(await ctx.subagents.listDescendants(run.rootSessionId as SessionId)).toHaveLength(2)
  expect(ctx.agentTeams.listTasks(ctx.agents.get(root.id)!)[0].ownerId).toBe(restored.currentSessionId)
})

it('uses the published coaching defaults without persisting temporary picker or request selections', async () => {
  const presets = await permissions()
  const defaultModel = { provider: 'fixture', model: 'authoring', reasoningEffort: 'high' }
  const temporary = { provider: 'fixture', model: 'fixture' }
  const created = await service.createRole({ name: 'Coach', defaultModel, defaultPermission: 'read-only' })
  if (!created.ok) throw new Error('Expected a published role')
  const { roleId } = created.status
  const coach = await service.openTraining({ roleId })
  const live = ctx.agents.get(coach.sessionId as SessionId)!
  expect(live.model.current()).toEqual(defaultModel)
  expect(presets.current(live.session)).toBe('read-only')
  await ctx.sessionController.selectModel({ sessionId: live.id, ...temporary })
  presets.set(live.session, 'workspace-write')
  await prompt(live.id, 'Use the temporary selection')
  expect(request(live.id).model).toBe('fixture')
  expect(service.index.models.get(roleId)).toBeUndefined()
  const next = await service.createTraining({ roleId, mode: 'coach' })
  const nextAgent = ctx.agents.get(next.sessionId as SessionId)!
  expect(nextAgent.model.current()).toEqual(defaultModel)
  expect(presets.current(nextAgent.session)).toBe('read-only')
})
it('clears a stale remembered model when a role default is removed without changing the live chat', async () => {
  const defaultModel = { provider: 'fixture', model: 'authoring', reasoningEffort: 'high' }
  const created = await service.createRole({ name: 'Coach', defaultModel })
  if (!created.ok || !created.hash) throw new Error('Expected a published role')
  const { roleId } = created.status
  await service.index.models.put({ roleId, selection: { provider: 'fixture', model: 'authoring' } })
  const coach = await service.openTraining({ roleId })
  const live = ctx.agents.get(coach.sessionId as SessionId)!
  expect(live.model.current()).toEqual(defaultModel)
  expect(await service.saveDocument({ roleId, expectedHash: created.hash, text: serializeMarkdown({ id: roleId, name: 'Coach' }, '') })).toMatchObject({ ok: true })
  expect(live.model.current()).toEqual(defaultModel)
  expect(service.index.models.get(roleId)).toBeUndefined()
  const next = await service.createTraining({ roleId, mode: 'coach' })
  expect(ctx.agents.get(next.sessionId as SessionId)!.model.current()?.model).toBe('fixture')
})
it('carries a role model and effort across training, team admission and restart', async () => {
  const first = await service.createTraining({ roleId, mode: 'coach' })
  const choice = { provider: 'fixture', model: 'authoring', reasoningEffort: 'high' }
  await ctx.sessionController.selectModel({ sessionId: first.sessionId as SessionId, ...choice })
  await vi.waitFor(() => expect(service.index.models.get(roleId)?.selection).toEqual(choice))
  const a = await newTeam('甲')
  const child = await service.addMember({ runId: a.run.runId, roleId })
  expect(model.requests.filter((r) => r.sessionId === child.currentSessionId)).toHaveLength(0)
  await service.promptSeat({
    seatId: child.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Check model route',
  })
  await vi.waitFor(() => expect(request(child.currentSessionId).model).toBe('authoring'))
  expect(request(child.currentSessionId).reasoningEffort).toBe('high')
  // Both providers publish the same model ID and caption. Persist the exact route.
  ctx.llm.registerAdapter(['second-fixture'], model)
  const next = { provider: 'second-fixture', model: choice.model, reasoningEffort: 'high' }
  await service.selectSeatModel({ seatId: child.seatId, generation: 1, selection: next })
  expect(service.index.models.get(roleId)?.selection).toEqual(next)
  await expect(
    service.selectSeatModel({ seatId: child.seatId, generation: 2, selection: choice }),
  ).rejects.toThrow()
  await ctx.fiber.dispose()
  await boot()
  ctx.llm.registerAdapter(['second-fixture'], model)
  const later = await service.createTraining({ roleId, mode: 'coach' })
  expect(ctx.agents.get(later.sessionId as SessionId)?.model.current()).toEqual(next)
})
it('applies the leader permission but not a member permission, and restores the explicit seat model on reset', async () => {
  const presets = await permissions()
  const lead = await service.createRole({ name: 'Lead fixture', defaultPermission: 'read-only' })
  const defaultModel = { provider: 'fixture', model: 'authoring', reasoningEffort: 'high' }
  const editor = await service.createRole({ name: 'Editor fixture', defaultModel, defaultPermission: 'danger-full-access' })
  if (!lead.ok || !editor.ok) throw new Error('Expected published roles')
  const { run } = await service.createTeam({ title: 'Team', workspaceCwd: cwd, roleId: lead.status.roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  expect(presets.current(root.session)).toBe('read-only')
  expect(run.permissionPreset).toBe('read-only')
  const child = await service.addMember({ runId: run.runId, roleId: editor.status.roleId })
  expect(model.requests).toHaveLength(0)
  let observedModel: unknown, observedPreset: unknown
  let targetSessionId = child.currentSessionId
  model.pause = async (req) => {
    if (req.sessionId !== targetSessionId) return
    const live = ctx.agents.get(req.sessionId as SessionId)
    if (live) {
      observedModel = live.model.current()
      observedPreset = presets.current(live.session)
    }
  }
  await service.promptSeat({
    seatId: child.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Check initial permission and model',
  })
  await vi.waitFor(() => expect(request(child.currentSessionId).model).toBe('authoring'))
  expect(observedPreset).toBe('read-only')
  expect(observedModel).toEqual(defaultModel)
  await ctx.subagents.waitForTreeWork(root)
  const selected = { provider: 'fixture', model: 'fixture' }
  await service.selectSeatModel({ seatId: child.seatId, generation: 1, selection: selected })
  expect(service.index.models.get(editor.status.roleId)).toBeUndefined()
  const replacement = await service.resetSeat({ seatId: child.seatId, generation: 1, handoff: '' })
  expect(model.requests.filter((r) => r.sessionId === replacement.currentSessionId)).toHaveLength(0)
  observedModel = observedPreset = undefined
  targetSessionId = replacement.currentSessionId
  await service.promptSeat({
    seatId: replacement.seatId,
    generation: replacement.currentGeneration,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Check reset permission and model',
  })
  await vi.waitFor(() => expect(request(replacement.currentSessionId).model).toBe('fixture'))
  expect(observedModel).toEqual(selected)
  expect(observedPreset).toBe('read-only')
  await ctx.subagents.waitForTreeWork(root)
})
it('admits a joining child silently without waking the lead and publishes its roster before returning', async () => {
  const { run } = await newTeam('Admission order')
  const start = ctx.subagents.startActivation.bind(ctx.subagents)
  let pendingRoster: Awaited<ReturnType<typeof service.teamMentionRoster>> | undefined
  vi.spyOn(ctx.subagents, 'startActivation').mockImplementation(async spec => {
    pendingRoster = await service.teamMentionRoster({ sessionId: run.rootSessionId })
    return start(spec)
  })
  const child = await service.addMember({ runId: run.runId, roleId })
  expect(pendingRoster?.members.map(s => s.seatId)).toEqual([run.leaderSeatId])
  expect(model.requests).toHaveLength(0)
  expect(ctx.agents.get(run.rootSessionId as SessionId)?.status).toBe('idle')
  const publicRoster = await service.teamMentionRoster({ sessionId: run.rootSessionId })
  expect(publicRoster?.members.map(s => s.seatId)).toContain(child.seatId)
  await service.promptSeat({
    seatId: child.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'First real task',
  })
  await vi.waitFor(() => expect(model.requests.some(r => r.sessionId === child.currentSessionId)).toBe(true))
  const systemText = JSON.stringify(request(child.currentSessionId).messages.filter(m => m.role === 'system'))
  expect(systemText).toContain(child.seatId)
  expect(systemText).toContain(child.nativeAgentName)
  expect(JSON.stringify(request(child.currentSessionId).messages)).not.toContain('role-team-admit:')
})

it('admits without leader messaging and recovers a legacy joining flag across restart', async () => {
  const { run } = await newTeam('Recover admission')
  const send = vi.spyOn(ctx.subagents, 'sendMessage')
  const fallback = vi.spyOn(ctx.sessionController, 'prompt')
  const child = await service.addMember({ runId: run.runId, roleId })
  expect(send.mock.calls.length + fallback.mock.calls.length).toBe(0)
  expect(child.joining).toBeUndefined()
  expect(service.index.seats.get(child.seatId)?.status).toBe('active')
  send.mockRestore()
  fallback.mockRestore()
  await ctx.subagents.waitForTreeWork(ctx.agents.get(run.rootSessionId as SessionId)!)
  await service.index.seats.update(child.seatId, s => ({ ...s, joining: true }))
  await ctx.fiber.dispose()
  await boot()
  expect(service.index.seats.get(child.seatId)).toMatchObject({ status: 'active',
    currentSessionId: child.currentSessionId, currentGeneration: 1 })
  expect(service.index.seats.get(child.seatId)?.joining).toBeUndefined()
  expect((await ctx.subagents.listDescendants(run.rootSessionId as SessionId)).map(s => s.id))
    .toEqual([child.currentSessionId])
  expect((await service.teamMentionRoster({ sessionId: run.rootSessionId }))?.members.map(s => s.seatId))
    .toContain(child.seatId)
})

it('exposes joined members in the lead roster without waking it and mirrors the lead permission to live and new children', async () => {
  ctx.provide('shell', { sandboxMode: 'workspace-write' } as never)
  ctx.provide('approval', { config: { policy: 'ask' } } as never)
  await ctx.plugin(Permissions, {})
  const team = await newTeam('甲')
  const root = ctx.agents.get(team.run.rootSessionId as SessionId)!
  const memberId = 'new-editor'
  await service.saveDocument({
    roleId: memberId,
    expectedHash: null,
    text: serializeMarkdown(
      { id: memberId, name: 'Editor', summary: '核对引文' },
      'UNSHARED_EDITOR_DETAILS',
    ),
  })
  const first = await service.addMember({ runId: team.run.runId, roleId: memberId, displayName: '审稿' })
  expect(model.requests).toHaveLength(0)
  expect(first.nativeAgentName).toBe('new-editor')
  await prompt(root.id, '检查团队名单')
  expect(JSON.stringify(request(root.id).messages)).toContain('Editor')
  expect(JSON.stringify(request(root.id).messages)).toContain('new-editor')
  expect(JSON.stringify(request(root.id).messages)).toContain('核对引文')
  expect(JSON.stringify(request(root.id).messages)).not.toContain('UNSHARED_EDITOR_DETAILS')
  const started = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  let secondPreset: unknown
  model.pause = async (req) => {
    if (req.sessionId === first.currentSessionId) {
      started.resolve()
      await finish.promise
    } else if (req.sessionId !== root.id) {
      const liveChild = ctx.agents.get(req.sessionId as SessionId)
      if (liveChild) secondPreset = ctx.permissionPresets.current(liveChild.session)
    }
  }
  await service.promptSeat({
    seatId: first.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'hold',
  })
  await started.promise
  const live = ctx.agents.get(first.currentSessionId as SessionId)!
  try {
    ctx.permissionPresets.set(root.session, 'danger-full-access')
    await vi.waitFor(() =>
      expect(ctx.permissionPresets.current(live.session)).toBe('danger-full-access'),
    )
    const second = await service.addMember({
      runId: team.run.runId,
      roleId: memberId,
      displayName: '审稿',
    })
    expect(second.nativeAgentName).toBe('new-editor-2')
    await service.promptSeat({
      seatId: second.seatId,
      generation: 1,
      requestId: crypto.randomUUID(),
      delivery: 'queue',
      text: 'check mirrored permission',
    })
    await vi.waitFor(() => expect(secondPreset).toBe('danger-full-access'))
    ctx.permissionPresets.set(root.session, 'workspace-write')
    await vi.waitFor(() => expect(ctx.permissionPresets.current(live.session)).toBe('workspace-write'))
  } finally {
    finish.resolve()
    await ctx.subagents.waitForTreeWork(root)
    await root.whenIdle()
  }
})
it('admits MCP and host capabilities in training, team roots and child turns while fencing session lookup', async () => {
  const a = await newTeam('Tools')
  const child = await service.addMember({ runId: a.run.runId, roleId })
  const training = await service.openTraining({ roleId })
  const finish = Promise.withResolvers<void>()
  await ctx.subagents.waitForTreeWork(ctx.agents.get(a.run.rootSessionId as SessionId)!)
  model.pause = async (req) => {
    if (req.sessionId === child.currentSessionId) await finish.promise
  }
  try {
    for (const id of [training.sessionId, a.run.rootSessionId, child.currentSessionId]) {
      if (id === child.currentSessionId) {
        await service.promptSeat({
          seatId: child.seatId,
          generation: 1,
          requestId: crypto.randomUUID(),
          text: 'Check available tools',
          delivery: 'queue',
        })
        await vi.waitFor(() =>
          expect(JSON.stringify(request(id).messages)).toContain('Check available tools'),
        )
      } else await prompt(id, 'Check available tools')
      const req = request(id),
        names = req.tools?.map((t) => t.name)
      expect(JSON.stringify(req.messages)).toContain('On-demand tools: list_pages')
      for (const name of [
        'mcp__chrome-devtools__list_pages',
        'mcp__gefei__get_guide',
        'bash',
        'web_search',
        'read',
      ]) {
        expect(names).toContain(name)
        if (name !== 'read') expect((await tool(id, name, {})).isError).toBeFalsy()
      }
      expect(names).not.toContain('session_search')
      expect((await tool(id, 'session_search', {})).isError).toBe(true)
      expect(
        (await tool(id, 'read', { file_path: join(folder, 'roles', roleId, 'role.md') })).isError,
      ).toBe(true)
    }
  } finally {
    finish.resolve()
    await ctx.subagents.waitForTreeWork(ctx.agents.get(a.run.rootSessionId as SessionId)!)
  }
})
it('allows a member to read workspace hardlinks while keeping private directory paths blocked', async () => {
  const home = join(folder, 'dsh-home')
  await mkdir(home)
  await writeFile(join(home, 'private.txt'), 'private fixture')
  const source = join(cwd, 'package-source.js')
  const target = join(cwd, 'package-copy.js')
  await writeFile(source, 'workspace fixture')
  await link(source, target)
  expect((await stat(target)).nlink).toBeGreaterThan(1)
  const { run } = await newTeam('Workspace hardlinks')
  const member = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const hold = Promise.withResolvers<void>()
  model.pause = async req => { if (req.sessionId === member.currentSessionId) await hold.promise }
  vi.stubEnv('DSH_HOME', home)
  try {
    await service.promptSeat({ seatId: member.seatId, generation: 1, requestId: crypto.randomUUID(), delivery: 'queue', text: 'Read fixtures' })
    await vi.waitFor(() => expect(ctx.agents.get(member.currentSessionId as SessionId)).toBeDefined())
    const read = (file_path: string) => tool(member.currentSessionId, 'read', { file_path })
    const result = await read(target)
    expect(result.isError).toBeFalsy()
    expect(JSON.stringify(result.content)).toContain('workspace fixture')
    for (const path of [join(home, 'private.txt'), join(folder, 'roles', roleId, 'role.md')])
      expect((await read(path)).isError).toBe(true)
  } finally {
    vi.unstubAllEnvs()
    hold.resolve()
    await ctx.subagents.waitForTreeWork(root)
  }
})

it('permits ordinary file edits and protects the role library through direct and linked paths', async () => {
  const a = await newTeam('Files')
  const id = a.run.rootSessionId
  const path = join(cwd, 'result.md')
  expect((await tool(id, 'write', { file_path: path, content: 'local' })).isError).toBeFalsy()
  expect(await readFile(path, 'utf8')).toBe('local')
  expect(
    (await tool(id, 'edit', { file_path: path, old_string: 'local', new_string: 'done' })).isError,
  ).toBeFalsy()
  const extra = join(folder, 'outside.md')
  await writeFile(extra, 'ordinary host file')
  expect((await tool(id, 'read', { file_path: extra })).isError).toBeFalsy()
  const roleFile = join(folder, 'roles', roleId, 'role.md')
  await symlink(roleFile, join(cwd, 'linked.md'))
  for (const file_path of [roleFile, join(cwd, 'linked.md')]) {
    expect((await tool(id, 'read', { file_path })).isError).toBe(true)
    expect((await tool(id, 'write', { file_path, content: 'outside' })).isError).toBe(true)
  }
  expect(await readFile(roleFile, 'utf8')).toContain('rule-one')
})
it('deletes a role and its coaching entry while existing seats can run and reset from their snapshots', async () => {
  const { run } = await newTeam('Keep team')
  const child = await service.addMember({ runId: run.runId, roleId })
  const training = await service.createTraining({ roleId, mode: 'coach' })
  const original = await service.readDocument({ roleId })
  await service.saveDocument({
    roleId,
    expectedHash: original!.hash,
    text: serializeMarkdown({ id: roleId, name: 'Reviewer', defaultModel: { provider: 'fixture', model: 'authoring' } }, 'last adopted instructions'),
  })
  async function send(seat: typeof child, text: string) {
    await service.promptSeat({
      seatId: seat.seatId,
      generation: seat.currentGeneration,
      text,
      delivery: 'queue',
      requestId: crypto.randomUUID(),
    })
    await vi.waitFor(() =>
      expect(JSON.stringify(request(seat.currentSessionId).messages)).toContain(text),
    )
  }
  await send(child, 'adopt-latest')
  expect(await service.deleteRole({ roleId, expectedHash: original!.hash })).toMatchObject({
    ok: false,
    code: 'conflict',
  })
  expect(await service.listTrainings({ roleId })).toHaveLength(1)
  const expectedHash = (await service.readDocument({ roleId }))!.hash
  expect(await service.deleteRole({ roleId, expectedHash })).toMatchObject({ ok: true })
  expect(await service.deleteRole({ roleId, expectedHash })).toMatchObject({ ok: true })
  expect(await service.listRoles()).toEqual([])
  expect(await service.listTrainings({})).toEqual([])
  expect(ctx.workspaceRegistry.archivedSessionIds).toContain(training.sessionId)
  await expect(newTeam('Unavailable')).rejects.toThrow()
  await send(child, 'still here')
  expect(JSON.stringify(request(child.currentSessionId).messages[0])).toContain(
    'last adopted instructions',
  )
  await ctx.fiber.dispose()
  await boot()
  const reset = await service.resetSeat({ seatId: child.seatId, generation: 1, handoff: 'continue' })
  await send(reset, 'after deletion')
  expect(request(reset.currentSessionId).model).toBe('authoring')
  expect(JSON.stringify(request(reset.currentSessionId).messages[0])).toContain(
    'last adopted instructions',
  )
  expect(await service.listRoles()).toEqual([])
})
it('deletes a legacy coaching-only role without creating a profile or reviving the role at restart', async () => {
  const id = 'unsaved-role'
  const training = await service.createTraining({ roleId: id, mode: 'create' })
  expect(await service.deleteRole({ roleId: id, expectedHash: null })).toMatchObject({ ok: true })
  await expect(service.createTraining({ roleId: id, mode: 'create' })).rejects.toThrow(/retired/)
  // A different profile or an interrupted cleanup can still own an old training row.
  await service.index.training.put(training)
  expect(await service.listTrainings({ roleId: id })).toEqual([])
  await ctx.fiber.dispose()
  await boot()
  await vi.waitFor(() => expect(service.index.training.get(training.trainingId)).toBeUndefined())
  expect(await service.listRoles()).toMatchObject([{ roleId }])
})

it('resumes legacy managed roots, children and coaching with the host default and preserves the prior log', async () => {
  await ctx.plugin(AgentPreset, { id: 'role-team', plugins: [] })
  const original = ctx.sessionController.create.bind(ctx.sessionController)
  const create = vi
    .spyOn(ctx.sessionController, 'create')
    .mockImplementation((request) => original({ ...request, agentPreset: 'role-team' }))
  const { run } = await newTeam('legacy')
  const child = await service.addMember({ runId: run.runId, roleId })
  const training = await service.createTraining({ roleId, mode: 'coach' })
  create.mockRestore()
  await prompt(training.sessionId, 'legacy-coach')
  await ctx.agents.get(child.currentSessionId as SessionId)?.whenIdle()
  await ctx.agents.get(run.rootSessionId as SessionId)!.whenIdle()
  await ctx.fiber.dispose()
  await boot()
  for (const id of [run.rootSessionId, child.currentSessionId, training.sessionId]) {
    const read = await ctx.sessionPersistence.open(id as SessionId, 'read')
    try {
      expect(read.header.agentPreset).toBe('role-team')
      expect(
        (await read.read()).events.filter((e) => e.type === 'agent-preset/selected').at(-1)?.data
          .agentPreset,
      ).toBe('ordinary')
    } finally {
      await read.close()
    }
  }
  expect((await ctx.agentPresets.list()).map((p) => p.id)).not.toContain('role-team')
  await prompt(training.sessionId, 'resumed coaching')
  expect(JSON.stringify(request(training.sessionId).messages)).toContain('legacy-coach')
  expect(request(training.sessionId).tools?.map((t) => t.name)).toContain('update_role')
  await prompt(run.rootSessionId, 'resumed team')
  expect(request(run.rootSessionId).tools?.map((t) => t.name)).toContain('send_message')
  await service.promptSeat({
    seatId: child.seatId,
    generation: child.currentGeneration,
    requestId: crypto.randomUUID(),
    text: 'resume legacy child',
    delivery: 'queue',
  })
  await vi.waitFor(() =>
    expect(
      model.requests.some(
        (r) =>
          r.sessionId === child.currentSessionId &&
          JSON.stringify(r.messages).includes('resume legacy child'),
      ),
    ).toBe(true),
  )
})

it('applies the chosen native team preset to the root and its fresh child, and locks coaching after its first turn', async () => {
  await ctx.plugin(AgentPreset, { id: 'minimal', plugins: [] })
  const team = await service.createTeam({
    title: 'Selected',
    roleId,
    workspaceCwd: cwd,
    agentPreset: 'minimal',
  })
  const child = await service.addMember({ runId: team.run.runId, roleId })
  expect(team.run.agentPreset).toBe('minimal')
  for (const id of [team.run.rootSessionId, child.currentSessionId]) {
    expect((await ctx.sessionPersistence.stat(id as SessionId))?.header.agentPreset).toBe('minimal')
  }
  const coach = await service.createTraining({ roleId, mode: 'coach' })
  const result = await ctx.sessionController.resolveAgent(coach.sessionId as SessionId)
  if ('error' in result) throw result.error
  await ctx.agentPresets.select(result.agent, 'minimal')
  await prompt(coach.sessionId, 'apply the new mode')
  expect(JSON.stringify(request(coach.sessionId).messages)).toContain('rule-one')
  expect(request(coach.sessionId).tools?.map((t) => t.name)).toContain('update_role')
  await expect(ctx.agentPresets.select(result.agent, 'ordinary')).rejects.toThrow(/already started/)
})

it('emits no change metadata for repeated identical coaching writes', async () => {
  const coach = await service.createTraining({ roleId, mode: 'coach' })
  await prompt(coach.sessionId, 'initialize')
  for (const [name, args] of [
    ['update_role', { body: 'Confirmed instruction' }],
    ['remember_experience', { ...memoryFields, body: 'Confirmed lesson' }],
  ] as const) {
    expect(await tool(coach.sessionId, name, args)).toMatchObject({ isError: false, meta: { kind: 'role-team-change' } })
    expect(await tool(coach.sessionId, name, args)).toMatchObject({ isError: false, meta: null })
  }
})

it('keeps coaching confirmations brief and persists the change without forcing another turn', async () => {
  const coach = await service.createTraining({ roleId, mode: 'coach', locale: 'zh' })
  let invoked = false
  model.pause = async (req) => {
    if (req.sessionId !== coach.sessionId || invoked) return
    invoked = true
    const saved = await tool(coach.sessionId, 'remember_experience', { ...memoryFields, body: '先确认来源。' })
    expect(saved).toMatchObject({ isError: false, meta: { kind: 'role-team-change', changes: [{ field: 'newExperience', body: '先确认来源。' }] } })
  }
  await prompt(coach.sessionId, '请记住经验')
  const requests = model.requests.filter((r) => r.sessionId === coach.sessionId)
  expect(requests).toHaveLength(1)
  expect(await service.listMemories(roleId)).toHaveLength(1)
})

it('executes all coaching tools in the native PTC Node runtime and records successful and failed nested calls', async () => {
  await installReviewTestPtc()
  const coach = await service.createTraining({ roleId, mode: 'coach' })
  const id = coach.sessionId as SessionId
  const result = await ctx.sessionController.resolveAgent(id)
  if ('error' in result) throw result.error
  await ctx.agentPresets.select(result.agent, 'ptc')
  const events: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === id) events.push(event)
  })
  model.program = `
    await tools.update_role({ body: "Check the evidence." })
    await tools.remember_experience({ title: "Verify every source.", when: "Checking fixtures", body: "Verify every source." })
  `
  await prompt(id, 'Save the role and lesson')
  const [memoryId] = await service.listMemories(roleId)
  expect(memoryId).toBeDefined()
  model.program = `
    await tools.revise_experience({
      when: "Checking fixtures", memoryId: ${JSON.stringify(memoryId)}, title: "Sources", body: "Prefer original sources."
    })
    await tools["mcp__chrome-devtools__list_pages"]({})
  `
  await prompt(id, 'Revise the lesson and list pages')
  model.program = 'await tools.update_role({name:"lead",body:"Do not apply."})'
  await prompt(id, 'Exercise the protected rename')
  expect(JSON.stringify(await service.readDocument({ roleId, memoryId }))).toContain(
    'Prefer original sources.',
  )
  expect(request(id).tools?.map((t) => t.name)).toEqual(['run_code'])
  const calls = events.filter((e) => e.type === 'tool/ptc-dispatch').map((e) => e.data)
  expect(calls.map((call) => [call.name, call.isError])).toEqual([
    ['update_role', false],
    ['remember_experience', false],
    ['revise_experience', false],
    ['mcp__chrome-devtools__list_pages', false],
    ['update_role', true],
  ])
  expect(calls[0].meta).toMatchObject({ revision: 2, changes: [{ field: 'body', hunks: [{ lines: ['-rule-one', '+Check the evidence.'] }] }] })
  expect(calls[1].meta).toMatchObject({ revision: 3, changes: [{ field: 'newExperience', body: 'Verify every source.',
    hunks: [{ lines: ['+Verify every source.'] }] }] })
  expect(calls[2].meta).toMatchObject({ revision: 4,
    summary: { zh: '修订经验 (+1/-1 行)', en: 'Revised experience (+1/-1 lines)' },
    changes: [{ field: 'revisedExperience', title: 'Sources', body: 'Prefer original sources.',
      titleHunks: [{ lines: ['-Verify every source.', '+Sources'] }],
      hunks: [{ lines: ['-Verify every source.', '+Prefer original sources.'] }] }] })
  expect(events.filter(e => pluginRecordOf(e)?.type === trainingRecordType).map(e => trainingRecord.parse(e.data).receipt))
    .toEqual(calls.slice(0, 3).map(call => call.meta))
  expect(calls.at(-1)?.arguments).toMatchObject({ name: 'lead' })
  expect(JSON.stringify(calls.at(-1)?.content)).toContain('系统名称')

  model.program = 'await tools.delete_experience({ memoryId: ' + JSON.stringify(memoryId) + ' })'
  await prompt(id, 'Delete the saved Sources lesson')
  expect(await service.listMemories(roleId)).toEqual([])
  const live = events.filter(e => pluginRecordOf(e)?.type === trainingRecordType)
  expect(live).toHaveLength(4)
  expect(trainingRecord.parse(live.at(-1)?.data).receipt.changes).toMatchObject([{ field: 'deletedExperience', title: 'Sources' }])
  expect(await reopenTrainingChanges(id)).toEqual(live)
})

async function reopenTrainingChanges(id: SessionId) {
  await ctx.fiber.dispose()
  await boot()
  const reader = await ctx.sessionPersistence.open(id, 'read')
  try {
    return (await reader.read()).events.filter(e => pluginRecordOf(e)?.type === trainingRecordType)
  } finally {
    await reader.close()
  }
}

it('deletes two different drafts in one parallel PTC turn and reopens both receipts', async () => {
  await installReviewTestPtc()
  const drafts = ['First draft', 'Second draft']
  for (const title of drafts) await service.rememberExperience({ roleId, ...routing, title, body: title })
  const ids = await service.listMemories(roleId)
  expect(ids).toHaveLength(2)
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  const id = sessionId as SessionId
  const result = await ctx.sessionController.resolveAgent(id)
  if ('error' in result) throw result.error
  await ctx.agentPresets.select(result.agent, 'ptc')
  const events: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === id) events.push(event)
  })
  model.program = 'await Promise.all(' + JSON.stringify(ids) + '.map(memoryId => tools.delete_experience({ memoryId })))'
  await prompt(id, 'Delete both obsolete drafts.')
  expect(events.filter(e => e.type === 'turn/start')).toHaveLength(1)
  const calls = events.filter(e => e.type === 'tool/ptc-dispatch').map(e => e.data)
  expect(calls.map(c => [c.name, c.isError])).toEqual([['delete_experience', false], ['delete_experience', false]])
  expect(await service.listMemories(roleId)).toEqual([])
  const live = events.filter(e => pluginRecordOf(e)?.type === trainingRecordType)
  const records = live.map(e => trainingRecord.parse(e.data))
  expect(records).toHaveLength(2)
  expect(new Set(records.map(r => r.callId)).size).toBe(2)
  expect(records.map(r => r.receipt.revision).sort()).toEqual([4, 5])
  expect(records.flatMap(r => r.receipt.changes)).toEqual(expect.arrayContaining(
    drafts.map(title => expect.objectContaining({ field: 'deletedExperience', title, body: title })),
  ))
  expect(await reopenTrainingChanges(id)).toEqual(live)
})

it('finishes overlapping native deletions even when the first publishes before the second reads', async () => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  for (const body of ['Draft A', 'Draft B']) await tool(sessionId, 'remember_experience', { ...memoryFields, body })
  const [first, second] = await service.listMemories(roleId)
  const store = service['roles']
  const read = store.readDocument.bind(store)
  const committed = Promise.withResolvers<void>()
  vi.spyOn(store, 'readDocument').mockImplementation(async ref => {
    if (ref.memoryId === second) await committed.promise
    return read(ref)
  })
  const results = await Promise.all([
    tool(sessionId, 'delete_experience', { memoryId: first }).finally(committed.resolve),
    tool(sessionId, 'delete_experience', { memoryId: second }),
  ])
  expect(results.map(result => result.isError)).toEqual([false, false])
  expect(await service.listMemories(roleId)).toEqual([])
})

it('keeps a published lesson deletable across an unrelated role edit', async () => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  await tool(sessionId, 'remember_experience', { ...memoryFields, body: 'Retire this note' })
  const [memoryId] = await service.listMemories(roleId)
  const original = (await service.readDocument({ roleId }))!
  const text = role('Updated independently')
  expect(await service.saveDocument({ roleId, expectedHash: original.hash, text })).toMatchObject({ ok: true })
  expect(await tool(sessionId, 'delete_experience', { memoryId })).toMatchObject({ isError: false })
  expect(await service.listMemories(roleId)).toEqual([])
  expect((await service.readDocument({ roleId }))?.text).toBe(text)
})

it('shows a published rename immediately and falls back to the stored seat name after deletion', async () => {
  const { run, seats: [leader] } = await newTeam('Name history')
  const original = await service.readDocument({ roleId })
  const edited = await service.saveDocument({ roleId, expectedHash: original!.hash,
    text: serializeMarkdown({ id: roleId, name: '复核员' }, 'Review the draft') })
  expect(edited.ok).toBe(true)
  async function check(name: string) {
    const team = await service.getTeam({ runId: run.runId })
    expect(team.seats).toEqual([{ ...leader, displayName: name }])
    expect(await service.teamMentionRoster({ sessionId: run.rootSessionId })).toMatchObject({
      members: [{ name, seatId: leader.seatId, address: 'lead' }],
    })
    expect(await service.teamMessageSender({ sessionId: run.rootSessionId, senderId: run.rootSessionId }))
      .toMatchObject({ name })
  }
  await check('复核员')
  const expectedHash = (await service.readDocument({ roleId }))!.hash
  expect(await service.deleteRole({ roleId, expectedHash })).toMatchObject({ ok: true })
  await check('Reviewer')
  await ctx.fiber.dispose()
  await boot()
  await check('Reviewer')
})

it('numbers renamed seats per team and preserves native addresses and numbered role names', async () => {
  const { run, seats: [leader] } = await newTeam('Rename duplicate seats')
  const other = await newTeam('Same role in another team')
  const child = await service.addMember({ runId: run.runId, roleId })
  async function rename(name: string) {
    const expectedHash = (await service.readDocument({ roleId }))!.hash
    expect(await service.saveDocument({ roleId, expectedHash,
      text: serializeMarkdown({ id: roleId, name }, 'Review') })).toMatchObject({ ok: true })
  }
  await rename('复核员')
  const labels = async () => (await service.getTeam({ runId: run.runId })).seats.map(s => [s.seatId, s.displayName])
  expect(await labels()).toEqual([[leader.seatId, '复核员'], [child.seatId, '复核员 2']])
  expect((await service.getTeam({ runId: other.run.runId })).seats[0].displayName).toBe('复核员')
  const numbered = await service.createRole({ name: '编辑 2' })
  if (!numbered.ok) throw new Error('Fixture role was not created')
  const editor = await service.addMember({ runId: run.runId, roleId: numbered.status.roleId })
  await rename('编辑')
  expect(await labels()).toEqual([[leader.seatId, '编辑'], [child.seatId, '编辑 3'], [editor.seatId, '编辑 2']])
  expect(await service.teamMentionRoster({ sessionId: run.rootSessionId })).toMatchObject({
    members: [{ name: '编辑', address: 'lead' }, { name: '编辑 3', seatId: child.seatId, address: child.nativeAgentName },
      { name: '编辑 2', address: editor.nativeAgentName }],
  })
  expect(await service.teamMessageSender({ sessionId: run.rootSessionId, senderId: child.currentSessionId }))
    .toMatchObject({ name: '编辑 3' })
  const longName = '编'.repeat(160)
  await rename(longName)
  const sender = await service.teamMessageSender({ sessionId: run.rootSessionId, senderId: child.currentSessionId })
  expect(runtimeMethods.teamMessageSender[1].parse(sender)?.name).toBe(longName + ' 2')
})

it('refreshes list_agents descriptions and rendered text in the DSH envelope after publication, rename, promotion and removal', async () => {
  const { run } = await newTeam('Discover current seat names')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const runId = run.runId
  const member = await service.addMember({ runId, roleId })
  const added = await addSeatTool(root.id, { source: 'temporary', name: 'Scout' })
  const { seatId, address } = added.value as { seatId: string; address: string }

  // Use the host schema and renderer with a stale discovery row after removal.
  const native = ctx.tools.get('list_agents', root)!
  const entries = [
    { name: 'lead', status: 'running', description: 'root agent' },
    { name: member.nativeAgentName, status: 'inactive', description: 'Reviewer' },
    { name: address, status: 'inactive', description: 'Scout' },
    { name: 'external', status: 'unavailable' },
  ]
  const wrapped: typeof native = {
    ...native,
    execute: async () => ({ running: 1, limit: 8, agents: entries }),
  }
  root.ctx.tools.register(wrapped)
  async function check(temporaryName?: string) {
    const result = await tool(root.id, 'list_agents', {})
    const agents = [
      { ...entries[0], description: 'Quality reviewer' },
      { ...entries[1], description: 'Quality reviewer 2' },
      ...(temporaryName ? [{ ...entries[2], description: temporaryName }] : []),
      entries[3],
    ]
    expect(result.isError, JSON.stringify(result.content)).toBe(false)
    expect(result.value).toEqual({ running: 1, limit: 8, agents })
    expect(result.content).toEqual([{ type: 'text', text: [
      'Subagent capacity: running=1, limit=8',
      'lead [running] — Quality reviewer',
      member.nativeAgentName + ' [inactive] — Quality reviewer 2',
      ...(temporaryName ? [address + ' [inactive] — ' + temporaryName] : []),
      'external [unavailable]',
    ].join('\n') }])
  }

  const doc = (await service.readDocument({ roleId }))!
  expect(await service.saveDocument({ roleId, expectedHash: doc.hash,
    text: serializeMarkdown({ id: roleId, name: 'Quality reviewer' }, 'Review') })).toMatchObject({ ok: true })
  await check('Scout')
  await service.renameSeat({ runId, seatId, displayName: 'Field analyst' })
  await check('Field analyst')
  await service.promoteSeat({ runId, seatId, name: 'Research analyst' })
  await check('Research analyst')
  await service.removeMember({ runId, seatId, generation: 1 })
  await check()
})

it('resolves team message senders across seat generations and scopes aliases to the receiving team', async () => {
  const { run } = await newTeam('message roster')
  const programmer = 'fixture-programmer'
  await service.saveDocument({ roleId: programmer, expectedHash: null,
    text: serializeMarkdown({ id: programmer, name: '程序员' }, '开发') })
  const member = await service.addMember({ runId: run.runId, roleId: programmer, displayName: 'dev' })
  const who = (sender: { senderId?: string; senderName?: string }) =>
    service.teamMessageSender({ sessionId: run.rootSessionId, ...sender })
  expect(await who({ senderId: member.currentSessionId })).toEqual({ name: '程序员', fromParent: false })
  expect(await who({ senderName: member.nativeAgentName })).toEqual({ name: '程序员', fromParent: false })
  await service.resetSeat({ seatId: member.seatId, generation: 1, handoff: '' })
  expect(await who({ senderId: member.currentSessionId })).toEqual({ name: '程序员', fromParent: false })
  const other = await newTeam('separate roster')
  expect(await who({ senderId: other.run.rootSessionId })).toEqual({ name: null, fromParent: false })
  expect(await service.teamMessageSender({ sessionId: 'ordinary' })).toBeNull()
})

it.each(['disabled', 'global', 'preset'])('admits targeted interrupts only for current ancestors (host tool: %s)', async mode => {
  if (mode === 'global') await ctx.plugin(SubagentControl)
  if (mode === 'preset') await ctx.plugin(AgentPreset, {
    id: 'control', plugins: [{ id: 'control', name: '@deepseek-ai/dsh-tool-subagent-control', config: { interrupt: true } }],
  })
  const { run } = await service.createTeam({ title: 'Interrupt authority', roleId, workspaceCwd: cwd,
    agentPreset: mode === 'preset' ? 'control' : undefined })
  const foreign = await newTeam('Separate team')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const resolve = (agent: typeof root) => ToolStep.capture(ctx.tools, agent)
  const empty = await resolve(root)
  expect(empty.declarations.some(t => t.name === 'interrupt_agent')).toBe(false)
  expect((await tool(root.id, 'interrupt_agent', { agent: 'lead' }, empty)).isError).toBe(true)


  const add = (displayName: string, parentSeatId?: string) =>
    service.addMember({ runId: run.runId, roleId, displayName, parentSeatId })
  const branch = await add('branch')
  const leaf = await add('leaf', branch.seatId)
  const peer = await add('peer')
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  const observed = vi.spyOn(ctx.subagents, 'interrupt')
  const admissions = await resolve(root)
  try {
    for (const target of ['lead', root.id, foreign.run.rootSessionId, 'everyone', ['branch', 'peer']])
      expect((await tool(root.id, 'interrupt_agent', { agent: target }, admissions)).isError).toBe(true)
    expect(observed).not.toHaveBeenCalled()
    const result = await tool(root.id, 'interrupt_agent', { agent: 'branch/leaf' }, admissions)
    expect(result.value, JSON.stringify(result))
      .toEqual({ accepted: true })
    expect(observed.mock.calls.map(([id]) => id)).toEqual([leaf.currentSessionId])
    const checked = new Set<string>()
    model.pause = async req => {
      if (req.sessionId !== branch.currentSessionId && req.sessionId !== leaf.currentSessionId) return
      if (checked.has(req.sessionId)) return
      const caller = ctx.agents.get(req.sessionId as SessionId)!
      const allowed = await resolve(caller)
      const isManager = caller.id === branch.currentSessionId
      const target = isManager ? 'peer' : 'branch'
      expect(allowed.declarations.some(t => t.name === 'interrupt_agent')).toBe(isManager)
      expect((await tool(caller.id, 'interrupt_agent', { agent: target }, allowed)).isError).toBe(true)
      if (isManager) expect((await tool(caller.id, 'interrupt_agent', { agent: 'branch/leaf' }, allowed)).value)
        .toEqual({ accepted: true })
      checked.add(caller.id)
    }
    for (const member of [branch, leaf]) {
      await service.promptSeat({ seatId: member.seatId, generation: 1, delivery: 'queue',
        requestId: crypto.randomUUID(), text: 'Check current interrupt authority' })
      await ctx.subagents.waitForTreeWork(root)
      await root.whenIdle()
    }
    expect(checked).toEqual(new Set([branch.currentSessionId, leaf.currentSessionId]))
    expect(observed.mock.calls.map(([id]) => id)).toEqual([leaf.currentSessionId, leaf.currentSessionId])
    // A bound step can outlive a roster update. Check the target again at dispatch.
    await service['index'].seats.update(peer.seatId, s => ({ ...s, status: 'archived' }))
    expect((await tool(root.id, 'interrupt_agent', { agent: peer.currentSessionId }, admissions)).isError).toBe(true)
    expect(observed).toHaveBeenCalledTimes(2)
  } finally { observed.mockRestore() }
})

it.each(['native', 'ptc'])('stops an in-flight publish before immediate corrective delivery through %s', async mode => {
  if (mode === 'ptc') { await ctx.plugin(SubagentControl); await installReviewTestPtc() }
  const started = Promise.withResolvers<void>()
  const commit = new EventTarget()
  const effects: string[] = []
  ctx.tools.register({ name: 'publish_sample', description: 'Publish the sample',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'boolean' }, render: () => [] },
    execute: async (_, exec) => {
      started.resolve()
      await once(commit, 'publish', { signal: exec.signal })
      effects.push('published')
      return true
    },
  })
  const { run } = await newTeam('Release')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  if (mode === 'ptc') await ctx.agentPresets.select(root, 'ptc')
  const writer = await service.addMember({ runId: run.runId, roleId, displayName: 'writer' })
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  const events: SessionEvent[] = []
  ctx.on('session/event', (session, event) => { if (session.id === root.id) events.push(event) })
  let armed = true
  model.pause = async req => {
    if (armed && req.sessionId === writer.currentSessionId) {
      armed = false
      if (req.tools?.some(t => t.name === 'run_code')) model.program = 'await tools.publish_sample({})'
      else model.nextTool = { name: 'publish_sample' }
    }
  }
  const correction = 'Save only a draft'
  try {
    await service.promptSeat({ seatId: writer.seatId, generation: 1, requestId: crypto.randomUUID(),
      delivery: 'queue', text: 'Publish this sample' })
    await started.promise
    if (mode === 'ptc') {
      model.program = 'const r = await tools.interrupt_agent({agent:"writer"}); ' +
        'if (r.accepted !== true) throw Error("Interrupt was not accepted"); ' +
        'await tools.send_message({agent:"writer", message:"Save only a draft"})'
      await prompt(root.id, 'Stop the writer and send revised instructions')
      expect(events.filter(e => e.type === 'tool/ptc-dispatch').map(e => [e.data.name, e.data.isError]))
        .toEqual([['interrupt_agent', false], ['send_message', false]])
    } else {
      const set = ToolStep.capture(ctx.tools, root)
      const result = await tool(root.id, 'interrupt_agent', { agent: 'writer' }, set)
      expect(result.value, JSON.stringify(result))
        .toEqual({ accepted: true })
      expect((await tool(root.id, 'send_message', { agent: 'writer', message: correction })).isError).toBe(false)
    }
  } finally { commit.dispatchEvent(new Event('publish')) }
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  expect(effects).toEqual([])
  expect(JSON.stringify(request(writer.currentSessionId).messages)).toContain(correction)
})

it('honors caller cancellation before dispatching an interrupt', async () => {
  const { run } = await newTeam('Cancelled request')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const writer = await service.addMember({ runId: run.runId, roleId })
  const set = ToolStep.capture(ctx.tools, root)
  const interrupt = vi.spyOn(ctx.subagents, 'interrupt')
  try {
    expect(set.declarations.some(t => t.name === 'interrupt_agent')).toBe(true)
    const result = tool(root.id, 'interrupt_agent', { agent: writer.currentSessionId }, set,
      AbortSignal.abort(new Error('Caller cancelled')))
    expect(await result.then(r => r.isError, () => true)).toBe(true)
    expect(interrupt).not.toHaveBeenCalled()
  } finally { interrupt.mockRestore() }
})

it.each([
  { name: 'returns while a slow tool ignores cancellation and wakes the member after it finishes', cancellable: false },
  { name: 'preserves an unread message and delivers the redirection after cancelling publication', cancellable: true },
])('$name', async ({ cancellable }) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const publish = new EventTarget()
  let published = false, toolFinished = false
  ctx.tools.register({
    name: 'member_work', description: 'Perform the assigned work',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'boolean' }, render: () => [] },
    execute: async (_, exec) => {
      started.resolve()
      try {
        if (cancellable) {
          await once(publish, 'commit', { signal: exec.signal })
          published = true
        }
        return true
      } finally {
        // Hold the slow tool (or its cancellation cleanup) until after the new instruction is admitted.
        await release.promise
        toolFinished = true
      }
    },
  })
  const { run } = await newTeam('Redirect in flight')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const writer = await service.addMember({ runId: run.runId, roleId, displayName: 'writer' })
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  const events: SessionEvent[] = []
  ctx.on('session/event', (session, event) => { if (session.id === writer.currentSessionId) events.push(event) })
  model.pause = async req => {
    if (req.sessionId !== writer.currentSessionId) return
    model.pause = undefined
    model.nextTool = { name: 'member_work' }
  }
  const old = 'Keep the reference number in the draft'
  const revised = 'Switch to draft only'
  const send = (message: string) => tool(root.id, 'send_message', { agent: 'writer', message })
  const set = ToolStep.capture(ctx.tools, root)
  try {
    await service.promptSeat({ seatId: writer.seatId, generation: 1, delivery: 'queue',
      requestId: crypto.randomUUID(), text: 'Begin the release' })
    await started.promise
    const member = ctx.agents.get(writer.currentSessionId as SessionId)!
    if (cancellable) {
      expect((await send(old)).isError).toBe(false)
      expect(JSON.stringify(member.inbox.nextStep)).toContain(old)
    }
    expect((await tool(root.id, 'interrupt_agent', { agent: 'writer' }, set)).value).toEqual({ accepted: true })
    expect((await send(revised)).isError).toBe(false)
    expect(toolFinished).toBe(false)
    expect(JSON.stringify(member.inbox.nextTurn)).toContain(revised)
    if (cancellable) expect(JSON.stringify(member.inbox.nextStep)).toContain(old)
  } finally {
    publish.dispatchEvent(new Event('commit'))
    release.resolve()
  }
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  expect(toolFinished).toBe(true)
  expect(published).toBe(false)
  const ends = events.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind)
  expect(ends[0]).toBe('aborted')
  expect(ends.at(-1)).toBe('completed')
  const delivered = events.filter(e => e.type === 'user/message' && e.surfaceOp === 'append')
    .map(e => JSON.stringify(e.data))
  const messages = JSON.stringify(request(writer.currentSessionId).messages)
  for (const text of cancellable ? [old, revised] : [revised]) {
    expect(delivered.filter(m => m.includes(text))).toHaveLength(1)
    expect(messages).toContain(text)
  }
})

it('keeps a resumed intermediate parent live until its child is admitted', async () => {
  const { run } = await newTeam('Nested seats')
  const parent = await service.addMember({ runId: run.runId, roleId })
  const parentId = parent.currentSessionId as SessionId
  await vi.waitFor(() => expect(ctx.agents.get(parentId)).toBeUndefined())
  const stopping = Promise.withResolvers<void>()
  const detach = ctx.on('agent/turn-stopping', ({ agent }) => {
    if (agent.id === parentId) stopping.resolve()
  })
  const stopAdmission = ctx.on('agent/created', async ({ agent }) => {
    if (agent.session.header.parentSession === parentId) await stopping.promise
  })
  try {
    const child = await service.addMember({ runId: run.runId, roleId, parentSeatId: parent.seatId })
    expect(child.parentSeatId).toBe(parent.seatId)
    await vi.waitFor(() => expect(ctx.agents.get(parentId)).toBeUndefined())
  } finally {
    stopping.resolve()
    stopAdmission()
    detach()
  }
})

it('routes team mentions by stable seat through the current native tree and isolates rosters', async () => {
  const { run, seats: [lead] } = await newTeam('Mention routing')
  const other = await newTeam('Other team')
  const child = await service.addMember({ runId: run.runId, roleId, displayName: 'dev' })
  const leaf = await service.addMember({ runId: run.runId, roleId, displayName: 'qa', parentSeatId: child.seatId })
  for (const ancestor of [run.rootSessionId, child.currentSessionId])
    expect(await service.teamMessageSender({ sessionId:leaf.currentSessionId,senderId:ancestor })).toMatchObject({fromParent:true})
  expect(await service.teamMessageSender({ sessionId:child.currentSessionId,senderId:leaf.currentSessionId })).toMatchObject({fromParent:false})
  const roster = await service.teamMentionRoster({ sessionId: leaf.currentSessionId })
  expect(roster?.members.map(m => [m.seatId, m.address, m.leader])).toEqual(expect.arrayContaining([
    [lead.seatId, 'lead', true], [child.seatId, 'dev', false], [leaf.seatId, 'dev/qa', false],
  ]))
  expect(await service.teamMentionRoster({ sessionId: 'ordinary' })).toBeNull()
  expect((await service.teamMentionRoster({ sessionId: other.run.rootSessionId }))?.members).toHaveLength(1)
  const reference = `@[Reviewer](role-team:${run.runId}/${leaf.seatId})`
  await prompt(run.rootSessionId, reference)
  expect(JSON.stringify(request(run.rootSessionId))).toContain(reference)
  expect(JSON.stringify(request(run.rootSessionId).messages.filter(m => m.role === "system"))).toContain(leaf.seatId)
  // Native background members unload after a turn. Reply while the delivery has them awake.
  model.pause = async (req) => {
    if (req.sessionId !== leaf.currentSessionId || !JSON.stringify(req.messages).includes('Review the temporary brief')) return
    model.pause = undefined
    const reply = await tool(leaf.currentSessionId, 'send_message', { agent: 'lead', message: 'Temporary brief reviewed' })
    expect(reply.isError).not.toBe(true)
  }
  const sent = await tool(run.rootSessionId, 'send_message', { agent: 'dev/qa', message: 'Review the temporary brief' })
  expect(sent.isError).not.toBe(true)
  await vi.waitFor(() => expect(JSON.stringify(request(run.rootSessionId).messages)).toContain('Temporary brief reviewed'))
  expect(JSON.stringify(request(leaf.currentSessionId).messages.filter(m => m.role === 'system'))).toContain('dev/qa')
  for (const id of [run.rootSessionId, leaf.currentSessionId]) {
    const system = JSON.stringify(request(id).messages.filter(m => m.role === 'system'))
    expect(system).toContain('todo_write')
    expect(system).toContain('release')
    expect(system).toMatch(/latest member reports|最新成员汇报/)
  }
  await service.archiveTeam({ runId: run.runId })
  expect(await service.teamMentionRoster({ sessionId: leaf.currentSessionId })).toBeNull()
})

it('scopes native schedules, delivers to the lead, synchronizes edits and stops active tasks on archive', async () => {
  await ctx.plugin(Schedule)
  await ctx.plugin(ScheduleTools)
  const a = (await newTeam('Timers A')).run,
    b = (await newTeam('Timers B')).run
  const child = await service.addMember({ runId: a.runId, roleId })
  const make = (title: string, seconds: number) =>
    service.createTeamSchedule({
      runId: a.runId,
      title,
      prompt: title,
      timing: { kind: 'after', after_seconds: seconds },
    })
  const timer = await make('Scheduled briefing', 3600)
  expect(service.index.schedules.get(timer.id)?.runId).toBe(a.runId)
  expect((await ctx.schedule.catalog())[0].target).toEqual({
    kind: 'session',
    sessionId: a.rootSessionId,
  })
  expect(await service.teamSchedules({ runId: b.runId })).toEqual([])
  expect(await service.teamArchiveImpact({ runId: a.runId })).toBe(1)
  for (const action of ['pause', 'delete', 'run'] as const)
    await expect(
      service.changeTeamSchedule({
        runId: b.runId,
        id: timer.id,
        expectedUpdatedAt: timer.updatedAt,
        action,
      }),
    ).rejects.toThrow('not found')
  await expect(service.teamScheduleHistory({ runId: b.runId, id: timer.id })).rejects.toThrow(
    'not found',
  )
  await expect(
    service.archiveTeam({ runId: a.runId, expectedActiveSchedules: 0 }),
  ).rejects.toThrow()
  await service.changeTeamSchedule({
    runId: a.runId,
    id: timer.id,
    expectedUpdatedAt: timer.updatedAt,
    action: 'pause',
  })
  expect(await service.teamArchiveImpact({ runId: a.runId })).toBe(0)
  await expect(
    service.changeTeamSchedule({
      runId: a.runId,
      id: timer.id,
      expectedUpdatedAt: timer.updatedAt,
      action: 'delete',
    }),
  ).rejects.toThrow('schedule_conflict')
  const [native] = await ctx.schedule.catalog()
  await ctx.schedule.edit({
    id: native.id,
    action: 'update',
    patch: { title: 'Updated natively', active: true },
  })
  const [current] = await service.teamSchedules({ runId: a.runId })
  expect(current).toMatchObject({ title: 'Updated natively', status: 'active' })
  await service.changeTeamSchedule({
    runId: a.runId,
    id: timer.id,
    expectedUpdatedAt: current.updatedAt,
    action: 'run',
  })
  await vi.waitFor(async () =>
    expect(
      (await service.teamScheduleHistory({ runId: a.runId, id: timer.id })).records,
    ).toHaveLength(1),
  )
  const alarm = await make('Scheduled handoff fixture', 1)
  let sent = false
  model.pause = async (req) => {
    if (
      req.sessionId !== a.rootSessionId ||
      sent ||
      !JSON.stringify(req.messages).includes('Scheduled handoff fixture')
    )
      return
    sent = true
    await tool(a.rootSessionId, 'send_message', {
      agent: child.nativeAgentName,
      message: 'Check the scheduled handoff',
    })
  }
  await vi.waitFor(
    () =>
      expect(JSON.stringify(request(child.currentSessionId).messages)).toContain(
        'Check the scheduled handoff',
      ),
    { timeout: 6000 },
  )
  expect(
    request(child.currentSessionId).tools?.some((t) => /^(team_)?schedule_/.test(t.name)),
  ).toBe(false)
  await vi.waitFor(
    async () =>
      expect(
        (await service.teamScheduleHistory({ runId: a.runId, id: alarm.id })).records[0]?.prompt,
      ).toBe('Scheduled handoff fixture'),
    { timeout: 6000 },
  )
  for (const task of await service.teamSchedules({ runId: a.runId }))
    await service.changeTeamSchedule({
      runId: a.runId,
      id: task.id,
      expectedUpdatedAt: task.updatedAt,
      action: 'delete',
    })
  const bTimer = await service.createTeamSchedule({
    runId: b.runId,
    title: 'B private',
    prompt: 'Secret B',
    timing: { kind: 'daily', daily: { time: '09:00', time_zone: 'UTC' } },
  })
  // A globally retargeted task carries its previous team's prompt and receipts.
  const moved = await ctx.schedule.create({
    title: 'Retargeted',
    prompt: 'private',
    timing: { kind: 'after', after_seconds: 3600 },
    target: { kind: 'session', sessionId: b.rootSessionId as SessionId },
  })
  await ctx.schedule.edit({
    id: moved.id,
    action: 'update',
    patch: { target: { kind: 'session', sessionId: a.rootSessionId as SessionId } },
  })
  expect((await service.teamSchedules({ runId: a.runId })).map((t) => t.id)).not.toContain(moved.id)
  await expect(service.teamScheduleHistory({ runId: a.runId, id: moved.id })).rejects.toThrow(
    'not found',
  )
  await ctx.schedule.edit({ id: moved.id, action: 'delete' })
  await make('Stop on archive', 600)
  await service.archiveTeam({ runId: a.runId, expectedActiveSchedules: 1 })
  expect(await service.teamArchiveImpact({ runId: a.runId })).toBe(0)
  expect((await service.teamSchedules({ runId: b.runId }))[0].id).toBe(bTimer.id)
})

it('limits native PTC schedule access to the calling team and its confirmed lead workflow', async () => {
  await ctx.plugin(Schedule)
  await ctx.plugin(ScheduleTools)
  await ctx.plugin(SubprocessLocal)
  await ctx.plugin(SandboxLocal)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write' })
  await ctx.plugin(NodePtcRuntime, { executionMode: 'persistent-in-memory' })
  await ctx.plugin(AgentPreset, {
    id: 'ptc',
    plugins: [{ id: 'ptc-executor', name: '@deepseek-ai/dsh-tool-registry-ptc' }],
  })
  const { run: a } = await newTeam('PTC A')
  const { run: b } = await newTeam('PTC B')
  const foreign = await service.createTeamSchedule({
    runId: b.runId,
    title: 'Foreign timer',
    prompt: 'foreign text',
    timing: { kind: 'after', after_seconds: 600 },
  })
  const events: SessionEvent[] = []
  ctx.on('session/event', (s, e) => {
    if (s.id === a.rootSessionId) events.push(e)
  })
  const lead = ctx.agents.get(a.rootSessionId as SessionId)!
  const pluginTools = lead.ctx.tools.getAll(lead).filter(t => ['read_team_brief','update_team_brief'].includes(t.name) || t.name.startsWith('team_schedule_'))
  expect(pluginTools).toHaveLength(5)
  for (const def of pluginTools) {
    const schema = def.parameters as { type:string; properties:Record<string,{type:string}> }
    expect(schema.type).toBe('object')
    expect(Reflect.ownKeys(schema)).not.toContain('~standard')
    expect(JSON.stringify(schema)).not.toMatch(/"(?:anyOf|oneOf|nullable|~standard)"/)
    for (const field of Object.values(schema.properties)) expect(['string','number','boolean','array']).toContain(field.type)
  }
  await ctx.agentPresets.select(lead, 'ptc')
  expect(lead.ctx.tools.getAll(lead).map(t => t.name)).toEqual(['run_code'])
  model.program = 'await tools.read_team_brief({}); await tools.update_team_brief({text:"PTC plan"}); ' +
    'await tools.team_schedule_create({title:"Confirmed",prompt:"Inspect fixture",kind:"after",after_seconds:600})'
  await prompt(a.rootSessionId, '确认，十分钟后检查测试数据。')
  expect((await service.teamSchedules({ runId: a.runId })).map((t) => t.title)).toEqual([
    'Confirmed',
  ])
  expect((await service.getTeamBrief({runId:a.runId}))?.text).toBe('PTC plan')
  expect(JSON.stringify(request(a.rootSessionId).messages.filter(m=>m.role==='system'))).toContain('团队简报')
  const foreignDelete = { id: foreign.id, action: 'delete', expectedUpdatedAt: foreign.updatedAt ?? undefined }
  model.program = `await tools.team_schedule_change(${JSON.stringify(foreignDelete)})`
  await prompt(a.rootSessionId, 'Try a foreign id')
  expect(
    events.filter((e) => e.type === 'tool/ptc-dispatch').map((e) => [e.data.name, e.data.isError]),
  ).toEqual([
    ['read_team_brief', false],
    ['update_team_brief', false],
    ['team_schedule_create', false],
    ['team_schedule_change', true],
  ])
  expect((await tool(a.rootSessionId, 'schedule_list', {})).isError).toBe(true)
  expect((await service.teamSchedules({ runId: b.runId }))[0].id).toBe(foreign.id)
})

it('allows a native temporary child under an active seat while retaining team isolation', async () => {
  const { run } = await newTeam('Temporary children')
  const member = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(root)
  const hold = Promise.withResolvers<void>(), started = Promise.withResolvers<void>()
  model.pause = async req => {
    if (req.sessionId === member.currentSessionId) {
      started.resolve()
      await hold.promise
    }
  }
  const id = crypto.randomUUID() as SessionId
  try {
    await service.promptSeat({ seatId: member.seatId, generation: 1, delivery: 'queue',
      requestId: crypto.randomUUID(), text: 'Oversee research' })
    await started.promise
    const parent = ctx.agents.get(member.currentSessionId as SessionId)!
    const child = await ctx.subagents.startActivation({ parent, childId: id, name: 'researcher', label: 'Research',
      provider: 'spawn', delivery: 'parent', maxDepth: 8, prompt: [{ type: 'text', text: 'Report the result' }],
      signal: new AbortController().signal })
    await child.result
    expect(await ctx.subagents.listDescendants(root.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id, parentId: parent.id, kind: 'child' }),
    ]))
    const team = await service.getTeam({runId:run.runId})
    expect(team.formalSessionIds).toContain(member.currentSessionId)
    expect(team.formalSessionIds).not.toContain(id)
    expect(request(id).tools?.some(t => t.name === 'session_search' || t.name === 'team_schedule_create')).toBe(false)
  } finally {
    hold.resolve()
    await ctx.subagents.waitForTreeWork(root)
  }
})

it('stores isolated team briefs atomically and enforces CAS, file boundaries and archival', async () => {
  const { run } = await newTeam('Brief storage')
  const runId = run.runId
  expect((await service.getTeam({ runId })).capabilities).toEqual({ schedules: false })
  const save = (text: string, expectedHash: string | null) => service.saveTeamBrief({ runId, text, expectedHash })
  expect(await service.getTeamBrief({ runId })).toBeNull()
  const path = join(folder, 'teams', runId, 'brief.md')
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  const results = await Promise.all([save('first', null), save('second', null)])
  const current = (await service.getTeamBrief({ runId }))!
  expect(results).toContainEqual({ ok: false, code: 'conflict', current })
  const { createHash } = await import('node:crypto')
  expect(current.hash).toBe(createHash('sha256').update(await readFile(path)).digest('hex'))
  const { TeamBriefs } = await import('../src/host/team-runtime/briefs.js')
  const store = new TeamBriefs({ roles: { root: join(folder, 'roles') } } as never)
  for (const invalid of ['../roles', 'a/b', '', 'a'.repeat(129)]) await expect(store.read(invalid)).rejects.toThrow(/identifier/)
  for (const target of [folder, join(folder, 'teams'), dirname(path)]) {
    await expect(service.createTeam({ roleId, title: 'bad', workspaceCwd: target })).rejects.toThrow(/separate/)
  }
  const member = await service.addMember({ runId, roleId })
  const memberReady = Promise.withResolvers<void>(), memberDone = Promise.withResolvers<void>()
  model.pause = async (req) => {
    if (req.sessionId === member.currentSessionId) {
      memberReady.resolve()
      await memberDone.promise
    }
  }
  await service.promptSeat({
    seatId: member.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'hold member for isolation check',
  })
  await memberReady.promise
  try {
    // Use registered tools so a failure cannot be mistaken for "unknown tool".
    for (const name of ['glob', 'grep', 'apply_patch']) {
      if (ctx.agents.get(member.currentSessionId as SessionId)!.ctx.tools.getAll(ctx.agents.get(member.currentSessionId as SessionId)!).some(t => t.name === name)) continue
      ctx.tools.register({ name, description: name, parameters: { type: 'object' },
        output: { schema: { type: 'string' }, render: () => [] }, execute: async () => 'unexpected' })
    }
    for (const [name, args] of [
      ['read', { file_path: path }], ['write', { file_path: path, content: 'bad' }],
      ['edit', { file_path: path, old_string: current.text, new_string: 'bad' }],
      ['apply_patch', { input: `*** Begin Patch\n*** Delete File: ${path}\n*** End Patch` }],
      ['glob', { path: dirname(path), pattern: '*' }], ['grep', { path: path, pattern: 'first' }],
    ] as const) {
      const result = await tool(member.currentSessionId, name, args)
      expect(result.isError, name).toBe(true)
      expect(JSON.stringify(result.content), name).toMatch(/受保护|private role/)
    }
  } finally {
    memberDone.resolve()
    await ctx.subagents.waitForTreeWork(ctx.agents.get(run.rootSessionId as SessionId)!)
  }
  expect(await service.getTeamBrief({ runId })).toEqual(current)
  expect(await save('   ', current.hash)).toEqual({ ok: true, brief: null })
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(save('字'.repeat(1001), null)).rejects.toThrow(/1000/)
  await expect(save('!'.repeat(12001), null)).rejects.toThrow(/12000/)
  const longBrief = 'deliverable '.repeat(1000)
  expect(longBrief).toHaveLength(12000)
  expect((await save(longBrief, null)).ok).toBe(true)
  await service.archiveTeam({ runId })
  const retained = (await service.getTeamBrief({ runId }))!
  await expect(save('denied', retained.hash)).rejects.toThrow(/not active/)
  await service.deleteTeam({ runId })
  await expect(readdir(dirname(path))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await service.readDocument({ roleId })).not.toBeNull()
})

it('routes steer to the member’s next step and queue to its next turn while a tool is in flight', async () => {
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  const delivered: { text: string, turn: number }[] = []
  let finished = false
  ctx.tools.register({ name: 'slow_fixture', description: 'Hold a tool open', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] },
    execute: async (_, exec) => {
      started.resolve()
      await finish.promise
      exec.signal.throwIfAborted()
      finished = true
      return 'done'
    } })
  const { run } = await newTeam('Seat steering')
  const member = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  let turn = 0
  ctx.on('session/event', (session, event) => {
    if (session.id !== member.currentSessionId) return
    if (event.type === 'turn/start') turn = event.data.turn
    if (event.type === 'user/message' && event.data.source.kind === 'user') {
      for (const part of event.data.content) if (part.type === 'text') delivered.push({ text: part.text, turn })
    }
  })
  const send = (delivery: 'queue' | 'steer', text: string) => service.promptSeat({
    seatId: member.seatId, generation: 1, requestId: crypto.randomUUID(), delivery, text,
  })
  model.nextTool = { name: 'slow_fixture' }
  await send('queue', 'Start the slow operation.')
  try {
    await started.promise
    await send('queue', 'Next assignment.')
    await send('steer', 'Change the current assignment.')
    expect(delivered.map(d => d.text)).toEqual(['Start the slow operation.'])
  } finally {
    finish.resolve()
    await ctx.subagents.waitForTreeWork(root)
  }
  expect(finished).toBe(true)
  const firstTurn = delivered[0].turn
  expect(delivered).toEqual([
    { text: 'Start the slow operation.', turn: firstTurn },
    { text: 'Change the current assignment.', turn: firstTurn },
    { text: 'Next assignment.', turn: firstTurn + 1 },
  ])
})

it('delivers only the latest brief to a running member before its turn ends and later withdraws it', async () => {
  const { run } = await newTeam('Steering')
  const other = await newTeam('Other team')
  const member = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(root)
  const notices: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === member.currentSessionId && event.type === 'user/message' && event.data.source.kind === 'team-brief')
      notices.push(event)
  })
  async function duringMemberStep(edit: () => Promise<void>) {
    const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
    model.pause = async req => {
      if (req.sessionId === member.currentSessionId) {
        started.resolve()
        await resume.promise
      }
    }
    await service.promptSeat({ seatId: member.seatId, generation: 1, delivery: 'queue', text: 'Continue.', requestId: crypto.randomUUID() })
    try {
      await started.promise
      await edit()
    } finally {
      resume.resolve()
      await ctx.subagents.waitForTreeWork(root)
      model.pause = undefined
    }
  }
  const save = async (text: string) => {
    const current = await service.getTeamBrief({ runId: run.runId })
    expect((await service.saveTeamBrief({ runId: run.runId, text, expectedHash: current?.hash ?? null })).ok).toBe(true)
  }
  await duringMemberStep(async () => {
    await save('Publish now')
    await save('Draft only')
  })
  expect(notices).toHaveLength(1)
  expect(JSON.stringify(notices[0])).toContain('Draft only')
  expect(JSON.stringify(notices[0])).not.toContain('Publish now')
  await duringMemberStep(async () => { await save('') })
  expect(notices).toHaveLength(2)
  expect(notices[1]).toMatchObject({ data: { source: { kind: 'team-brief', briefHash: null, updatedBy: 'user' } } })
  expect(model.requests.filter(r => r.sessionId === other.run.rootSessionId).some(r => JSON.stringify(r.messages).includes('Draft only'))).toBe(false)
})

it('places actual brief revisions in the benchmark prefix only', async () => {
  const { installPrefixBrief } = await import('../benchmarks/drivers/prefix-brief.ts')
  let runId = ''
  installPrefixBrief(ctx, () => runId)
  const {run} = await newTeam('prefix control')
  runId = run.runId
  let hash: string | null = null
  const suffixes: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === run.rootSessionId && event.type === 'user/message' && event.data.source.kind === 'team-brief')
      suffixes.push(event)
  })
  for (const text of ['prefix revision one','prefix revision two']) {
    const saved = await service.saveTeamBrief({runId, text, expectedHash:hash})
    if (!saved.ok || !saved.brief) throw new Error('fixture brief save failed')
    hash = saved.brief.hash
    await prompt(run.rootSessionId, 'Continue.')
    const messages = request(run.rootSessionId).messages
    expect(JSON.stringify(messages.filter(m => m.role === 'system').at(-1))).toContain(text)
    expect(suffixes).toHaveLength(0)
  }
})

it('synchronizes one brief suffix per generation, restores after compaction, and persists across restart', async () => {
  const { run } = await newTeam('Brief sync')
  const runId = run.runId, id = run.rootSessionId
  const events: SessionEvent[] = []
  const observe = () => ctx.on('session/event', (s, e) => { if (s.id === id) events.push(e) })
  const notices = () => events.filter(e => e.type === 'user/message' && e.data.source.kind === 'team-brief')
  observe()
  await prompt(id, 'baseline')
  const system = request(id).messages.filter(m => m.role === 'system').map(m => m.content)
  expect(JSON.stringify(system)).toContain('团队简报')
  await service.saveTeamBrief({ runId, text: 'unique-brief-one', expectedHash: null })
  await prompt(id, 'first'); await prompt(id, 'second')
  expect(notices()).toHaveLength(1)
  expect(request(id).messages.filter(m => m.role === 'system').map(m => m.content)).toEqual(system)
  expect((await tool(id, 'update_team_brief', { text: '字'.repeat(1001) })).content).toEqual(expect.arrayContaining([
    expect.objectContaining({ text: expect.stringMatching(/1000.*1001.*workspace files/) }),
  ]))
  const oversized = await tool(id, 'update_team_brief', { text: '字'.repeat(12001) })
  expect(oversized.isError).toBe(true)
  expect(oversized.content).toEqual(expect.arrayContaining([
    expect.objectContaining({ text: expect.stringContaining('12000 raw characters') }),
  ]))
  expect((await tool(id, 'update_team_brief', { text: 'unique-brief-two' })).isError).toBeFalsy()
  await prompt(id, 'no echo')
  expect(notices()).toHaveLength(1)
  const session = ctx.agents.get(id as SessionId)!.session
  const seq = notices()[0].seq
  const compactionId = crypto.randomUUID() as import('@deepseek-ai/dsh-compaction/types').CompactionId
  session.append('compaction/start', { compactionId, turn: null })
  session.append('compaction/summary', { compactionId, summary:[{ type:'text', text:'summary' }],
    shadowedRange:{ start:seq, end:seq }, shadowedSeqs:[seq], shadowedTokenCount:1, provider:'fixture', model:'fixture' })
  session.append('compaction/end', { compactionId, turn: null })
  const leaderGeneration = () => service.index.generations.list().find(g => g.sessionId === id)
  await vi.waitFor(() => expect(leaderGeneration()?.seenBriefHash).toBeNull())
  await prompt(id, 'after compaction'); await prompt(id, 'and again')
  expect(notices()).toHaveLength(2)
  expect(JSON.stringify(notices()[1])).toContain('unique-brief-two')
  const member = await service.addMember({ runId, roleId })
  expect(model.requests.filter(r => r.sessionId === member.currentSessionId)).toHaveLength(0)
  let denied = false
  model.pause = async req => {
    if (req.sessionId === member.currentSessionId)
      denied = Boolean((await tool(member.currentSessionId, 'update_team_brief', { text:'forbidden' })).isError)
  }
  await service.promptSeat({ seatId:member.seatId, generation:1, requestId:crypto.randomUUID(), delivery:'queue',text:'test member scope' })
  await ctx.subagents.waitForTreeWork(ctx.agents.get(id as SessionId)!)
  model.pause = undefined
  const childRequest = request(member.currentSessionId)
  expect(JSON.stringify(childRequest.messages)).toContain('unique-brief-two')
  expect(childRequest.tools?.map(t => t.name)).toContain('read_team_brief')
  expect(childRequest.tools?.map(t => t.name)).not.toContain('update_team_brief')
  expect(denied).toBe(true)
  expect((await service.getTeamBrief({ runId }))?.text).toBe('unique-brief-two')
  const next = await service.resetSeat({ seatId:member.seatId, generation:1, handoff:'' })
  expect(model.requests.filter(r => r.sessionId === next.currentSessionId)).toHaveLength(0)
  await service.promptSeat({ seatId:next.seatId, generation:next.currentGeneration, requestId:crypto.randomUUID(), delivery:'queue', text:'after reset' })
  await ctx.subagents.waitForTreeWork(ctx.agents.get(id as SessionId)!)
  expect(JSON.stringify(model.requests.find(r => r.sessionId === next.currentSessionId)?.messages)).toContain('unique-brief-two')
  await ctx.subagents.waitForTreeWork(ctx.agents.get(id as SessionId)!)
  await ctx.fiber.dispose(); await boot(); observe()
  await prompt(id, 'after restart')
  expect(notices()).toHaveLength(2)
  const previous = (await service.getTeamBrief({ runId }))!
  await service.saveTeamBrief({ runId, expectedHash:previous.hash, text:'third version' })
  await prompt(id, 'new version'); await prompt(id, 'same')
  expect(notices()).toHaveLength(3)
})

it('uses the effective prompt on first entry and after recomposing a managed agent', async () => {
  for (const id of ['standard', 'minimal', 'custom']) await ctx.plugin(AgentPreset, { id, plugins: [] })
  const ordinary = await newTeam('Standard first entry')
  const first = ctx.agents.get(ordinary.run.rootSessionId as SessionId)!
  await ctx.agentPresets.select(first, 'standard')
  await prompt(first.id, 'first standard request')
  const standard = request(first.id).messages
  expect(JSON.stringify(standard.filter(m => m.role === 'system'))).toContain('rule-one')
  expect(JSON.stringify(standard.filter(m => m.role === 'user'))).not.toContain('rule-one')
  const { run } = await newTeam('Custom first entry')
  const id = run.rootSessionId, agent = ctx.agents.get(id as SessionId)!
  await ctx.agentPresets.select(agent, 'custom')
  const complete = agent.ctx.systemPrompt.section({ name:'fixture-complete', order:0, complete:true, text:'custom static prefix' })
  await prompt(id, 'custom first')
  const surface = request(id).messages
  expect(JSON.stringify(surface.filter(m => m.role === 'system'))).not.toContain('rule-one')
  expect(JSON.stringify(surface.filter(m => m.role === 'user'))).toMatch(/rule-one[\s\S]*read_team_brief/)
  complete()
  const registry = ctx.agentPresets
  if ('recompose' in registry && typeof registry.recompose === 'function') {
    await registry.recompose(agent.ctx, 'standard')
    agent.session.append('agent-preset/selected', { agentPreset:'standard' })
    await prompt(id, 'back to standard')
    expect(JSON.stringify(request(id).messages.filter(m => m.role === 'system'))).toContain('rule-one')
    expect(request(id).tools?.map(t => t.name)).not.toContain('session_search')
  } else {
    // 0.4.1 removed recompose and locks the preset once a turn starts.
    await expect(ctx.agentPresets.select(agent, 'standard')).rejects.toMatchObject({ code: 'agent-preset/locked' })
    expect(ctx.agentPresets.composedPreset(agent.ctx)).toBe('custom')
  }
  const min = await newTeam('Minimal first entry')
  const minimal = ctx.agents.get(min.run.rootSessionId as SessionId)!
  await ctx.agentPresets.select(minimal, 'minimal')
  minimal.ctx.systemPrompt.section({ name:'minimal-body', order:0, complete:true, text:'minimal' })
  await prompt(min.run.rootSessionId, 'minimal first')
  expect(JSON.stringify(request(min.run.rootSessionId).messages.filter(m => m.role === 'user'))).toContain('read_team_brief')
})

it('rechecks the brief revision after a different host releases its filesystem lock', async () => {
  const { run: { runId } } = await newTeam('Shared directory')
  const seed = await service.saveTeamBrief({ runId, text:'initial', expectedHash:null })
  if (!seed.ok || !seed.brief) throw Error('No seed brief')
  const dir = join(folder, 'teams', runId)
  // A separate Node process follows the same on-disk writer contract as a second profile.
  const writer = spawn(process.execPath, ['--input-type=module','-e', `
    import lockfile from 'proper-lockfile'
    import { readFile, writeFile, rename } from 'node:fs/promises'
    import { join } from 'node:path'
    const dir = process.argv[1], path = join(dir, 'brief.md')
    const release = await lockfile.lock(dir)
    try {
      const next = (await readFile(path, 'utf8')).replace(/initial$/, 'other profile')
      process.send('locked')
      await new Promise(resolve => process.once('message', resolve))
      await writeFile(path + '.stage', next)
      await rename(path + '.stage', path)
    } finally { await release(); process.disconnect() }
  `, dir], { stdio:['ignore','ignore','inherit','ipc'] })
  const exit = once(writer, 'exit')
  try {
    await Promise.race([once(writer,'message'), exit.then(() => { throw Error('Writer exited before locking') })])
    const pending = service.saveTeamBrief({ runId, expectedHash:seed.brief.hash, text:'stale' })
    const early = await Promise.race([pending.then(() => 'committed'), new Promise(resolve => setTimeout(() => resolve('waiting'), 100))])
    writer.send('commit')
    expect(early).toBe('waiting')
    expect(await pending).toMatchObject({ ok:false,code:'conflict',current:{text:'other profile'} })
    expect(await exit).toEqual([0,null])
    expect(await readdir(dirname(dir))).toEqual([runId])
  } finally {
    if (writer.exitCode === null && writer.signalCode === null) writer.kill()
    await exit
  }
})

it('S2/S4/S5 delivers a peer handoff and a settlement while work continues, then wakes settled seats for a correction', async () => {
  const { run } = await newTeam('Handoffs')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const first = await service.addMember({ runId: run.runId, roleId, displayName: 'first' })
  const second = await service.addMember({ runId: run.runId, roleId, displayName: 'second' })
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  const relays: { to: string; from: string; text: string }[] = []
  const settlements: string[] = []
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message') return
    const { source, content } = event.data
    if (source.kind === 'agent-message') relays.push({ to: session.id, from: source.senderSessionId, text: JSON.stringify(content) })
    if (session.id === root.id && source.kind === 'subagent-settled') settlements.push(source.senderSessionId)
  })

  const mentions = [first, second].map(seat => `@[${seat.displayName}](role-team:${run.runId}/${seat.seatId})`).join(' ')
  await prompt(root.id, mentions + ' Prepare and inspect the sample.')
  expect(JSON.stringify(request(root.id).messages)).toContain(mentions)
  const resume = Promise.withResolvers<void>()
  const handoff = 'Inspect the completed sample.'
  let sent = false
  model.pause = async req => {
    if (req.sessionId === second.currentSessionId) await resume.promise
    if (req.sessionId === first.currentSessionId && !sent) {
      sent = true
      model.nextTool = { name: 'send_message', args: { agent: 'second', message: handoff } }
    }
  }
  try {
    const assignments = await Promise.all(['first', 'second'].map(agent =>
      tool(root.id, 'send_message', { agent, message: 'Work on your part of the sample.' })))
    expect(assignments.every(reply => !reply.isError)).toBe(true)
    await vi.waitFor(() => expect(settlements).toContain(first.currentSessionId))
    expect(ctx.agents.get(second.currentSessionId as SessionId)?.status).toBe('running')
  } finally {
    resume.resolve()
    await ctx.subagents.waitForTreeWork(root)
    await root.whenIdle()
  }
  expect(relays.filter(m => m.from === first.currentSessionId && m.text.includes(handoff)).map(m => m.to)).toEqual([second.currentSessionId])
  for (const seat of [first, second]) expect(ctx.agents.get(seat.currentSessionId as SessionId)).toBeUndefined()

  const followUp = 'The sample location is missing. Send the reference.'
  expect((await tool(root.id, 'send_message', { agent: 'second', message: followUp })).isError).not.toBe(true)
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
  expect(relays.filter(m => m.text.includes(followUp)).map(m => m.to)).toEqual([second.currentSessionId])
  expect(ctx.agents.get(second.currentSessionId as SessionId)).toBeUndefined()

  const correction = 'Switch both samples to the revised brief.'
  const affected = ['first', 'second']
  model.pause = async req => {
    if (req.sessionId === root.id && affected.length && JSON.stringify(req.messages).includes(correction))
      model.nextTool = { name: 'send_message', args: { agent: affected.shift(), message: correction } }
  }
  await prompt(root.id, correction)
  await ctx.subagents.waitForTreeWork(root)
  expect(relays.filter(m => m.from === root.id && m.text.includes(correction)).map(m => m.to).sort())
    .toEqual([first.currentSessionId, second.currentSessionId].sort())
})

it.each(['en', 'zh'] as const)('delivers the %s collaboration contract and allows authorized member task creation', async locale => {
  const en = locale === 'en'
  const { run } = await service.createTeam({ title: 'Contract', roleId, workspaceCwd: cwd, locale })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const member = await service.addMember({ runId: run.runId, roleId })
  await service.addMember({ runId: run.runId, roleId, parentSeatId: member.seatId })
  await ctx.subagents.waitForTreeWork(root)
  await prompt(root.id, 'Inspect brief')
  const briefTool = request(root.id).tools?.find(t => t.name === 'update_team_brief')
  const anchors = en
    ? ['whiteboard', 'short Markdown bullets', '300–500', 'hard limit of 1000', 'agreed rules and user constraints', 'settled trade-offs', 'open questions', 'one-sentence conclusion', 'Never copy checklists', 'temporary process or snapshot IDs', 'keep goals, rules and decisions that still apply']
    : ['白板速览', '短句分条', '300–500', '硬上限 1000', '团队共定的规矩与用户红线', '已拍板的关键取舍', '待决项', '只写一句结论', '严禁抄入检查清单', '临时进程或快照 ID', '保留仍生效的目标、规矩与决定']
  const system = JSON.stringify(request(member.currentSessionId).messages.filter(m => m.role === 'system'))
  const leaderSystem = JSON.stringify(request(root.id).messages.filter(m => m.role === 'system'))
  const initiative = en
    ? ['omissions and hidden assumptions', 'without waiting to be asked', 'verify and report back']
    : ['遗漏和隐含前提', '不等追问', '验证并反馈']
  for (const phrase of initiative) {
    expect(system.split(phrase)).toHaveLength(2)
    expect(leaderSystem).not.toContain(phrase)
  }
  for (const anchor of anchors) {
    expect(system).toContain(anchor)
    expect(briefTool?.description).toContain(anchor)
  }
  const contract = en
    ? ['multi-stage or dependent work needs tracking (leaders and subteam leads create board tasks; others need authorization)',
      'Only when your assignment actually references or owns a board item, read its latest revision',
      'complete when done or release when blocked', 'skip polling the board and report directly',
      'only existing matching todo_write entries',
      'artifact location or failure reference', 'evidence against acceptance criteria', 'open issues, risks and next step']
    : ['多阶段、有依赖或长程协作需要跟踪进度时，由队长或子队负责人建任务板拆解（其他成员仅获授权才建单）',
      '仅当本次任务实际涉及或归属了任务板条目时，停工前再读取最新修订号',
      '完成时 complete、遇阻时 release', '未建单时无需空查任务板，直接汇报',
      '仅当 todo_write 已有对应项',
      '产物位置或失败记录引用', '对照验收项的依据', '未决项、风险与下一步']
  const wakePolicy = en
    ? ['final result to your direct parent, put the complete report in your final reply and stop',
      'do not also send_message them', 'Use send_message only for immediate action: assignments, peer handoffs, blocker decisions, or agreed sample/milestone approvals',
      'only to the next actor without copying parent or lead', 'keep your closing note brief after a peer handoff',
      'Never wake a stopped seat just to acknowledge', 'immediately to all affected seats, even those needing to resume',
      'Never interrupt normal progress', 'one affected descendant', 'Send revised instructions directly with send_message',
      'Await running members’ final reports or settlement without nudging', 'only when all relevant seats are inactive and delivery is missing']
    : ['向直接上级交付最终结果时，直接把完整终稿作为本轮最终回复并停工',
      '勿再额外用 send_message 重复发送', '仅需对方立即行动时才用 send_message 按准确 address 派单、同级交接、遇阻裁决或约定的校样/阶段审批',
      '只发给接棒者、本轮不抄送上级或队长', '交接后收尾回复保持简短',
      '勿用“收到”“谢谢”唤醒', '立即通知每位受影响成员，包括需复工者',
      '正常推进严禁打断', '停止单个受影响下属', '直接用 send_message 发送新指令',
      '仍在运行就等结束通知或终态汇报，不催促', '仅相关成员均已停工且缺交付才追问']
  for (const rule of [...contract, ...wakePolicy]) expect(system).toContain(rule)

  // This fixture stands in for the optional host skill tool, so the check stays offline.
  const skill = vi.fn(async () => 'sample guide')
  ctx.tools.register({ name: 'skill', description: 'Open a local sample guide', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] }, execute: skill })
  const calls = [
    { name: 'skill' },
    { name: 'team_task_create', args: { subject: 'Sample', description: 'Check the approved sample.' } },
  ]
  model.pause = async req => {
    if (req.sessionId === member.currentSessionId) model.nextTool = calls.shift()
  }
  await service.promptSeat({ seatId: member.seatId, generation: 1, delivery: 'queue', text: 'Create a sample task.', requestId: crypto.randomUUID() })
  await vi.waitFor(() => expect(ctx.agentTeams.listTasks(root).map(task => task.subject)).toContain('Sample'))
  await ctx.subagents.waitForTreeWork(root)
  expect(skill).toHaveBeenCalledOnce()
})

it.each(['en', 'zh'] as const)('keeps sample acceptance checks in the %s delegation policy and custom text intact', async locale => {
  const { run } = await newTeam('Policies')
  const notice = (leaderPolicy: NonNullable<typeof run.leaderPolicy>) =>
    policyNotice({ ...run, locale, leaderPolicy }, null)!.content
  const delegate = JSON.stringify(notice({ mode: 'delegate' }))
  const professionalChecks = locale === 'en'
    ? ['Specify the goal', 'choose their own lines of inquiry, tools and verification steps', 'challenge key assumptions', 'Close gaps or qualify the conclusion']
    : ['写明目标', '自主选择探索方向、工具和验证步骤', '质疑关键假设', '补齐缺口或限定结论']
  for (const phrase of professionalChecks) expect(delegate).toContain(phrase)
  const rules = locale === 'en'
    ? ['distinct scope, deliverable format and location', 'verifiable acceptance criteria', 'Check a sample or first milestone',
      'against the goal and brief', 'irreversible external actions, major criteria disputes or a requested preview',
      'Check handoffs', 'deliverables and originals you own and can access', 'quick facts and one-step confirmations',
      'Delegate specialist work to matching members first',
      'Share a workspace, host tools and MCP servers',
      'Treat second-person instructions as team work unless personal execution is requested',
      'sets or changes team-wide limits or acceptance criteria', 'the main goal or stage shifts', 'a key sample is approved',
      'refresh the current stage and stale progress while keeping goals, rules and decisions that still apply', 'Refresh a stale brief before the next parallel batch',
      'Handle simple one-step work with no matching specialist yourself', 'Honor explicit requests to execute personally']
    : ['各自负责的范围、交付形式与位置', '可核对的验收标准', '先交小样或首阶段产物', '对照目标和简报验收',
      '不可逆外部动作、重大口径分歧或用户明确要求先审样', '跨成员依赖', '仅对自己负责且能访问的交付物和原件', '事实快问和单步确认',
      '优先把专项工作交给匹配成员，默认不替代专责成员亲自下场执行',
      '共享同一工作目录及宿主工具与 MCP 服务',
      '用户发给队长的步骤清单或外部指南里的“你去做”默认由团队协作完成',
      '用户确立或变更全队红线或验收口径', '主线或阶段切换', '关键样板定稿', '保留仍生效的全局目标、规矩与决定', '派发新一波并行任务前',
      '没有匹配专责的简单单步任务自行完成', '用户明确要求亲自执行时照办']
  const verification = locale === 'en'
    ? ['reuse documented passing evidence for unchanged scope and versions', 'Retest only changed or uncovered parts',
      'Send specific counterevidence to the owner as a question', 'once across all levels']
    : ['跨成员依赖核对交接处，复用同版本、同范围的通过证据', '补验变更或未覆盖部分',
      '附证据向负责人提问，由其决定', '全程只指派一次，不逐层追加']
  expect(delegate).not.toMatch(/关键结论存疑|亲查相关原件或原始数据|doubtful conclusions|Verify originals/)
  for (const rule of [...rules, ...verification]) expect(delegate).toContain(rule)
  const balanced = JSON.stringify(notice({ mode: 'balanced' }))
  expect(balanced).toContain(locale === 'en' ? 'ownership, deliverables and acceptance criteria' : '归属边界、交付物与验收标准')
  expect(balanced).toContain(locale === 'en' ? 'Answer simple questions directly' : '简单问题直接答复')
  expect(balanced).not.toContain(rules[2])
  expect(balanced).not.toContain(rules[8])
  const priority = locale === 'en' ? 'The user’s latest direct instruction always takes precedence.' : '用户最新直接指令始终优先。'
  expect(notice({ mode: 'custom', customText: 'Custom rule' })).toEqual([
    { type: 'text', text: '<team-leader-policy mode="custom">\nCustom rule\n' + priority + '\n</team-leader-policy>' },
  ])
})

it('delivers changed leader policies as committed suffixes only to team seats with collaborators', async () => {
  const { run } = await newTeam('Policy sync')
  const { runId, rootSessionId: id } = run
  const root = ctx.agents.get(id as SessionId)!
  const finish = async () => {
    await ctx.subagents.waitForTreeWork(root)
    await root.whenIdle() // Child settlement can wake the parent for one last turn.
  }
  const events: { id: string; mode: string; seq: SessionEvent['seq']; text: string }[] = []
  const observe = () => ctx.on('session/event', (session, event) => {
    if (event.type === 'user/message' && event.data.source.kind === 'team-policy')
      events.push({ id: session.id, seq: event.seq, mode: event.data.source.mode, text: JSON.stringify(event.data.content) })
  })
  const from = (sessionId: string) => events.filter(e => e.id === sessionId)
  observe()
  await prompt(id, 'solo')
  expect(events).toEqual([])
  expect(run.leaderPolicy).toBeUndefined()
  const deputy = await service.addMember({ runId, roleId, displayName: 'Deputy' })
  await finish()
  expect(from(deputy.currentSessionId)).toEqual([])
  const leaf = await service.addMember({ runId, roleId, displayName: 'Leaf', parentSeatId: deputy.seatId })
  await finish()
  const delegate = async () => {
    await service.promptSeat({ seatId: deputy.seatId, generation: 1, delivery: 'queue', text: 'review', requestId: crypto.randomUUID() })
    await finish()
  }
  await delegate()
  await prompt(id, 'baseline')
  expect(from(id).map(e => e.mode)).toEqual(['delegate'])
  const clarificationRule = '缺关键目标、约束、预算、时限或验收标准时，先向用户澄清并确认。'
  expect(from(id)[0]?.text).toContain(clarificationRule)
  expect(from(deputy.currentSessionId).map(e => e.mode)).toEqual(['delegate'])
  expect(from(leaf.currentSessionId)).toEqual([])
  const system = () => Buffer.from(JSON.stringify(request(id).messages.filter(m => m.role === 'system')))
  const before = system()
  expect(before.toString()).not.toContain(clarificationRule)
  for (const customText of [undefined, '  ', 'x'.repeat(1201)]) {
    await expect(service.updateLeaderPolicy({ runId, policy: { mode: 'custom', customText } })).rejects.toThrow()
  }
  await service.updateLeaderPolicy({ runId, policy: { mode: 'balanced' } })
  await prompt(id, 'changed'); await prompt(id, 'unchanged')
  expect(from(id).map(e => e.mode)).toEqual(['delegate', 'balanced'])
  expect(system().equals(before)).toBe(true)
  const customText = 'unique-consultation-rule'
  const policy = { mode: 'custom' as const, customText }
  expect((await service.updateLeaderPolicy({ runId, policy })).leaderPolicy).toEqual(policy)
  await service.saveTeamBrief({ runId, text:'concurrent brief', expectedHash:null })
  await prompt(id, 'sync both')
  expect(JSON.stringify(request(id).messages)).toContain('concurrent brief')
  expect(from(id).at(-1)?.text).toContain(customText)
  expect(system().equals(before)).toBe(true)
  await delegate()
  expect(from(deputy.currentSessionId).map(e => e.mode)).toEqual(['delegate', 'custom'])
  expect(from(leaf.currentSessionId)).toEqual([])
  const seq = from(id).at(-1)!.seq
  const compactionId = crypto.randomUUID() as import('@deepseek-ai/dsh-compaction/types').CompactionId
  root.session.append('compaction/start', { compactionId, turn: null })
  root.session.append('compaction/summary', { compactionId, summary:[{ type:'text', text:'summary' }],
    shadowedRange:{ start:seq, end:seq }, shadowedSeqs:[seq], shadowedTokenCount:1, provider:'fixture', model:'fixture' })
  root.session.append('compaction/end', { compactionId, turn:null })
  await prompt(id, 'after compaction'); await prompt(id, 'again')
  expect(from(id).map(e => e.mode)).toEqual(['delegate', 'balanced', 'custom', 'custom'])
  await ctx.fiber.dispose(); await boot(); observe()
  await prompt(id, 'after restart')
  expect(from(id)).toHaveLength(4)
  await service.archiveTeam({ runId })
  await expect(service.updateLeaderPolicy({ runId, policy: { mode: 'balanced' } })).rejects.toThrow(/not active/)
})

async function installReviewTestPtc() {
  await ctx.plugin(SubprocessLocal)
  await ctx.plugin(SandboxLocal)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write' })
  await ctx.plugin(NodePtcRuntime, { executionMode: 'persistent-in-memory' })
  await ctx.plugin(AgentPreset, {
    id: 'ptc',
    plugins: [{ id: 'ptc-executor', name: '@deepseek-ai/dsh-tool-registry-ptc' }],
  })
}

async function humanMessage(sessionId: string, text: string) {
  const requestId = crypto.randomUUID() as import('@deepseek-ai/dsh-api-session-controller').SessionPromptRequest['requestId']
  await ctx.sessionController.prompt({ sessionId: sessionId as SessionId, requestId, mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
  await ctx.agents.get(sessionId as SessionId)!.whenIdle()
}
const reviewToken = (id: string) => '@[Team](role-team-review:' + id + ')'

it('grants team review only from an admitted human mention; restores grants only in the same coaching session', async () => {
  const a = await newTeam('Quoted A'), b = await newTeam('Private B')
  const { sessionId } = await service.createTraining({ roleId, mode: 'debrief', sourceRunId: b.run.runId, locale: 'en' })
  const runId = a.run.runId, raw = reviewToken(runId)
  const read = () => tool(sessionId, 'inspect_team_overview', { runId })
  const transcript = () => tool(sessionId, 'read_team_transcript', { runId })
  expect(await read()).toMatchObject({ isError: true })
  expect(await transcript()).toMatchObject({ isError: true })
  const agent = ctx.agents.get(sessionId as SessionId)!
  // A simulated internal injection can even carry a plain user kind; it lacks human prompt admission.
  agent.inject(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: raw }] }))
  await prompt(sessionId, 'Continue')
  expect(await read()).toMatchObject({ isError: true })
  ctx.tools.register({ name: 'review_fixture', description: 'Offline fixture', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: raw }] }, execute: async () => raw })
  model.nextTool = { name: 'review_fixture' }
  model.reply = raw
  await humanMessage(sessionId, 'Echo the fixture')
  model.reply = 'ok'
  const cut = await ctx.sessionQuery.readSession(sessionId as SessionId)
  for (const type of ['assistant/message', 'tool/result'])
    expect(cut.events.some(e => e.type === type && JSON.stringify(e.data).includes(raw))).toBe(true)
  expect(await transcript()).toMatchObject({ isError: true })
  await humanMessage(sessionId, raw)
  expect(await read()).toMatchObject({ isError: false, value: { runId } })
  for (const name of ['inspect_team_overview', 'read_team_transcript']) {
    expect(await tool(sessionId, name, { runId: b.run.runId })).toMatchObject({ isError: true })
  }
  expect(await tool(sessionId, 'read_team_transcript', { runId, seatId: b.seats[0].seatId })).toMatchObject({ isError: true })
  expect(await tool(sessionId, 'session_search', {})).toMatchObject({ isError: true })
  await ctx.sessionPersistence.flush()
  await ctx.fiber.dispose()
  await boot()
  await humanMessage(sessionId, 'Continue the review')
  expect(latestRoleSection(request(sessionId))).toContain('Teams authorized for read-only review')
  expect(await transcript()).toMatchObject({ isError: false, value: { seatId: a.seats[0].seatId } })
  const fresh = await service.createTraining({ roleId, mode: 'coach' })
  expect(await tool(fresh.sessionId, 'inspect_team_overview', { runId })).toMatchObject({ isError: true })
})

it('ranks involved teams first and reads the archived leader, own seat, and teammate with bounded transcript pages', async () => {
  const otherRole = 'writer'
  await service.saveDocument({ roleId: otherRole, expectedHash: null, text: serializeMarkdown({ id: otherRole, name: 'Writer' }, 'Write') })
  const team = await service.createTeam({ title: 'Research', roleId: otherRole, workspaceCwd: cwd })
  const runId = team.run.runId
  const self = await service.addMember({ runId, roleId }), peer = await service.addMember({ runId, roleId: otherRole })
  await ctx.subagents.waitForTreeWork(ctx.agents.get(team.run.rootSessionId as SessionId)!)
  await ctx.agents.get(team.run.rootSessionId as SessionId)!.whenIdle()
  await service.saveTeamBrief({ runId, expectedHash: null, text: 'Compare two datasets' })
  await ctx.agentTeams.createTask(ctx.agents.get(team.run.rootSessionId as SessionId)!, { subject: 'Verify sample', description: 'Check fixtures' })
  const other = await service.createTeam({ title: 'Unrelated', roleId: otherRole, workspaceCwd: cwd })
  const other2 = await service.createTeam({ title: 'Another', roleId: otherRole, workspaceCwd: cwd })
  await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(Date.parse(other2.run.updatedAt ?? other2.run.createdAt)))
  await service.renameTeam({ runId: other.run.runId, title: 'More recent' })
  for (const [s, text] of [[self, 'Self notes'], [peer, 'Peer notes']] as const) {
    await service.promptSeat({ seatId: s.seatId, generation: 1, delivery: 'queue', text, requestId: crypto.randomUUID() })
    await ctx.subagents.waitForTreeWork(ctx.agents.get(team.run.rootSessionId as SessionId)!)
  }
  const root = ctx.agents.get(team.run.rootSessionId as SessionId)!
  await root.whenIdle()
  await humanMessage(root.id, 'Large ' + '"\\'.repeat(12000))
  await humanMessage(root.id, 'Final question')
  await service.archiveTeam({ runId })
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  expect(await service.trainingReviewTeams({ sessionId: 'ordinary' })).toEqual([])
  const candidates = await service.trainingReviewTeams({ sessionId })
  expect(candidates.map(c => c.runId)).toEqual([runId, other.run.runId, other2.run.runId])
  expect(candidates[0]).toMatchObject({ status: 'archived', memberCount: 3, includesRole: true })
  await humanMessage(sessionId, reviewToken(runId))
  const overview = await tool(sessionId, 'inspect_team_overview', { runId })
  expect(overview).toMatchObject({ isError: false, value: { workspaceCwd: cwd, brief: 'Compare two datasets',
    taskBoard: { tasks: expect.arrayContaining([expect.objectContaining({ subject: 'Verify sample' })]) },
    seats: expect.arrayContaining([
      expect.objectContaining({ seatId: self.seatId, isLeader: false, isSelf: true }),
      expect.objectContaining({ seatId: peer.seatId, isLeader: false, isSelf: false }),
      expect.objectContaining({ seatId: team.seats[0].seatId, isLeader: true, isSelf: false }),
    ]) } })
  for (const [s, term] of [[self, 'Self notes'], [peer, 'Peer notes']] as const) {
    const page = await tool(sessionId, 'read_team_transcript', { runId, seatId: s.seatId })
    expect(page.isError).toBe(false)
    expect(JSON.stringify(page.value)).toContain(term)
  }
  const page = async (fromTurn: number, limit: number) => {
    const r = await tool(sessionId, 'read_team_transcript', { runId, fromTurn, limit })
    expect(r.isError).toBe(false)
    return r.value as { totalTurns: number; nextTurn: number | null; hasMore: boolean; turns: { turn: number; text: string; truncated?: boolean }[] }
  }
  const { totalTurns } = await page(1, 1)
  const large = await page(totalTurns - 1, 5)
  expect(JSON.stringify(large).length).toBeLessThanOrEqual(16000)
  expect(large).toMatchObject({ hasMore: true, nextTurn: totalTurns, turns: [{ truncated: true }] })
  const last = await page(totalTurns, 5)
  expect(last).toMatchObject({ hasMore: false, nextTurn: null, turns: [{ text: 'user: Final question\nassistant: ok' }] })
  expect(await tool(sessionId, 'read_team_transcript', { runId, limit: 16 })).toMatchObject({ isError: true })
  const saved = await tool(sessionId, 'remember_experience', { ...memoryFields, body: 'Compare one fixture per dataset.' })
  expect(saved).toMatchObject({ isError: false, meta: { changes: [{ hunks: [{ lines: ['+Compare one fixture per dataset.'] }] }] } })
})

it('runs both read tools through PTC in the granting turn and keeps replaced generations separate', async () => {
  const { run } = await newTeam('Multi-generation')
  const first = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(root)
  await service.promptSeat({ seatId: first.seatId, generation: 1, delivery: 'queue', requestId: crypto.randomUUID(), text: 'OLD-GENERATION' })
  await ctx.subagents.waitForTreeWork(root)
  const current = await service.resetSeat({ seatId: first.seatId, generation: 1, handoff: '' })
  await ctx.subagents.waitForTreeWork(root)
  await service.promptSeat({ seatId: first.seatId, generation: 2, delivery: 'queue', requestId: crypto.randomUUID(), text: 'NEW-GENERATION' })
  await ctx.subagents.waitForTreeWork(root)
  await installReviewTestPtc()
  const training = await service.createTraining({ roleId, mode: 'coach' })
  const agent = ctx.agents.get(training.sessionId as SessionId)!
  await ctx.agentPresets.select(agent, 'ptc')
  const args = { runId: run.runId, seatId: first.seatId }
  model.program = `
    await tools.inspect_team_overview({ runId: ${JSON.stringify(run.runId)} })
    await tools.read_team_transcript(${JSON.stringify(args)})
  `
  await humanMessage(training.sessionId, reviewToken(run.runId))
  const history = await ctx.sessionQuery.readSession(agent.id)
  const nested = history.events.filter(e => e.type === 'tool/ptc-dispatch').map(e => e.data)
  expect(nested.map(d => [d.name, d.isError])).toEqual([['inspect_team_overview', false], ['read_team_transcript', false]])
  const json = (d: typeof nested[number]) => JSON.parse(d.content.map(b => b.type === 'text' ? b.text : '').join(''))
  expect(json(nested[0]).seats).toContainEqual(expect.objectContaining({ seatId: first.seatId, currentGeneration: 2,
    generations: [expect.objectContaining({ generation: 1, sessionId: first.currentSessionId, totalTurns: expect.any(Number) }),
      expect.objectContaining({ generation: 2, sessionId: current.currentSessionId, totalTurns: expect.any(Number) })] }))
  expect(json(nested[1])).toMatchObject({ seatId: first.seatId, generation: 2 })
  expect(JSON.stringify(nested[1].content)).toContain('NEW-GENERATION')
  expect(JSON.stringify(nested[1].content)).not.toContain('OLD-GENERATION')
})

function registerSkillTool() {
  return ctx.tools.register({ name: 'skill', description: 'Read a skill', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] }, execute: async () => '' })
}

it('M3 serves adopted experience bodies through the native scoped registry alongside inherited skills', async () => {
  await ctx.plugin(SkillRegistry)
  registerSkillTool()
  const note = async (id: string, forRole: string, body: string) => {
    const ref = { roleId: forRole, memoryId: id }
    const old = await service.readDocument(ref)
    const result = await service.saveDocument({ ...ref, expectedHash: old?.hash ?? null,
      text: serializeMarkdown({ id, title: 'PDF form', when: 'Editing a claim', ...(id === 'claim' && { load: 'always' }),
        scope: 'role_long_term', createdAt: '2026-06-01T00:00:00Z' }, body) })
    expect(result.ok).toBe(true)
  }
  ctx.skills.register({ name: 'role-exp-claim', description: 'Workspace guide', source: 'project-dsh', content: 'workspace original' })
  await note('claim', roleId, 'original rule')
  const a = await newTeam('A')
  const first = ctx.agents.get(a.run.rootSessionId as SessionId)!
  const childRole = 'editor'
  await service.saveDocument({ roleId: childRole, text: serializeMarkdown({ id: childRole, name: 'Editor' }, ''), expectedHash: null })
  await note('editor_rule', childRole, 'private to editor')
  const member = await service.addMember({ runId: a.run.runId, parentSeatId: a.run.leaderSeatId, roleId: childRole })
  const opened = Promise.withResolvers<void>(), secondOpened = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  model.pause = async req => {
    if (req.sessionId === first.id) { opened.resolve(); await resume.promise }
    if (req.sessionId === member.currentSessionId) { secondOpened.resolve(); await resume.promise }
  }
  const running = prompt(first.id, 'start')
  await service.promptSeat({
    seatId: member.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'start child',
  })
  await Promise.all([opened.promise, secondOpened.promise])
  const second = ctx.agents.get(member.currentSessionId as SessionId)!
  try {
    const catalog = await ctx.skills.list({ scope: first })
    const card = catalog.find(s => s.provider === 'role-team-experience')!
    expect(card).toMatchObject({ name: 'role-exp-claim-2', whenToUse: 'Editing a claim',
      invocation: { modelInvocable: true, userInvocable: false } })
    const get = () => ctx.skills.get(card.name, { scope: first })
    expect((await get())?.content).toBe('PDF form\noriginal rule')
    expect((await ctx.skills.get('role-exp-claim', { scope: first }))?.content).toBe('workspace original')
    expect(JSON.stringify(request(first.id).messages)).toContain('role-exp-*')
    expect(JSON.stringify(request(first.id).messages)).not.toContain('original rule')
    const other = await ctx.skills.list({ scope: second })
    const otherCard = other.find(s => s.provider === 'role-team-experience')!
    expect((await ctx.skills.get(otherCard.name, { scope: second }))?.content).toBe('PDF form\nprivate to editor')
    expect(await ctx.skills.get(card.name, { scope: second })).toBeUndefined()
    expect(await ctx.skills.get(otherCard.name, { scope: first })).toBeUndefined()
    expect(await ctx.skills.get(card.name)).toBeUndefined()
    await note('claim', roleId, 'adopted next turn')
    await note('another', roleId, 'PDF form\nnew scoped skill')
    expect((await get())?.content).toBe('PDF form\noriginal rule')
    expect(await ctx.skills.get('role-exp-another', { scope: first })).toBeUndefined()
  } finally {
    resume.resolve()
    await running
    await ctx.subagents.waitForTreeWork(first)
  }
  await prompt(first.id, 'next turn')
  expect((await ctx.skills.get('role-exp-claim-2', { scope: first }))?.content).toBe('PDF form\nadopted next turn')
  expect((await ctx.skills.get('role-exp-another', { scope: first }))?.content).toBe('PDF form\nnew scoped skill')
  await service.rememberExperience({ ...memoryFields, roleId: childRole, title: 'Always', body: 'x'.repeat(17000), load: 'always' })
  await note('editor_rule', childRole, 'revision for reset')
  const replacement = await service.resetSeat({ seatId: member.seatId, generation: 1, handoff: 'resume editing' })
  const resetOpened = Promise.withResolvers<void>(), resetResume = Promise.withResolvers<void>()
  model.pause = async req => {
    if (req.sessionId === replacement.currentSessionId) { resetOpened.resolve(); await resetResume.promise }
  }
  await service.promptSeat({ seatId: replacement.seatId, generation: replacement.currentGeneration,
    delivery: 'queue', requestId: crypto.randomUUID(), text: 'resume' })
  await resetOpened.promise
  const reset = ctx.agents.get(replacement.currentSessionId as SessionId)!
  try {
    const card = (await ctx.skills.list({ scope: reset })).find(s => s.name.startsWith('role-exp-editor-rule-'))!
    expect((await ctx.skills.get(card.name, { scope: reset }))?.content).toBe('PDF form\nrevision for reset')
  } finally {
    resetResume.resolve()
    await reset.whenIdle()
  }
  const resetPrompt = JSON.stringify(request(reset.id).messages)
  expect(resetPrompt).not.toMatch(/x{100,}/)
  expect(resetPrompt).toContain('另有 2 条 role-exp-* 角色经验。先查看当前任务输入确认具体场景，再仅对描述命中的条目用 skill 查阅全文。')
  expect(resetPrompt).toContain('resume editing')
})

it.each(['missing service', 'missing tool', 'hidden tool'])('M3 falls back to bounded inline text with %s', async (mode) => {
  if (mode !== 'missing service') await ctx.plugin(SkillRegistry)
  if (mode !== 'missing tool') registerSkillTool()
  const body = 'x'.repeat(17000) + 'end-of-card'
  await service.rememberExperience({ ...memoryFields, roleId, body, title: 'Long card', load: 'on_demand' })
  const team = await newTeam('Fallback')
  const agent = ctx.agents.get(team.run.rootSessionId as SessionId)!
  if (mode === 'hidden tool') agent.ctx.tools.restrict({ deny: ['skill'] })
  await prompt(agent.id, 'check')
  const messages = JSON.stringify(request(agent.id).messages)
  expect(messages.match(/x{100,}/)?.[0]).toHaveLength(16000 - 'Long card — Checking fixtures\n'.length)
  expect(messages).not.toContain('end-of-card')
  expect(messages).not.toContain('role-exp-*')
  if (mode !== 'missing service') expect(await ctx.skills.list({ scope: agent })).toEqual([])
})

it('accepts old RPC load values, writes on_demand and deduplicates legacy files by trigger', async () => {
  const input = { roleId, ...memoryFields, body: 'Keep the original invoice' }
  const legacy = runtimeMethods.rememberExperience[0].parse({ ...input, load: 'always' })
  const memoryId = await service.rememberExperience(legacy)
  const ref = { roleId, memoryId }
  const file = (await service.readDocument(ref))!
  expect(file.text).toContain('load: on_demand')
  const oldText = file.text.replace('load: on_demand', 'load: always')
  expect(await service.saveDocument({ ...ref, text: oldText, expectedHash: file.hash })).toMatchObject({ ok: true })
  expect(await service.rememberExperience(input)).toBe(memoryId)
  expect((await service.readDocument(ref))?.text).toBe(oldText)
  await expect(service.rememberExperience({ ...input, when: 'A different situation' })).rejects.toThrow('different trigger')
})

it('M3 coaches layer experiences through role-exp-* skills on demand and metadata-only revisions return a routing diff', async () => {
  await ctx.plugin(SkillRegistry)
  registerSkillTool()
  const training = await service.createTraining({ roleId, mode: 'coach' })
  const { sessionId } = training
  const body = 'a'.repeat(17000) + 'first-end'
  const secondBody = 'b'.repeat(17000) + 'second-end'
  await tool(sessionId, 'remember_experience', { ...memoryFields, body, when: 'old trigger' })
  await tool(sessionId, 'remember_experience', { ...memoryFields, body: secondBody })
  const agent = ctx.agents.get(sessionId as SessionId)!
  const text = (await agent.ctx.systemPrompt.assemble({ scope: agent })).sections.find(s => s.name === 'role-team-role')!.text
  expect(text).not.toContain('on_demand')
  expect(text).toContain('role-exp-*')
  // Full experience bodies are served via scoped role-exp-* skills instead of bloating the static coaching prompt.
  expect(text).not.toContain('first-end')
  expect(text).not.toContain('second-end')
  const cards = (await service.readSnapshot(roleId, 3)).memories
  const firstCard = cards.find(m => m.body === body)!
  const secondCard = cards.find(m => m.body === secondBody)!
  const catalog = await ctx.skills.list({ scope: agent })
  const firstSkill = catalog.find(s => s.name === 'role-exp-' + firstCard.meta.id)!
  const secondSkill = catalog.find(s => s.name === 'role-exp-' + secondCard.meta.id)!
  expect(firstSkill.description).toContain(firstCard.meta.id)
  expect(firstSkill.description).toContain('old trigger')
  expect(secondSkill.description).toContain(secondCard.meta.id)
  // Scoped skills return full untruncated bodies (beyond 16KB) and include [memoryId: ...].
  const firstContent = (await ctx.skills.get(firstSkill.name, { scope: agent }))?.content ?? ''
  const secondContent = (await ctx.skills.get(secondSkill.name, { scope: agent }))?.content ?? ''
  expect(firstContent).toContain('[memoryId: ' + firstCard.meta.id + ']')
  expect(firstContent).toContain('first-end')
  expect(secondContent).toContain('second-end')
  // Coaching tools accept either exact memoryId or role-exp-<memoryId> skill name seamlessly.
  const { meta } = firstCard
  const args = { memoryId: 'role-exp-' + meta.id, title: meta.title, body, when: 'new trigger' }
  expect(await tool(sessionId, 'revise_experience', args)).toMatchObject({
    isError: false, meta: { changes: [{ routingHunks: [{ lines: ['-when: old trigger', '+when: new trigger'] }] }] },
  })
  const updatedCatalog = await ctx.skills.list({ scope: agent })
  expect(updatedCatalog.find(s => s.name === firstSkill.name)?.description).toContain('new trigger')
  for (const [name, fields] of [['revise_experience', { ...args, memoryId: meta.id }], ['remember_experience', { ...memoryFields, body: 'another entry' }]] as const) {
    expect((await tool(sessionId, name, { ...fields, when: 'For every bash result, check the exit code.' })).isError).toBe(false)
  }
  expect((await service.readSnapshot(roleId, 4)).memories.find(m => m.meta.id === meta.id)?.meta).toMatchObject({ load: 'on_demand', when: 'new trigger' })
  // External edit conflict refreshes the scoped skill registry and delete_experience removes the skill.
  const secondFile = (await service.readDocument({ roleId, memoryId: secondCard.meta.id }))!
  await writeFile(join(folder, 'roles', roleId, 'memories', secondCard.meta.id + '.md'), secondFile.text.replace('second-end', 'external-tail'))
  expect(await tool(sessionId, 'delete_experience', { memoryId: secondSkill.name })).toMatchObject({ isError: true })
  expect((await ctx.skills.get(secondSkill.name, { scope: agent }))?.content).toContain('external-tail')
  expect(await tool(sessionId, 'delete_experience', { memoryId: secondSkill.name })).toMatchObject({ isError: false })
  expect(await ctx.skills.get(secondSkill.name, { scope: agent })).toBeUndefined()
})

it.each(['remember_experience', 'revise_experience'])('requires complete routing and a title for %s before publishing', async name => {
  const memoryId = await service.rememberExperience({ roleId, ...memoryFields, body: 'Original rule' })
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  const before = await service.readDocument({ roleId, memoryId })
  const versions = await service.listRoles()
  const fields = { ...memoryFields, ...(name === 'revise_experience' && { memoryId }), body: 'Updated rule' }
  for (const invalid of [{ title: undefined }, { title: '  ' }, { when: undefined }, { when: '  ' },
    { load: 'always' }, { load: 'auto' }, { title: 'x'.repeat(161) }, { when: 'a\nb' }]) {
    const result = await tool(sessionId, name, { ...fields, ...invalid })
    expect(result.isError).toBe(true)
    expect(result.meta).toBeUndefined()
  }
  expect(await service.readDocument({ roleId, memoryId })).toEqual(before)
  expect(await service.listRoles()).toEqual(versions)
  expect(await service.listMemories(roleId)).toEqual([memoryId])
})

it('trims coaching titles and accepts shell diagnostics in a title', async () => {
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  const body = '复核尾款凭据后再归档。'
  const title = '尾款归档'
  const write = (title: string, content = body) => tool(sessionId, 'remember_experience', { ...routing, title, body: content })
  expect(await write('  ' + title + '  ')).toMatchObject({ isError: false, meta: { changes: [{ title, body }] } })
  const [memoryId] = await service.listMemories(roleId)
  expect((await service.readDocument({ roleId, memoryId }))?.text).toContain('title: ' + title)
  const diagnostics = 'Every bash result: check the exit code.'
  expect(await write(diagnostics, 'Separate entry.')).toMatchObject({ isError: false, meta: { changes: [{ title: diagnostics }] } })
})

it('soft-removes an idle leaf member, blocks unsafe removals without force-stopping, and preserves history', async () => {
  const { run, seats: initialSeats } = await newTeam('Removal Team')
  const leaderSeat = initialSeats[0]
  const manager = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(root)
  const report = await service.addMember({ runId: run.runId, roleId, parentSeatId: manager.seatId })
  await ctx.subagents.waitForTreeWork(root)

  // 1. Leader cannot be removed.
  await expect(service.removeMember({ runId: run.runId, seatId: leaderSeat.seatId, generation: 1 }))
    .rejects.toThrow('队长负责团队根会话，无法移出团队。')

  // 2. Seat with active reports cannot be removed.
  await expect(service.removeMember({ runId: run.runId, seatId: manager.seatId, generation: 1 }))
    .rejects.toThrow('该成员名下仍有活跃下属，请先移出下属后再操作。')

  // 3. Seat with unfinished board task cannot be removed (and is not partially archived).
  const teams = ctx.get('agentTeams')!
  const task = await teams.createTask(root, { subject: 'Pending work', description: 'finish first' })
  await teams.updateTask(root, { action: 'reassign', taskId: task.id, expectedRevision: task.revision, owner: report.currentSessionId as SessionId })
  await expect(service.removeMember({ runId: run.runId, seatId: report.seatId, generation: 1 }))
    .rejects.toThrow('该成员名下还有 1 项未完成任务，请先完成或改派后再移出。')
  expect(ctx.workspaceRegistry.archivedSessionIds).not.toContain(report.currentSessionId)
  expect(service.index.seats.get(report.seatId)?.status).toBe('active')

  // Complete the task so it no longer blocks removal.
  const latestTask = teams.listTasks(root).find(t => t.id === task.id)!
  await teams.updateTask(root, { action: 'complete', taskId: latestTask.id, expectedRevision: latestTask.revision })

  // 4. Running seat (or active subagent admission rejection) is refused without force-stopping or partial archive.
  const detachActivity = ctx.on('workspace/session-activity', async (req, next) => {
    const rest = await next()
    return req.sessionId === report.currentSessionId ? [{ kind: 'subagent' as const, label: 'running child' }, ...rest] : rest
  })
  try {
    await expect(service.removeMember({ runId: run.runId, seatId: report.seatId, generation: 1 }))
      .rejects.toThrow('该成员正在运行或仍有活跃子智能体，请等待其停止后再移出。')
  } finally {
    detachActivity()
  }
  expect(ctx.workspaceRegistry.archivedSessionIds).not.toContain(report.currentSessionId)
  expect(service.index.seats.get(report.seatId)?.removing).toBeUndefined()

  // 5. Removing idle leaf succeeds cleanly, archives native session, records removedAt, and does NOT wake an idle leader.
  const requestsBeforeRemove = model.requests.length
  const removed = await service.removeMember({ runId: run.runId, seatId: report.seatId, generation: 1 })
  await ctx.subagents.waitForTreeWork(root)
  expect(removed).toMatchObject({ seatId: report.seatId, status: 'archived', removedAt: expect.any(String) })
  expect(removed.removing).toBeUndefined()
  expect(root.status).toBe('idle')
  expect(model.requests).toHaveLength(requestsBeforeRemove)
  expect(ctx.workspaceRegistry.archivedSessionIds).toContain(report.currentSessionId)
  expect((await service.listGenerations({ seatId: report.seatId }))[0]?.archivedAt).toBe(removed.removedAt)

  // Idempotent retry of the exact same removal returns the removed seat.
  expect(await service.removeMember({ runId: run.runId, seatId: report.seatId, generation: 1 })).toEqual(removed)

  // Removed seat cannot be prompted, have model changed, or accept new child seats; disappears from active roster, list_agents & counts.
  await expect(service.promptSeat({ seatId: report.seatId, generation: 1, requestId: crypto.randomUUID(), delivery: 'queue', text: 'wake up' }))
    .rejects.toThrow('Seat generation is unavailable')
  await expect(service.addMember({ runId: run.runId, roleId, parentSeatId: report.seatId }))
    .rejects.toThrow('Select an active parent in this team')
  const roster = await service.teamMentionRoster({ sessionId: run.rootSessionId })
  expect(roster?.members.map(m => m.seatId)).not.toContain(report.seatId)
  const listed = await service.listTeams({ includeMemberCounts: true })
  expect(listed.find(r => r.runId === run.runId)).toMatchObject({ memberCount: 2 })
  const listedAgents = await tool(run.rootSessionId, 'list_agents', {})
  expect(listedAgents.isError).toBe(false)
  const agentNames = (listedAgents.value as { agents: { name: string }[] }).agents.map(e => e.name)
  expect(agentNames).toContain('lead')
  expect(agentNames).toContain(manager.nativeAgentName)
  expect(agentNames).not.toContain(`${manager.nativeAgentName}/${report.nativeAgentName}`)
  const deniedSend = await tool(run.rootSessionId, 'send_message', {
    agent: `${manager.nativeAgentName}/${report.nativeAgentName}`,
    message: 'ping removed member',
  })
  expect(deniedSend.isError).toBe(true)

  // History preservation: formalSessionIds, teamMessageSender, and role library remain intact, and the role can rejoin as a fresh seat.
  const snapshotTeam = await service.getTeam({ runId: run.runId })
  expect(snapshotTeam.formalSessionIds).toContain(report.currentSessionId)
  expect(await service.teamMessageSender({ sessionId: run.rootSessionId, senderId: report.currentSessionId }))
    .toMatchObject({ name: expect.any(String) })
  expect((await service.listRoles()).some(r => r.roleId === roleId && r.publishedRevision !== null)).toBe(true)
  const rejoined = await service.addMember({ runId: run.runId, roleId })
  await ctx.subagents.waitForTreeWork(root)
  expect(rejoined.seatId).not.toBe(report.seatId)
  expect(rejoined.status).toBe('active')

  // Crash recovery of write-ahead `removing` intent:
  // (a) unarchived native session clears `removing` and stays active;
  // (b) already-archived native session finishes soft removal on restart.
  const startedAt = '2026-12-03T01:02:03.000Z'
  await service.index.seats.update(rejoined.seatId, (s) => ({ ...s, removing: { startedAt } }))
  await ctx.fiber.dispose()
  await boot()
  expect(service.index.seats.get(rejoined.seatId)?.status).toBe('active')
  expect(service.index.seats.get(rejoined.seatId)?.removing).toBeUndefined()

  await ctx.workspaceRegistry.archiveSession(rejoined.currentSessionId as SessionId)
  await service.index.seats.update(rejoined.seatId, (s) => ({ ...s, removing: { startedAt } }))
  await ctx.fiber.dispose()
  await boot()
  expect(service.index.seats.get(rejoined.seatId)).toMatchObject({ status: 'archived', removedAt: startedAt })
  expect(service.index.seats.get(rejoined.seatId)?.removing).toBeUndefined()
  expect((await service.listGenerations({ seatId: rejoined.seatId }))[0]?.archivedAt).toBe(startedAt)
})

it('reads trailing seat turns with read_team_transcript tail: true without breaking explicit fromTurn pagination', async () => {
  const { run } = await newTeam('Tail Review Team')
  const worker = await service.addMember({ runId: run.runId, roleId })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(root)
  for (let n = 1; n <= 4; n++) {
    await service.promptSeat({
      seatId: worker.seatId,
      generation: 1,
      delivery: 'queue',
      requestId: crypto.randomUUID(),
      text: `TURN-MARKER-${n}`,
    })
    await ctx.subagents.waitForTreeWork(root)
  }
  const { sessionId } = await service.createTraining({ roleId, mode: 'coach' })
  await humanMessage(sessionId, reviewToken(run.runId))

  const full = await tool(sessionId, 'read_team_transcript', { runId: run.runId, seatId: worker.seatId, limit: 15 })
  expect(full.isError).toBe(false)
  const totalTurns = (full.value as { totalTurns: number }).totalTurns
  expect(totalTurns).toBeGreaterThanOrEqual(4)

  // tail: true without fromTurn reads the exact last `limit` turns directly.
  const tailPage = await tool(sessionId, 'read_team_transcript', {
    runId: run.runId,
    seatId: worker.seatId,
    tail: true,
    limit: 2,
  })
  expect(tailPage.isError).toBe(false)
  expect(tailPage.value).toMatchObject({
    seatId: worker.seatId,
    generation: 1,
    totalTurns,
    hasMore: false,
    nextTurn: null,
  })
  const tailTurns = (tailPage.value as { turns: { turn: number; text: string }[] }).turns
  expect(tailTurns.map((t) => t.turn)).toEqual([totalTurns - 1, totalTurns])
  expect(tailTurns[0].text).toContain('TURN-MARKER-3')
  expect(tailTurns[1].text).toContain('TURN-MARKER-4')

  // tail: true with limit larger than totalTurns starts at turn 1.
  const clampedTail = await tool(sessionId, 'read_team_transcript', {
    runId: run.runId,
    seatId: worker.seatId,
    tail: true,
    limit: 15,
  })
  expect(clampedTail.isError).toBe(false)
  expect((clampedTail.value as { turns: { turn: number }[] }).turns[0]?.turn).toBe(1)

  // Explicit fromTurn takes precedence even when tail: true is passed, preserving existing pagination.
  const explicit = await tool(sessionId, 'read_team_transcript', {
    runId: run.runId,
    seatId: worker.seatId,
    fromTurn: 1,
    tail: true,
    limit: 2,
  })
  expect(explicit.isError).toBe(false)
  expect(explicit.value).toMatchObject({
    hasMore: true,
    nextTurn: 3,
    turns: [{ turn: 1 }, { turn: 2 }],
  })
})

it('admits 10 members silently with zero model calls, zero leader wakeups, and no active-slot exhaustion', async () => {
  const { run } = await newTeam('Silent bulk admission')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const added = []
  for (let i = 1; i <= 10; i++) {
    added.push(await service.addMember({ runId: run.runId, roleId, displayName: `Member ${i}` }))
  }
  expect(model.requests).toHaveLength(0)
  expect(root.status).toBe('idle')
  expect(added.every((s) => s.status === 'active' && s.joining === undefined)).toBe(true)
  expect(await ctx.subagents.listDescendants(run.rootSessionId as SessionId)).toHaveLength(10)
  const roster = await service.teamMentionRoster({ sessionId: run.rootSessionId })
  expect(roster?.members).toHaveLength(11)
})

it('resumes a silently admitted member with delivery=parent so real work settlement wakes the idle lead', async () => {
  const { run } = await newTeam('Delivery parent after silent admission')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const scout = await service.addMember({ runId: run.runId, roleId, displayName: 'Scout' })
  expect(model.requests).toHaveLength(0)
  const childStarted = Promise.withResolvers<void>()
  const releaseChild = Promise.withResolvers<void>()
  model.pause = async (req) => {
    if (req.sessionId === scout.currentSessionId) {
      childStarted.resolve()
      await releaseChild.promise
      model.reply = 'Scout report: all green'
    } else {
      model.reply = 'Lead acknowledged'
    }
  }
  model.nextTool = {
    name: 'send_message',
    args: { agent: scout.nativeAgentName, message: 'Check deployment status' },
  }
  await prompt(root.id, 'Delegate status check to Scout')
  await childStarted.promise
  // Lead finishes turn 1 and is now idle while Scout is still executing its real task.
  expect(root.status).toBe('idle')
  const leadRequestsBeforeSettlement = model.requests.filter((r) => r.sessionId === root.id).length
  releaseChild.resolve()
  await vi.waitFor(() => {
    const leadReqs = model.requests.filter((r) => r.sessionId === root.id)
    expect(leadReqs.length).toBeGreaterThan(leadRequestsBeforeSettlement)
    expect(JSON.stringify(leadReqs.at(-1)!.messages)).toContain('Scout report: all green')
    expect(JSON.stringify(leadReqs.at(-1)!.messages)).toContain(`Background subagent ${scout.nativeAgentName} finished`)
  })
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
})

it('exposes a member added mid-turn during a lead tool call in the very next step request', async () => {
  const reviewerRole = 'mid-turn-reviewer'
  await service.saveDocument({
    roleId: reviewerRole,
    expectedHash: null,
    text: serializeMarkdown({ id: reviewerRole, name: 'MidReviewer', summary: 'Audit SQL queries' }, 'Check indexes.'),
  })
  const { run } = await newTeam('Mid-turn admission')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const inTool = Promise.withResolvers<void>()
  const finishTool = Promise.withResolvers<void>()
  ctx.tools.register({
    name: 'hold_step',
    description: 'Pause mid-turn so a member can join before the next step',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: 'held' }] },
    execute: async () => {
      inTool.resolve()
      await finishTool.promise
      return 'held'
    },
  })
  model.nextTool = { name: 'hold_step', args: {} }
  const turn = prompt(root.id, 'Run hold_step then inspect roster')
  await inTool.promise
  const added = await service.addMember({ runId: run.runId, roleId: reviewerRole, displayName: 'MidReviewer' })
  expect(model.requests.filter((r) => r.sessionId === added.currentSessionId)).toHaveLength(0)
  finishTool.resolve()
  await turn
  const leadReqs = model.requests.filter((r) => r.sessionId === root.id)
  expect(leadReqs).toHaveLength(2)
  expect(JSON.stringify(leadReqs[0].messages)).not.toContain(added.seatId)
  const step2System = latestRoleSection(leadReqs[1])
  expect(step2System).toContain(added.seatId)
  expect(step2System).toContain(added.nativeAgentName)
  expect(step2System).toContain('Audit SQL queries')
})

it('does not swallow a real message whose text resembles the internal silent-boot marker', async () => {
  const { run } = await newTeam('No false boot match')
  const child = await service.addMember({ runId: run.runId, roleId })
  expect(model.requests).toHaveLength(0)
  const literal = 'role-team-admit:00000000-0000-0000-0000-000000000000'
  await service.promptSeat({
    seatId: child.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: literal,
  })
  await vi.waitFor(() => expect(model.requests.filter((r) => r.sessionId === child.currentSessionId)).toHaveLength(1))
  expect(JSON.stringify(request(child.currentSessionId).messages)).toContain(literal)
})

it('surfaces a member added between turns on the lead’s next user turn without waking it in between', async () => {
  const auditorRole = 'between-turns-auditor'
  await service.saveDocument({
    roleId: auditorRole,
    expectedHash: null,
    text: serializeMarkdown({ id: auditorRole, name: 'Auditor', summary: 'Verify invoices' }, 'Inspect receipts.'),
  })
  const { run } = await newTeam('Between turns')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await prompt(root.id, 'First user turn')
  const before = model.requests.length
  const auditor = await service.addMember({ runId: run.runId, roleId: auditorRole, displayName: 'Auditor' })
  expect(model.requests).toHaveLength(before)
  expect(root.status).toBe('idle')
  await prompt(root.id, 'Second user turn')
  const secondTurn = request(root.id)
  const serialized = JSON.stringify(secondTurn.messages)
  expect(serialized).toContain(auditor.seatId)
  expect(serialized).toContain('Verify invoices')
  expect(serialized).not.toContain('已加入团队并就绪')
  expect(serialized).not.toContain('has joined and is ready')
})

it('emits input-first selective skill hints in en without leaking internal boot tokens', async () => {
  await ctx.plugin(SkillRegistry)
  registerSkillTool()
  const analystRole = 'en-analyst'
  await service.saveDocument({
    roleId: analystRole,
    expectedHash: null,
    text: serializeMarkdown({ id: analystRole, name: 'Analyst', summary: 'Check ledgers' }, ''),
  })
  await service.rememberExperience({
    roleId: analystRole,
    title: 'Legacy escrow rule',
    when: 'Billing: bay return before 2025-07-01',
    load: 'on_demand',
    body: 'Use original escrow reserve.',
  })
  const { run } = await service.createTeam({ title: 'EN Team', roleId, workspaceCwd: cwd, locale: 'en' })
  const member = await service.addMember({ runId: run.runId, roleId: analystRole })
  expect(model.requests).toHaveLength(0)
  await service.promptSeat({
    seatId: member.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Review the invoice',
  })
  await vi.waitFor(() => expect(model.requests.some((r) => r.sessionId === member.currentSessionId)).toBe(true))
  const serialized = JSON.stringify(request(member.currentSessionId).messages)
  expect(serialized).toContain(
    'There are 1 role-exp-* experiences. Inspect the task inputs first, then use skill only for entries whose descriptions match.',
  )
  expect(serialized).not.toContain('role-team-admit:')
})

it('piggybacks a one-time removal notice on the lead’s next turn without waking it while idle, and hides removed seats from list_agents', async () => {
  const { run } = await newTeam('Piggyback removal notice')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const manager = await service.addMember({ runId: run.runId, roleId, displayName: 'Manager' })
  const report = await service.addMember({ runId: run.runId, roleId, parentSeatId: manager.seatId, displayName: 'Scout' })
  const fullAddress = `${manager.nativeAgentName}/${report.nativeAgentName}`

  // Lead completes Turn 1 so it has real prior history with manager and report.
  await prompt(root.id, 'Initial planning turn')
  const beforeRemove = model.requests.length

  // Remove report while lead is idle: zero LLM calls, lead stays idle.
  await service.removeMember({ runId: run.runId, seatId: report.seatId, generation: 1 })
  expect(root.status).toBe('idle')
  expect(model.requests).toHaveLength(beforeRemove)

  // list_agents must filter out the archived/removed seat while keeping active seats.
  const listResult = await tool(root.id, 'list_agents', {})
  expect(listResult.isError).toBe(false)
  const listedNames = (listResult.value as { agents: { name: string }[] }).agents.map((e) => e.name)
  expect(listedNames).toEqual(['lead', manager.nativeAgentName])

  // send_message to the removed address is denied.
  const sendResult = await tool(root.id, 'send_message', { agent: fullAddress, message: 'Still there?' })
  expect(sendResult.isError).toBe(true)

  // Turn 2: lead receives the piggybacked <team-roster-update> with hierarchical address and updated system roster.
  await prompt(root.id, 'Second planning turn')
  const turn2 = request(root.id)
  const turn2System = latestRoleSection(turn2)
  const turn2User = JSON.stringify(turn2.messages.filter((m) => m.role === 'user'))
  expect(turn2System).not.toContain(report.seatId)
  expect(turn2System).toContain(manager.seatId)
  expect(turn2User).toContain('<team-roster-update>')
  expect(turn2User).toContain(`（地址：${fullAddress}）`)

  // Turn 3: the same removal notice is NOT duplicated (persisted via seenRemovedIds).
  await prompt(root.id, 'Third planning turn')
  const turn3 = request(root.id)
  const turn3Notices = turn3.messages.filter(
    (m) => m.role === 'user' && JSON.stringify(m).includes('<team-roster-update>'),
  )
  // Historical Turn 2 message remains in the conversation log, but no new notice is added on Turn 3.
  expect(turn3Notices).toHaveLength(1)
})

it('injects a removal notice into the next step when a member is removed mid-turn while the lead is running', async () => {
  const { run } = await newTeam('Mid-turn removal')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const worker = await service.addMember({ runId: run.runId, roleId, displayName: 'Worker' })

  // Establish Turn 1 so lead already has prior history.
  await prompt(root.id, 'Establish initial context')

  const inTool = Promise.withResolvers<void>()
  const finishTool = Promise.withResolvers<void>()
  ctx.tools.register({
    name: 'hold_for_removal',
    description: 'Pause mid-turn so a member can be removed before the next step',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [{ type: 'text', text: 'resumed' }] },
    execute: async () => {
      inTool.resolve()
      await finishTool.promise
      return 'resumed'
    },
  })

  const reqCountBeforeTurn2 = model.requests.filter((r) => r.sessionId === root.id).length
  model.nextTool = { name: 'hold_for_removal', args: {} }
  const turn2 = prompt(root.id, 'Run tool and check team')
  await inTool.promise
  await service.removeMember({ runId: run.runId, seatId: worker.seatId, generation: 1 })
  finishTool.resolve()
  await turn2

  const leadReqs = model.requests.filter((r) => r.sessionId === root.id).slice(reqCountBeforeTurn2)
  expect(leadReqs).toHaveLength(2)
  const step1System = JSON.stringify(leadReqs[0].messages.filter((m) => m.role === 'system'))
  expect(step1System).toContain(worker.seatId)
  const step2System = latestRoleSection(leadReqs[1])
  const step2User = JSON.stringify(leadReqs[1].messages.filter((m) => m.role === 'user'))
  expect(step2System).not.toContain(worker.seatId)
  expect(step2User).toContain('<team-roster-update>')
  expect(step2User).toContain(`（地址：${worker.nativeAgentName}）`)

  // Subsequent turn does not emit a second <team-roster-update>.
  await prompt(root.id, 'Follow-up after mid-turn removal')
  const turn3 = request(root.id)
  const rosterNotices = turn3.messages.filter(
    (m) => m.role === 'user' && JSON.stringify(m).includes('<team-roster-update>'),
  )
  expect(rosterNotices).toHaveLength(1)
})

it('does not emit spurious removal notices when a member is removed before the lead’s first turn', async () => {
  const { run } = await newTeam('Pre-first-turn removal')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const ephemeral = await service.addMember({ runId: run.runId, roleId, displayName: 'Ephemeral' })
  await service.removeMember({ runId: run.runId, seatId: ephemeral.seatId, generation: 1 })
  expect(model.requests).toHaveLength(0)

  await prompt(root.id, 'Very first message to lead')
  expect(JSON.stringify(request(root.id).messages)).not.toContain('<team-roster-update>')

  await prompt(root.id, 'Second message to lead')
  expect(JSON.stringify(request(root.id).messages)).not.toContain('<team-roster-update>')
})

it('delivers English removal notices to active peers on their next real turn and filters replaced generations from list_agents', async () => {
  const { run } = await service.createTeam({ title: 'EN Removal Team', roleId, workspaceCwd: cwd, locale: 'en' })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const alpha = await service.addMember({ runId: run.runId, roleId, displayName: 'Alpha' })
  const beta = await service.addMember({ runId: run.runId, roleId, displayName: 'Beta' })

  // Alpha completes one real turn so it has prior history; Beta stays idle.
  await service.promptSeat({
    seatId: alpha.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Initial peer work',
  })
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()

  const beforeRemove = model.requests.length
  await service.removeMember({ runId: run.runId, seatId: beta.seatId, generation: 1 })
  expect(model.requests).toHaveLength(beforeRemove)

  // Next real turn on Alpha piggybacks the English removal notice.
  await service.promptSeat({
    seatId: alpha.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Continue without Beta',
  })
  await ctx.subagents.waitForTreeWork(root)
  const alphaReq = JSON.stringify(request(alpha.currentSessionId).messages)
  expect(alphaReq).toContain('<team-roster-update>')
  expect(alphaReq).toContain(`(${beta.nativeAgentName})`)
  expect(alphaReq).toContain('have been removed from the team')

  // Resetting Alpha to generation 2 archives generation 1; list_agents must only show lead + generation 2.
  const reset = await service.resetSeat({
    seatId: alpha.seatId,
    generation: 1,
    handoff: 'Fresh generation',
  })
  const listResult = await tool(root.id, 'list_agents', {})
  expect(listResult.isError).toBe(false)
  const listedNames = (listResult.value as { agents: { name: string }[] }).agents.map((e) => e.name)
  expect(listedNames).toEqual(['lead', reset.nativeAgentName])
  expect(listedNames).not.toContain(alpha.nativeAgentName)
  expect(listedNames).not.toContain(beta.nativeAgentName)
})

it('does not re-inject live brief or policy notices on unrelated partial compactions, and restores once only when actually evicted', async () => {
  const { run } = await newTeam('Partial compaction guard')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const member = await service.addMember({ runId: run.runId, roleId, displayName: 'Worker' })
  const rootNotices: SessionEvent[] = []
  const childNotices: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message') return
    if (session.id === root.id && (event.data.source.kind === 'team-brief' || event.data.source.kind === 'team-policy'))
      rootNotices.push(event)
    if (session.id === member.currentSessionId && event.data.source.kind === 'team-brief')
      childNotices.push(event)
  })

  // Turn 1 establishes early history before the brief is created.
  await prompt(root.id, 'Early baseline message')
  const earlySeq = root.session.ownEvents().find((e) => e.type === 'user/message' && e.data.source.kind === 'user')!.seq
  const policySeq = rootNotices.find((e) => e.type === 'user/message' && e.data.source.kind === 'team-policy')!.seq

  // Save brief and deliver once to root and once to member.
  const saved = await service.saveTeamBrief({ runId: run.runId, text: 'Pinned production brief', expectedHash: null })
  expect(saved.ok).toBe(true)
  await prompt(root.id, 'Receive brief on root')
  expect(rootNotices.filter((e) => e.type === 'user/message' && e.data.source.kind === 'team-brief')).toHaveLength(1)
  expect(rootNotices.filter((e) => e.type === 'user/message' && e.data.source.kind === 'team-policy')).toHaveLength(1)
  const rootBriefEvent = rootNotices.find((e) => e.type === 'user/message' && e.data.source.kind === 'team-brief')!
  expect(rootBriefEvent.type === 'user/message' && rootBriefEvent.data.source.kind === 'team-brief' && rootBriefEvent.data.source.summary).toContain('已载入团队简报')

  // Simulate repeated partial-span compactions (including reverse-order shadowedRange and 1-seq checkpoint re-compactions)
  // that shadow ONLY the early turn and NEVER touch rootBriefEvent.seq or policySeq.
  const rootGen = () => service.index.generations.list().find((g) => g.sessionId === root.id)
  expect(saved.ok && saved.brief).toBeTruthy()
  const expectedBriefHash = saved.ok ? saved.brief!.hash : ''
  await vi.waitFor(() => {
    expect(rootGen()?.seenBriefHash).toBe(expectedBriefHash)
    expect(rootGen()?.seenPolicyHash).toBeTruthy()
  })
  const initialBriefHash = rootGen()?.seenBriefHash
  const initialPolicyHash = rootGen()?.seenPolicyHash
  for (let i = 0; i < 3; i++) {
    const compactionId = crypto.randomUUID() as import('@deepseek-ai/dsh-compaction/types').CompactionId
    root.session.append('compaction/start', { compactionId, turn: null })
    root.session.append('compaction/summary', {
      compactionId,
      summary: [{ type: 'text', text: `partial checkpoint ${i}` }],
      shadowedRange: { start: earlySeq, end: earlySeq },
      shadowedSeqs: [earlySeq],
      shadowedTokenCount: 100,
      provider: 'fixture',
      model: 'fixture',
    })
    root.session.append('compaction/end', { compactionId, turn: null })
  }
  await prompt(root.id, 'After 3 unrelated partial compactions')
  expect(rootGen()?.seenBriefHash).toBe(initialBriefHash)
  expect(rootGen()?.seenPolicyHash).toBe(initialPolicyHash)
  expect(rootNotices.filter((e) => e.type === 'user/message' && e.data.source.kind === 'team-brief')).toHaveLength(1)
  expect(rootNotices.filter((e) => e.type === 'user/message' && e.data.source.kind === 'team-policy')).toHaveLength(1)

  // Now actually evict ONLY rootBriefEvent.seq (policySeq stays live): brief restores ONCE, policy does NOT duplicate.
  const evictBriefId = crypto.randomUUID() as import('@deepseek-ai/dsh-compaction/types').CompactionId
  root.session.append('compaction/start', { compactionId: evictBriefId, turn: null })
  root.session.append('compaction/summary', {
    compactionId: evictBriefId,
    summary: [{ type: 'text', text: 'evicted brief' }],
    shadowedRange: { start: rootBriefEvent.seq, end: earlySeq },
    shadowedSeqs: [rootBriefEvent.seq],
    shadowedTokenCount: 200,
    provider: 'fixture',
    model: 'fixture',
  })
  root.session.append('compaction/end', { compactionId: evictBriefId, turn: null })
  await vi.waitFor(() => expect(rootGen()?.seenBriefHash).toBeNull())
  expect(rootGen()?.seenPolicyHash).toBe(initialPolicyHash)
  await prompt(root.id, 'Restore evicted brief once')
  await prompt(root.id, 'Do not duplicate restored brief')
  expect(rootNotices.filter((e) => e.type === 'user/message' && e.data.source.kind === 'team-brief')).toHaveLength(2)
  expect(rootNotices.filter((e) => e.type === 'user/message' && e.data.source.kind === 'team-policy')).toHaveLength(1)
  expect(policySeq).toBeGreaterThanOrEqual(0)

  // Also verify identical-text brief re-save is a no-op: preserves hash/updatedAt and never spams a running member.
  await service.promptSeat({
    seatId: member.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Initial member turn',
  })
  await ctx.subagents.waitForTreeWork(root)
  expect(childNotices).toHaveLength(1)

  const currentBrief = (await service.getTeamBrief({ runId: run.runId }))!
  const inStep = Promise.withResolvers<void>()
  const releaseStep = Promise.withResolvers<void>()
  model.pause = async (req) => {
    if (req.sessionId === member.currentSessionId) {
      inStep.resolve()
      await releaseStep.promise
    }
  }
  const secondTurn = service.promptSeat({
    seatId: member.seatId,
    generation: 1,
    requestId: crypto.randomUUID(),
    delivery: 'queue',
    text: 'Second member turn during no-op save',
  })
  await inStep.promise
  const noopUser = await service.saveTeamBrief({ runId: run.runId, text: 'Pinned production brief', expectedHash: currentBrief.hash })
  const noopLeader = await tool(root.id, 'update_team_brief', { text: '  Pinned production brief  ' })
  releaseStep.resolve()
  model.pause = undefined
  await secondTurn
  await ctx.subagents.waitForTreeWork(root)

  expect(noopUser).toEqual({ ok: true, brief: currentBrief })
  expect(noopLeader.isError).toBeFalsy()
  expect((await service.getTeamBrief({ runId: run.runId }))).toEqual(currentBrief)
  expect(childNotices).toHaveLength(1)
})

it('preserves leader-authored brief across unrelated partial compactions and restores it when its update span is compacted', async () => {
  const { run } = await newTeam('Leader brief partial compaction')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const briefNotices: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === root.id && event.type === 'user/message' && event.data.source.kind === 'team-brief')
      briefNotices.push(event)
  })

  await prompt(root.id, 'First user prompt')
  const earlySeq = root.session.ownEvents().find((e) => e.type === 'user/message' && e.data.source.kind === 'user')!.seq
  model.nextTool = { name: 'update_team_brief', args: { text: 'Leader-owned revision' } }
  await prompt(root.id, 'Update shared brief via tool call')
  const updateSeq = root.session.ownEvents().findLast((e) => e.type === 'tool/call' && e.data.name === 'update_team_brief')!.seq

  // Partial compaction on earlySeq must NOT clear leader's seenBriefHash or inject a brief notice.
  const c1 = crypto.randomUUID() as import('@deepseek-ai/dsh-compaction/types').CompactionId
  root.session.append('compaction/summary', {
    compactionId: c1,
    summary: [{ type: 'text', text: 'early span only' }],
    shadowedRange: { start: earlySeq, end: earlySeq },
    shadowedSeqs: [earlySeq],
    shadowedTokenCount: 50,
    provider: 'fixture',
    model: 'fixture',
  })
  await prompt(root.id, 'Continue after unrelated compaction')
  expect(briefNotices).toHaveLength(0)

  // Compaction covering updateSeq MUST clear seenBriefHash and restore the brief once on next turn.
  const c2 = crypto.randomUUID() as import('@deepseek-ai/dsh-compaction/types').CompactionId
  root.session.append('compaction/summary', {
    compactionId: c2,
    summary: [{ type: 'text', text: 'evicted update span' }],
    shadowedRange: { start: earlySeq, end: updateSeq },
    shadowedSeqs: [earlySeq, updateSeq],
    shadowedTokenCount: 150,
    provider: 'fixture',
    model: 'fixture',
  })
  const rootGen = () => service.index.generations.list().find((g) => g.sessionId === root.id)
  await vi.waitFor(() => expect(rootGen()?.seenBriefHash).toBeNull())
  await prompt(root.id, 'Continue after evicting update span')
  await prompt(root.id, 'Next turn stays clean')
  expect(briefNotices).toHaveLength(1)
  expect(JSON.stringify(briefNotices[0])).toContain('Leader-owned revision')
})

it('anchors shared tool/MCP capability in static system prompt without busting prefix on policy switch and syncs upgraded policy hash once', async () => {
  const { run } = await newTeam('Universal delegation')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await service.addMember({ runId: run.runId, roleId, displayName: 'Specialist' })

  const policyNotices: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === root.id && event.type === 'user/message' && event.data.source.kind === 'team-policy')
      policyNotices.push(event)
  })

  await prompt(root.id, 'First delegated turn')
  const roleSection = async () =>
    (await root.ctx.systemPrompt.assemble({ scope: root })).sections.find((s) => s.name === 'role-team-role')!.text
  const beforeSwitch = await roleSection()
  expect(beforeSwitch).toContain('团队成员共享同一工作目录及宿主已配置的工具与 MCP 服务')
  expect(beforeSwitch).toContain('<team-leader-policy>')
  expect(policyNotices).toHaveLength(1)
  expect(JSON.stringify(policyNotices[0])).toContain('优先把专项工作交给匹配成员')

  // Switching leaderPolicy must NOT mutate the static system prompt prefix (cache stability).
  await service.updateLeaderPolicy({ runId: run.runId, policy: { mode: 'balanced' } })
  await prompt(root.id, 'Balanced turn')
  const afterSwitch = await roleSection()
  expect(afterSwitch).toBe(beforeSwitch)
  expect(policyNotices).toHaveLength(2)

  // Simulating an older persisted seenPolicyHash (e.g. upgrade from v0.4.3) syncs the new hash exactly once.
  await service.updateLeaderPolicy({ runId: run.runId, policy: { mode: 'delegate' } })
  const rootGen = service.index.generations.list().find((g) => g.sessionId === root.id)!
  await service.index.generations.update(JSON.stringify([rootGen.seatId, rootGen.generation]), (g) => ({
    ...g,
    seenPolicyHash: '0'.repeat(64),
  }))
  await prompt(root.id, 'Post-upgrade turn 1')
  await prompt(root.id, 'Post-upgrade turn 2')
  expect(policyNotices).toHaveLength(3)
  expect(JSON.stringify(policyNotices[2])).toContain('默认不替代专责成员亲自下场执行')
})

const titleConfig = { fallbackMaxWords: 8, fallbackMaxBytes: 80, maxTitleBytes: 256 }

it('registers only the team leader, syncs its localized title and mirrors native archival', async () => {
  await ctx.plugin(SessionTitle, titleConfig)
  const registry = ctx.workspaceRegistry
  const first = await newTeam('构建')
  const workspace = (await registry.resolveByPath(cwd))!
  const root = first.run.rootSessionId as SessionId
  expect(workspace.sessionIds).toEqual([root])
  expect((await ctx.sessionQuery.readTitle(root))?.title).toBe('团队 · 构建')
  const second = await service.createTeam({ title: 'Release', locale: 'en', roleId, workspaceCwd: cwd })
  await service.addMember({ runId: second.run.runId, roleId })
  const secondRoot = second.run.rootSessionId as SessionId
  expect(workspace.sessionIds).toEqual([secondRoot, root])
  expect((await ctx.sessionQuery.readTitle(secondRoot))?.title).toBe('Team · Release')
  await service.renameTeam({ runId: second.run.runId, title: 'Review' })
  expect((await ctx.sessionQuery.readTitle(secondRoot))?.title).toBe('Team · Review')
  await registry.archiveSession(secondRoot, { stopActivity: true })
  await vi.waitFor(() => expect(service.index.runs.get(second.run.runId)?.status).toBe('archived'))
  expect(workspace.sessionIds).toContain(secondRoot)
  await service.deleteTeam({ runId: second.run.runId })
  expect(workspace.sessionIds).toEqual([root])
  expect((await registry.resolveByPath(cwd))?.id).toBe(workspace.id)
  expect((await stat(cwd)).isDirectory()).toBe(true)
})

it('keeps a team active when the native title or workspace registration fails', async () => {
  await ctx.plugin(SessionTitle, titleConfig)
  vi.spyOn(ctx.sessionTitle, 'rename').mockImplementationOnce(() => { throw new Error('title unavailable') })
  vi.spyOn(ctx.workspaceRegistry, 'create').mockRejectedValueOnce(new Error('permission denied'))
  const { run } = await newTeam('Fallback')
  expect(run.status).toBe('active')
  expect(startupWarnings()).toContain('Could not sync the workspace title for ' + run.rootSessionId)
  expect(startupWarnings()).toContain('Could not attach team ' + run.runId)
})

it('backfills untitled and legacy-titled active roots, skips prefixed cold roots and tolerates a missing project', async () => {
  const active = (await newTeam('Backfill')).run
  const legacy = (await newTeam('客服')).run
  const archived = (await newTeam('Old')).run
  const absent = join(folder, 'absent')
  await mkdir(absent)
  const missing = (await service.createTeam({ title: 'Missing project', roleId, workspaceCwd: absent })).run
  await ctx.plugin(SessionTitle, titleConfig)
  await prompt(legacy.rootSessionId, 'BoothFlick V5')
  expect(await ctx.sessionQuery.readTitle(legacy.rootSessionId as SessionId)).toMatchObject({
    title: 'BoothFlick V5', source: { kind: 'fallback' },
  })
  const zh = (await newTeam('研发')).run
  const en = (await service.createTeam({ title: 'Support', roleId, workspaceCwd: cwd, locale: 'en' })).run
  await service.archiveTeam({ runId: archived.runId })
  await ctx.fiber.dispose()
  await boot()
  await pluginFiber.dispose()
  const workspace = (await ctx.workspaceRegistry.resolveByPath(cwd))!
  for (const run of [active, legacy, zh, en, archived]) await workspace.detachSession(run.rootSessionId as SessionId)
  await (await ctx.workspaceRegistry.resolveByPath(absent))!.detachSession(missing.rootSessionId as SessionId)
  await rm(absent, { recursive: true })
  await ctx.plugin(SessionTitle, titleConfig)
  const resolve = vi.spyOn(ctx.sessionController, 'resolveAgent')
  await activateRoleTeam()
  expect(workspace.sessionIds.slice().sort()).toEqual([active, legacy, zh, en].map(run => run.rootSessionId).sort())
  expect((await ctx.sessionQuery.readTitle(active.rootSessionId as SessionId))?.title).toBe('团队 · Backfill')
  expect((await ctx.sessionQuery.readTitle(legacy.rootSessionId as SessionId))?.title).toBe('团队 · 客服')
  for (const [run, title] of [[zh, '团队 · 研发'], [en, 'Team · Support']] as const) {
    expect((await ctx.sessionQuery.readTitle(run.rootSessionId as SessionId))?.title).toBe(title)
    expect(resolve).not.toHaveBeenCalledWith(run.rootSessionId)
    expect(ctx.agents.get(run.rootSessionId as SessionId)).toBeUndefined()
  }
  expect(resolve).not.toHaveBeenCalledWith(archived.rootSessionId)
  expect(service.index.runs.get(missing.runId)?.status).toBe('active')
  expect(startupWarnings()).toContain('Could not attach team ' + missing.runId)
})

async function activateRoleTeam() {
  pluginFiber = ctx.plugin((await import('@descart/dsh-role-team')).default, { roleStoreDir: join(folder, 'roles') })
  await pluginFiber
  service = ctx.roleTeam
}

function registerLegacyTool(scope: Context, name: string) {
  return scope.tools.register({
    name,
    description: 'Pre-0.4.5 agent-owned tool',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] },
    execute: async () => 'legacy',
  })
}

function startupWarnings() {
  return ctx.logger.buffer.filter(m => m.type === 'warn').flatMap(m => m.args).join('\n')
}

it('enables across a legacy upgrade with colliding live leader and coaching registrations', async () => {
  const { run } = await newTeam('Legacy team')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const training = await service.openTraining({ roleId })
  await prompt(training.sessionId, 'Before upgrade')
  const coach = ctx.agents.get(training.sessionId as SessionId)!
  await pluginFiber.dispose()
  const removeRead = registerLegacyTool(root.ctx, 'read_team_brief')
  const removeWrite = registerLegacyTool(coach.ctx, 'update_role')
  const removeSection = root.ctx.systemPrompt.section({ name: 'role-team-role', order: 50, text: 'Legacy seat' })
  await activateRoleTeam()

  for (const agent of [root, coach]) expect(startupWarnings()).toContain('Skipping live role-team session ' + agent.id)
  expect(ctx.tools.get('update_team_brief', root)).toBeUndefined()
  expect(ctx.tools.get('remember_experience', coach)).toBeUndefined()
  const freshTeam = await newTeam('New after upgrade')
  const fresh = ctx.agents.get(freshTeam.run.rootSessionId as SessionId)!
  expect(ctx.tools.get('update_team_brief', fresh)).toBeDefined()

  // Only the legacy owner releases these registrations. Neither failed seat retained a mount.
  removeSection()
  removeRead()
  removeWrite()
  await service['runtime'].reattachLive()
  expect(ctx.tools.get('update_team_brief', root)).toBeDefined()
  expect(ctx.tools.get('remember_experience', coach)).toBeDefined()
})

it('disposes a partially conflicting live mount and continues with another team', async () => {
  const a = await newTeam('Partial legacy install')
  const b = await newTeam('Healthy')
  const root = ctx.agents.get(a.run.rootSessionId as SessionId)!
  const healthy = ctx.agents.get(b.run.rootSessionId as SessionId)!
  await pluginFiber.dispose()
  registerLegacyTool(ctx, 'read_team_brief')
  const inherited = ctx.tools.get('read_team_brief')!
  const release = registerLegacyTool(root.ctx, 'update_team_brief')
  await activateRoleTeam()
  expect(startupWarnings()).toContain('Could not reattach live role-team session ' + root.id)
  expect(ctx.tools.get('read_team_brief', root)).toBe(inherited)
  expect(ctx.tools.get('update_team_brief', healthy)).toBeDefined()
  release()
  await service['runtime'].reattachLive()
  expect(ctx.tools.get('read_team_brief', root)).not.toBe(inherited)
  expect(ctx.tools.get('update_team_brief', root)).toBeDefined()
})

it('leaves a resident historical generation alone when reattaching the current generation', async () => {
  const { run } = await newTeam('Generation history')
  const current = ctx.agents.get(run.rootSessionId as SessionId)!
  const original = service.index.generations.list().find(g => g.sessionId === current.id)!
  const historical = ('rt-root-' + crypto.randomUUID()) as SessionId
  await service.index.generations.update(JSON.stringify([original.seatId, original.generation]), g => ({
    ...g, sessionId: historical,
  }))
  await service.index.generations.put({ ...original, generation: original.generation + 1 })
  await service.index.seats.update(run.leaderSeatId, s => ({ ...s, currentGeneration: original.generation + 1 }))
  await pluginFiber.dispose()
  await ctx.sessionController.create({ sessionId: historical, cwd })
  await prompt(historical, 'Held by another session reference')
  const held = ctx.agents.get(historical)!
  await activateRoleTeam()
  expect(ctx.agents.get(historical)).toBe(held)
  expect(ctx.tools.get('read_team_brief', held)).toBeUndefined()
  expect(startupWarnings()).not.toContain(historical)
  expect(ctx.tools.get('read_team_brief', current)).toBeDefined()
})

it('isolates damaged historical logs during preset migration and corrupt coaching recovery', async () => {
  const { run } = await newTeam('Healthy seat')
  const broken = await service.openTraining({ roleId })
  await service.index.training.update(broken.trainingId, row => ({ ...row, initializing: true }))
  await pluginFiber.dispose()
  const stat = ctx.sessionPersistence.stat.bind(ctx.sessionPersistence)
  const inspect = ctx.sessionQuery.observeSession.bind(ctx.sessionQuery)
  const corrupt = Object.assign(new Error('Invalid session header'), { name: 'SessionPersistenceCorruptionError' })
  const statSpy = vi.spyOn(ctx.sessionPersistence, 'stat').mockImplementation((id, ...args) => {
    if (id === broken.sessionId) throw corrupt
    return stat(id, ...args)
  })
  const inspectSpy = vi.spyOn(ctx.sessionQuery, 'observeSession').mockImplementation(async (id, options) => {
    if (id === broken.sessionId) throw Object.assign(new Error('Unreadable session', { cause: corrupt }), {
      code: 'SESSION_QUERY_PERSISTENCE_FAILED',
    })
    return inspect(id, options)
  })
  try {
    await activateRoleTeam()
    expect(startupWarnings()).toContain('Skipping preset migration for ' + broken.sessionId)
    expect(startupWarnings()).toContain('Skipping training recovery for ' + roleId)
    expect(service.index.training.get(broken.trainingId)?.initializing).toBe(true)
    expect(ctx.tools.get('read_team_brief', ctx.agents.get(run.rootSessionId as SessionId)!)).toBeDefined()
    const fatal = Object.assign(new Error('Storage backend unavailable'), { code: 'EIO' })
    statSpy.mockRejectedValueOnce(fatal)
    const native = service['runtime'].native
    await expect(native.recoverOnStartup('migration', () => native.prepareLegacySession(broken.sessionId)))
      .rejects.toBe(fatal)
  } finally {
    statSpy.mockRestore()
    inspectSpy.mockRestore()
  }
})

it('enables with a missing historical log and orphan joining seat while preserving both index records', async () => {
  const { run } = await newTeam('Team with incomplete history')
  const member = await service.addMember({ runId: run.runId, roleId })
  const original = service.index.generations.list().find(g => g.seatId === member.seatId)!
  const missing = 'rt-child-' + crypto.randomUUID()
  await service.index.generations.put({ ...original, generation: original.generation + 1, sessionId: missing })
  await service.index.seats.update(member.seatId, s => ({ ...s, joining: true, parentSeatId: crypto.randomUUID() }))
  await pluginFiber.dispose()
  await activateRoleTeam()
  expect(startupWarnings()).toContain('Skipping preset migration for missing session ' + missing)
  expect(startupWarnings()).toContain('Skipping orphan joining seat ' + member.seatId)
  expect(service.index.generations.list().some(g => g.sessionId === missing)).toBe(true)
  expect(service.index.seats.get(member.seatId)?.joining).toBe(true)
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  expect(ctx.tools.get('read_team_brief', root)).toBeDefined()
})

it('cleanly detaches old hooks and reattaches live team and training agents across plugin hot-reload without closed-domain errors', async () => {
  const { run } = await newTeam('Hot reload continuity')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const specialist = await service.addMember({ runId: run.runId, roleId, displayName: 'Specialist' })
  await service.saveTeamBrief({ runId: run.runId, text: 'Ship v0.4.5 cleanly', expectedHash: null })
  const training = await service.openTraining({ roleId, locale: 'zh' })

  const notices: SessionEvent[] = []
  const errors: SessionEvent[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === root.id && event.type === 'user/message' &&
      (event.data.source.kind === 'team-brief' || event.data.source.kind === 'team-policy')) {
      notices.push(event)
    }
    if (event.type === 'turn/end' && event.data.reason.kind === 'error') errors.push(event)
  })

  await prompt(root.id, 'Before hot-reload')
  await prompt(training.sessionId, 'Training before hot-reload')
  const noticesBeforeReload = notices.length
  expect(noticesBeforeReload).toBe(2)

  // Simulate DSH in-place plugin upgrade: dispose old plugin fiber while agents remain live, then load plugin again.
  await pluginFiber.dispose()

  await activateRoleTeam()

  // Verify tool resolution on live leader agent succeeds with zero closed-domain errors and keeps interrupt_agent + brief tools.
  const resolved = ToolStep.capture(ctx.tools, root)
  expect(resolved.declarations.some(t => t.name === 'interrupt_agent')).toBe(true)
  expect(resolved.declarations.some(t => t.name === 'read_team_brief')).toBe(true)
  expect(resolved.declarations.some(t => t.name === 'update_team_brief')).toBe(true)

  // Send follow-up messages directly into the already-live leader and training sessions after reload.
  await prompt(root.id, 'After hot-reload')
  await prompt(training.sessionId, 'Training after hot-reload')

  expect(errors).toHaveLength(0)
  // Previously-seen brief and policy hashes must survive hot-reload without duplicate re-injection.
  expect(notices).toHaveLength(noticesBeforeReload)
  // Live specialist seat remains addressable and active.
  const reloadedTeam = await service.getTeam({ runId: run.runId })
  expect(reloadedTeam.seats.some((s) => s.seatId === specialist.seatId && s.status === 'active')).toBe(true)
})

function briefReminders(id: string) {
  return ctx.agents.get(id as SessionId)!.session.ownEvents().flatMap(e =>
    e.type === 'user/message' && e.data.source.kind === 'team-brief-reminder' ? [e.data] : [])
}

it('appends a single brief reminder on the sixth human turn and carries its window across hot reload', async () => {
  const { run } = await newTeam('Brief reminder')
  const id = run.rootSessionId
  const humanTurn = () => prompt(id, 'Continue')
  await humanTurn()
  const system = () => JSON.stringify(request(id).messages.filter(m => m.role === 'system'))
  const prefix = system()
  for (let i = 0; i < 4; i++) await humanTurn()
  expect(briefReminders(id)).toHaveLength(0)

  async function reload() {
    await pluginFiber.dispose()
    pluginFiber = ctx.plugin((await import('@descart/dsh-role-team')).default, { roleStoreDir: join(folder, 'roles') })
    await pluginFiber
    service = ctx.roleTeam
  }
  await reload()
  await humanTurn()
  expect(briefReminders(id)).toHaveLength(1)
  expect(briefReminders(id)[0]).toMatchObject({ source: { form: 'notice' }, content: [{ text: expect.stringContaining('尚无共享简报') }] })
  expect(system()).toBe(prefix)

  await reload()
  for (let i = 0; i < 5; i++) await humanTurn()
  expect(briefReminders(id)).toHaveLength(1)
  await humanTurn()
  expect(briefReminders(id)).toHaveLength(2)
  expect(system()).toBe(prefix)
})

it.each(['user', 'leader'] as const)('resets brief progress on a successful %s save and quotes only the bounded heading', async author => {
  const { run } = await service.createTeam({ title: 'Check updated brief', roleId, workspaceCwd: cwd, locale: 'en' })
  const id = run.rootSessionId
  const title = '# ' + '🧭'.repeat(42)
  for (let i = 0; i < 5; i++) await prompt(id, 'Progress')
  const text = title + '\nPrivate detail from the full brief'
  if (author === 'user') expect((await service.saveTeamBrief({ runId: run.runId, text, expectedHash: null })).ok).toBe(true)
  else expect((await tool(id, 'update_team_brief', { text })).isError).toBeFalsy()
  for (let i = 0; i < 5; i++) await prompt(id, 'Progress since new brief')
  expect(briefReminders(id)).toHaveLength(0)
  // A rejected overwrite must not postpone the reminder.
  expect((await tool(id, 'update_team_brief', { text: '字'.repeat(1001) })).isError).toBe(true)
  await prompt(id, 'Review stage')
  expect(briefReminders(id)).toHaveLength(1)
  const reminder = JSON.stringify(briefReminders(id)[0].content)
  expect(reminder).toContain('# ' + '🧭'.repeat(38) + '…')
  expect(reminder).toMatch(/updated \d+ min ago/)
  expect(reminder).toContain('at least 6 user turns')
  expect(reminder).toContain('keeping goals, rules and decisions that still apply')
  expect(reminder).not.toContain('Private detail')
})

it('counts direct and PTC dispatches once and waits for a human first step on the leader', async () => {
  const { run } = await newTeam('Dispatch counts')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const member = await service.addMember({ runId: run.runId, roleId })
  await ctx.subagents.waitForTreeWork(root)
  const parent = 'run-code' as ToolCallId
  const nested = (i: number) => ({ name: 'send_message', arguments: {}, parentCallId: parent, rootCallId: parent,
    subCallId: ('dispatch-' + i) as ToolCallId })
  for (let i = 0; i < 4; i++) {
    root.session.append('tool/ptc-dispatch-start', nested(i))
    root.session.append('tool/ptc-dispatch', { ...nested(i), content: [], isError: false })
  }
  for (let i = 0; i < 4; i++) root.session.append('tool/call', {
    name: 'send_message', arguments: '{}', callId: ('direct-' + i) as ToolCallId, turn: 1, step: 1,
  })
  root.session.append('tool/ptc-dispatch-start', nested(4))
  await prompt(root.id, 'Nine distinct calls so far')
  expect(briefReminders(root.id)).toHaveLength(0)
  root.session.append('tool/ptc-dispatch', { ...nested(5), content: [], isError: false })
  model.pause = async req => {
    if (req.sessionId !== root.id) return
    model.pause = undefined
    root.inject(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Mid-turn clarification' }] }))
  }
  root.followup(createUserMessage({ source: { kind: 'subagent-settled', form: 'notice', summary: 'Done',
    senderSessionId: member.currentSessionId as SessionId }, content: [{ type: 'text', text: 'Done' }] }))
  await root.whenIdle()
  expect(JSON.stringify(request(root.id).messages)).toContain('Mid-turn clarification')
  expect(briefReminders(root.id)).toHaveLength(0)
  await prompt(root.id, 'Next human turn')
  expect(briefReminders(root.id)).toHaveLength(1)
  root.session.append('tool/ptc-dispatch', { ...nested(4), content: [], isError: false })
  for (let i = 0; i < 6; i++) {
    await service.promptSeat({ seatId: member.seatId, generation: 1, delivery: 'queue',
      requestId: crypto.randomUUID(), text: 'Member progress' })
    await ctx.subagents.waitForTreeWork(root)
  }
  using memberCut = await ctx.sessionQuery.observeSession(member.currentSessionId as SessionId)
  expect(memberCut.events.some(e => e.type === 'user/message' && e.data.source.kind === 'team-brief-reminder')).toBe(false)
  await prompt(root.id, 'No new delegated work')
  expect(briefReminders(root.id)).toHaveLength(1)
})

it('waits for the next human turn after the tenth send_message through the native PTC executor', async () => {
  await ctx.plugin(SubagentControl)
  await installReviewTestPtc()
  const { run } = await newTeam('PTC dispatch boundary')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await ctx.agentPresets.select(root, 'ptc')
  await service.addMember({ runId: run.runId, roleId, displayName: 'writer' })
  await ctx.subagents.waitForTreeWork(root)

  const send = 'await tools.send_message({agent:"writer", message:"Review the sample"})'
  for (const count of [9, 1]) {
    model.program = `for (let i = 0; i < ${count}; i++) { ${send} }`
    await prompt(root.id, 'Delegate checks')
    await ctx.subagents.waitForTreeWork(root)
    await root.whenIdle()
    expect(briefReminders(root.id)).toHaveLength(0)
  }
  const dispatches = root.session.ownEvents().filter(e => e.type === 'tool/ptc-dispatch' && e.data.name === 'send_message')
  expect(dispatches, JSON.stringify(dispatches)).toHaveLength(10)
  expect(dispatches.every(e => e.type === 'tool/ptc-dispatch' && !e.data.isError)).toBe(true)
  await prompt(root.id, 'Continue after delegation')
  expect(briefReminders(root.id)).toHaveLength(1)
})

async function tempSeatTurn(runId: string, seatId: string, text: string) {
  const root = ctx.agents.get(service.index.runs.get(runId)!.rootSessionId as SessionId)!
  await service.promptSeat({ seatId, generation: service.index.seats.get(seatId)!.currentGeneration,
    delivery: 'queue', requestId: crypto.randomUUID(), text })
  await ctx.subagents.waitForTreeWork(root)
  await root.whenIdle()
}
async function addSeatTool(id: string, args: Record<string, unknown>) {
  const agent = ctx.agents.get(id as SessionId)!
  const set = ToolStep.capture(ctx.tools, agent)
  return tool(id, 'add_team_member', args, set)
}

it('admits temporary seats silently, resolves library names, and keeps member native and PTC tools isolated', async () => {
  const { run } = await newTeam('Admission')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  const add = (args: Record<string, unknown>) => addSeatTool(root.id, args)
  const selection = { provider: 'fixture', model: 'authoring' }
  root.model.select(selection)
  await prompt(root.id, 'Ready')
  const requests = model.requests.length
  expect(await add({ source: 'library', name: 'missing' })).toMatchObject({ isError: true })
  expect(JSON.stringify(await add({ source: 'library', name: 'missing' }))).toContain('Reviewer')
  expect(await add({ source: 'library', name: 'rEvIeWeR', model: selection })).toMatchObject({
    isError: false, value: { source: 'library', roleId },
  })
  expect(await add({ source: 'temporary', name: '  ' })).toMatchObject({ isError: true })
  const result = await add({ source: 'temporary', name: ' Scout ' })
  expect(result).toMatchObject({ isError: false, value: { roleId: null, source: 'temporary', displayName: 'Scout', address: 'scout' } })
  const { seatId } = result.value as { seatId: string }
  const s = service.index.seats.get(seatId)!
  expect(s).toMatchObject({ selection, adoptedRoleRev: 0, adoptedMemoryRev: 0 })
  expect(await service.listGenerations({ seatId })).toMatchObject([{ roleSnapshotHash: expect.stringMatching(/^[0-9a-f]{64}$/), memoryIds: [] }])
  expect(model.requests).toHaveLength(requests)
  expect(await service.listRoles()).toHaveLength(1)
  let checked = false
  model.pause = async req => {
    if (req.sessionId !== s.currentSessionId) return
    expect(req.tools?.map(t => t.name)).not.toContain('add_team_member')
    expect(await addSeatTool(s.currentSessionId, { source: 'temporary', name: 'Denied' })).toMatchObject({ isError: true })
    checked = true
  }
  await tempSeatTurn(run.runId, seatId, 'check isolation')
  expect(checked).toBe(true)
  model.pause = undefined
  await installReviewTestPtc()
  const ptcTeam = await service.createTeam({ title: 'PTC scope', roleId, agentPreset: 'ptc', workspaceCwd: cwd })
  model.program = 'await tools.add_team_member({source:"temporary", name:"PTC"})'
  await prompt(ptcTeam.run.rootSessionId, 'Please add a temporary PTC seat')
  const ptc = (await service.getTeam({ runId: ptcTeam.run.runId })).seats.find(s => s.roleId === null)!
  expect(ptc).toBeDefined()
  model.program = 'if (typeof tools.add_team_member !== "undefined") throw Error("unexpected member tool"); console.log("verified-member-scope")'
  await tempSeatTurn(ptcTeam.run.runId, ptc.seatId, 'check PTC isolation')
  const history = await ctx.sessionQuery.readSession(ptc.currentSessionId as SessionId)
  expect(history.events.filter(e => e.type === 'tool/result' && !e.data.error).map(e => JSON.stringify(e.data)).join('')).toContain('verified-member-scope')
  expect((await service.getTeam({ runId: ptcTeam.run.runId })).seats).toHaveLength(2)
})

it('seeds a temporary model selection once from headers and preserves later explicit effort', async () => {
  const { run } = await newTeam('Temporary model selection')
  const { value } = await addSeatTool(run.rootSessionId, { source: 'temporary', name: 'Analyst' })
  const { seatId } = value as { seatId: string }
  const { currentSessionId } = service.index.seats.get(seatId)!
  const ready = Promise.withResolvers<Session>(), resume = Promise.withResolvers<void>()
  model.pause = async request => {
    if (request.sessionId !== currentSessionId) return
    ready.resolve(ctx.agents.get(currentSessionId as SessionId)!.session)
    await resume.promise
  }
  const turn = tempSeatTurn(run.runId, seatId, 'Open the session')
  const session = await ready.promise
  try {
    await service.index.seats.update(seatId, row => ({ ...row, selection: undefined }))
    const writes = vi.spyOn(service.index.seats, 'update')
    const route = { provider: 'fixture', model: 'fixture' }
    const header = () => session.append('request/header', {
      reason: 'change', header: { config: { ...route, reasoningEffort: ReasoningEffortId('low') }, adapterDefaults: { reasoningEffort: true } },
    })
    header()
    header()
    await vi.waitFor(() => expect(service.index.seats.get(seatId)?.selection).toEqual(route))
    const explicit = { ...route, model: 'authoring', reasoningEffort: ReasoningEffortId('high') }
    session.append('model/selection', explicit)
    await vi.waitFor(() => expect(service.index.seats.get(seatId)?.selection).toEqual(explicit))
    header()
    // Rename runs on the same queue and returns the seat after all earlier events.
    const seat = await service.renameSeat({ runId: run.runId, seatId, displayName: 'Reviewer' })
    expect(seat.selection).toEqual(explicit)
    expect(writes.mock.calls.filter(([id]) => id === seatId)).toHaveLength(3)
  } finally {
    resume.resolve()
    await turn
  }
})

it('keeps the route and history through temporary rename, reset and promotion, then loads new publications in place', async () => {
  await permissions()
  const { run } = await newTeam('Lifecycle')
  const runId = run.runId
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  ctx.permissionPresets.set(root.session, 'read-only')
  const result = await addSeatTool(root.id, { source: 'temporary', name: 'Scout' })
  const { seatId } = result.value as { seatId: string }
  const addr = { runId, seatId }
  const original = service.index.seats.get(seatId)!
  await expect(service.renameSeat({ ...addr, seatId: run.leaderSeatId, displayName: 'New lead' })).rejects.toThrow()
  await expect(service.renameSeat({ ...addr, runId: (await newTeam('Other')).run.runId, displayName: 'Other' })).rejects.toThrow()
  const renamed = await service.renameSeat({ ...addr, displayName: ' Field analyst ' })
  expect(renamed).toEqual({ ...original, displayName: 'Field analyst' })
  expect((await service.teamMentionRoster({ sessionId: root.id }))?.members).toContainEqual(expect.objectContaining({
    seatId, name: 'Field analyst', address: original.nativeAgentName, duty: '',
  }))
  await tempSeatTurn(runId, seatId, 'First generation evidence')
  const reset = await service.resetSeat({ seatId, generation: 1, handoff: 'handoff evidence' })
  expect(reset).toMatchObject({ roleId: null, displayName: renamed.displayName, currentGeneration: 2, adoptedRoleRev: 0 })
  const nextId = reset.currentSessionId
  await tempSeatTurn(runId, seatId, 'Next generation evidence')
  expect(JSON.stringify(request(nextId).messages)).toContain('handoff evidence')
  const beforeModels = service.index.models.list()
  const selection = { provider: 'fixture', model: 'authoring', reasoningEffort: 'high' }
  await service.selectSeatModel({ seatId, generation: 2, selection })
  await tempSeatTurn(runId, seatId, 'Changed selection')
  expect(service.index.models.list()).toEqual(beforeModels)
  const before = service.index.seats.get(seatId)
  await expect(service.promoteSeat({ ...addr, name: 'reviewer' })).rejects.toThrow('已存在同名角色')
  expect(service.index.seats.get(seatId)).toEqual(before)
  expect(await service.listRoles()).toHaveLength(1)
  const promoted = await service.promoteSeat(addr)
  const id = promoted.roleId!
  expect(promoted).toEqual({ ...before, roleId: id, adoptedRoleRev: 1, adoptedMemoryRev: 1 })
  expect((await service.readSnapshot(id, 1)).role).toMatchObject({
    meta: { name: renamed.displayName, defaultModel: selection, defaultPermission: 'read-only' }, body: '',
  })
  await expect(service.promoteSeat(addr)).rejects.toThrow()
  const doc = (await service.readDocument({ roleId: id }))!
  await service.saveDocument({ roleId: id, expectedHash: doc.hash, text: doc.text + '\nPublished after promotion\n' })
  await service.rememberExperience({ roleId: id, ...memoryFields, body: 'Method after promotion' })
  await tempSeatTurn(runId, seatId, 'Load the new publication')
  const messages = JSON.stringify(request(nextId).messages)
  for (const term of ['Published after promotion', 'Method after promotion', 'Next generation evidence']) expect(messages).toContain(term)
  expect(service.index.seats.get(seatId)?.currentGeneration).toBe(2)
})

it('reviews earlier temporary generations and prepares a debrief for an archived promotion without a model turn', async () => {
  const { run } = await newTeam('Archive')
  const runId = run.runId
  const { value } = await addSeatTool(run.rootSessionId, { source: 'temporary', name: 'On call' })
  const { seatId } = value as { seatId: string }
  const s = service.index.seats.get(seatId)!
  await tempSeatTurn(runId, seatId, 'Earlier observations')
  await service.resetSeat({ seatId, generation: 1, handoff: '' })
  await service.archiveTeam({ runId })
  const reviewer = await service.createTraining({ roleId, mode: 'debrief', sourceRunId: runId })
  await humanMessage(reviewer.sessionId, reviewToken(runId))
  expect(await tool(reviewer.sessionId, 'inspect_team_overview', { runId })).toMatchObject({ isError: false,
    value: { seats: expect.arrayContaining([expect.objectContaining({ seatId, roleId: null, currentGeneration: 2 })]) } })
  const read = (generation?: number) => tool(reviewer.sessionId, 'read_team_transcript', { runId, seatId, generation })
  expect((await read()).value).toMatchObject({ generation: 2 })
  expect(JSON.stringify((await read(1)).value)).toContain('Earlier observations')
  expect((await read(3)).isError).toBe(true)
  await expect(service.renameSeat({ runId, seatId, displayName: 'No' })).rejects.toThrow()
  const promoted = await service.promoteSeat({ runId, seatId })
  const debrief = await service.createTraining({ roleId: promoted.roleId!, mode: 'debrief', sourceRunId: runId })
  expect(model.requests.filter(r => r.sessionId === debrief.sessionId)).toHaveLength(0)
  expect((await tool(debrief.sessionId, 'read_team_transcript', { runId, seatId })).isError).toBe(true)
})

it('rolls back an unpublished seat binding failure and accepts exactly one concurrent promotion', async () => {
  const presets = await permissions()
  const { run } = await newTeam('Rollback')
  const lead = ctx.agents.get(run.rootSessionId as SessionId)!
  lead.session.append('approval/policy', { policy: 'never' })
  expect(presets.current(lead.session)).toBe('custom')
  const { value } = await addSeatTool(lead.id, { source: 'temporary', name: 'Field notes' })
  const addr = { runId: run.runId, seatId: (value as { seatId: string }).seatId }
  const before = service.index.seats.get(addr.seatId)
  vi.spyOn(service.index.seats, 'update').mockRejectedValueOnce(new Error('disk full'))
  await expect(service.promoteSeat(addr)).rejects.toThrow('disk full')
  expect(service.index.seats.get(addr.seatId)).toEqual(before)
  expect((await service.listRoles()).map(r => r.roleId)).toEqual([roleId])
  const results = await Promise.allSettled([service.promoteSeat(addr), service.promoteSeat(addr)])
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  const id = service.index.seats.get(addr.seatId)!.roleId!
  expect((await service.readSnapshot(id, 1)).role.meta.defaultPermission).toBeUndefined()
  expect(await service.listRoles()).toHaveLength(2)
})

it('loads a promoted role on the next queued turn of the same live agent', async () => {
  const { run } = await newTeam('In flight')
  const { value } = await addSeatTool(run.rootSessionId, { source: 'temporary', name: 'Observer' })
  const seatId = (value as { seatId: string }).seatId
  const id = service.index.seats.get(seatId)!.currentSessionId as SessionId
  const ready = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  const identities: unknown[] = []
  model.pause = async req => {
    if (req.sessionId !== id) return
    identities.push(ctx.agents.get(id))
    ready.resolve()
    await resume.promise
  }
  const first = tempSeatTurn(run.runId, seatId, 'First turn')
  await ready.promise
  try {
    const roleId = (await service.promoteSeat({ runId: run.runId, seatId })).roleId!
    const doc = (await service.readDocument({ roleId }))!
    await service.saveDocument({ roleId, expectedHash: doc.hash, text: doc.text + '\nNew permanent duty\n' })
    await service.promptSeat({ seatId, generation: 1, delivery: 'queue', requestId: crypto.randomUUID(), text: 'Second turn' })
  } finally { resume.resolve(); await first }
  const requests = model.requests.filter(r => r.sessionId === id)
  expect(requests).toHaveLength(2)
  expect(JSON.stringify(requests[0].messages)).not.toContain('New permanent duty')
  expect(JSON.stringify(requests[1].messages)).toContain('New permanent duty')
  expect(identities[0]).toBeDefined()
  expect(identities[0]).toBe(identities[1])
})

it('serves workspace file references for active child seats via their team root and enforces membership and archive boundaries', async () => {
  const seen: { agentId: string; cwd?: string; query: string }[] = []
  ctx.provide('fileReferences', {
    async list(agent: { id: string; session: { header: { cwd?: string } } }, query: string) {
      seen.push({ agentId: agent.id, cwd: agent.session.header.cwd, query })
      return [
        { path: 'README.md', kind: 'file' as const },
        { path: 'docs', kind: 'directory' as const },
      ]
    },
  } as never)

  const teamA = await newTeam('File Ref A')
  const teamB = await newTeam('File Ref B')
  const childA = await service.addMember({ runId: teamA.run.runId, roleId })
  const childB = await service.addMember({ runId: teamB.run.runId, roleId })
  const rootA = ctx.agents.get(teamA.run.rootSessionId as SessionId)!
  const rootB = ctx.agents.get(teamB.run.rootSessionId as SessionId)!
  await ctx.subagents.waitForTreeWork(rootA)
  await ctx.subagents.waitForTreeWork(rootB)

  // Active child seat resolves files through its own team root agent.
  const listA = await service.teamFileReferences({ sessionId: childA.currentSessionId, query: 'docs/' })
  expect(listA).toEqual([
    { path: 'README.md', kind: 'file' },
    { path: 'docs', kind: 'directory' },
  ])
  expect(seen.at(-1)).toEqual({
    agentId: teamA.run.rootSessionId,
    cwd: teamA.run.workspaceCwd,
    query: 'docs/',
  })

  // Cross-team isolation: childB resolves strictly via teamB's root agent.
  await service.teamFileReferences({ sessionId: childB.currentSessionId, query: 'src' })
  expect(seen.at(-1)).toEqual({
    agentId: teamB.run.rootSessionId,
    cwd: teamB.run.workspaceCwd,
    query: 'src',
  })

  // Leader, training, and unknown sessions return empty without invoking fileReferences.
  const callsBefore = seen.length
  const training = await service.openTraining({ roleId })
  expect(await service.teamFileReferences({ sessionId: teamA.run.rootSessionId, query: '' })).toEqual([])
  expect(await service.teamFileReferences({ sessionId: training.sessionId, query: '' })).toEqual([])
  expect(await service.teamFileReferences({ sessionId: 'rt-child-nonexistent', query: '' })).toEqual([])
  expect(seen).toHaveLength(callsBefore)

  // Resetting a seat invalidates its old generation sessionId while allowing the new generation.
  const oldSessionId = childA.currentSessionId
  const reset = await service.resetSeat({ seatId: childA.seatId, generation: 1, handoff: '' })
  await ctx.subagents.waitForTreeWork(rootA)
  expect(await service.teamFileReferences({ sessionId: oldSessionId, query: '' })).toEqual([])
  expect(await service.teamFileReferences({ sessionId: reset.currentSessionId, query: 'README' })).toHaveLength(2)

  // Removed seat and archived team both return empty.
  await service.removeMember({ runId: teamA.run.runId, seatId: childA.seatId, generation: reset.currentGeneration })
  await ctx.subagents.waitForTreeWork(rootA)
  expect(await service.teamFileReferences({ sessionId: reset.currentSessionId, query: '' })).toEqual([])

  await service.archiveTeam({ runId: teamB.run.runId })
  expect(await service.teamFileReferences({ sessionId: childB.currentSessionId, query: '' })).toEqual([])
})

it('creates a team with inherited leaderPolicy and optional leader model selection', async () => {
  await expect(
    service.createTeam({
      title: 'Empty custom policy',
      roleId,
      workspaceCwd: cwd,
      leaderPolicy: { mode: 'custom', customText: '   ' },
    }),
  ).rejects.toThrow(/Custom policy text is required/)

  await expect(
    service.createTeam({
      title: 'Missing model',
      roleId,
      workspaceCwd: cwd,
      model: { provider: 'missing-provider', model: 'missing-model' },
    }),
  ).rejects.toThrow()

  const balanced = await service.createTeam({
    title: 'Balanced copy',
    roleId,
    workspaceCwd: cwd,
    leaderPolicy: { mode: 'balanced' },
  })
  expect(balanced.run.leaderPolicy).toEqual({ mode: 'balanced' })
  expect((await service.getTeam({ runId: balanced.run.runId })).run.leaderPolicy).toEqual({ mode: 'balanced' })

  const available = await service.seatModels({})
  const pick = available[0]
  const custom = await service.createTeam({
    title: 'Custom copy',
    roleId,
    workspaceCwd: cwd,
    leaderPolicy: { mode: 'custom', customText: 'Delegate code review first.' },
    ...(pick ? { model: { provider: pick.provider, model: pick.model } } : {}),
  })
  expect(custom.run.leaderPolicy).toEqual({ mode: 'custom', customText: 'Delegate code review first.' })
  if (pick) {
    const leaderSeat = custom.seats.find((s) => s.seatId === custom.run.leaderSeatId)
    expect(leaderSeat?.selection).toEqual({ provider: pick.provider, model: pick.model })
  }
})

it('replays the live delegation policy and brief exactly once in model requests after real DSH compaction', async () => {
  const { TokenMeter } = await import('@deepseek-ai/dsh-token-meter')
  const { BasicCompactionEngine } = await import('@deepseek-ai/dsh-compaction-basic')
  await ctx.plugin(TokenMeter)
  await ctx.plugin(BasicCompactionEngine, { auto: false })
  const { run } = await newTeam('Compaction with a worker')
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await service.addMember({ runId: run.runId, roleId, displayName: 'Worker' })
  const brief = 'Preserve the assigned QA handoff'
  await service.saveTeamBrief({ runId: run.runId, text: brief, expectedHash: null })
  const current = () => JSON.stringify(request(root.id).messages)
  const checkRequest = () => {
    expect(current().match(/<team-leader-policy mode=/g)).toHaveLength(1)
    expect(current().split(brief)).toHaveLength(2)
  }
  const noticeCounts = () => {
    const events = root.session.ownEvents()
    return ['team-policy', 'team-brief'].map(kind =>
      events.filter(e => e.type === 'user/message' && e.data.source.kind === kind).length)
  }
  await prompt(root.id, 'Start the review')
  checkRequest()
  expect(noticeCounts()).toEqual([1, 1])
  for (const pass of [1, 2]) {
    model.reply = 'Checkpoint ' + pass
    const compacted = await ctx.compaction.compactNow(root, new AbortController().signal)
    expect(compacted).not.toBeNull()
    model.reply = 'ok'
    await prompt(root.id, 'Resume review')
    expect(current()).toContain('Checkpoint ' + pass)
    checkRequest()
    await prompt(root.id, 'Continue review')
    checkRequest()
    expect(noticeCounts()).toEqual([pass + 1, pass + 1])
    expect(current()).not.toContain('team-retry-reminder')
  }
})

it.each([
  ['delegate', 'zh', '勿重复派单'],
  ['delegate', 'en', 'Verify unclear status'],
  ['balanced', 'zh', null],
  ['custom', 'en', null],
] as const)('limits in-step retry reminders to a displaced delegation policy (%s, %s)', async (mode, locale, cue) => {
  const { TokenMeter } = await import('@deepseek-ai/dsh-token-meter')
  const { BasicCompactionEngine } = await import('@deepseek-ai/dsh-compaction-basic')
  await ctx.plugin(TokenMeter)
  await ctx.plugin(BasicCompactionEngine, { auto: true })
  const { run } = await service.createTeam({
    title: 'Overflow with a worker', roleId, workspaceCwd: cwd, locale,
    leaderPolicy: mode === 'custom' ? { mode, customText: 'Only review, never delegate.' } : { mode },
  })
  const root = ctx.agents.get(run.rootSessionId as SessionId)!
  await service.addMember({ runId: run.runId, roleId, displayName: 'Worker' })
  const brief = 'Preserve the assigned QA handoff'
  await service.saveTeamBrief({ runId: run.runId, text: brief, expectedHash: null })
  await prompt(root.id, 'Start the review')
  const prior = request(root.id)
  expect(JSON.stringify(prior.messages)).toContain('<team-leader-policy mode=')
  // A second, transient failure retries the same step again without a new summary.
  ctx.on('agent/request-finish', async ({ reason }, next) =>
    reason.kind === 'error' && reason.failure.code === 'FIXTURE_TRANSIENT' ? { kind: 'retry' } : next())
  const original = model.stream.bind(model)
  const stream = vi.spyOn(model, 'stream')
  stream.mockImplementationOnce(async function* (req): AsyncIterable<StreamChunk> {
    model.requests.push(req)
    yield { type: 'finish', reason: { kind: 'error', failure: {
      message: 'request too long', code: 'CONTEXT_WINDOW_EXCEEDED',
    } } }
  })
  let retried = false
  stream.mockImplementation(async function* (req): AsyncIterable<StreamChunk> {
    if (!retried && req.messages.some(m => m.source?.kind === 'compact-checkpoint')) {
      retried = true
      model.requests.push(req)
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'retry', code: 'FIXTURE_TRANSIENT' } } }
      return
    }
    yield* original(req)
  })
  model.reply = 'Short summary with no assignments.'
  try {
    await prompt(root.id, 'Resume quality assurance')
  } finally {
    stream.mockRestore()
    model.reply = 'ok'
  }
  const attempts = model.requests.filter(r => r.messages.some(m => m.source?.kind === 'compact-checkpoint'))
  expect(attempts).toHaveLength(2)
  for (const attempt of attempts) {
    const reminders = attempt.messages.filter(m => m.source?.kind === 'team-retry-reminder')
    expect(reminders).toHaveLength(cue ? 1 : 0)
    if (cue) {
      expect(JSON.stringify(reminders[0].content)).toContain(cue)
      expect(JSON.stringify(reminders[0].content).length).toBeLessThan(300)
    }
  }
  const retry = JSON.stringify(request(root.id).messages)
  expect(retry).toContain('Short summary with no assignments.')
  expect(retry).toContain('Resume quality assurance')
  expect(root.session.ownEvents().filter(e => e.type === 'compaction/summary')).toHaveLength(1)
  await prompt(root.id, 'Next turn')
  const next = JSON.stringify(request(root.id).messages)
  expect(next.match(/<team-leader-policy mode=/g)).toHaveLength(1)
  expect(next.split(brief)).toHaveLength(2)
  expect(retry).not.toContain('<team-leader-policy mode=')
  expect(retry).not.toContain(brief)
  expect(root.session.ownEvents().filter(e => e.type === 'user/message' &&
    e.data.source.kind === 'team-retry-reminder')).toHaveLength(cue ? 1 : 0)
})
