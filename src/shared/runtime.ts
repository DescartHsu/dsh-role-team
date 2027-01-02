import { officeReport, officeRequest, officeResponse } from './office-live.js'
import { request as backupRequest, response as backupResponse } from './backup.js'
import { federationMethods } from './federation-rpc.js'
import { maxParts, maxTransfers, partLength, transferLength } from './office-model.js'
import { BRIEF_RAW_LIMIT } from './brief-length.js'
import { bilingual } from './role-diff.js'
import { z } from 'zod'
import { chatEdit, chatSend, chatStatus } from './role-chat.js'
import { exchangeSettings, exchangeStatus, exchangeResult, exchangeQuestion } from './exchange.js'
import { activityItem, activitySummary } from './activity.js'
import { studyFocus, studySettings } from './study.js'
import { background, jobId, taskId, knowledgePage } from './background.js'
import { bookHash, shelfPage } from './reading.js'
import { roleLayout } from './role-layout.js'
import {
  fileId, memoryMeta, memoryWriteFields, roleMeta, roleAvatar, officeFigure, modelPart,
  teamBrief,
  briefSaveResult,
  indexRecords,
  editResult,
  revision,
  conversationLocale,
  modelChoice,
  modelSource,
  modelPreset,
  permissionPresetId,
  leaderPolicy,
  snapshotSchema,
  hash,
} from './index.js'

import { scheduleScope, scheduleDraft, scheduleChange, scheduleHistory, scheduleRow } from './schedules.js'

const id = z.string().min(1).max(256)
const workspaceCwd = z.string().min(1)
const title = z.string().trim().min(1).max(160)
const run = z.strictObject({ runId: id })
const seat = z.strictObject({ seatId: id })
const training = z.strictObject({ trainingId: id })
const team = z.strictObject({ run: indexRecords.team_runs, seats: z.array(indexRecords.team_seats) })
const validLeaderPolicy = leaderPolicy.refine(
  p => p.mode !== 'custom' || !!p.customText?.trim(), 'Custom policy text is required',
)
const updateInfo = z.strictObject({
  enabled: z.boolean(), currentVersion: z.string(), latestVersion: z.string().nullable(),
  hasUpdate: z.boolean(), releaseUrl: z.url(),
})
export type UpdateInfo = z.infer<typeof updateInfo>
export const runtimeMethods = {
  backup: [backupRequest,backupResponse],
  ...federationMethods,
  getRoleLayout: [z.strictObject({}), roleLayout],
  saveRoleLayout: [roleLayout, roleLayout.nullable()],
  browseDirectories: [
    z.strictObject({ path: z.string().max(4096).optional() }),
    z.strictObject({
      current: z.string(), parent: z.string().nullable(), workspaces: z.array(z.string()),
      directories: z.array(z.strictObject({ name: z.string(), path: z.string() })),
    }),
  ],
  checkUpdate: [z.strictObject({ force: z.boolean().optional(), statusOnly: z.boolean().optional() }), updateInfo],
  createRole: [z.strictObject({
    name: title,
    summary: z.string().trim().max(160).optional(),
    defaultModel: modelChoice.optional(),
    defaultPermission: permissionPresetId.optional(),
    defaultWorkspaceCwd: roleMeta.shape.defaultWorkspaceCwd,
  }), editResult],
  deleteRole: [z.strictObject({ roleId: fileId, expectedHash: hash.nullable() }), editResult],
  roleHistory: [
    z.strictObject({ roleId: fileId }),
    z.array(snapshotSchema.pick({ publishedRevision: true, publishedAt: true, role: true }).extend({ changeSummary: bilingual })).max(10),
  ],
  restoreRole: [z.strictObject({ roleId: fileId, revision, expectedHash: hash }), editResult],
  createTeam: [
    z.strictObject({
      title,
      roleId: fileId,
      workspaceCwd,
      agentPreset: id.optional(),
      locale: conversationLocale.optional(),
      leaderPolicy: validLeaderPolicy.optional(),
      model: modelChoice.optional(),
    }),
    team,
  ],
  listTeams: [
    z.strictObject({ includeMemberCounts: z.boolean().optional() }),
    z.array(indexRecords.team_runs.extend({
      engine: z.enum(['native-tree-v1', 'federated-roots-v1']).optional(),
      memberCount: z.int().nonnegative().optional(),
      memberSessionIds: z.array(id).optional(),
      hiddenSessionIds: z.array(id).optional(),
      activeDelegationCount: z.int().nonnegative().optional(),
      pendingApprovalCount: z.int().nonnegative().optional(),
      pendingApprovalSeatIds: z.array(id).optional(),
      busySessionIds: z.array(id).optional(),
    })),
  ],
  teamSchedules: [run, z.array(scheduleRow)],
  createTeamSchedule: [scheduleDraft.extend({ runId: id, scope: scheduleScope.optional(), ownerSeatId: id.optional() }), scheduleRow],
  changeTeamSchedule: [scheduleChange.extend({ runId: id }), z.boolean()],
  teamScheduleHistory: [run.extend({ id, before: id.optional() }), scheduleHistory],
  updateLeaderPolicy: [run.extend({ policy: validLeaderPolicy }), indexRecords.team_runs],
  getTeamBrief: [run, teamBrief.nullable()],
  saveTeamBrief: [run.extend({ text: z.string().max(BRIEF_RAW_LIMIT, `Team brief exceeds ${BRIEF_RAW_LIMIT} raw characters. Keep long logs in a workspace file and link to it.`), expectedHash: hash.nullable() }), briefSaveResult],
  officeReports: [run, z.array(officeReport)],
  officeLive: [officeRequest, officeResponse],
  getTeam: [run, team.extend({ office: indexRecords.team_offices.optional(), engine: z.enum(['native-tree-v1', 'federated-roots-v1']).optional(), capabilities: z.strictObject({ schedules: z.boolean() }).optional(), formalSessionIds: z.array(id).optional() })],
  stageOfficeModel: [run.extend({
    seatId: id, part: z.int().min(0).lt(maxTransfers), ticket: id.optional(), data: modelPart,
    transfer: z.string().min(1).max(64).optional(),
  }).refine(input => input.transfer ? input.data.length <= transferLength : input.part < maxParts), id],
  readOfficePart: [run.extend({
    seatId: id, revision: id, part: z.int().min(0).lt(maxParts),
    slice: z.int().min(0).lt(Math.ceil(partLength / transferLength)).optional(),
  }), modelPart.or(z.literal('')).nullable()],
  saveOffice: [indexRecords.team_offices.omit({ models: true, figures: true, meshes:true }).extend({
    meshChange:z.strictObject({seatId:id,ticket:id.nullable()}).optional(),
    figureChange: z.strictObject({seatId: id, figure: officeFigure.nullable()}).optional(),
    change: z.strictObject({seatId: id, model: indexRecords.team_costumes.omit({revision:true}).nullable()}).optional(),
  }), indexRecords.team_offices],
  getOfficeModel: [run.extend({seatId: id, revision: id}), indexRecords.team_costumes.nullable()],
  trainingReviewTeams: [z.strictObject({ sessionId: id }), z.array(z.strictObject({
    runId: id, title: z.string(), status: z.enum(['active', 'archived']), memberCount: z.int().nonnegative(),
    includesRole: z.boolean(), memberNames: z.array(z.string()),
  }))],
  teamMentionRoster: [
    z.strictObject({ sessionId: id }),
    z.strictObject({
      runId: id,
      scope: z.enum(['team', 'neighborhood']).optional(),
      parentSessionId: id.nullable().optional(),
      members: z.array(z.strictObject({ seatId: id, name: z.string(), address: z.string(), duty: z.string(), leader: z.boolean() })),
    }).nullable(),
  ],
  teamFileReferences: [
    z.strictObject({ sessionId: id, query: z.string().max(1024) }),
    z.array(z.strictObject({ path: z.string().min(1), kind: z.enum(['file', 'directory']) })),
  ],
  teamMessageSender: [
    z.strictObject({ sessionId: id, senderId: id.optional(), senderName: id.optional() }),
    z.strictObject({ name: indexRecords.team_seats.shape.displayName.nullable(), fromParent: z.boolean().optional() }).nullable(),
  ],
  renameTeam: [run.extend({ title }), indexRecords.team_runs],
  forkTeam: [
    run.extend({
      title: title.optional(),
      workspaceCwd: workspaceCwd.optional(),
    }),
    z.strictObject({
      runId: id,
      rootSessionId: id,
      title: z.string(),
      workspaceCwd: z.string(),
      forkedSeatCount: z.int().nonnegative(),
      freshSeatCount: z.int().nonnegative(),
    }),
  ],
  interruptTeam: [
    run,
    z.strictObject({
      interruptedSeatIds: z.array(id),
      interruptedCount: z.int().nonnegative(),
    }),
  ],
  teamArchiveImpact: [run, z.int().nonnegative()],
  archiveTeam: [run.extend({ expectedActiveSchedules: z.int().nonnegative().optional() }), indexRecords.team_runs],
  unarchiveTeam: [run, z.strictObject({ runId: id, status: z.literal('active') })],
  deleteTeam: [run, z.boolean()],
  addMember: [
    run.extend({ roleId: fileId, parentSeatId: id.optional(), displayName: title.optional(), model: modelChoice.optional() }),
    indexRecords.team_seats,
  ],
  renameSeat: [run.extend({ seatId: id, displayName: z.string().trim().min(1).max(80) }), indexRecords.team_seats],
  promoteSeat: [run.extend({ seatId: id, name: z.string().trim().max(80).optional() }), indexRecords.team_seats],
  removeMember: [
    run.extend({ seatId: id, generation: revision }),
    indexRecords.team_seats,
  ],
  versionDecision: [
    seat.extend({ revision, decision: z.enum(['next-turn', 'keep']) }),
    indexRecords.team_seats,
  ],
  seatModels: [
    z.strictObject({}),
    z.array(
      z.strictObject({
        provider: id,
        model: id,
        name: title,
        defaultEffort: id.optional(),
        efforts: z.array(z.strictObject({ id, name: title })),
        isDefault: z.boolean().optional(),
      }),
    ),
  ],
  selectSeatModel: [
    seat.extend({ generation: revision, selection: modelChoice, source: modelSource.optional() }),
    indexRecords.team_seats,
  ],
  roleDefaultFollowers: [
    z.strictObject({}),
    z.array(z.strictObject({
      runId: id,
      teamTitle: z.string(),
      seatId: id,
      displayName: z.string(),
      roleId: fileId,
      generation: revision,
      modelSource: modelSource,
      selection: modelChoice.optional(),
      editable: z.boolean(),
    })),
  ],
  listModelPresets: [z.strictObject({}), z.array(modelPreset)],
  saveModelPreset: [
    z.strictObject({
      id: id.optional(),
      name: z.string().trim().min(1).max(80),
      defaultModel: modelChoice.optional(),
      roleModels: z.record(fileId, modelChoice),
    }),
    modelPreset,
  ],
  deleteModelPreset: [z.strictObject({ id }), z.boolean()],
  resetSeat: [
    seat.extend({ generation: revision, handoff: z.string().max(8000) }),
    indexRecords.team_seats,
  ],
  promptSeat: [
    seat.extend({
      generation: revision,
      requestId: id,
      delivery: z.enum(['queue', 'steer']),
      text: z.string().trim().min(1).max(64000),
    }),
    z.strictObject({ accepted: z.literal(true), sessionId: id }),
  ],
  listGenerations: [seat, z.array(indexRecords.seat_generations)],
  activityIndex: [z.strictObject({}), z.array(activitySummary)],
  roleActivity: [z.strictObject({ roleId: fileId }), z.array(activityItem).max(44)],
  updateActivity: [z.strictObject({
    roleId: fileId, visible: z.boolean().optional(), read: z.array(z.string().max(100)).max(44).optional(),
  }), z.boolean()],
  getRoleAvatar: [z.strictObject({ roleId: fileId }), roleAvatar.nullable()],
  setRoleAvatar: [indexRecords.role_avatars.extend({ avatar: roleAvatar.nullable() }), z.boolean()],
  exchangeStatus: [z.strictObject({ roleId: fileId }), exchangeStatus],
  remoteChatStatus: [z.strictObject({ roleId: fileId, cursor: z.string().max(128).optional() }), chatStatus],
  remoteChatConfigure: [z.strictObject({ roleId: fileId, edit: chatEdit }), z.boolean()],
  remoteChatSend: [chatSend.extend({ roleId: fileId }), z.boolean()],
  configureExchange: [exchangeSettings.extend({ roleId: fileId }), z.boolean()],
  exchangeNow: [z.strictObject({ roleId: fileId, peerId: fileId.optional(), question: exchangeQuestion.optional() }), exchangeResult],
  studyStatus: [z.strictObject({ roleId: fileId }), indexRecords.role_study.omit({ signals: true, history: true }).extend({
    running: z.boolean(), focus: z.array(studyFocus), hasSignals: z.boolean(),
    runningTask: taskId.optional(), hasWorkspace: z.boolean(), busy: z.boolean(),
  })],
  configureBackground: [z.strictObject({ roleId: fileId, settings: background }), z.boolean()],
  runBackground: [z.strictObject({ roleId: fileId, task: z.union([z.literal('index'), z.literal('reading'), jobId]),
    book: bookHash.optional(), review: z.boolean().optional() }), z.boolean()],
  roleBooks: [z.strictObject({roleId:fileId, book:bookHash.optional(), offset:z.int().nonnegative().optional(),
    notesOffset:z.int().nonnegative().optional()}), shelfPage],
  stopBackground: [z.strictObject({ roleId: fileId }), z.boolean()],
  roleKnowledge: [z.strictObject({ roleId: fileId, query: z.string().max(240), offset: z.int().min(0).max(1000000).optional() }), knowledgePage],
  clearRoleKnowledge: [z.strictObject({ roleId: fileId }), z.boolean()],
  clearStudyHabits: [z.strictObject({ roleId: fileId }), z.boolean()],
  configureStudy: [studySettings.extend({ roleId: fileId }), z.boolean()],
  studyNow: [z.strictObject({ roleId: fileId }), z.boolean()],
  rememberExperience: [
    z.strictObject({
      roleId: fileId,
      ...memoryWriteFields.shape,
      load: memoryMeta.shape.load, // Accepted from older clients.
      body: z.string().trim().min(1).max(24000),
    }),
    fileId,
  ],
  openTraining: [
    z.strictObject({ roleId: fileId, locale: conversationLocale.optional() }),
    indexRecords.training_sessions,
  ],
  createTraining: [
    z.strictObject({
      roleId: fileId,
      locale: conversationLocale.optional(),
      mode: indexRecords.training_sessions.shape.mode,
      expectedTrainingId: id.optional(),
      workspaceCwd: workspaceCwd.optional(),
      sourceRunId: id.optional(),
    }),
    indexRecords.training_sessions,
  ],
  getTraining: [training, indexRecords.training_sessions],
  listTrainings: [
    z.strictObject({ roleId: fileId.optional() }),
    z.array(indexRecords.training_sessions),
  ],
  libraryInfo: [
    z.strictObject({}),
    z.strictObject({ activePath: z.string(), configuredPath: z.string() }),
  ],
  rejectProposal: [training.extend({ proposalId: fileId }), indexRecords.training_sessions],
  confirmProposal: [training.extend({ proposalId: fileId }), editResult],
} as const
export type Method = keyof typeof runtimeMethods
export type Input<K extends Method> = z.infer<(typeof runtimeMethods)[K][0]>
export type RuntimeRpc = {
  [K in Method]: (request: Input<K>) => Promise<z.infer<(typeof runtimeMethods)[K][1]>>
}
