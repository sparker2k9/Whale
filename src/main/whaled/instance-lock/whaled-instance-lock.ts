// Lock before profile load to prevent concurrent writers; terminal daemons own separate endpoints
// and deliberately survive runtime lock release and restart.
import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  compareWhaledProcessIdentity,
  readWhaledProcessIncarnation,
  readWhaledProcessName,
  readWhaledProcessStartedAtMs,
  type WhaledProcessIdentityVerdict,
  type WhaledProcessIncarnation
} from './whaled-process-start-time'
import {
  assertWhaledDataRootIsPrivate,
  WhaledInstanceLockError,
  type WhaledDataRootPrivacyHooks
} from './whaled-data-root-privacy'
import {
  hasErrorCode,
  isProcessAlive
} from '../../daemon/endpoint/identity/daemon-process-inspection'
import { profileStateAccessMachineIdentity } from '../../persistence/profile-state/access/profile-state-access-identity'
import { whaledDataRootIsOnLocalDisk } from './whaled-data-root-locality'
import type { WhaledReclaimHintRuntime } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stale-lock-reclaim'
import { reclaimedUnexpectedExit } from '../host-lifecycle/whaled-unexpected-exit'
import type { WhaledUnexpectedExit } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-unexpected-exit'
import {
  whaledLockHolderLocality,
  whaledLockHolderUnverifiableError
} from './whaled-lock-holder-locality'
import {
  whaledLockPeer,
  whaledLockSelf,
  whaledPeerIsLiveCloneMachine
} from './whaled-lock-clone-machine'
import {
  MAX_WHALED_LOCK_BYTES,
  readBoundedLockFile,
  reclaimAndPublish,
  unlinkQuietly,
  type WhaledLockRecoveryOwner
} from './whaled-instance-lock-reclaim'
import {
  describeLockHolder,
  parseWhaledInstanceLockRecord,
  type WhaledLockRecord
} from './whaled-instance-lock-record'
import { holdWhaledInstanceLock, type WhaledInstanceLock } from './whaled-instance-lock-hold'
import {
  whaledLockHolderPidNamespaceEnded,
  pathIsOnRootDevice,
  type WhaledEndedPidNamespaceHooks
} from './whaled-lock-ended-pid-namespace'

export const WHALED_LOCK_FILE_NAME = 'whaled.lock'
// Allow old torn writes time to complete before treating garbled records as abandoned.
const GARBLED_LOCK_GRACE_MS = 10_000

export type WhaledInstanceLockHooks = WhaledDataRootPrivacyHooks &
  WhaledEndedPidNamespaceHooks & {
    identity?: () => string
    version?: () => string
    now?: () => Date
    /** EPERM still proves the process exists. */
    processIsAlive?: (pid: number) => boolean
    startedAtMs?: (pid: number) => number | null
    incarnation?: (pid: number) => WhaledProcessIncarnation | null
    ownerUid?: (pid: number) => number | null
    processName?: (pid: number) => string | null
    /** Only differs can reject a live PID’s identity. */
    holderIdentity?: (record: WhaledLockRecord) => WhaledProcessIdentityVerdict
    /** Desktop callers must first hold Electron’s single-instance lock to reclaim desktop records. */
    role?: 'whaled' | 'desktop'
    /** Tighten and verify data-root permissions; defaults to on for the whaled role only. */
    enforcePrivateDataRoot?: boolean
    machineIdentity?: () => string | null
    /** Establishes locality for legacy machine-less records. */
    dataRootIsOnLocalDisk?: (dataRoot: string) => boolean
    /** Explicit stale-reclaim confirmation permits judging otherwise unverifiable PIDs locally. */
    reclaimConfirmed?: (record: WhaledLockRecord, role: 'holder' | 'recovery-owner') => boolean
    reclaimHintRuntime?: WhaledReclaimHintRuntime | null
    bootStartedAtMs?: () => number | null
    /** Another process now holds the lock, so this one no longer has the data root to itself. */
    onExclusivityLost?: () => void
  }

function defaultIdentity(): string {
  // POSIX names can repeat across containers; filesystem permissions enforce numeric UIDs.
  return process.platform === 'win32'
    ? (userInfo().username ?? 'unknown')
    : String(process.getuid?.() ?? 'unknown')
}

/** Reclaim dead holders only; preserve live or foreign-identity ownership. */
export function acquireWhaledInstanceLock(
  dataRoot: string,
  hooks: WhaledInstanceLockHooks = {}
): WhaledInstanceLock {
  const identity = (hooks.identity ?? defaultIdentity)()
  const isAlive = hooks.processIsAlive ?? isProcessAlive
  const readStartedAt = hooks.startedAtMs ?? readWhaledProcessStartedAtMs
  const readIncarnation = hooks.incarnation ?? readWhaledProcessIncarnation
  const holderIdentity =
    hooks.holderIdentity ??
    ((holder: WhaledLockRecord) =>
      compareWhaledProcessIdentity(holder.pid, holder, {
        startedAtMs: readStartedAt,
        incarnation: readIncarnation,
        ownerUid: hooks.ownerUid,
        platform: hooks.platform
      }))

  try {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
  } catch (error) {
    throw new WhaledInstanceLockError(
      'whaled_data_root_unusable',
      `Cannot create the whaled data root ${dataRoot}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  // Desktop profiles retain existing permissions; whaled tightens its own roots.
  if (hooks.enforcePrivateDataRoot ?? (hooks.role ?? 'whaled') === 'whaled') {
    assertWhaledDataRootIsPrivate(dataRoot, hooks)
  }

  const lockPath = join(dataRoot, WHALED_LOCK_FILE_NAME)
  const machineIdentity = (hooks.machineIdentity ?? profileStateAccessMachineIdentity)()
  const record: WhaledLockRecord = {
    pid: process.pid,
    startedAtMs: readStartedAt(process.pid),
    ...readIncarnation(process.pid),
    identity,
    version: (hooks.version ?? (() => process.env.WHALE_VERSION ?? 'unknown'))(),
    acquiredAt: (hooks.now ?? (() => new Date()))().toISOString(),
    nonce: randomUUID(),
    role: hooks.role ?? 'whaled',
    ...(machineIdentity ? { machineIdentity } : {}),
    host: hostname()
  }
  const serialized = JSON.stringify(record)
  const platform = hooks.platform ?? process.platform
  const self = whaledLockSelf(record, Date.parse(record.acquiredAt), hooks.bootStartedAtMs?.())

  // Stage then hard-link so canonical records are always complete and never overwrite a holder.
  const publishContents = (contents: string): boolean => {
    const staged = `${lockPath}.staged-${process.pid}-${randomUUID()}`
    try {
      writeFileSync(staged, contents, { flag: 'wx', mode: 0o600 })
      linkSync(staged, lockPath)
      return true
    } catch (error) {
      if (hasErrorCode(error, 'EEXIST')) {
        return false
      }
      throw new WhaledInstanceLockError(
        'whaled_data_root_unusable',
        `Cannot write the whaled instance lock ${lockPath}: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      unlinkQuietly(staged)
    }
  }
  const publish = (): boolean => publishContents(serialized)

  const lockFor = (
    previousUnexpectedExit: WhaledUnexpectedExit | null = null,
    reclaimedContents?: string
  ): WhaledInstanceLock =>
    holdWhaledInstanceLock(lockPath, record, publish, {
      previousUnexpectedExit,
      restoreReclaimedRecord: reclaimedContents
        ? () => {
            try {
              publishContents(reclaimedContents)
            } catch {
              // Losing the notice is better than failing the caller's release.
            }
          }
        : undefined,
      onExclusivityLost: hooks.onExclusivityLost ?? (() => {})
    })
  if (publish()) {
    return lockFor()
  }

  const dataRootIsLocal = (): boolean =>
    (hooks.dataRootIsOnLocalDisk ?? whaledDataRootIsOnLocalDisk)(dataRoot)
  const judgedHere = (holder: WhaledLockRecord, role: 'holder' | 'recovery-owner'): boolean => {
    const peer = whaledLockPeer(holder, role === 'holder' ? lockPath : null)
    const locality = whaledLockHolderLocality(peer, self, dataRootIsLocal, platform)
    return (
      locality === 'local' || (locality === 'unknown' && !!hooks.reclaimConfirmed?.(holder, role))
    )
  }
  // A WSL distro restarted on the same kernel leaves its old namespace's records behind.
  const namespaceEnded = (holder: WhaledLockRecord, role: 'holder' | 'recovery-owner'): boolean =>
    whaledLockHolderPidNamespaceEnded(
      whaledLockPeer(holder, role === 'holder' ? lockPath : null),
      self,
      dataRootIsLocal,
      platform,
      { dataRootOnRootDevice: () => pathIsOnRootDevice(dataRoot), ...hooks }
    )
  const recoveryOwner: WhaledLockRecoveryOwner = {
    record: serialized,
    exited: (ownerRecord) => {
      const owner = parseWhaledInstanceLockRecord(ownerRecord)
      return Boolean(
        owner &&
        owner.identity === identity &&
        ((judgedHere(owner, 'recovery-owner') &&
          (!isAlive(owner.pid) || holderIdentity(owner) === 'differs')) ||
          namespaceEnded(owner, 'recovery-owner'))
      )
    }
  }

  const existingContents = readBoundedLockFile(lockPath)
  if (existingContents === null) {
    // Unreadable records cannot prove their holder exited.
    throw new WhaledInstanceLockError(
      'whaled_instance_lock_unreadable',
      `The whaled instance lock at ${lockPath} is unreadable or larger than ` +
        `${MAX_WHALED_LOCK_BYTES} bytes. Refusing to reclaim it without proof that its holder ` +
        'has exited. Stop whaled and remove the stale lock manually.'
    )
  }
  const existing = parseWhaledInstanceLockRecord(existingContents)
  if (!existing) {
    // Old torn writes become reclaimable only after the writer grace period.
    if (garbledLockIsAbandoned(lockPath)) {
      reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
      return lockFor()
    }
    throw new WhaledInstanceLockError(
      'whaled_instance_lock_held',
      `The whaled instance lock at ${lockPath} is still being written by another process. Retry.`
    )
  }
  if (existing.identity !== identity) {
    throw new WhaledInstanceLockError(
      'whaled_instance_lock_foreign_identity',
      `The whaled data root ${dataRoot} is locked by identity ${existing.identity} (pid ` +
        `${existing.pid}); this process runs as ${identity}. Two identities sharing one data ` +
        'root corrupts it. Give each its own WHALE_USER_DATA.'
    )
  }
  const holder = whaledLockPeer(existing, lockPath)
  if (namespaceEnded(existing, 'holder')) {
    reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
    return lockFor(
      reclaimedUnexpectedExit(existing, record, self.bootStartedAtMs),
      existingContents
    )
  }
  if (!judgedHere(existing, 'holder')) {
    // Foreign/unverifiable PIDs prove neither absence nor reuse here.
    throw whaledLockHolderUnverifiableError({
      holder: `${describeLockHolder(existing)} (pid ${existing.pid}, started ${existing.acquiredAt})`,
      foreign: whaledLockHolderLocality(holder, self, dataRootIsLocal, platform) === 'foreign',
      ...(whaledPeerIsLiveCloneMachine(holder, self, dataRootIsLocal, platform)
        ? { cloneMachine: { role: hooks.role ?? 'whaled' } }
        : {}),
      dataRoot,
      lockPath,
      hintRuntime:
        hooks.reclaimHintRuntime !== undefined
          ? hooks.reclaimHintRuntime
          : hooks.role === 'desktop'
            ? null
            : { execPath: process.execPath, entry: process.argv[1] }
    })
  }
  // Electron’s already-held lock proves other desktop instances absent despite PID reuse.
  const staleDesktopRecord = hooks.role === 'desktop' && existing.role === 'desktop'
  const verdict = staleDesktopRecord || !isAlive(existing.pid) ? null : holderIdentity(existing)
  if (verdict === 'unproven' && !existing.bootId) {
    throw possiblyReusedPidError(lockPath, existing, hooks.processName ?? readWhaledProcessName)
  }
  if (verdict !== null && verdict !== 'differs') {
    throw new WhaledInstanceLockError(
      'whaled_instance_lock_held',
      `${describeLockHolder(existing)} (pid ${existing.pid}, started ` +
        `${existing.acquiredAt || 'unknown'}) already owns the data root ${dataRoot}. Stop it ` +
        'before starting another, or use a different WHALE_USER_DATA.'
    )
  }
  reclaimAndPublish(lockPath, dataRoot, existingContents, publish, recoveryOwner)
  return lockFor(reclaimedUnexpectedExit(existing, record, self.bootStartedAtMs), existingContents)
}

function possiblyReusedPidError(
  lockPath: string,
  existing: WhaledLockRecord,
  processName: (pid: number) => string | null
): WhaledInstanceLockError {
  const name = processName(existing.pid)
  const holder = existing.role === 'desktop' ? 'the Whale desktop app' : 'whaled'
  return new WhaledInstanceLockError(
    'whaled_instance_lock_held',
    `The whaled instance lock at ${lockPath} names pid ${existing.pid}, which is still running ` +
      `(as ${name ? `"${name}"` : 'an unknown program'}). This lock, written by ${holder} at ` +
      `${existing.acquiredAt}, does not record which boot it came from, so Whale cannot tell ` +
      `whether that process is still ${holder} or an unrelated program that reused the PID. ` +
      `If you are sure ${holder} is not running for this data root, delete ${lockPath} and ` +
      'try again, or use a different WHALE_USER_DATA.'
  )
}

function garbledLockIsAbandoned(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > GARBLED_LOCK_GRACE_MS
  } catch {
    return false
  }
}
