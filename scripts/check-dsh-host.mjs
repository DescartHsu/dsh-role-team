import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Aedes } from 'aedes'
import { strToU8, zipSync } from 'fflate'

const [, , archive, cliPath = 'node_modules/@deepseek-ai/dsh/lib/bin.js'] = process.argv
if (!archive?.endsWith('.tgz')) throw Error('Usage: npm run check:host -- package.tgz [path/to/dsh/lib/bin.js]')
const cli = resolve(cliPath)
const root = await mkdtemp(join(tmpdir(), 'role-team-check-'))
const home = join(root, '.dsh')
const result = join(root, 'result.txt')
const patch = join(root, 'probe.yml')
const env = {
  ...process.env, HOME: root, USERPROFILE: root, DSH_HOME: home,
  ROLE_TEST_ROOT: root, ROLE_TEST_RESULT: result,
}
const broker = await Aedes.createBroker()
const server = createServer(broker.handle)
let child
let output = ''

function start(args) {
  output = ''
  child = spawn(process.execPath, [cli, ...args], {
    env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output = (output + chunk).slice(-8000) })
  }
  return child
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  env.ROLE_TEST_URL = 'mqtt://127.0.0.1:' + server.address().port
  const install = start(['plugin', '--profile', 'web', 'add', resolve(archive), '--save-exact', '--ignore-scripts'])
  const [code] = await once(install, 'close', { signal: AbortSignal.timeout(180_000) })
  if (code !== 0) throw Error('DSH plugin installation failed')
  console.log('Installed package in a temporary web profile')
  const fixture = join(home, 'profiles', 'web', 'node_modules', 'role-smoke-test')
  await mkdir(fixture, { recursive: true })
  await writeFile(join(fixture, 'package.json'), JSON.stringify({
    name: 'role-smoke-test', version: '1.0.0', type: 'module', main: 'index.js',
  }))
  await copyFile(new URL('./dsh-host-probe.mjs', import.meta.url), join(fixture, 'index.js'))
  await writeFile(join(root, 'sample.docx'), zipSync({
    'word/document.xml': strToU8('<w:document xmlns:w="urn:doc"><w:body><w:p><w:r><w:t>Chapter 1 Reading</w:t></w:r></w:p><w:p><w:r><w:t>Chapter 2 Notes</w:t></w:r></w:p></w:body></w:document>'),
  }))
  await writeFile(patch, '- insert:\n    - id: smoke-test\n      name: role-smoke-test\n')
  const host = start(['--profile', 'web', '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'])
  for (let attempt = 0; ; attempt++) {
    if (host.exitCode !== null || host.signalCode) throw Error('DSH exited before activating the probe')
    if (attempt > 300) throw Error('Timed out waiting for the roleTeam service')
    const status = await readFile(result, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (status === 'ok') break
    if (status) throw Error(status)
    await delay(200)
  }
  console.log('PASS activation, role bookshelf, DOCX extraction, automation defaults, model presets, office viewer pairing and revocation, MQTT presence, message and receipt')
} catch (error) {
  // Do not print server URLs, which can contain temporary access tokens.
  console.error(output.replace(/https?:\/\/\S+/g, '[url]').replaceAll(root, '[temp]'))
  throw error
} finally {
  if (child && child.exitCode === null && !child.signalCode) {
    const closed = once(child, 'close')
    child.kill()
    await closed
  }
  await broker.close()
  server.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}
