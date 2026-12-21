// @whale-isolated-worker -- vi.mock stands in for the deploy's distro hold, recovery and install steps.
// #49559: the launch connect never installs a server, never keeps a distro held for one, and its
// refusal is quiet so the host stays neutral.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { isQuietConnectFailure, WslWhaledNotInstalledError } from './wsl-whaled-connection-errors'
import { wslConnectDeploySpawns } from './wsl-whaled-connect-stop-fence'
import { deployAndLaunchWslWhaled } from './wsl-whaled-deploy'
import { WhaledLaunchBlockedError } from '../../managed-server/activation/whaled-launch-blocked'
import { retryableConnectFailure } from '../host-lifecycle/wsl-host-connect-failure'

type Steps = {
  held: 'spawned' | 'adopted'
  active: string | null
  materialize: ReturnType<typeof vi.fn>
  recovery: object
}
const steps = vi.hoisted((): Steps => ({
  held: 'spawned',
  active: null,
  materialize: vi.fn(async () => '/tmp/whaled'),
  recovery: { outcome: 'none' }
}))
vi.mock('./wsl-whaled-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: steps.active }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: steps.held, linuxUser: null, defaultLinuxUser: null }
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
  recoverInterruptedWhaledActivation: async () => steps.recovery
}))
vi.mock('./wsl-whaled-instance-adoption', () => ({
  adoptUnrecordedWslWhaled: async () => ({ outcome: 'none' })
}))
vi.mock('../../whaled/artifact-slots/whaled-artifact-materializer', () => ({
  materializeWhaledArtifact: steps.materialize
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps never use it
const transport = {} as WhaledHostTransport

function holder(): { holder: WslDistroHolder; release: ReturnType<typeof vi.fn> } {
  const release = vi.fn(async () => ({ state: 'none' }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the refusal only releases
  return { holder: { release } as unknown as WslDistroHolder, release }
}

const deploy = (fake: WslDistroHolder) =>
  deployAndLaunchWslWhaled('Ubuntu', {
    holder: fake,
    requireInstalled: true,
    createTransport: () => transport,
    readRegistryId: async () => null
  })

beforeEach(() => {
  steps.held = 'spawned'
  steps.active = null
  steps.materialize.mockClear()
  steps.recovery = { outcome: 'none' }
})

describe('launch connect whose interrupted-activation relaunch the slot guard refuses', () => {
  it('rethrows the typed refusal, so a lasting one ends the reconnect ladder at once', async () => {
    const launchBlocked = new WhaledLaunchBlockedError('S2', false, { context: 'recovery' })
    steps.recovery = {
      outcome: 'refused',
      verdict: 'unverifiable',
      code: 'whaled_recovery_launch_blocked',
      reason: launchBlocked.message,
      launchBlocked
    }
    const error = await deploy(holder().holder).catch((caught: unknown) => caught)
    expect(error).toBe(launchBlocked)
    expect(retryableConnectFailure('Ubuntu', error)).toBe(launchBlocked)
  })
})

describe('launch connect install refusal', () => {
  it('refuses before materializing anything and lets go of the holder it spawned', async () => {
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslWhaledNotInstalledError)
    expect(steps.materialize).not.toHaveBeenCalled()
    expect(fake.release).toHaveBeenCalledWith('Ubuntu')
  })

  it('keeps a holder it only adopted: that one predates this connect', async () => {
    steps.held = 'adopted'
    const fake = holder()
    await expect(deploy(fake.holder)).rejects.toBeInstanceOf(WslWhaledNotInstalledError)
    expect(fake.release).not.toHaveBeenCalled()
  })

  it('is quiet, and rides with a no-boot connect into its deploy options', () => {
    expect(isQuietConnectFailure(new WslWhaledNotInstalledError('Ubuntu'))).toBe(true)
    const spawns = wslConnectDeploySpawns(
      'Ubuntu',
      transport,
      {},
      { requireRunning: async () => true, requireInstalled: true }
    )
    expect(spawns.options.requireInstalled).toBe(true)
    spawns.dispose()
    expect(wslConnectDeploySpawns('Ubuntu', transport, {}, {}).options.requireInstalled).toBe(
      undefined
    )
  })
})

describe('Add progress stages', () => {
  it('never says the distro is starting: an Add reports a real boot before the deploy runs', async () => {
    const onStage = vi.fn()
    await expect(
      deployAndLaunchWslWhaled('Ubuntu', {
        holder: holder().holder,
        requireInstalled: true,
        createTransport: () => transport,
        readRegistryId: async () => null,
        onStage
      })
    ).rejects.toBeInstanceOf(WslWhaledNotInstalledError)
    expect(onStage).not.toHaveBeenCalledWith('starting-distro')
  })
})
