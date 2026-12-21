import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import {
  WHALED_MANAGED_STOP_REQUEST_MAX_BYTES,
  WHALED_MANAGED_STOP_REQUEST_PREFIX,
  WhaledManagedStopRequestSchema,
  type WhaledManagedStopContext,
  type WhaledManagedStopInstance,
  type WhaledManagedStopRequest
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import {
  readWhaledInstanceLockRecord,
  type WhaledLockRecord
} from '../../instance-lock/whaled-instance-lock-record'

/** Nonce-scoped paths prevent requests from addressing a previous instance. */
export function whaledManagedStopRequestPath(instance: WhaledManagedStopInstance): string {
  const digest = createHash('sha256').update(instance.nonce).digest('hex')
  return join(dirname(instance.lockPath), `${WHALED_MANAGED_STOP_REQUEST_PREFIX}.${digest}`)
}

export function readWhaledManagedStopRequest(path: string): WhaledManagedStopRequest {
  if (!lstatSync(path).isFile()) {
    throw new Error('whaled_managed_stop_request_not_regular_file')
  }
  const { buffer } = readNodeFileSyncWithinLimit(path, WHALED_MANAGED_STOP_REQUEST_MAX_BYTES)
  return WhaledManagedStopRequestSchema.parse(JSON.parse(buffer.toString('utf8')))
}

function sameWhaledManagedStopInstance(
  left: WhaledManagedStopInstance,
  right: Pick<WhaledManagedStopInstance, 'pid' | 'startedAtMs' | 'nonce'>
): boolean {
  return (
    left.pid === right.pid && left.startedAtMs === right.startedAtMs && left.nonce === right.nonce
  )
}

export function whaledInstanceLockNames(instance: WhaledManagedStopInstance): boolean {
  return readWhaledInstanceLockNaming(instance) !== null
}

export function readWhaledInstanceLockNaming(
  instance: WhaledManagedStopInstance
): WhaledLockRecord | null {
  if (!lstatSync(instance.lockPath).isFile()) {
    return null
  }
  const record = readWhaledInstanceLockRecord(instance.lockPath)
  return record !== null && sameWhaledManagedStopInstance(instance, record) ? record : null
}

export function validateWhaledManagedStopRequest(
  context: WhaledManagedStopContext,
  requestPath: string
): WhaledManagedStopRequest {
  const request = readWhaledManagedStopRequest(requestPath)
  if (
    request.version !== context.version ||
    request.runtimeId !== context.runtimeId ||
    // Windows clients and servers may use different separators for the same lock.
    resolve(request.instance.lockPath) !== resolve(context.instance.lockPath) ||
    !sameWhaledManagedStopInstance(request.instance, context.instance)
  ) {
    throw new Error('whaled_managed_stop_request_identity_mismatch')
  }
  if (!whaledInstanceLockNames(context.instance)) {
    throw new Error('whaled_managed_stop_instance_lock_changed')
  }
  return request
}
