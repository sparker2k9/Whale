/** Managed whaled servers over SSH; desktop-only, so web clients leave it undefined. */
import { ipcRenderer } from 'electron'
import type {
  WhaledDeltaMovePreview,
  WhaledDeltaMoveResult,
  WhaledManagedCancelStopResult,
  WhaledManagedConversionResult,
  WhaledManagedDeployResult,
  WhaledManagedForgetResult,
  WhaledManagedPastLiveTerminals,
  WhaledManagedPendingMigrationRow,
  WhaledManagedRecoveryResult,
  WhaledManagedRestartResult,
  WhaledManagedStaleLockReclaimRequest,
  WhaledManagedStaleLockReclaimResult,
  WhaledManagedRollbackResult,
  WhaledManagedRuntimeStatus,
  WhaledManagedStopResult
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import type { PublicKnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  RuntimeSshAccessLinkRequest,
  RuntimeSshAccessUnlinkRequest
} from '../../../shared/remote-runtime/host-catalog/runtime-ssh-access'

export type ManagedWhaledPreloadApi = {
  deploy: (args: {
    name: string
    sshTargetId: string
    force?: boolean
  }) => Promise<WhaledManagedDeployResult>
  /** `terminalCensus: false` skips asking the host for its terminal count. */
  getStatus: (args: {
    selector: string
    terminalCensus?: false
  }) => Promise<WhaledManagedRuntimeStatus>
  update: (args: {
    selector: string
    force?: boolean
    pastLiveTerminals?: WhaledManagedPastLiveTerminals
  }) => Promise<WhaledManagedDeployResult>
  rollback: (args: { selector: string }) => Promise<WhaledManagedRollbackResult>
  recover: (args: {
    selector: string
    /** Restore the snapshot over state a rejected build changed; see WHALED_RECOVERY_CHANGED_STATE_CODE. */
    acceptChangedState?: boolean
  }) => Promise<WhaledManagedRecoveryResult>
  /** Restarts from this client's SSH session; refused while terminals run. */
  restart: (args: { selector: string }) => Promise<WhaledManagedRestartResult>
  /** Without `yes`, only reports whether the host's instance lock may be cleared. */
  reclaimStaleLock: (
    args: { selector: string } & WhaledManagedStaleLockReclaimRequest
  ) => Promise<WhaledManagedStaleLockReclaimResult>
  stop: (args: { selector: string }) => Promise<WhaledManagedStopResult>
  cancelStop: (args: { selector: string }) => Promise<WhaledManagedCancelStopResult>
  forget: (args: { selector: string }) => Promise<WhaledManagedForgetResult>
  linkSshAccess: (args: RuntimeSshAccessLinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  unlinkSshAccess: (args: RuntimeSshAccessUnlinkRequest) => Promise<PublicKnownRuntimeEnvironment>
  convertSshHost: (args: {
    sshTargetId: string
    name: string
  }) => Promise<WhaledManagedConversionResult>
  listPendingMigrations: () => Promise<WhaledManagedPendingMigrationRow[]>
  previewDeltaMove: (args: { sshTargetId: string }) => Promise<WhaledDeltaMovePreview>
  moveDelta: (args: { sshTargetId: string }) => Promise<WhaledDeltaMoveResult>
  keepServerVersion: (args: { sshTargetId: string }) => Promise<void>
  /** "Move anyway": the next connect leaves what can't move on this desktop. */
  allowMoveLeavingBehind: (args: { sshTargetId: string }) => Promise<void>
}

export const managedWhaledApi: ManagedWhaledPreloadApi = {
  deploy: (args) => ipcRenderer.invoke('runtimeEnvironments:deployWhaled', args),
  getStatus: (args) => ipcRenderer.invoke('runtimeEnvironments:getWhaledStatus', args),
  update: (args) => ipcRenderer.invoke('runtimeEnvironments:updateWhaled', args),
  rollback: (args) => ipcRenderer.invoke('runtimeEnvironments:rollbackWhaled', args),
  recover: (args) => ipcRenderer.invoke('runtimeEnvironments:recoverWhaled', args),
  restart: (args) => ipcRenderer.invoke('runtimeEnvironments:restartWhaled', args),
  reclaimStaleLock: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:reclaimWhaledStaleLock', args),
  stop: (args) => ipcRenderer.invoke('runtimeEnvironments:stopWhaled', args),
  cancelStop: (args) => ipcRenderer.invoke('runtimeEnvironments:cancelWhaledStop', args),
  forget: (args) => ipcRenderer.invoke('runtimeEnvironments:forgetWhaled', args),
  linkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:linkSshAccess', args),
  unlinkSshAccess: (args) => ipcRenderer.invoke('runtimeEnvironments:unlinkSshAccess', args),
  convertSshHost: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:convertSshHostToManagedWhaled', args),
  listPendingMigrations: () =>
    ipcRenderer.invoke('runtimeEnvironments:listPendingWhaledMigrations'),
  previewDeltaMove: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:previewWhaledDeltaMove', args),
  moveDelta: (args) => ipcRenderer.invoke('runtimeEnvironments:moveWhaledDelta', args),
  keepServerVersion: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:keepWhaledServerVersion', args),
  allowMoveLeavingBehind: (args) =>
    ipcRenderer.invoke('runtimeEnvironments:allowWhaledMoveLeavingBehind', args)
}
