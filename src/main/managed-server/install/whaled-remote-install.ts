import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { whaledStandaloneExecutable } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { pinnedNodeRuntimeAsset } from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteWhaledNodeRuntime } from './whaled-remote-node-runtime'
import { recordedRemoteNodeRuntimeProbeCommand } from './whaled-remote-node-runtime-recorded-probe'
import {
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import type { WhaledHostTransport } from './whaled-host-transport'
import { WHALED_INSTALL_MODEL, WHALED_STANDALONE_INSTALL_MODEL } from './remote-install-model'
import type { InstallLockWait } from './remote-install-lock'
import { INSTALL_LOCK_FENCE_EXIT_CODE } from './remote-install-lock-holder-commands'
import { LOCAL_INSTALL_OWNER_PREFIX } from './remote-install-local-gate'
import type { InstallLockHolder } from './remote-install-lock-holder'
import { holdInstallLock } from './whaled-wsl-install-lock'
import { WHALED_FENCE_OWNER_FILENAME } from '../activation/whaled-activation-fence-scope'
import {
  forgetHeldWhaledFence,
  rememberHeldWhaledFence
} from '../activation/whaled-held-fence-tokens'
import { exitedOwnLockProof } from '../activation/whaled-exited-own-lock'
import { whaledWindowsBaseDir } from './whaled-remote-windows-node'
import {
  WhaledInstallHolderLostError,
  WhaledInstallTakenOverError,
  publishRemoteWhaledInstall
} from './whaled-remote-stage-install'
import {
  acquireInstallLockOrReuse,
  checkCachedSlotReuseBeforeLock,
  checkCompleteSlotReuseBeforeLock,
  releaseInstallLockAfterAttempt,
  sweepLockedReusedSlotInstall,
  type InstallWhaledBundleOptions
} from './whaled-remote-stage-reuse'
export { WhaledInstallHolderLostError, WhaledInstallTakenOverError }
import {
  fenceLocalInstall,
  publishLocalWhaledInstall,
  referenceLocalNodeRuntime
} from './whaled-local-install'
import { combineInstallSignals } from './remote-install-transport'
import { isRemoteInstallComplete } from './remote-versioned-install'

export async function installWhaledBundle(
  options: InstallWhaledBundleOptions,
  fullVersion: string,
  remoteDir: string
): Promise<'uploaded' | 'reused'> {
  const cleanupConn = options.conn.cleanupTransport
  const operationSignal = combineInstallSignals(options.conn.operationSignal, options.signal)
  const isStandaloneSlot = await access(
    join(options.localWhaledDir, whaledStandaloneExecutable(options.target))
  ).then(
    () => true,
    () => false
  )
  const cachedReuse = await checkCachedSlotReuseBeforeLock(
    options,
    remoteDir,
    isStandaloneSlot,
    operationSignal
  )
  if (cachedReuse === 'reused') {
    return 'reused'
  }
  let reuseOnlySweep = cachedReuse === 'sweep-only'
  const localNodeDigest =
    cleanupConn && !isStandaloneSlot
      ? (options.expectedNodeSha256 ?? pinnedNodeRuntimeAsset(options.target).executableSha256)
      : undefined
  const ensureNode = () =>
    ensureRemoteWhaledNodeRuntime({
      conn: options.conn,
      host: options.host,
      slotDir: remoteDir,
      target: options.target,
      archivePath: options.nodeRuntimeArchive,
      offlineArchivePath: options.nodeRuntimeOfflineArchivePath,
      hostConnectTimeoutSeconds: options.nodeRuntimeHostConnectTimeoutSeconds,
      bundledNodeExecutablePath: options.bundledNodeExecutablePath,
      expectedNodeSha256: options.expectedNodeSha256,
      expectedNodeVersion: options.expectedNodeVersion,
      signal: operationSignal,
      ...(options.recordedNodeRuntimeProbe && !options.expectedNodeSha256
        ? { posixProbeCommand: recordedRemoteNodeRuntimeProbeCommand }
        : {})
    })
  let nodeEnsured = false
  if (!reuseOnlySweep && !isStandaloneSlot && !localNodeDigest) {
    // Existing Node slot bytes are unusable without their referenced runtime.
    await ensureNode()
    nodeEnsured = true
  }
  const slotModel = isStandaloneSlot ? WHALED_STANDALONE_INSTALL_MODEL : WHALED_INSTALL_MODEL
  const requiredArtifacts = options.requiredArtifacts
  const installModel = requiredArtifacts
    ? { ...slotModel, requiredArtifacts: () => [...requiredArtifacts] }
    : {
        ...slotModel,
        requiredArtifacts: (host) => slotModel.requiredArtifacts(host, options.target)
      }
  if (!reuseOnlySweep && !localNodeDigest) {
    const preLockReuse = await checkCompleteSlotReuseBeforeLock({
      conn: options.conn,
      host: options.host,
      remoteDir,
      installModel,
      isLocalSlot: Boolean(cleanupConn),
      signal: operationSignal
    })
    if (preLockReuse === 'reused') {
      return 'reused'
    }
    reuseOnlySweep = preLockReuse === 'sweep-only'
  }
  // Persist the token so a relaunch can prove ownership of an interrupted upload lock.
  const token = `${cleanupConn ? LOCAL_INSTALL_OWNER_PREFIX : ''}${randomUUID()}`
  const owner = { fileName: WHALED_FENCE_OWNER_FILENAME, token }
  rememberHeldWhaledFence(token)
  let waited = false
  const lockOptions = {
    signal: operationSignal,
    owner,
    // SFTP uploads and chmod leave no host workload after this client exits.
    exitedOwner: exitedOwnLockProof(options, {
      baseDir: whaledWindowsBaseDir(options.host, remoteDir),
      guardsStateMutation: false
    }),
    // SSH keeps its bounded wait: a slow live upload elsewhere never refreshes the lock's age.
    ...(options.localWslHost
      ? {
          probeExitedHolder: true,
          waitThroughStaleTakeover: true,
          onWait: (wait: InstallLockWait) => {
            waited = true
            options.onInstallLockWait?.(wait)
          }
        }
      : {})
  }
  // A lost remote acquisition reply can still leave a lock with our token.
  let preserveInstallLock = !cleanupConn
  let holder: InstallLockHolder | null = null
  let conn: WhaledHostTransport = options.conn
  let signal = operationSignal
  let releaseGate: string | undefined
  let holderLost: AbortSignal | undefined
  let takenOver = false
  let promotionStarted = false
  let remotePosixStaged = false
  try {
    const localFence = cleanupConn
      ? await fenceLocalInstall(conn, options.host, remoteDir, owner, signal)
      : undefined
    const acquired = await acquireInstallLockOrReuse({
      conn,
      probeConn: options.conn,
      remoteDir,
      host: options.host,
      installModel,
      lockOptions,
      reuseOnlySweep,
      signal: operationSignal,
      onLockState: (preserve) => {
        preserveInstallLock = preserve && !cleanupConn
      }
    })
    if (acquired === 'reused') {
      return 'reused'
    }
    reuseOnlySweep = acquired === 'acquired-for-sweep'
    if (waited) {
      options.onInstallLockWait?.(null)
    }
    conn = localFence ?? conn
    const held = localFence ? null : await holdInstallLock(options, remoteDir, owner)
    if (held) {
      ;({ holder, conn, signal, releaseGate, holderLost } = held)
    }
    if (localNodeDigest) {
      await referenceLocalNodeRuntime({
        conn: options.conn,
        ownerConn: conn,
        host: options.host,
        slot: remoteDir,
        source: options.localWhaledDir,
        target: options.target,
        sha256: localNodeDigest,
        requireSourceMarker: options.expectedNodeSha256 !== undefined,
        token,
        model: installModel,
        signal
      })
      await ensureNode()
    }
    // A sibling may have completed deployment while this client waited for the lock.
    if (
      await isRemoteInstallComplete(conn, installModel, remoteDir, options.host, {
        signal
      })
    ) {
      remotePosixStaged = !localFence && options.host.os !== 'win32'
      await sweepLockedReusedSlotInstall(
        localFence ? options.conn : conn,
        options.host,
        remoteDir,
        installModel.installCompleteFilename,
        Boolean(localFence),
        owner,
        signal
      )
      return 'reused'
    }
    // Slot is incomplete under the lock; ensure Node runtime if the cached-slot fast path skipped it before publishing.
    reuseOnlySweep = false
    if (!nodeEnsured && !isStandaloneSlot && !localNodeDigest) {
      await ensureNode()
      nodeEnsured = true
    }
    if (localFence) {
      await publishLocalWhaledInstall({
        conn,
        host: options.host,
        source: options.localWhaledDir,
        slot: remoteDir,
        target: options.target,
        model: installModel,
        version: fullVersion,
        standalone: isStandaloneSlot,
        skipExecutableChmod: options.skipExecutableChmod,
        pinnedNodeSha256: localNodeDigest,
        signal
      })
      return 'uploaded'
    }
    remotePosixStaged = options.host.os !== 'win32'
    await publishRemoteWhaledInstall({
      conn,
      host: options.host,
      localWhaledDir: options.localWhaledDir,
      remoteDir,
      target: options.target,
      installModel,
      fullVersion,
      owner,
      isStandaloneSlot,
      skipExecutableChmod: options.skipExecutableChmod,
      onPromotionStart: () => {
        promotionStarted = true
      },
      signal
    })
    return 'uploaded'
  } catch (error) {
    preserveInstallLock ||= isUnconfirmedSshCommandTermination(error)
    if (
      (releaseGate !== undefined || cleanupConn !== undefined || remotePosixStaged) &&
      isSshCommandExitError(error) &&
      error.exitCode === INSTALL_LOCK_FENCE_EXIT_CODE
    ) {
      takenOver = true
      throw new WhaledInstallTakenOverError(error)
    }
    if (
      reuseOnlySweep &&
      !options.signal?.aborted &&
      !isUnconfirmedSshCommandTermination(error) &&
      (await isRemoteInstallComplete(options.conn, installModel, remoteDir, options.host, {
        signal: operationSignal
      }).catch(() => false))
    ) {
      return 'reused'
    }
    // Transports replace an abort's reason with a generic cancel; name the real one, but keep a
    // more specific failure (such as the distro being terminated).
    if (
      holderLost?.aborted &&
      !options.signal?.aborted &&
      (error === holderLost.reason || (error instanceof Error && error.name === 'AbortError'))
    ) {
      throw new WhaledInstallHolderLostError(error)
    }
    throw error
  } finally {
    try {
      if (
        await releaseInstallLockAfterAttempt({
          conn: options.conn,
          cleanupConn,
          remoteDir,
          host: options.host,
          owner,
          releaseGate,
          holder,
          takenOver,
          preserveInstallLock,
          promotionStarted
        })
      ) {
        forgetHeldWhaledFence(token)
      }
    } finally {
      // A lock left behind is reclaimable once its last fenced command ends.
      holder?.release()
    }
  }
}
