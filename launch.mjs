import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { join, win32 } from 'node:path'

const LAUNCH_COOLDOWN_MS = 30_000
const PROBE_TIMEOUT_MS = 500
const EXE_PATTERN = /[\\/]Deskfolk\.exe$/iu

/** Deskfolk 的数据目录沿用 Liquid Glass Pet 的名字。 */
export function dataDir(env = process.env) {
  return env.PET_USER_DATA || (env.APPDATA && join(env.APPDATA, 'liquid-glass-pet'))
}

const readJson = async file => {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return undefined }
}

/** 只探测本机端口，不向桥接发送数据。 */
export function portOpen(port, timeoutMs = PROBE_TIMEOUT_MS) {
  return new Promise(resolve => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return resolve(false)
    const socket = net.connect({ port, host: '127.0.0.1' })
    const settle = value => { socket.destroy(); resolve(value) }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => settle(true))
    socket.once('timeout', () => settle(false))
    socket.once('error', () => settle(false))
  })
}

async function findExecutable(dir, env, exists) {
  const candidates = [
    (await readJson(join(dir, 'launch.json')))?.exe,
    env.DESKFOLK_EXE,
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Deskfolk', 'Deskfolk.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Liquid Glass Pet', 'Deskfolk.exe'),
    join(env.ProgramFiles || 'C:\\Program Files', 'Deskfolk', 'Deskfolk.exe'),
  ]
  return candidates.find(file => typeof file === 'string' && win32.isAbsolute(file) && EXE_PATTERN.test(file) && exists(file))
}

// 用带唯一标记的非空目录原子占位。并发回收旧锁时，只能删除看到的旧标记，
// rmdir 也无法删除其他 Host 刚取得的新锁。
async function releaseGuard(dir, marker) {
  if (marker) await unlink(join(dir, marker))
  await rmdir(dir)
}

async function acquireGuard(guard) {
  if (existsSync(guard)) {
    try {
      const files = await readdir(guard)
      const info = await lstat(guard)
      if (!info.isDirectory() || Date.now() - info.mtimeMs < LAUNCH_COOLDOWN_MS) return
      if (files.length > 1 || (files.length && !/^owner-[a-z0-9]{6}$/i.test(files[0]))) return
      await releaseGuard(guard, files[0])
    } catch {
      return // 其他 Host 已经在回收，或无法安全清理。
    }
  }
  const temp = await mkdtemp(guard + '-')
  const marker = 'owner-' + temp.slice(-6)
  try {
    await writeFile(join(temp, marker), '')
    await rename(temp, guard)
    return marker
  } catch (error) {
    await unlink(join(temp, marker)).catch(() => {})
    await rmdir(temp)
    if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(error.code)) throw error
  }
}

/** @returns {Promise<'running'|'launched'|'disabled'|'missing'|'recent'>} */
export async function ensurePetRunning({
  env = process.env,
  now,
  run = spawn,
  exists = existsSync,
  probe = portOpen,
} = {}) {
  const dir = dataDir(env)
  if (!dir) return 'missing'
  const preferences = (await readJson(join(dir, 'preferences.json'))) ?? {}
  if (preferences.startWithDeepSeekHarness === false) return 'disabled'
  if (preferences.followAgent === 'codex' || preferences.followAgent === 'claude') return 'disabled'

  const exe = await findExecutable(dir, env, exists)
  if (!exe) return 'missing'
  const bridge = await readJson(join(dir, 'bridge.json'))
  if (bridge && await probe(bridge.port)) return 'running'

  const lock = join(dir, 'dsh-launch.lock')
  const guard = lock + '.guard'
  await mkdir(dir, { recursive: true })
  const marker = await acquireGuard(guard)
  if (!marker) return 'recent'
  try {
    // 与 Deskfolk 随包插件共用毫秒时间戳。拿到临时锁之后再取时间。
    const last = Number(await readFile(lock, 'utf8').catch(() => NaN))
    const timestamp = now ?? Date.now()
    if (timestamp >= last && timestamp - last < LAUNCH_COOLDOWN_MS) return 'recent'

    const child = run('explorer.exe', [exe], { detached: true, stdio: 'ignore', windowsHide: true })
    // 启动失败时 once 会因 error 事件拒绝，由插件入口记录并允许下次重试。
    await once(child, 'spawn')
    child.unref()
    await writeFile(lock, String(timestamp))
    return 'launched'
  } finally {
    await releaseGuard(guard, marker)
  }
}
