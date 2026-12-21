// @whale-isolated-worker -- vi.mock stands in for the deploy's hold, recovery, install and update steps.
// #72806 QA: an update deferred over an incumbent the slot guard refused keeps that refusal, so the
// deferred connect's error carries it and liveness holds instead of relaunching.
import { expect, it, vi } from 'vitest'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { WhaledLaunchBlockedError } from '../../managed-server/activation/whaled-launch-blocked'
import { UNVERIFIABLE_WHALED_TERMINAL_CENSUS } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import { deployAndLaunchWslWhaled } from './wsl-whaled-deploy'

vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ getVersion: () => '1.0.0', getPath: () => '/tmp' })
}))
vi.mock('./wsl-whaled-held-context', () => ({
  holdWslDistroWithContext: async () => ({
    context: { activationRecord: { active: '0.1.0+old' }, serverTarget: {} },
    connectState: null,
    launchIdentity: { holder: 'adopted', linuxUser: null, defaultLinuxUser: null }
  })
}))
vi.mock('../../managed-server/lifecycle/whaled-managed-runtime-context', async (original) => ({
  ...(await original<object>()),
  managedWhaledSlot: () => ({})
}))
vi.mock('./wsl-whaled-connect-state-snapshot', () => ({
  wslWhaledConnectStateHints: () => ({ instanceLock: () => undefined, deployPreRead: () => ({}) })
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
  readLocalFullVersion: () => '0.1.0+new'
}))
vi.mock('../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves', () => ({
  isWslMoveUnderwayOnHost: () => false
}))
vi.mock('./wsl-whaled-one-fence-deploy', () => ({
  deployWslWhaledWithOneFence: async () => ({
    deployed: {
      outcome: 'installed-not-activated',
      code: 'whaled_update_terminal_census_unavailable',
      reason: 'deferred',
      fullVersion: '0.1.0+new'
    },
    woken: false
  })
}))
vi.mock('./wsl-whaled-failed-install-removal', () => ({
  removeFailedFreshWslWhaledInstall: async () => {}
}))
vi.mock('./wsl-whaled-update-admission', () => ({
  admitWslWhaledLaunch: async (args: { record: object }) => args.record,
  readRestoredWslWhaledRecord: async () => null,
  recordWslWhaledUpdateFailure: () => {},
  wslWhaledDeferralFailure: () => null,
  wslWhaledDeployPolicy: () => ({}),
  wslWhaledDeferredUpdate: async () => ({
    candidateVersion: '0.1.0+new',
    code: 'whaled_update_terminal_census_unavailable',
    reason: 'deferred',
    forceable: true
  })
}))

it('carries the refused incumbent onto the deferred launch', async () => {
  const s2 = new WhaledLaunchBlockedError('S2', false)
  const launch = await deployAndLaunchWslWhaled('Ubuntu', {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked steps never use the holder or transport.
    holder: {} as WslDistroHolder,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: as above.
    createTransport: () => ({}) as WhaledHostTransport,
    readRegistryId: async () => null,
    readIncumbent: async () => ({
      census: UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
      readiness: null,
      recount: async () => UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
      releaseAdmission: async () => {},
      launchBlocked: s2
    })
  })
  expect(launch).toMatchObject({ outcome: 'deferred', launchBlocked: s2 })
})
