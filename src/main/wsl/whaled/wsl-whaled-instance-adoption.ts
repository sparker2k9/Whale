/** Adopt serving unrecorded whaled under the activation fence only when lock, readiness and installed build identify the same process. Never kill it without census; launching another loses the instance lock. Normal update admission handles version changes. */
import { WHALED_LOCK_FILE_NAME } from '../../whaled/instance-lock/whaled-instance-lock'
import {
  parseWhaledInstanceLockRecord,
  type WhaledLockRecord
} from '../../whaled/instance-lock/whaled-instance-lock-record'
import { compareWhaledProcessIdentity } from '../../whaled/instance-lock/whaled-process-start-time'
import type { WhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record'
import {
  readWhaledActivationRecord,
  writeWhaledActivationRecord
} from '../../managed-server/activation/whaled-activation-record-store'
import { evaluateWhaledActivation } from '../../managed-server/activation/whaled-activation-gate'
import { withWhaledActivationLock } from '../../managed-server/activation/whaled-activation-lock'
import { sameWhaledActivationRecord } from '../../managed-server/activation/whaled-activation-transaction'
import { readWhaledActivationTransaction } from '../../managed-server/activation/whaled-activation-transaction-store'
import { readRemoteWhaledManagedStopTarget } from '../../managed-server/lifecycle/whaled-managed-remote-stop'
import {
  whaledSlotDir,
  resolveWhaledSlotIdentity,
  type WhaledSlotOptions
} from '../../managed-server/activation/whaled-recovery-slot'
import { WHALED_PID_FILENAME } from '../../managed-server/install/whaled-remote-host-support'
import {
  parseWhaledReadinessWaitOutput,
  readWhaledReadinessNowCommand
} from '../../managed-server/install/whaled-remote-readiness-wait'
import { readBoundedWhaledRemoteRecord } from '../../managed-server/install/whaled-remote-record-file'
import { execWhaledRemote } from '../../managed-server/install/whaled-remote-runtime-control'
import {
  WHALED_INSTALL_MODEL,
  remoteInstallDirName,
  remoteInstallVersionDirRegex
} from '../../managed-server/install/remote-install-model'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readWslGuestIdentity,
  wslGuestWhaledIncarnation,
  type WslGuestIdentity
} from '../execution/wsl-guest-process-identity'
import type { WslWhaledInstanceLockRead } from './wsl-whaled-connect-state-snapshot'

const LOCK_RECORD_MAX_BYTES = 64 * 1024
const UNRECORDED_WHALED_CODE = 'wsl_whaled_unrecorded_instance_unverifiable'

export type WslWhaledAdoption =
  | { outcome: 'none' }
  | { outcome: 'adopted'; version: string; pid: number; record: WhaledActivationRecord }

export class WslWhaledUnrecordedInstanceError extends Error {
  readonly code = UNRECORDED_WHALED_CODE
  constructor(message: string) {
    super(message)
    this.name = 'WslWhaledUnrecordedInstanceError'
  }
}

type LockHolder = { pid: number; version: string }

async function readLiveLockHolder(
  slot: WhaledSlotOptions,
  preRead?: WslWhaledInstanceLockRead
): Promise<LockHolder | null> {
  const lockPath = joinRemotePath(slot.host, slot.userDataDir, WHALED_LOCK_FILE_NAME)
  const read =
    preRead ?? (await readBoundedWhaledRemoteRecord(slot, lockPath, LOCK_RECORD_MAX_BYTES))
  const lock = read.state === 'present' ? parseWhaledInstanceLockRecord(read.raw) : null
  // Desktop-role or malformed locks identify no whaled to adopt.
  if (!lock || lock.role === 'desktop') {
    return null
  }
  // Adopt only proven-live holders; otherwise let the host's instance lock arbitrate launch.
  // The snapshot's identity counts only if it was read for this same pid.
  const known =
    preRead?.state === 'present' && preRead.holder?.pid === lock.pid ? preRead.holder.guest : null
  return (await lockHolderLiveness(slot, lock, known)) === 'live'
    ? { pid: lock.pid, version: lock.version }
    : null
}

type LockHolderLiveness = 'live' | 'unverifiable' | 'exited'

/** A PID is no identity after a distro restart reuses it: the lock's boot id and start ticks are. */
async function lockHolderLiveness(
  slot: WhaledSlotOptions,
  lock: WhaledLockRecord,
  known: WslGuestIdentity | null = null
): Promise<LockHolderLiveness> {
  const guest = known ?? (await readWslGuestIdentity(slot.conn, lock.pid))
  if (!guest) {
    return 'unverifiable'
  }
  const incarnation = wslGuestWhaledIncarnation(guest)
  // The guest answered, and no process has that PID.
  if (!incarnation) {
    return 'exited'
  }
  // Compare boot IDs case-insensitively because readers normalize them.
  const recorded = lock.bootId ? { ...lock, bootId: lock.bootId.toLowerCase() } : lock
  const verdict = compareWhaledProcessIdentity(lock.pid, recorded, {
    incarnation: () => incarnation,
    // Ignore wall-clock starts: guest clocks jump after host sleep.
    startedAtMs: () => null,
    platform: 'linux'
  })
  return verdict === 'matches' ? 'live' : verdict === 'differs' ? 'exited' : 'unverifiable'
}

async function readSlotPid(slot: WhaledSlotOptions, version: string): Promise<number | null> {
  const pidFile = joinRemotePath(slot.host, whaledSlotDir(slot, version), WHALED_PID_FILENAME)
  const raw = await execWhaledRemote(slot, `cat ${quotePosixShell(pidFile)} 2>/dev/null || true`)
  const pid = Number.parseInt(raw.trim(), 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

/** The holder's slot must publish readiness for this pid, from the build installed there. */
async function proveHolderServesItsSlot(
  slot: WhaledSlotOptions,
  holder: LockHolder
): Promise<void> {
  const label = `An whaled (pid ${holder.pid}, ${holder.version}) is running in this distro but is not the recorded one`
  const dirName = remoteInstallDirName(WHALED_INSTALL_MODEL, holder.version)
  if (!remoteInstallVersionDirRegex(WHALED_INSTALL_MODEL).test(dirName)) {
    throw new WslWhaledUnrecordedInstanceError(`${label}, and its version is not a slot name.`)
  }
  const target = await readRemoteWhaledManagedStopTarget(slot, holder.version)
  if (target.state !== 'ready' || target.context.instance.pid !== holder.pid) {
    throw new WslWhaledUnrecordedInstanceError(
      `${label}, and it cannot be identified: ${target.state === 'refused' ? target.reason : 'its readiness names another process.'}`
    )
  }
  const identity = await resolveWhaledSlotIdentity(slot, holder.version)
  const readiness = parseWhaledReadinessWaitOutput(
    slot.host,
    await execWhaledRemote(slot, readWhaledReadinessNowCommand(slot.host, identity.remoteDir))
  )
  const verdict = evaluateWhaledActivation(
    readiness.state === 'ready' ? readiness.readiness : null,
    {
      buildHash: identity.buildHash,
      fullVersion: identity.version
    }
  )
  if (verdict.decision === 'reject') {
    throw new WslWhaledUnrecordedInstanceError(`${label}, and ${verdict.reason}`)
  }
}

function adoptedRecord(
  record: WhaledActivationRecord,
  version: string,
  now: Date
): WhaledActivationRecord {
  if (record.active === version) {
    return record
  }
  const { activeAppVersion, previousAppVersion: _previousAppVersion, ...rest } = record
  return {
    ...rest,
    active: version,
    previous: record.active ?? record.previous,
    ...(record.active && activeAppVersion ? { previousAppVersion: activeAppVersion } : {}),
    activatedAt: now.toISOString(),
    // Prelaunch snapshot belongs to another activation; rollback must not restore it.
    snapshot: null
  }
}

/** Adopt lock owners missing from record/pid file only with proof; otherwise refuse rather than launch into an occupied instance lock. */
export async function adoptUnrecordedWslWhaled(
  slot: WhaledSlotOptions,
  record: WhaledActivationRecord,
  now: () => Date = () => new Date(),
  /** This connect's snapshot of the lock; the fenced re-check below always reads the host. */
  preReadLock?: WslWhaledInstanceLockRead
): Promise<WslWhaledAdoption> {
  const holder = await readLiveLockHolder(slot, preReadLock)
  if (!holder) {
    return { outcome: 'none' }
  }
  if (
    record.active === holder.version &&
    (await readSlotPid(slot, holder.version)) === holder.pid
  ) {
    return { outcome: 'none' }
  }
  await proveHolderServesItsSlot(slot, holder)
  return withWhaledActivationLock(
    slot,
    async () => {
      const current = await readWhaledActivationRecord(slot)
      if (!sameWhaledActivationRecord(current, record)) {
        throw new WslWhaledUnrecordedInstanceError(
          'The activation record changed while an unrecorded whaled was being adopted. Retry.'
        )
      }
      if (await readWhaledActivationTransaction(slot)) {
        throw new WslWhaledUnrecordedInstanceError(
          'An interrupted activation is pending, so an unrecorded whaled cannot be adopted yet.'
        )
      }
      const again = await readLiveLockHolder(slot)
      if (again?.pid !== holder.pid || again.version !== holder.version) {
        throw new WslWhaledUnrecordedInstanceError(
          'The unrecorded whaled changed while it was being adopted. Retry.'
        )
      }
      const pidFile = joinRemotePath(
        slot.host,
        whaledSlotDir(slot, holder.version),
        WHALED_PID_FILENAME
      )
      await execWhaledRemote(
        slot,
        `(umask 077 && printf '%s\\n' ${String(holder.pid)} > ${quotePosixShell(pidFile)})`
      )
      const next = adoptedRecord(current, holder.version, now())
      if (next !== current) {
        await writeWhaledActivationRecord(slot, next)
      }
      return {
        outcome: 'adopted' as const,
        version: holder.version,
        pid: holder.pid,
        record: next
      }
    },
    () => {
      throw new WslWhaledUnrecordedInstanceError(
        'Another Whale is changing this distro’s server, so an unrecorded whaled cannot be adopted now.'
      )
    }
  )
}
