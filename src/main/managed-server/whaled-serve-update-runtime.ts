// Plain-Node runtime entrypoint loaded by `whale serve --supervise` update helpers after electron-vite replaces out/main.
export { evaluateWhaledActivation } from './activation/whaled-activation-gate'
export {
  resolveWhaledActivationReadinessTimeout,
  withWhaledActivationLock
} from './activation/whaled-activation-lock'
export {
  WHALED_ACTIVATION_FILENAME,
  withActivatedVersion
} from './activation/whaled-activation-record'
export { WHALED_ACTIVATION_TRANSACTION_DIRNAME } from './activation/whaled-activation-transaction'
export { captureWhaledActivationSnapshot } from './activation/whaled-activation-snapshot-capture'
export {
  readWhaledCandidateProcess,
  whaledCandidateWasLastOwner,
  stopRecordedWhaledCandidate
} from './activation/whaled-foreground-candidate-process'
export { putTransactionIncumbentBack } from './activation/whaled-transaction-incumbent'
export {
  readWhaledActivationRecord,
  readWhaledActivationRecordStrict,
  writeWhaledActivationRecord
} from './activation/whaled-activation-record-store'
export { recoverInterruptedWhaledActivation } from './activation/whaled-activation-recovery'
export { writeWhaledActivationTransaction } from './activation/whaled-activation-transaction-store'
export {
  createWhaledActivationTransaction,
  withWhaledActivationCandidateProcess,
  withWhaledActivationCandidateReady,
  withWhaledActivationIncumbentStopped,
  withWhaledActivationSnapshot
} from './activation/whaled-activation-transaction-transitions'
export {
  initWhaledHeldFenceTokenFile,
  WHALED_HELD_FENCE_TOKENS_FILE_NAME
} from './activation/whaled-held-fence-tokens'
export { whaledSnapshotPath, recoverWhaledIncumbent } from './activation/whaled-incumbent-recovery'
export { WHALED_SHUTDOWN_DEADLINE_MS } from '../whaled/host-lifecycle/managed-stop/whaled-stop-deadlines'
export { resolveWhaledSlotIdentity } from './activation/whaled-recovery-slot'
export { rollBackUnchangedWhaledActivation } from './activation/whaled-unchanged-state-rollback'
export { whaledSnapshotsRoot } from './host-state/whaled-snapshot-room'
export { execWhaledStateMutationOr } from './host-state/whaled-state-mutation-exec'
export {
  captureWhaledStateSnapshotCommand,
  whaledSnapshotDirName,
  parseWhaledSnapshotCapture
} from './host-state/whaled-state-snapshot'
export { whaledSnapshotFailureReason } from './host-state/whaled-state-snapshot-space'
export { createLocalWhaledHostTransport } from './install/whaled-local-host-transport'
export { readRemoteWhaledBuildHash } from './install/whaled-remote-build-hash'
export { gcOldWhaledVersions } from './install/whaled-remote-gc'
export { whaledRemoteBaseDir } from './install/whaled-remote-windows-node'
export { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
export { WHALED_INSTALL_MODEL, remoteInstallVersionDirRegex } from './install/remote-install-model'
export { gcRemoteNodeRuntimeStore } from './install/remote-node-runtime-store-gc'
export {
  computeRemoteInstallDir,
  isRemoteInstallComplete
} from './install/remote-versioned-install'
export { getRemoteHostPlatform } from '../ssh/remote-host/ssh-remote-platform'
