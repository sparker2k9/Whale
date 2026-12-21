/** macOS pins Local Network attribution at spawn: SSH-launched terminals can lose LAN access after sshd-session exits (#25934; Apple TN3179). Record the nearest session plus start time and matching slot PID; preserve earlier attribution while a live terminal daemon survives whaled restarts. */
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { WHALED_PID_FILENAME } from './whaled-remote-host-support'

export const WHALED_LAUNCH_SSH_SESSION_FILENAME = '.whaled-launch-ssh-session'

const LOCAL_NETWORK_PRIVACY_MAJOR = 15
// Bounds the ancestor walk; real chains are a few processes deep.
const MAX_ANCESTOR_DEPTH = 32

export function recordsWhaledLaunchSshSession(host: RemoteHostPlatform): boolean {
  return host.os === 'darwin'
}

/** Choose the nearest sshd ancestor, which exits with this session; a listener farther up would remain alive. */
export function whaledSshSessionAncestorShellFunction(): string {
  return (
    'whaled_ssh_session() { whaled_sp=$1; whaled_si=0; ' +
    `while [ "$whaled_si" -lt ${MAX_ANCESTOR_DEPTH} ]; do ` +
    'case "$whaled_sp" in "" | *[!0-9]* | 0 | 1) return 1;; esac; ' +
    'whaled_sc=$(ps -o comm= -p "$whaled_sp" 2>/dev/null) || return 1; ' +
    'case "${whaled_sc##*/}" in sshd*) ' +
    'whaled_ss=$(ps -o lstart= -p "$whaled_sp" 2>/dev/null) || return 1; ' +
    // Why unquoted: normalizes lstart's padding so a later read compares equal.
    'echo "$whaled_sp" $whaled_ss; return 0;; esac; ' +
    'whaled_sp=$(ps -o ppid= -p "$whaled_sp" 2>/dev/null | tr -d " "); ' +
    'whaled_si=$((whaled_si + 1)); done; return 1; };'
  )
}

/** Capture before detach without failing launch. */
export function captureWhaledLaunchSshSessionCommand(): string {
  return (
    `${whaledSshSessionAncestorShellFunction()} ` +
    'whaled_session=$(whaled_ssh_session "$$" 2>/dev/null) || whaled_session=;'
  )
}

function recordPath(host: RemoteHostPlatform, userDataDir: string): string {
  return quotePosixShell(joinRemotePath(host, userDataDir, WHALED_LAUNCH_SSH_SESSION_FILENAME))
}

/** Return 0 for this root's live daemon, 1 for absence, 2 for unreadable argv; PID files alone may name recycled processes. */
function liveDaemonShellFunction(host: RemoteHostPlatform, userDataDir: string): string {
  const daemonDir = quotePosixShell(joinRemotePath(host, userDataDir, 'daemon'))
  return (
    `whaled_daemon_live() { whaled_ddir=${daemonDir}; for whaled_df in "$whaled_ddir"/daemon-v*.pid; do ` +
    '[ -f "$whaled_df" ] || continue; ' +
    'whaled_dp=$(sed -n \'s/.*"pid":\\([0-9][0-9]*\\).*/\\1/p\' "$whaled_df" | head -n 1); ' +
    '[ -n "$whaled_dp" ] || continue; ' +
    'kill -0 "$whaled_dp" 2>/dev/null || continue; ' +
    'whaled_da=$(ps -o args= -p "$whaled_dp" 2>/dev/null); [ -n "$whaled_da" ] || return 2; ' +
    'case "$whaled_da" in *daemon-entry*"$whaled_ddir"* | *"$whaled_ddir"*daemon-entry*) return 0;; esac; ' +
    'done; return 1; };'
  )
}

/** After recording $!, preserve the live daemon's earlier session; otherwise record this launch's session. */
export function writeWhaledLaunchSshSessionCommand(
  host: RemoteHostPlatform,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  return (
    // First-deploy detach may run before whaled creates its data root.
    `{ whaled_bg=$!; ( umask 077; mkdir -p ${quotePosixShell(userDataDir)} ); ` +
    `${liveDaemonShellFunction(host, userDataDir)} ` +
    'whaled_daemon_live; whaled_dl=$?; ' +
    'if [ "$whaled_dl" = 0 ]; then ' +
    `whaled_prev=$(cat ${file}); rm -f ${file}; set -- $whaled_prev; ` +
    `[ "$#" -lt 3 ] || { shift; ( umask 077; echo "$whaled_bg" "$@" > ${file} ); }; ` +
    // Unreadable daemon identity leaves attribution unknown, never assigned to this launch.
    `elif [ "$whaled_dl" = 2 ]; then rm -f ${file}; ` +
    `else rm -f ${file}; [ -z "$whaled_session" ] || ` +
    `( umask 077; echo "$whaled_bg" $whaled_session > ${file} ); fi; :; } 2>/dev/null`
  )
}

export function whaledLaunchSshSessionProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  userDataDir: string
): string {
  const file = recordPath(host, userDataDir)
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_PID_FILENAME))
  return [
    'whaled_mac=$(sw_vers -productVersion 2>/dev/null) || { echo NOT_APPLICABLE; exit 0; };',
    'whaled_major=${whaled_mac%%.*};',
    'case "$whaled_major" in "" | *[!0-9]*) echo UNVERIFIABLE; exit 0;; esac;',
    `[ "$whaled_major" -ge ${LOCAL_NETWORK_PRIVACY_MAJOR} ] || { echo NOT_APPLICABLE; exit 0; };`,
    `whaled_rec=$(cat ${file} 2>/dev/null) || { echo NOT_RECORDED; exit 0; };`,
    `whaled_pid=$(cat ${pidFile} 2>/dev/null);`,
    'set -- $whaled_rec;',
    'case "$1:$2" in *[!0-9:]* | :* | *:) echo NOT_RECORDED; exit 0;; esac;',
    '[ "$1" = "$whaled_pid" ] || { echo NOT_RECORDED; exit 0; };',
    'whaled_sshd=$2; shift 2; whaled_want=$*;',
    // A ps that can't list this shell can't prove another process absent.
    'ps -o pid= -p "$$" >/dev/null 2>&1 || { echo UNVERIFIABLE; exit 0; };',
    'whaled_now=$(ps -o lstart= -p "$whaled_sshd" 2>/dev/null); whaled_now=$(echo $whaled_now);',
    // A reused PID with another start time is a different process: the session is gone.
    'if [ -z "$whaled_now" ] || [ "$whaled_now" != "$whaled_want" ]; then echo EXITED; else echo LIVE; fi'
  ].join(' ')
}

/** `not-recorded` covers older launches and clients: the condition is unknown, never assumed. */
export type WhaledLaunchSshSession =
  | 'live'
  | 'exited'
  | 'unverifiable'
  | 'not-recorded'
  | 'not-applicable'

export function parseWhaledLaunchSshSession(output: string): WhaledLaunchSshSession {
  switch (output.trim().split('\n').pop()?.trim() ?? '') {
    case 'LIVE':
      return 'live'
    case 'EXITED':
      return 'exited'
    case 'NOT_RECORDED':
      return 'not-recorded'
    case 'NOT_APPLICABLE':
      return 'not-applicable'
    default:
      return 'unverifiable'
  }
}
