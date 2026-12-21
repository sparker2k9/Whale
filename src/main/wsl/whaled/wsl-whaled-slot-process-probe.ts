/** Whether any process runs from an whaled slot: its server, or a terminal daemon a candidate spawned there, which outlives the candidate's stop. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { posixProcessArgsShellFunction } from '../../managed-server/install/whaled-remote-host-support'
import { isWhaledInstallDirLive } from '../../managed-server/install/whaled-remote-gc'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import type { WhaledSlotOptions } from '../../managed-server/activation/whaled-recovery-slot'

// Every shell running this probe carries it in argv, so the probe never counts itself.
const PROBE_MARKER = '__WHALE_SLOT_PROCESS_PROBE__'

/** Prints LIVE, DEAD or UNKNOWN; anything unreadable is UNKNOWN. */
export function wslWhaledSlotProcessProbeCommand(
  host: RemoteHostPlatform,
  slotDir: string,
  userDataDir: string
): string {
  const slot = quotePosixShell(`${slotDir.replace(/\/+$/u, '')}/`)
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  const inSlot =
    'grep -F -e "$whaled_slot" -e "$whaled_real/" | ' + `grep -vF -- ${PROBE_MARKER} | grep -q .`
  return [
    `whaled_slot=${slot}; whaled_ddir=${daemonDir}; : ${PROBE_MARKER};`,
    // Node realpaths its entry, so a daemon behind a symlinked home names the resolved slot.
    'whaled_real=$(cd "$whaled_slot" 2>/dev/null && pwd -P) && [ -n "$whaled_real" ] || { echo UNKNOWN; exit 0; };',
    posixProcessArgsShellFunction(),
    // A live daemon whose pid file names it must be identified, not skipped.
    'for whaled_df in "$whaled_ddir"/daemon-v*.pid; do [ -f "$whaled_df" ] || continue;',
    'whaled_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$whaled_df" | head -n 1);',
    '[ -n "$whaled_dp" ] || continue; kill -0 "$whaled_dp" 2>/dev/null || continue;',
    'whaled_da=$(whaled_args "$whaled_dp") || { echo UNKNOWN; exit 0; };',
    `printf '%s\\n' "$whaled_da" | ${inSlot} && { echo LIVE; exit 0; };`,
    'done;',
    // Capture first so the filters below never list themselves.
    'if whaled_all=$(ps -ww -eo args= 2>/dev/null) && [ -n "$whaled_all" ]; then :;',
    'elif [ -r /proc/self/cmdline ]; then',
    'whaled_all=$(for whaled_p in /proc/[0-9]*; do tr "\\000" " " < "$whaled_p/cmdline" 2>/dev/null; echo; done);',
    'else echo UNKNOWN; exit 0; fi;',
    `if printf '%s\\n' "$whaled_all" | ${inSlot}; then echo LIVE; else echo DEAD; fi`
  ].join(' ')
}

/** True unless both the server's pid file and a process scan prove nothing runs from the slot. */
export async function isWslWhaledSlotInUse(
  slot: WhaledSlotOptions,
  slotDir: string
): Promise<boolean> {
  if (await isWhaledInstallDirLive(slot, slotDir)) {
    return true
  }
  try {
    const answer = await execCommand(
      slot.conn,
      wslWhaledSlotProcessProbeCommand(slot.host, slotDir, slot.userDataDir),
      { wrapCommand: true, signal: slot.signal }
    )
    return answer.trim().split('\n').at(-1)?.trim() !== 'DEAD'
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return true
  }
}
