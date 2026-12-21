import type * as ChildProcess from 'node:child_process'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const spawnMock = vi.hoisted(() =>
  vi.fn((_command: string, _args: string[], _options: { env?: NodeJS.ProcessEnv }) => ({
    once: vi.fn(),
    unref: vi.fn()
  }))
)
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildProcess>()),
  spawn: spawnMock
}))

import { launchWhaleApp } from './launch'

describe('launchWhaleApp', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    spawnMock.mockClear()
  })

  it('keeps the WSL bridge caller context out of the app and its terminals', () => {
    vi.stubEnv('WHALE_OPEN_COMMAND', '')
    vi.stubEnv('WHALE_APP_EXECUTABLE', '/opt/whale/whale')
    vi.stubEnv('WHALE_USER_DATA_PATH', '/tmp/whale-launch-test-profile')
    vi.stubEnv('WHALE_CLI_CWD', '/home/me/repo')
    vi.stubEnv('WHALE_CLI_WSL_DISTRO', 'Ubuntu')

    launchWhaleApp()

    expect(spawnMock).toHaveBeenCalledTimes(1)
    const { env } = spawnMock.mock.calls[0][2]
    expect(env).not.toHaveProperty('WHALE_CLI_CWD')
    expect(env).not.toHaveProperty('WHALE_CLI_WSL_DISTRO')
    expect(env?.WHALE_USER_DATA_PATH).toBe(resolve('/tmp/whale-launch-test-profile'))
  })
})
