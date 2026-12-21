// Readiness and instance-lock records must agree before the slot's own build requests a stop.
import { randomUUID } from 'node:crypto'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  selectWhaledSlotEntryCommand,
  selectWhaledSlotRuntimeCommand
} from '../install/whaled-remote-runtime'
import { readWindowsWhaledSlotEntry } from '../install/whaled-remote-launch-windows'
import {
  parseWhaledReadinessWaitOutput,
  readWhaledReadinessNowCommand
} from '../install/whaled-remote-readiness-wait'
import { execWhaledRemote } from '../install/whaled-remote-runtime-control'
import { readBoundedWhaledRemoteRecord } from '../install/whaled-remote-record-file'
import { whaledSlotDir, type WhaledSlotOptions } from '../activation/whaled-recovery-slot'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  whaledWindowsNodeCommandLine,
  whaledWindowsSlotOpCommand,
  readWhaledWindowsEncodedAnswer
} from '../install/whaled-remote-windows-node'
import { WHALED_WINDOWS_RUNTIME_MARKER } from '../host-state/whaled-windows-host-script'
import { WHALED_LOCK_FILE_NAME } from '../../whaled/instance-lock/whaled-instance-lock'
import { parseWhaledInstanceLockRecord } from '../../whaled/instance-lock/whaled-instance-lock-record'
import {
  WHALED_CANCEL_MANAGED_STOP_FLAG,
  WHALED_COMPLETE_MANAGED_STOP_FLAG,
  WHALED_MANAGED_STOP_REQUEST_FILE_FLAG,
  WHALED_STOP_REQUESTS_CAPABILITY,
  WhaledManagedStopCancellationSchema,
  WhaledManagedStopCompletionSchema,
  type WhaledManagedStopCancellation,
  type WhaledManagedStopCompletion,
  type WhaledManagedStopContext,
  type WhaledManagedStopRequest
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'

const LOCK_RECORD_MAX_BYTES = 64 * 1024

export class WhaledManagedStopDispatchExpiredError extends Error {
  constructor() {
    super('The admission fence went stale before the stop could be sent. Whaled keeps serving.')
  }
}

export function createWhaledManagedStopRequest(
  context: WhaledManagedStopContext,
  transactionId: string,
  admissionDeadline?: number
): WhaledManagedStopRequest {
  const request = { ...context, transactionId, retireIdleDaemon: true as const }
  return admissionDeadline === undefined
    ? { ...request, schemaVersion: 1 }
    : { ...request, schemaVersion: 2, admissionDeadline }
}

export type WhaledManagedStopTarget =
  | { state: 'ready'; context: WhaledManagedStopContext; fencedManagedStop: boolean }
  | { state: 'refused'; verdict: 'unverifiable'; code: string; reason: string }

function refused(code: string, reason: string): WhaledManagedStopTarget {
  return { state: 'refused', verdict: 'unverifiable', code, reason }
}

export async function readRemoteWhaledManagedStopTarget(
  options: WhaledSlotOptions,
  version: string
): Promise<WhaledManagedStopTarget> {
  const slotDir = whaledSlotDir(options, version)
  const readiness = parseWhaledReadinessWaitOutput(
    options.host,
    await execWhaledRemote(options, readWhaledReadinessNowCommand(options.host, slotDir))
  )
  if (readiness.state !== 'ready' || !readiness.readiness.health) {
    return refused(
      'whaled_managed_stop_readiness_unverifiable',
      `whaled ${version} has no readable readiness record, so the running instance is unknown.`
    )
  }
  const { health, runtimeId } = readiness.readiness
  if (health.stopRequests !== WHALED_STOP_REQUESTS_CAPABILITY) {
    return refused(
      'whaled_managed_stop_unsupported',
      `whaled ${version} predates managed stop requests; it can only be stopped by signal.`
    )
  }
  const lockPath = joinRemotePath(options.host, options.userDataDir, WHALED_LOCK_FILE_NAME)
  const lockRead = await readBoundedWhaledRemoteRecord(options, lockPath, LOCK_RECORD_MAX_BYTES)
  const lock = lockRead.state === 'present' ? parseWhaledInstanceLockRecord(lockRead.raw) : null
  if (!lock || lock.pid !== health.pid || !runtimeId) {
    return refused(
      'whaled_managed_stop_instance_unverifiable',
      `The instance lock does not name the whaled ${version} that published readiness.`
    )
  }
  return {
    state: 'ready',
    fencedManagedStop: health.fencedManagedStop === true,
    context: {
      version,
      runtimeId,
      instance: {
        pid: lock.pid,
        startedAtMs: lock.startedAtMs,
        // Newer slots use boot/start ticks to avoid wall-clock drift; older readers drop them.
        ...(lock.linuxStartTicks && lock.bootId
          ? { linuxStartTicks: lock.linuxStartTicks, bootId: lock.bootId }
          : {}),
        nonce: lock.nonce,
        lockPath
      }
    }
  }
}

export async function completeRemoteWhaledManagedStop(
  options: WhaledSlotOptions,
  request: WhaledManagedStopRequest,
  stillFenced?: () => boolean
): Promise<WhaledManagedStopCompletion> {
  const beforeDispatch =
    stillFenced &&
    (() => {
      if (!stillFenced()) {
        throw new WhaledManagedStopDispatchExpiredError()
      }
    })
  return WhaledManagedStopCompletionSchema.parse(
    await runSlotCommand(options, request, WHALED_COMPLETE_MANAGED_STOP_FLAG, beforeDispatch)
  )
}

export async function cancelRemoteWhaledManagedStop(
  options: WhaledSlotOptions,
  request: WhaledManagedStopRequest
): Promise<WhaledManagedStopCancellation> {
  return WhaledManagedStopCancellationSchema.parse(
    await runSlotCommand(options, request, WHALED_CANCEL_MANAGED_STOP_FLAG)
  )
}

// The slot's own build owns its stop-request format.
async function runSlotCommand(
  options: WhaledSlotOptions,
  request: WhaledManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<unknown> {
  const slotDir = whaledSlotDir(options, request.version)
  const output = isWindowsRemoteHost(options.host)
    ? await runWindowsSlotCommand(options, slotDir, request, flag, beforeDispatch)
    : await execWhaledRemote(
        options,
        `${selectWhaledSlotRuntimeCommand(options.host, slotDir, options.nodePath)} && ` +
          `${selectWhaledSlotEntryCommand(options.host, slotDir)}; ` +
          `unset BUN_BE_BUN BUN_OPTIONS; ` +
          `"$whaled_runtime" \${whaled_entry:+"$whaled_entry"} ${flag} ${quotePosixShell(JSON.stringify(request))}`,
        options.signal,
        beforeDispatch
      )
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    throw new Error('whaled managed stop command returned no verifiable answer')
  }
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('whaled managed stop command returned no verifiable answer')
  }
  if (!('transactionId' in parsed) || parsed.transactionId !== request.transactionId) {
    throw new Error('whaled managed stop command answered another transaction')
  }
  if (
    request.schemaVersion === 2 &&
    (!('schemaVersion' in parsed) ||
      parsed.schemaVersion !== 2 ||
      !('admissionDeadline' in parsed) ||
      parsed.admissionDeadline !== request.admissionDeadline)
  ) {
    throw new Error('whaled managed stop command did not confirm the admission deadline')
  }
  if (
    request.schemaVersion === 2 &&
    flag === WHALED_CANCEL_MANAGED_STOP_FLAG &&
    (!('outcome' in parsed) || (parsed.outcome !== 'canceled' && parsed.outcome !== 'dispatched'))
  ) {
    throw new Error('whaled managed stop command did not confirm the stop decision')
  }
  return parsed
}

// Stage JSON on Windows to avoid two command-line quoting layers.
async function runWindowsSlotCommand(
  options: WhaledSlotOptions,
  slotDir: string,
  request: WhaledManagedStopRequest,
  flag: string,
  beforeDispatch?: () => void
): Promise<string> {
  const slotAnswer = await execWhaledRemote(
    options,
    whaledWindowsSlotOpCommand(options.host, slotDir, 'slot-runtime', [slotDir])
  )
  const runtime = readWhaledWindowsEncodedAnswer(slotAnswer, WHALED_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this whaled slot needs.')
  }
  const entry = readWindowsWhaledSlotEntry(slotAnswer, options.host, slotDir)
  const staged = joinRemotePath(options.host, slotDir, `.whaled-stop-command-${randomUUID()}.json`)
  let removeStaged = true
  try {
    await options.conn.writeFile(staged, JSON.stringify(request), {
      hostPlatform: options.host,
      signal: options.signal
    })
    return await execWhaledRemote(
      options,
      whaledWindowsNodeCommandLine(runtime, [
        ...(entry ? [entry] : []),
        flag,
        WHALED_MANAGED_STOP_REQUEST_FILE_FLAG,
        staged
      ]),
      options.signal,
      beforeDispatch
    )
  } catch (error) {
    // Unconfirmed commands may still be reading the staged request.
    removeStaged = !isUnconfirmedSshCommandTermination(error)
    throw error
  } finally {
    if (removeStaged) {
      await execWhaledRemote(
        options,
        whaledWindowsSlotOpCommand(options.host, slotDir, 'remove-file', [staged])
      ).catch(() => {})
    }
  }
}
