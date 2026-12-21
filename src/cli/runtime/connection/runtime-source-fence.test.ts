import { expect, it, vi } from 'vitest'
import { throwNoActiveSenderTerminal } from '../../orchestration/identity/terminal-identity'
import {
  dropForeignTerminalHandle,
  isLaunchedByAnotherRuntime,
  resolveFencedRuntimeSource,
  RuntimeSourceFence
} from './runtime-source-fence'
import { getPlatformUserDataPath } from '../profile/metadata'

const windowsStamp = {
  sourceId: 'install-win',
  incarnation: 'runtime-win',
  profilePath: 'C:\\Users\\u\\AppData\\Roaming\\whale'
}

function paneEnv(): Record<string, string | undefined> {
  return {
    WHALE_TERMINAL_HANDLE: 'term_win',
    WHALE_RUNTIME_SOURCE_ID: windowsStamp.sourceId,
    WHALE_RUNTIME_SOURCE_INCARNATION: windowsStamp.incarnation,
    WHALE_RUNTIME_SOURCE_PROFILE_PATH: windowsStamp.profilePath
  }
}

it('does not fence a guest CLI to the Windows runtime that stamped its pane (#49580)', async () => {
  const linuxProfile = '/home/u/.config/whale'
  const expected = resolveFencedRuntimeSource(windowsStamp, linuxProfile, linuxProfile, 'linux')
  const probe = vi.fn()
  const fence = new RuntimeSourceFence(expected, probe)
  const metadata = {
    runtimeId: 'runtime-guest',
    pid: 1,
    transports: [],
    authToken: null,
    startedAt: 0
  }

  await expect(fence.check(metadata, 'terminal.list')).resolves.toBeUndefined()
  expect(probe).not.toHaveBeenCalled()
})

it('drops a Windows pane handle in a guest CLI so callers infer from cwd', () => {
  const env = paneEnv()
  dropForeignTerminalHandle(env, () => '/home/u/.config/whale', 'linux')

  expect(env.WHALE_TERMINAL_HANDLE).toBeUndefined()
  // A Codex caller must not be told its env policy removed the handle.
  vi.stubEnv('CODEX_THREAD_ID', 'thread-1')
  expect(() => throwNoActiveSenderTerminal()).toThrow(/opened by a different Whale/)
  vi.unstubAllEnvs()
})

it('keeps the handle when the profile path cannot be resolved', () => {
  const env = paneEnv()
  dropForeignTerminalHandle(env, () => {
    throw new Error('APPDATA is not set')
  })

  expect(env.WHALE_TERMINAL_HANDLE).toBe('term_win')
})

it('keeps the handle for a Windows CLI on the runtime that stamped its pane', () => {
  const env = paneEnv()
  dropForeignTerminalHandle(env, () => windowsStamp.profilePath, 'win32')

  expect(env.WHALE_TERMINAL_HANDLE).toBe('term_win')
})

it('reports launched-by-another-runtime when stamped by a non-default profile and targeting platform default', () => {
  const defaultProfile = getPlatformUserDataPath()
  const devProfile = `${defaultProfile}-dev`
  const env = {
    WHALE_RUNTIME_SOURCE_ID: 'install-dev',
    WHALE_RUNTIME_SOURCE_INCARNATION: 'runtime-dev',
    WHALE_RUNTIME_SOURCE_PROFILE_PATH: devProfile
  }

  expect(isLaunchedByAnotherRuntime(env, defaultProfile)).toBe(true)
  expect(isLaunchedByAnotherRuntime(env, devProfile)).toBe(false)
})
