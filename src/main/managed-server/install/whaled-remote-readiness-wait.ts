// Wait on-host in one bounded exec; repeated SSH polling spawned process bursts and triggered Windows EDR.
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  WHALED_PID_FILENAME,
  WHALED_PID_MACHINE_FILENAME,
  WHALED_READINESS_FILENAME,
  WHALED_READINESS_MAX_BYTES,
  WHALED_LAUNCH_MACHINE_COMMAND,
  POSIX_NO_SUCH_PROCESS_CASE
} from './whaled-remote-host-support'
import {
  parseWhaledReadinessOutput,
  readWhaledReadinessCommand,
  type WhaledReadinessParse
} from './whaled-remote-launch'
import {
  whaledWindowsSlotOpCommand,
  readWhaledWindowsEncodedAnswer
} from './whaled-remote-windows-node'
import { WHALED_WINDOWS_READINESS_MARKER } from '../host-state/whaled-windows-host-script'

// Stay below the 30-second exec timeout so waits can answer before channel expiry.
export const WHALED_READINESS_WAIT_MAX_SECONDS = 20

const WHALED_LAUNCH_EXITED_MARKER = 'WHALED_LAUNCH_EXITED'

function posixReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const file = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_READINESS_FILENAME))
  const read = `head -c ${WHALED_READINESS_MAX_BYTES + 1} ${file} 2>/dev/null`
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_PID_FILENAME))
  const pidMachine = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_PID_MACHINE_FILENAME)
  )
  return [
    // Fail early only on proven exit from the launching machine; shared homes and unverified PIDs must keep waiting.
    `whaled_launch_here() { whaled_recorded=$(cat ${pidMachine} 2>/dev/null) && [ -n "$whaled_recorded" ] && [ "$whaled_recorded" = "$(${WHALED_LAUNCH_MACHINE_COMMAND} 2>/dev/null)" ]; };`,
    `whaled_launch_exited() { whaled_launch_here || return 1; pid=$(cat ${pidFile} 2>/dev/null); case "$pid" in "" | *[!0-9]*) return 1;; esac;`,
    `probe_error=$(LC_ALL=C kill -0 "$pid" 2>&1) || { case "$probe_error" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 0;; esac; return 1; };`,
    // A zombie has exited too. /proc first (minimal distros ship no ps, #65477); ps on macOS. State follows the last ") ".
    'if whaled_launch_stat=$(cat "/proc/$pid/stat" 2>/dev/null); then whaled_launch_stat=${whaled_launch_stat##*") "};',
    'else whaled_launch_stat=$(ps -o stat= -p "$pid" 2>/dev/null) || whaled_launch_stat=; fi;',
    'case "$whaled_launch_stat" in Z*) return 0;; esac; return 1; };',
    // Probe fractional sleep once; POSIX hosts may support only integer seconds.
    'if sleep 0.05 2>/dev/null; then whaled_readiness_wait_step=0.05; whaled_readiness_full_every=5;',
    'else whaled_readiness_wait_step=1; whaled_readiness_full_every=1; fi;',
    // Bound elapsed time, not iterations: slow filesystem reads otherwise overrun the client exec deadline.
    `whaled_readiness_wait_end=$(($(date +%s) + ${waitSeconds})); whaled_readiness_polls=0;`,
    // Between full checks (every 0.25 s) only a builtin test watches for the file, so polling spawns nothing.
    `while :; do if [ -s ${file} ] || [ $((whaled_readiness_polls % whaled_readiness_full_every)) -eq 0 ]; then`,
    '[ "$(date +%s)" -lt "$whaled_readiness_wait_end" ] || break;',
    `[ "$(${read} | wc -l)" -gt 0 ] && break;`,
    `[ "$(${read} | wc -c)" -gt ${WHALED_READINESS_MAX_BYTES} ] && break;`,
    `whaled_launch_exited && { echo ${WHALED_LAUNCH_EXITED_MARKER}; break; };`,
    'fi; whaled_readiness_polls=$((whaled_readiness_polls + 1)); sleep "$whaled_readiness_wait_step"; done;',
    `${read} || true`
  ].join(' ')
}

export function whaledReadinessWaitCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  waitSeconds: number
): string {
  const seconds = Math.max(0, Math.min(WHALED_READINESS_WAIT_MAX_SECONDS, Math.ceil(waitSeconds)))
  if (!isWindowsRemoteHost(host)) {
    return posixReadinessWaitCommand(host, remoteInstallDir, seconds)
  }
  return whaledWindowsSlotOpCommand(host, remoteInstallDir, 'readiness-wait', [
    joinRemotePath(host, remoteInstallDir, WHALED_READINESS_FILENAME),
    String(WHALED_READINESS_MAX_BYTES),
    String(seconds)
  ])
}

export function parseWhaledReadinessWaitOutput(
  host: RemoteHostPlatform,
  output: string
): WhaledReadinessParse {
  return parseWhaledReadinessOutput(
    isWindowsRemoteHost(host)
      ? (readWhaledWindowsEncodedAnswer(output, WHALED_WINDOWS_READINESS_MARKER) ?? '')
      : withoutLaunchExitedMarker(output)
  )
}

export function whaledLaunchExitedDuringWait(host: RemoteHostPlatform, output: string): boolean {
  return !isWindowsRemoteHost(host) && output.startsWith(`${WHALED_LAUNCH_EXITED_MARKER}\n`)
}

function withoutLaunchExitedMarker(output: string): string {
  return output.startsWith(`${WHALED_LAUNCH_EXITED_MARKER}\n`)
    ? output.slice(WHALED_LAUNCH_EXITED_MARKER.length + 1)
    : output
}

export function readWhaledReadinessNowCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  // Windows host wait with zero delay substitutes for the unavailable head command.
  return isWindowsRemoteHost(host)
    ? whaledReadinessWaitCommand(host, remoteInstallDir, 0)
    : readWhaledReadinessCommand(host, remoteInstallDir)
}
