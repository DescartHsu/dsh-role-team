// Copied into the temporary profile by check-dsh-host.mjs. The real host
// injects the installed service so an inactive plugin cannot pass this test.
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const inject = ['roleTeam']

export function apply(ctx) {
  const out = process.env.ROLE_TEST_RESULT
  if (!out) throw Error('Missing isolated host check configuration')
  setTimeout(() => run(ctx.roleTeam).then(
    () => writeFileSync(out, 'ok'),
    error => writeFileSync(out, 'failed: ' + String(error).slice(0, 250)),
  ), 500)
}

async function run(api) {
  const root = process.env.ROLE_TEST_ROOT
  assert.equal(resolve(homedir()), root)
  assert.equal(resolve((await api.libraryInfo({})).activePath), join(root, '.dsh-role-team', 'roles'))
  assert.equal((await api.listRoles()).length, 0)
  const stream = process.env.READABLE_STREAM
  for (const name of ['Sender', 'Receiver']) {
    const defaultWorkspaceCwd = join(root, name)
    mkdirSync(defaultWorkspaceCwd)
    copyFileSync(join(root, 'sample.docx'), join(defaultWorkspaceCwd, 'sample.docx'))
    await api.createRole({ name, defaultWorkspaceCwd })
  }
  const roles = await api.listRoles()
  assert.equal(roles.length, 2)
  const [a, b] = roles.map(role => role.roleId)
  assert.equal((await api.studyStatus({ roleId: a })).enabled, false)
  assert.equal((await api.exchangeStatus({ roleId: b })).enabled, false)
  const defaults = { idleMinutes: 10, studyMinutes: 360, timeoutSeconds: 120, local: true,
    scanMinutes: 5, domains: [], jobs: [] }
  await api.configureBackground({ roleId: a, settings: defaults })
  assert.equal(await api.runBackground({ roleId: a, task: 'index' }), true)
  const shelf = await api.roleBooks({ roleId: a })
  assert.equal(shelf.total, 1, 'Installed parser must put one document on the shelf')
  assert.equal(shelf.units, 2)
  assert.equal(shelf.studied, 0)
  assert.equal(await api.runBackground({ roleId: a, task: 'reading' }), false)
  assert.equal((await api.roleBooks({ roleId: b })).total, 0)
  const preset = await api.saveModelPreset({
    name: 'Check routing',
    roleModels: { [a]: { provider: 'fixture', model: 'test' } },
  })
  assert.deepEqual((await api.listModelPresets({}))[0].roleModels, preset.roleModels)
  assert.equal(await api.deleteModelPreset({ id: preset.id }), true)

  const {run} = await api.createTeam({title:'Demo team',roleId:a,workspaceCwd:join(root,'Sender')})
  const live = command => api.officeLive({runId:run.runId,command})
  const info = await live({type:'status'})
  assert(!info.room && !info.error, 'Viewer must be available but off by default')
  const started = await live({type:'start',origin:info.origin,names:false,excerpts:false})
  assert(started.room?.url,'Missing pairing URL')
  const link = new URL(started.room.url)
  const send = (route, key) => fetch(link.origin + link.pathname + route, {
    method:'POST', headers:{Origin:link.origin, 'X-Office-Session':key}
  })
  try {
    assert.equal((await fetch(link)).status,200)
    const script = await fetch(link.origin + link.pathname + '/viewer.js')
    assert.equal(script.status,200)
    assert((await script.text()).length > 100000)
    const pair = await send('/pair',link.hash.slice(1))
    assert.equal(pair.status,200)
    const { secret, code } = await pair.json()
    assert.equal((await send('/state',secret)).status,202)
    const [device] = (await live({type:'status'})).room.devices
    assert.equal(device.code,code)
    await live({type:'approve',device:device.id})
    const response = await send('/state',secret)
    assert.equal(response.status,200)
    const data = await response.json()
    assert.equal(data.members[0].name,'#1')
    assert(!JSON.stringify(data).includes(run.rootSessionId))
    await live({type:'remove',device:device.id})
    assert.equal((await send('/state',secret)).status,403)
  } finally { await live({type:'stop'}) }

  const status = roleId => api.remoteChatStatus({ roleId })
  const edit = (roleId, edit) => api.remoteChatConfigure({ roleId, edit })
  const [x, y] = await Promise.all([status(a), status(b)])
  for (const [roleId, address] of [[a, y.profile.address], [b, x.profile.address]]) {
    await edit(roleId, { kind: 'contact', contact: { name: 'Peer', address, agent: false, group: false } })
    await edit(roleId, { kind: 'policy', enabled: true, maxTurns: 0, daily: 1 })
  }
  await edit(a, { kind: 'broker', url: process.env.ROLE_TEST_URL, username: '', enabled: true })
  await waitFor('presence', async () => (await status(a)).online.length === 1 && (await status(b)).online.length === 1)
  assert.equal(process.env.READABLE_STREAM, stream)
  await api.remoteChatSend({ roleId: a, to: y.profile.address, text: 'Hello', turns: 0 })
  await waitFor('delivery', async () => (await status(a)).messages.at(-1)?.received.length === 1
    && (await status(b)).messages.at(-1)?.text === 'Hello')
}

async function waitFor(label, check) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return
    await delay(200)
  }
  throw Error('Timed out checking ' + label)
}
