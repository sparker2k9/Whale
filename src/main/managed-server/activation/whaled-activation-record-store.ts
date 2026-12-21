// Unreadable activation records must fail closed; treating them as absent could overwrite a live install and its rollback target.
import type { WhaledHostTransport } from '../install/whaled-host-transport'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import {
  WHALED_ACTIVATION_FILENAME,
  emptyWhaledActivationRecord,
  parseWhaledActivationRecord,
  parseWhaledActivationRecordStrict,
  serializeWhaledActivationRecord,
  type WhaledActivationReadResult,
  type WhaledActivationRecord
} from './whaled-activation-record'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  readBoundedWhaledRemoteRecord,
  writeAtomicWhaledRemoteRecord
} from '../install/whaled-remote-record-file'

const WHALED_ACTIVATION_RECORD_MAX_BYTES = 64 * 1024

type ActivationRecordTarget = {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  signal?: AbortSignal
}

export function whaledActivationPath(host: RemoteHostPlatform, remoteHome: string): string {
  return joinRemotePath(host, remoteHome, RELAY_REMOTE_DIR, WHALED_ACTIVATION_FILENAME)
}

async function readActivationRecordState(
  options: ActivationRecordTarget
): Promise<WhaledActivationReadResult> {
  const read = await readBoundedWhaledRemoteRecord(
    options,
    whaledActivationPath(options.host, options.remoteHome),
    WHALED_ACTIVATION_RECORD_MAX_BYTES
  )
  return read.state === 'absent' ? read : parseWhaledActivationRecord(read.raw)
}

export async function readWhaledActivationRecord(
  options: ActivationRecordTarget
): Promise<WhaledActivationRecord> {
  const parsed = await readActivationRecordState(options)
  if (parsed.state === 'ok') {
    return parsed.record
  }
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's whaled activation record: ${parsed.reason}`)
  }
  return emptyWhaledActivationRecord()
}

/** For a supervisor boot: only a missing file or an explicit null means nothing is active. */
export async function readWhaledActivationRecordStrict(
  options: ActivationRecordTarget
): Promise<WhaledActivationRecord> {
  const path = whaledActivationPath(options.host, options.remoteHome)
  const read = await readBoundedWhaledRemoteRecord(
    options,
    path,
    WHALED_ACTIVATION_RECORD_MAX_BYTES
  )
  if (read.state === 'absent') {
    return emptyWhaledActivationRecord()
  }
  const parsed = parseWhaledActivationRecordStrict(read.raw)
  if (parsed.state !== 'ok') {
    throw new Error(
      `The activation record at ${path} is malformed (${parsed.state === 'absent' ? 'empty' : parsed.reason}).`
    )
  }
  return parsed.record
}

/** Refuse replacement of unreadable records, including schemas written by newer clients. */
export async function writeWhaledActivationRecord(
  options: ActivationRecordTarget,
  record: WhaledActivationRecord
): Promise<void> {
  const existing = await readActivationRecordState(options)
  if (existing.state === 'unreadable') {
    throw new Error(
      `Refusing to overwrite this host's whaled activation record: ${existing.reason}`
    )
  }
  await writeAtomicWhaledRemoteRecord(
    options,
    whaledActivationPath(options.host, options.remoteHome),
    serializeWhaledActivationRecord(record)
  )
}
