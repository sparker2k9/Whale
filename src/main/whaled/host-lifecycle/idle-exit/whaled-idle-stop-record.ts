// Consume clean idle-stop evidence once; discard failed stops so later crashes cannot inherit it.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  WHALED_IDLE_STOP_RECORD_FILENAME,
  WhaledIdleStopRecordSchema,
  type WhaledIdleStopRecord
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-idle-exit'
import type { WhaledIdleExitEvidence } from './whaled-idle-exit-monitor'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

const RECORD_MAX_BYTES = 16 * 1024

export function whaledIdleStopRecordPath(userDataPath: string): string {
  return join(userDataPath, WHALED_IDLE_STOP_RECORD_FILENAME)
}

export function writeWhaledIdleStopRecord(
  userDataPath: string,
  evidence: WhaledIdleExitEvidence,
  version: string
): void {
  const record: WhaledIdleStopRecord = {
    schemaVersion: 1,
    kind: 'whaled_idle_stop',
    pid: process.pid,
    version,
    quietSince: new Date(evidence.quietSince).toISOString(),
    stoppedAt: new Date(evidence.stoppedAt).toISOString(),
    idleTimeoutMs: evidence.timeoutMs
  }
  if (!writeDurableSecureJsonFile(whaledIdleStopRecordPath(userDataPath), record)) {
    throw new Error('whaled_idle_stop_record_permissions_unconfirmed')
  }
}

export function consumeWhaledIdleStopRecord(userDataPath: string): WhaledIdleStopRecord | null {
  const path = whaledIdleStopRecordPath(userDataPath)
  let record: WhaledIdleStopRecord | null = null
  try {
    const raw = readNodeFileSyncWithinLimit(path, RECORD_MAX_BYTES).buffer.toString('utf8')
    record = WhaledIdleStopRecordSchema.parse(JSON.parse(raw))
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    console.error('[whaled] ignoring an unreadable idle-stop record:', error)
  }
  rmSync(path, { force: true })
  return record
}

export function discardWhaledIdleStopRecord(userDataPath: string): void {
  rmSync(whaledIdleStopRecordPath(userDataPath), { force: true })
}
