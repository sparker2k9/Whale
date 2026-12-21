import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { access, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createElectronHomeIsolation } from '../electron-fixtures/electron-home-isolation'

const execFileAsync = promisify(execFile)
const RUNTIME_METADATA_FILE = 'whale-runtime.json'
let whaledevUserDataPath: string | null = null
let whaleServeProcess: ChildProcess | null = null
let whaleServeStdout = ''
let whaleServeStderr = ''

export type CliResult = {
  stdout: string
  stderr: string
}

type RunWhaleCliOptions = {
  retryMissingRuntimeMetadata?: boolean
}

export async function runWhaleCli(
  args: string[],
  options: RunWhaleCliOptions = {}
): Promise<CliResult> {
  try {
    return await runWhaleCliOnce(args)
  } catch (error) {
    if (
      options.retryMissingRuntimeMetadata !== false &&
      isMissingRuntimeMetadataError(args, error)
    ) {
      // Windows can lose the dev runtime while launching the fixture app; reopen once before the desktop action.
      await ensureWhaleRuntimeLaunched()
      return await runWhaleCliOnce(args)
    }
    throw error
  }
}

async function runWhaleCliOnce(args: string[]): Promise<CliResult> {
  const devCli = join(process.cwd(), 'config/scripts/development/launch/whale-dev.mjs')
  const command = process.env.WHALE_COMPUTER_CLI ?? process.execPath
  const cliArgs = process.env.WHALE_COMPUTER_CLI ? args : [devCli, ...args]
  const env = process.env.WHALE_COMPUTER_CLI
    ? { ...process.env }
    : await createComputerE2ERuntimeEnv()
  try {
    const result = await execFileAsync(command, cliArgs, {
      env,
      maxBuffer: 20 * 1024 * 1024
    })
    return { stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (error && typeof error === 'object' && 'stdout' in error && 'stderr' in error) {
      const output = error as { message: string; stdout: string; stderr: string }
      throw new Error(`${output.message}\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}`)
    }
    throw error
  }
}

export async function ensureWhaleRuntimeLaunched(): Promise<void> {
  if (!process.env.WHALE_COMPUTER_CLI && process.platform === 'win32') {
    await ensureWhaleRuntimeServed()
    return
  }
  await runWhaleCli(['open', '--json'], { retryMissingRuntimeMetadata: false })
  await waitForWhaleRuntimeReady()
}

export async function stopWhaleRuntime(): Promise<void> {
  const processToStop = whaleServeProcess
  if (!processToStop?.pid) {
    return
  }
  whaleServeProcess = null
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill.exe', ['/PID', String(processToStop.pid), '/T', '/F'])
    } catch {
      // The foreground test runtime may already have exited.
    }
    return
  }
  processToStop.kill()
}

export function parseJsonOutput<T>(stdout: string): T {
  return JSON.parse(stdout) as T
}

async function getComputerE2ewhaledevUserDataPath(): Promise<string> {
  if (!whaledevUserDataPath) {
    // Use a fresh profile so a retained dev runtime cannot execute stale provider code.
    whaledevUserDataPath = await mkdtemp(join(tmpdir(), 'whale-computer-runtime-'))
  }
  return whaledevUserDataPath
}

async function waitForWhaleRuntimeReady(): Promise<void> {
  const userDataPath = await getComputerE2ewhaledevUserDataPath()
  const metadataPath = join(userDataPath, RUNTIME_METADATA_FILE)
  const deadline = Date.now() + 15000
  let lastError: unknown = null

  while (Date.now() < deadline) {
    try {
      await access(metadataPath)
      const status = parseJsonOutput<{
        result: { runtime: { reachable: boolean } }
      }>((await runWhaleCli(['status', '--json'], { retryMissingRuntimeMetadata: false })).stdout)
      if (status.result.runtime.reachable) {
        return
      }
    } catch (error) {
      lastError = error
    }
    await delay(250)
  }

  const detail = [
    lastError instanceof Error ? `Last error: ${lastError.message}` : null,
    whaleServeStdout.trim() ? `serve stdout: ${whaleServeStdout.trim()}` : null,
    whaleServeStderr.trim() ? `serve stderr: ${whaleServeStderr.trim()}` : null
  ]
    .filter(Boolean)
    .join(' ')
  throw new Error(`Whale runtime metadata was not ready at ${metadataPath}.${detail}`)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function ensureWhaleRuntimeServed(): Promise<void> {
  if (!whaleServeProcess || whaleServeProcess.exitCode !== null) {
    const devCli = join(process.cwd(), 'config/scripts/development/launch/whale-dev.mjs')
    const env = await createComputerE2ERuntimeEnv()
    whaleServeStdout = ''
    whaleServeStderr = ''
    whaleServeProcess = spawn(process.execPath, [devCli, 'serve', '--no-pairing', '--json'], {
      env,
      windowsHide: true
    })
    whaleServeProcess.stdout?.on('data', (chunk) => {
      whaleServeStdout += String(chunk)
    })
    whaleServeProcess.stderr?.on('data', (chunk) => {
      whaleServeStderr += String(chunk)
    })
    whaleServeProcess.once('exit', () => {
      whaleServeProcess = null
    })
    process.once('exit', () => {
      whaleServeProcess?.kill()
    })
  }
  await waitForWhaleRuntimeReady()
}

async function createComputerE2ERuntimeEnv(): Promise<NodeJS.ProcessEnv> {
  const userDataDir =
    process.env.WHALE_DEV_USER_DATA_PATH ?? (await getComputerE2ewhaledevUserDataPath())
  // Strip ELECTRON_RUN_AS_NODE or the Electron child runs as plain Node.
  const { ELECTRON_RUN_AS_NODE: _electronRunAsNode, ...inheritedEnv } = process.env
  void _electronRunAsNode
  const isolation = createElectronHomeIsolation({
    inheritedEnv,
    launchEnv: {},
    extraEnv: {},
    userDataDir
  })
  return {
    ...isolation.env,
    // Keep CLI and Electron on the same runtime metadata while fixture HOME/Codex isolation remains in force.
    WHALE_DEV_USER_DATA_PATH: userDataDir
  }
}

function isMissingRuntimeMetadataError(args: string[], error: unknown): boolean {
  if (args[0] !== 'computer') {
    return false
  }
  if (!error || typeof error !== 'object' || !('message' in error)) {
    return false
  }
  const message = String((error as { message?: unknown }).message)
  return (
    message.includes('"code": "runtime_unavailable"') &&
    message.includes('Could not read Whale runtime metadata')
  )
}
