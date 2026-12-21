// @whale-isolated-worker -- vi.mock stands in for every deploy step before the ready answer.
// A WSL connect that ends ready launched nothing of its own (an admission served the running
// server), yet it proves the host serves: an earlier run of launch refusals there is over.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  endWhaledLaunchBlockStreak,
  whaledLaunchBlockStreakKey,
  retryWhaledLaunchBlock,
  setWhaledLaunchBlockClockForTests
} from '../../managed-server/activation/whaled-launch-blocked'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { deployAndLaunchWslWhaled } from './wsl-whaled-deploy'

vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => '1.0.0', getPath: () => '/tmp/whale-user-data' })
}))
vi.mock('./wsl-whaled-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: '0.1.0+aa01' }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: 'adopted', linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../managed-server/lifecycle/whaled-managed-runtime-context', async (original) => ({
  ...(await original<object>()),
  managedWhaledSlot: () => ({})
}))
vi.mock('./wsl-whaled-connect-state-snapshot', () => ({
  wslWhaledConnectStateHints: () => ({ instanceLock: () => undefined })
}))
vi.mock('../../managed-server/activation/whaled-activation-recovery', () => ({
  recoverInterruptedWhaledActivation: async () => ({ outcome: 'none' })
}))
vi.mock('./wsl-whaled-instance-adoption', () => ({
  adoptUnrecordedWslWhaled: async () => ({ outcome: 'none' })
}))
vi.mock('./wsl-whaled-install-refusal', () => ({ refuseUninstalled: async () => {} }))
vi.mock('../../whaled/artifact-slots/whaled-artifact-materializer', () => ({
  materializeWhaledArtifact: async () => '/tmp/whaled'
}))
vi.mock('../../managed-server/install/remote-versioned-install', async (original) => ({
  ...(await original<object>()),
  readLocalFullVersion: () => '0.1.0+aa01'
}))
vi.mock('../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves', () => ({
  isWslMoveUnderwayOnHost: () => false
}))
vi.mock('./wsl-whaled-active-probe', async (original) => ({
  ...(await original<object>()),
  readWslWhaledPid: async () => 42
}))
// The admission serves the running server through the deploy's own ready answer.
vi.mock('./wsl-whaled-update-admission', async (original) => ({
  ...(await original<object>()),
  admitWslWhaledLaunch: async (
    _admission: unknown,
    _name: string,
    readyLaunch: (serving: { fullVersion: string; readiness: object }) => Promise<object>
  ) => readyLaunch({ fullVersion: '0.1.0+aa01', readiness: {} })
}))

const transport = {
  getTarget: () => ({ kind: 'wsl', id: 'wsl:Ubuntu', distro: 'Ubuntu', label: 'Ubuntu' })
}
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps only name the target.
const conn = transport as unknown as WhaledHostTransport
const key = whaledLaunchBlockStreakKey(conn, '/home/u/.whale-remote/.whaled-activation-transaction')
let clockMs = 0

beforeEach(() => {
  clockMs = 0
  setWhaledLaunchBlockClockForTests(() => clockMs)
})

afterEach(() => {
  setWhaledLaunchBlockClockForTests(null)
  endWhaledLaunchBlockStreak(key)
})

describe('a WSL connect that ends ready', () => {
  it('ends the host’s run of launch refusals', async () => {
    expect(retryWhaledLaunchBlock(key, 'M1')).toBe(true)
    clockMs += 40_000
    expect(retryWhaledLaunchBlock(key, 'M1')).toBe(true)
    const launch = await deployAndLaunchWslWhaled('Ubuntu', {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: an adopted holder is never released.
      holder: {} as WslDistroHolder,
      createTransport: () => conn,
      readRegistryId: async () => null
    })
    expect(launch).toMatchObject({ outcome: 'ready', pid: 42 })
    // Without the reset this third refusal, 40 s after the first, would surface.
    expect(retryWhaledLaunchBlock(key, 'M1')).toBe(true)
  })
})
