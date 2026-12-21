// Request shutdown without signaling; only kernel identity, owner change or PID absence proves exit.
import { setTimeout as delay } from 'node:timers/promises'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  WhaledManagedStopRequestSchema,
  whaledManagedStopRequestKey,
  type WhaledManagedStopInstance,
  type WhaledManagedStopRequest,
  type WhaledManagedStopVerdict
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import {
  compareWhaledProcessIdentity,
  recordedWhaledProcessIncarnation,
  type WhaledProcessIdentityReaders,
  type WhaledRecordedIdentity
} from '../../instance-lock/whaled-process-start-time'
import { getPsProcessIdentityAsync } from '../../../daemon/endpoint/identity/daemon-process-identity-query'
import {
  hasErrorCode,
  inspectProcessSignal
} from '../../../daemon/endpoint/identity/daemon-process-inspection'
import { persistWhaledCompletedStopReceipt } from './whaled-completed-stop-receipt'
import { readWhaledManagedStopDecision } from './whaled-managed-stop-decision'
import { withdrawWhaledManagedStopRequest } from './whaled-managed-stop-cancellation'
import {
  whaledInstanceLockNames,
  whaledManagedStopRequestPath,
  readWhaledInstanceLockNaming,
  readWhaledManagedStopRequest
} from './whaled-managed-stop-request'
import {
  WHALED_STOP_COMPLETION_POLL_ATTEMPTS,
  WHALED_STOP_COMPLETION_POLL_MS
} from './whaled-stop-deadlines'

type WhaledProcessProbe = (pid: number) => 'alive' | 'missing' | 'unverifiable'

export type WhaledManagedStopCompletionOptions = WhaledProcessIdentityReaders & {
  probeProcess?: WhaledProcessProbe
  sleep?: () => Promise<void>
  attempts?: number
  now?: () => Date
}

function defaultProbe(pid: number): ReturnType<WhaledProcessProbe> {
  const signal = inspectProcessSignal(pid)
  // EPERM proves some process holds the PID; it cannot prove ours exited.
  return signal === 'occupied' ? 'alive' : signal === 'missing' ? 'missing' : 'unverifiable'
}

async function observeInstance(
  instance: WhaledManagedStopInstance,
  recorded: WhaledRecordedIdentity,
  options: WhaledManagedStopCompletionOptions
): Promise<WhaledManagedStopVerdict> {
  const probe = (options.probeProcess ?? defaultProbe)(instance.pid)
  if (probe !== 'alive') {
    return probe === 'missing' ? 'exited' : 'unverifiable'
  }
  // macOS reads start time by forking setuid ps: run it async so polls never block this loop.
  // Linux procfs, Windows kernel reads and recorded incarnations stay with the sync readers.
  const startedAtMs =
    process.platform !== 'darwin' ||
    options.startedAtMs ||
    recordedWhaledProcessIncarnation(recorded)
      ? undefined
      : ((await getPsProcessIdentityAsync(instance.pid))?.startedAtMs ?? null)
  // Wall-clock drift alone cannot prove PID reuse.
  const identity = compareWhaledProcessIdentity(
    instance.pid,
    recorded,
    startedAtMs === undefined ? options : { ...options, startedAtMs: () => startedAtMs }
  )
  return identity === 'differs' ? 'exited' : identity === 'unproven' ? 'unverifiable' : 'live'
}

/** Recover incarnation data from the lock for older clients that omit it. */
function recordedIdentity(instance: WhaledManagedStopInstance): WhaledRecordedIdentity {
  if (recordedWhaledProcessIncarnation(instance)) {
    return instance
  }
  let record: WhaledRecordedIdentity | null = null
  try {
    record = readWhaledInstanceLockNaming(instance)
  } catch {
    return instance
  }
  if (!record) {
    return instance
  }
  return { ...instance, ...recordedWhaledProcessIncarnation(record), identity: record.identity }
}

export async function completeWhaledManagedStop(
  input: WhaledManagedStopRequest,
  options: WhaledManagedStopCompletionOptions = {}
): Promise<WhaledManagedStopVerdict> {
  const request = WhaledManagedStopRequestSchema.parse(input)
  const attempts = options.attempts ?? WHALED_STOP_COMPLETION_POLL_ATTEMPTS
  if (!Number.isSafeInteger(attempts) || attempts < 1 || attempts > 240) {
    throw new Error('whaled_managed_stop_invalid_attempts')
  }
  const completed = (): 'exited' => {
    persistWhaledCompletedStopReceipt(request, (options.now ?? (() => new Date()))())
    return 'exited'
  }
  const recorded = recordedIdentity(request.instance)
  let verdict = await observeInstance(request.instance, recorded, options)
  if (verdict !== 'live') {
    return verdict === 'exited' ? completed() : verdict
  }
  if (!lockStillNamesInstance(request.instance)) {
    // A live process that relinquished its lock is no longer ours to address.
    return 'unverifiable'
  }
  if (readWhaledManagedStopDecision(request) === 'canceled') {
    return 'live'
  }
  const requestPath = whaledManagedStopRequestPath(request.instance)
  if (!existingRequestMatches(requestPath, request)) {
    return 'unverifiable'
  }
  if (!writeDurableSecureJsonFile(requestPath, request)) {
    throw new Error('whaled_managed_stop_request_permissions_unconfirmed')
  }
  // A cancel between the first check and write had no request file to remove.
  if (readWhaledManagedStopDecision(request) === 'canceled') {
    withdrawWhaledManagedStopRequest(request)
    return 'live'
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    await (options.sleep ?? (() => delay(WHALED_STOP_COMPLETION_POLL_MS)))()
    verdict = await observeInstance(request.instance, recorded, options)
    if (verdict !== 'live') {
      return verdict === 'exited' ? completed() : verdict
    }
  }
  return 'live'
}

function lockStillNamesInstance(instance: WhaledManagedStopInstance): boolean {
  try {
    return whaledInstanceLockNames(instance)
  } catch {
    return false
  }
}

function existingRequestMatches(path: string, request: WhaledManagedStopRequest): boolean {
  try {
    return (
      whaledManagedStopRequestKey(readWhaledManagedStopRequest(path)) ===
      whaledManagedStopRequestKey(request)
    )
  } catch (error) {
    return hasErrorCode(error, 'ENOENT')
  }
}
