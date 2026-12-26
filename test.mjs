import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ensurePetRunning, portOpen } from './launch.mjs'

const EXE = 'D:\\Deskfolk\\Deskfolk.exe'
const CUSTOM = 'C:\\My Apps\\Deskfolk.exe'

// 每个用例使用独立的数据目录，模拟 Explorer 的异步启动，不接触真实桌宠。
async function sandbox(t, preferences = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'deskfolk-dsh-autolaunch-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const env = { PET_USER_DATA: dir, LOCALAPPDATA: dir, ProgramFiles: join(dir, 'Program Files') }
  const record = exe => writeFile(join(dir, 'launch.json'), JSON.stringify({ exe }))
  await writeFile(join(dir, 'preferences.json'), JSON.stringify(preferences))
  await record(EXE)
  const calls = []
  const run = (command, args, options) => {
    const child = new EventEmitter()
    child.unref = () => { child.unreferenced = true }
    calls.push({ command, args, options, child })
    queueMicrotask(() => child.emit('spawn'))
    return child
  }
  const check = overrides => ensurePetRunning({ env, run, exists: () => true, probe: () => false, ...overrides })
  return { dir, env, record, calls, check, lock: join(dir, 'dsh-launch.lock') }
}

test('跟随 DeepSeek 时优先用记录的路径，通过 Explorer 启动并写入兼容的冷却时间', async t => {
  const { check, env, calls, lock } = await sandbox(t, { followAgent: 'deepseek' })
  env.DESKFOLK_EXE = CUSTOM
  assert.equal(await check({ now: 123456 }), 'launched')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'explorer.exe')
  assert.deepEqual(calls[0].args, [EXE])
  assert.deepEqual(calls[0].options, { detached: true, stdio: 'ignore', windowsHide: true })
  assert.equal(calls[0].child.unreferenced, true)
  assert.equal(await readFile(lock, 'utf8'), '123456')
})

for (const preferences of [{ startWithDeepSeekHarness: false }, { followAgent: 'codex' }, { followAgent: 'claude' }]) {
  test('遵守桌宠偏好 ' + JSON.stringify(preferences), async t => {
    const { check, calls } = await sandbox(t, preferences)
    assert.equal(await check(), 'disabled')
    assert.equal(calls.length, 0)
  })
}

test('桥接端口已有监听时不重复启动', async t => {
  const { dir, check, calls } = await sandbox(t)
  await writeFile(join(dir, 'bridge.json'), JSON.stringify({ port: 51000 }))
  assert.equal(await check({ probe: port => port === 51000 }), 'running')
  assert.equal(calls.length, 0)
})

test('无效端口不会发起连接', async () => {
  for (const port of [0, -1, '80', 1.5, 65536]) assert.equal(await portOpen(port), false)
})

test('缺少可执行文件时跳过', async t => {
  const { check, calls } = await sandbox(t)
  assert.equal(await check({ exists: () => false }), 'missing')
  assert.equal(calls.length, 0)
})

test('记录路径失效后先试 DESKFOLK_EXE，再试新旧安装目录和 Program Files', async t => {
  const { check, env, calls } = await sandbox(t)
  env.DESKFOLK_EXE = CUSTOM
  const candidates = [EXE, CUSTOM, join(env.LOCALAPPDATA, 'Programs', 'Deskfolk', 'Deskfolk.exe'),
    join(env.LOCALAPPDATA, 'Programs', 'Liquid Glass Pet', 'Deskfolk.exe'), join(env.ProgramFiles, 'Deskfolk', 'Deskfolk.exe')]
  for (let index = 1; index < candidates.length; ++index) {
    const visited = []
    const exists = file => { visited.push(file); return file === candidates[index] }
    assert.equal(await check({ exists, now: index * 100_000 }), 'launched')
    assert.deepEqual(visited, candidates.slice(0, index + 1))
    assert.deepEqual(calls.at(-1).args, [candidates[index]])
  }
})

test('忽略相对路径和名称不匹配的程序', async t => {
  const { check, env, record, calls } = await sandbox(t)
  await record('subdir/Deskfolk.exe')
  env.DESKFOLK_EXE = 'C:\\Other.exe'
  assert.equal(await check({ exists: file => file === 'subdir/Deskfolk.exe' || file === env.DESKFOLK_EXE }), 'missing')
  assert.equal(calls.length, 0)
})

test('沿用随包插件的 30 秒冷却，过期后允许启动', async t => {
  const { check, lock, calls } = await sandbox(t)
  await writeFile(lock, '100000')
  assert.equal(await check({ now: 129999 }), 'recent')
  assert.equal(await check({ now: 130000 }), 'launched')
  assert.equal(calls.length, 1)
})

test('多个 Host 同时检查时只发起一次启动', async t => {
  const { check, calls } = await sandbox(t)
  const results = await Promise.all(Array.from({ length: 12 }, () => check()))
  assert.equal(calls.length, 1)
  assert.equal(results.filter(r => r === 'launched').length, 1)
  assert.equal(results.filter(r => r === 'recent').length, 11)
})

test('Host 异常退出后，多个实例同时回收过期锁也只启动一次', async t => {
  const { lock, check, calls } = await sandbox(t)
  const guard = lock + '.guard'
  await mkdir(guard)
  await writeFile(join(guard, 'owner-abcdef'), '')
  assert.equal(await check(), 'recent')
  const old = new Date(Date.now() - 60_000)
  await utimes(guard, old, old)
  const results = await Promise.all(Array.from({ length: 12 }, () => check()))
  assert.equal(calls.length, 1)
  assert.equal(results.filter(r => r === 'launched').length, 1)
  assert.equal(results.filter(r => r === 'recent').length, 11)
})

test('Explorer 启动失败由插件接收，不留下阻止重试的冷却时间', async t => {
  const { check } = await sandbox(t)
  const run = () => {
    const child = new EventEmitter()
    child.unref = () => {}
    queueMicrotask(() => child.emit('error', new Error('spawn failed')))
    return child
  }
  await assert.rejects(check({ run }), /spawn failed/)
  assert.equal(await check(), 'launched')
})
