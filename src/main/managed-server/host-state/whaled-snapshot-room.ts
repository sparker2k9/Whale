/** Check snapshot room before stopping a serving incumbent (#30491). */
import { whaledRemoteBaseDir } from '../install/whaled-remote-windows-node'
import { execWhaledRemoteOr } from '../install/whaled-remote-runtime-control'
import {
  WHALED_STATE_SNAPSHOT_DIR,
  type WhaledActivationRecord
} from '../activation/whaled-activation-record'
import {
  whaledSnapshotShortfallKb,
  whaledSnapshotShortfallMessage,
  whaledSnapshotSpaceCommand,
  parseWhaledSnapshotSpace
} from './whaled-state-snapshot-space'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import type { WhaledSlotOptions } from '../activation/whaled-recovery-slot'

export const WHALED_SNAPSHOT_SPACE_INSUFFICIENT_CODE = 'whaled_snapshot_space_insufficient'

export function whaledSnapshotsRoot(
  options: Pick<WhaledSlotOptions, 'host' | 'remoteHome'>
): string {
  return joinRemotePath(
    options.host,
    whaledRemoteBaseDir(options.host, options.remoteHome),
    WHALED_STATE_SNAPSHOT_DIR
  )
}

/** Unknown room proceeds to authoritative capture; return a refusal only for proven insufficient space. */
export async function whaledSnapshotRoomRefusal(
  options: WhaledSlotOptions,
  record: WhaledActivationRecord,
  fullVersion: string
): Promise<string | null> {
  const baseDir = whaledRemoteBaseDir(options.host, options.remoteHome)
  const command = whaledSnapshotSpaceCommand(
    options.host,
    options.userDataDir,
    whaledSnapshotsRoot(options),
    baseDir,
    record.snapshot ? [record.snapshot.dirName] : []
  )
  if (!command) {
    return null
  }
  const space = parseWhaledSnapshotSpace(await measureRoom(options, command))
  const shortfall = whaledSnapshotShortfallKb(space)
  return space && shortfall !== null
    ? whaledSnapshotShortfallMessage(space, shortfall, {
        userDataDir: options.userDataDir,
        baseDir,
        fullVersion,
        active: record.active
      })
    : null
}

async function measureRoom(options: WhaledSlotOptions, command: string): Promise<string> {
  try {
    return await execWhaledRemoteOr(options, command)
  } catch (error) {
    // Unconfirmed read-only cleanup leaves room unknown; capture decides, unless caller cancelled.
    if (isUnconfirmedSshCommandTermination(error) && !options.signal?.aborted) {
      return ''
    }
    throw error
  }
}
