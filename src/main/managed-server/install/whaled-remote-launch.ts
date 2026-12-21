// Redirect detached candidate stdout to its version directory so readiness does not hold SSH open.
import type { WhaledLaunchEnvEntry } from './whaled-host-transport'
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  remoteBasename,
  remoteDirname,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { WHALED_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-server-launch-env'
import {
  assertPosixWhaledHost as assertPosixHost,
  WHALED_LOG_FILENAME,
  WHALED_PID_FILENAME,
  WHALED_LAUNCH_MACHINE_COMMAND,
  WHALED_PID_MACHINE_FILENAME,
  WHALED_READINESS_FILENAME,
  WHALED_READINESS_MAX_BYTES,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './whaled-remote-host-support'
import {
  WHALED_LAUNCH_SPAWNED_MARKER,
  posixSlotProcessScanShellFunction,
  posixWaitForSlotExecCommand,
  writeWhaledPidAtomicallyCommand
} from './whaled-remote-pid-marker'
import { buildCompactSlotLaunchGuard } from './whaled-cross-ns-probe'
import type { ServeReadiness } from '../../server/serve-readiness'
import { selectWhaledSlotRuntimeCommand } from './whaled-remote-runtime'
import { WHALED_STOP_REQUEST_FILENAME } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { whaledWindowsSlotOpCommand } from './whaled-remote-windows-node'
import {
  captureWhaledLaunchSshSessionCommand,
  recordsWhaledLaunchSshSession,
  writeWhaledLaunchSshSessionCommand
} from './whaled-launch-ssh-session'
import {
  whaledLaunchSshAuthSockParts,
  type PreparedLaunchSshAuthSock
} from './whaled-ssh-auth-sock'
import {
  WHALED_E2E_IDLE_TIMEOUT_ENV,
  readWhaledE2EIdleTimeoutMs
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-idle-exit'
import { WHALED_MANAGED_ACTIVATION_ROOT_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-managed-launch-env'

export type WhaledLaunchSpec = {
  remoteInstallDir: string
  nodePath: string
  fullVersion: string
  /** Shared across versions; rollback requires a snapshot. */
  userDataDir: string
  bindHost: string
  port: number
  /** Shared activation fence; managed SSH launches may idle out. */
  activationRoot: string
}

/** Older whaled versions ignore these launch variables. */
export function whaledManagedLaunchEnv(
  spec: WhaledLaunchSpec,
  env: NodeJS.ProcessEnv = process.env
): [string, string][] {
  const e2eTimeout = readWhaledE2EIdleTimeoutMs(env)
  return [
    [WHALED_MANAGED_ACTIVATION_ROOT_ENV, spec.activationRoot],
    ...(e2eTimeout === null
      ? []
      : [[WHALED_E2E_IDLE_TIMEOUT_ENV, String(e2eTimeout)] satisfies [string, string]])
  ]
}

/** WSL without systemd kills nohup children with wsl.exe --exec; use a separate session. */
export type WhaledLaunchDetach = 'nohup' | 'setsid'

/** Halving V8's 16 MB semi-spaces saves ~30 MB idle RSS; a CLI flag because the heap cannot be resized later. */
export const WHALED_RUNTIME_V8_FLAGS = '--max-semi-space-size=8'

/** Pass bind explicitly so launch policy cannot change with installed-version defaults. */
export function whaledLaunchCommand(
  host: RemoteHostPlatform,
  spec: WhaledLaunchSpec,
  detach: WhaledLaunchDetach = 'nohup',
  hostEnv: readonly WhaledLaunchEnvEntry[] = [],
  options: { preparedSshAuthSock?: PreparedLaunchSshAuthSock | null } = {}
): string {
  assertPosixHost(host)
  const authSock = whaledLaunchSshAuthSockParts(options.preparedSshAuthSock)
  // Relative artifact paths + single shell variables ($whaled_sd/$whaled_ud) keep long paths O(1) inside WSL command budgets.
  const dir = '"$whaled_sd"'
  const readiness = quotePosixShell(WHALED_READINESS_FILENAME)
  const log = quotePosixShell(WHALED_LOG_FILENAME)
  const pidFile = '"$whaled_pid"'
  const entry = `"$whaled_sd/${WHALED_LAUNCHER_FILENAME}"`
  const standalone = `"$whaled_sd/${WHALED_STANDALONE_POSIX_EXECUTABLE}"`
  const baseDir = remoteDirname(spec.remoteInstallDir, host)
  // Tighten only the managed root, never an unrelated custom-slot parent.
  const privateDirs = [
    ...(remoteBasename(baseDir, host) === RELAY_REMOTE_DIR ? [quotePosixShell(baseDir)] : []),
    dir
  ]
  // Capture in the launching shell; detached subshell variables do not return here.
  const recordSession = detach === 'nohup' && recordsWhaledLaunchSshSession(host)
  const launchEnv = [
    `WHALE_VERSION=${quotePosixShell(spec.fullVersion)}`,
    'WHALE_USER_DATA="$whaled_ud"',
    ...whaledManagedLaunchEnv(spec).map(([name, value]) => `${name}=${quotePosixShell(value)}`)
  ]
  const selectRt = selectWhaledSlotRuntimeCommand(host, spec.remoteInstallDir, spec.nodePath, {
    dirVar: 'whaled_sd'
  })
  return [
    `whaled_sd=${quotePosixShell(spec.remoteInstallDir.replace(/\/+$/, '') || '/')}; whaled_ud=${quotePosixShell(spec.userDataDir.replace(/\/+$/, '') || '/')}; whaled_pid="$whaled_sd/${WHALED_PID_FILENAME}"; whaled_pick_rt() { ${selectRt}; };`,
    buildCompactSlotLaunchGuard(host, spec),
    `whaled_wait_exec() { ${posixWaitForSlotExecCommand('"$1"')} }; { chmod 700 ${privateDirs.join(' ')} 2>/dev/null || :; } && cd ${dir} && whaled_pick_rt &&`,
    `if [ -x ${standalone} ]; then whaled_launch_entry=; whaled_launch_v8_flags=; else whaled_launch_entry=${entry}; whaled_launch_v8_flags=${quotePosixShell(WHALED_RUNTIME_V8_FLAGS)}; fi &&`,
    '{ whaled_lock_claim "$whaled_ldir" || whaled_guard_abort M3; } &&',
    // Atomically stage and replace boot ownership markers before truncating readiness or spawning, restoring original data-root marker on failure.
    '{ if [ -n "$whaled_lboot" ]; then whaled_dbt="$whaled_data_boot.tmp.$$"; whaled_pbt="$whaled_pid-boot.tmp.$$"; whaled_dbb="$whaled_data_boot.bak.$$"; ' +
      'mkdir -p "$whaled_ud" 2>/dev/null && [ ! -d "$whaled_data_boot" ] && [ ! -d "$whaled_pid-boot" ] && { [ ! -e "$whaled_data_boot" ] || ln "$whaled_data_boot" "$whaled_dbb" 2>/dev/null || cp -p "$whaled_data_boot" "$whaled_dbb" 2>/dev/null; } && ' +
      'printf "%s\\n" "$whaled_lboot" > "$whaled_dbt" 2>/dev/null && printf "%s\\n%s\\n%s\\n" "$whaled_lboot" "$whaled_lmid" "${whaled_flk:+pre:$whaled_flk}" > "$whaled_pbt" 2>/dev/null && ' +
      'command mv -f "$whaled_dbt" "$whaled_data_boot" 2>/dev/null && ' +
      '{ { command mv -f "$whaled_pbt" "$whaled_pid-boot" 2>/dev/null && { rm -f "$whaled_dbb" 2>/dev/null || :; }; } || { if [ -e "$whaled_dbb" ]; then command mv -f "$whaled_dbb" "$whaled_data_boot" 2>/dev/null; else rm -f "$whaled_data_boot" 2>/dev/null; fi; false; }; }; ' +
      'else rm -f "$whaled_pid-boot" "$whaled_data_boot" 2>/dev/null; fi; } &&',
    `: > ${readiness} && chmod 600 ${readiness} && { chmod 600 ${pidFile} ${log} 2>/dev/null || :; } && rm -f ${quotePosixShell(WHALED_STOP_REQUEST_FILENAME)} || exit 1;`,
    // Record the launching machine right before spawning; absent boot_id on macOS leaves it empty.
    `{ ${WHALED_LAUNCH_MACHINE_COMMAND};}>"$whaled_pid${WHALED_PID_MACHINE_FILENAME.slice(WHALED_PID_FILENAME.length)}" 2>/dev/null;`,
    ...(recordSession ? [captureWhaledLaunchSshSessionCommand()] : []),
    ...authSock.sync,
    // A failed write must not leave the previous run's PID to be judged instead (#51014). Not in the
    // && chain: nohup backgrounds that whole chain, where this would race the PID write below.
    `rm -f ${pidFile};`,
    ...(detach === 'setsid'
      ? setsidLaunchTail(spec, readiness, log, pidFile, launchEnv, hostEnv)
      : [
          // Open redirects under 077 before restoring daemon login umask; child clears pre:flock while holding FD 9, then closes FD 9 before exec.
          `{ trap - EXIT INT TERM && whaled_fin_boot && exec 9>&- && umask "$whaled_login_umask" && ${PRESERVE_STRIPPED_BUN_CA_POLICY_SH} && unset BUN_BE_BUN BUN_OPTIONS &&`,
          ...authSock.exportEnv,
          ...launchEnv,
          // exec keeps $! equal to runtime PID; in-place launcher loading also preserves older clients’ argv checks.
          'exec nohup "$whaled_runtime" $whaled_runtime_flags $whaled_launch_v8_flags ${whaled_launch_entry:+"$whaled_launch_entry"}',
          `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)};`,
          `} > ${readiness} 2>> ${log} < /dev/null & whaled_bg=$!; printf "%s\\n%s\\n" ${WHALED_LAUNCH_SPAWNED_MARKER} "$whaled_bg";`,
          `if ${writeWhaledPidAtomicallyCommand('"$whaled_bg"', '$whaled_pid')}; then {`,
          'whaled_wait_exec "$whaled_bg";',
          ...(recordSession
            ? [`${writeWhaledLaunchSshSessionCommand(host, spec.userDataDir)} &&`]
            : []),
          `cat ${pidFile}; }; else whaled_wait_exec "$whaled_bg"; false; fi`
        ])
  ].join(' ')
}

// Any stripped BUN_OPTIONS sets the boolean skip signal without shell flag matching.
const PRESERVE_STRIPPED_BUN_CA_POLICY_SH =
  '{ [ -z "${BUN_OPTIONS:-}" ] || export WHALE_OS_CA_POLICY_SET=1; }'

/** setsid -f exits its parent, so the exec child records $$; BusyBox uses background setsid without -f. */
function setsidLaunchTail(
  spec: WhaledLaunchSpec,
  readiness: string,
  log: string,
  pidFile: string,
  launchEnv: readonly string[],
  hostEnv: readonly WhaledLaunchEnvEntry[]
): string[] {
  return [
    'whaled_attempt="$(date +%s).$$"; whaled_ticket="$whaled_llock.ticket.$whaled_attempt"; whaled_spid="$whaled_llock.spid.$whaled_attempt"; rm -f "$whaled_spid" "$whaled_spid.tmp" 2>/dev/null; : > "$whaled_ticket" || exit 1;',
    ...launchEnv,
    // Only WSL setsid launches receive this marker.
    `${WHALED_WSL_HOST_ENV}=1`,
    ...hostEnv.map(launchEnvAssignment),
    'sh -c \'whaled_detach() { if setsid -f true >/dev/null 2>&1; then setsid -f "$@"; ' +
      'else setsid "$@" & fi; }; whaled_detach "$@"\' whaled-detach',
    // Detached child writes its PID, finalizes .whaled-pid-boot while still holding FD 9, then closes FD 9 before exec.
    'sh -c \'[ -e "$3" ] || exit 1; echo $$ > "$1.tmp" && mv -f "$1.tmp" "$1" && [ -e "$3" ] && ' +
      '{ [ -z "$4" ] || [ "$6" != flock ] || { printf "%s\\n%s\\n" "$4" "$5" > "$7.tmp.$$" 2>/dev/null && command mv -f "$7.tmp.$$" "$7" 2>/dev/null || { rm -f "$7.tmp.$$" 2>/dev/null; false; }; }; } && ' +
      'exec 9>&- && umask "$2" && shift 7 && ' +
      `${PRESERVE_STRIPPED_BUN_CA_POLICY_SH} && unset BUN_BE_BUN BUN_OPTIONS && exec "$@"' whaled-launch "$whaled_spid"`,
    '"$whaled_login_umask" "$whaled_ticket" "$whaled_lboot" "$whaled_lmid" "$whaled_flk" "$whaled_pid-boot" "$whaled_runtime" $whaled_runtime_flags $whaled_launch_v8_flags ${whaled_launch_entry:+"$whaled_launch_entry"}',
    `--json --bind ${quotePosixShell(spec.bindHost)} --port ${String(spec.port)} > ${readiness} 2>> ${log} < /dev/null && { printf "%s\\n" ${WHALED_LAUNCH_SPAWNED_MARKER};`,
    'whaled_send=$(($(date +%s) + 5)); while [ ! -s "$whaled_spid" ] && [ "$(date +%s)" -lt "$whaled_send" ]; do whaled_wstep; done; ' +
      'if [ ! -s "$whaled_spid" ]; then rm -f "$whaled_ticket" 2>/dev/null; sleep 0.05 2>/dev/null || :; ' +
      'whaled_bg=$(cat "$whaled_spid" 2>/dev/null); rm -f "$whaled_spid" 2>/dev/null; ' +
      `case "$whaled_bg" in "" | *[!0-9]* ) ;; * ) printf "%s\\n%s\\n" ${WHALED_LAUNCH_SPAWNED_MARKER} "$whaled_bg"; whaled_wait_exec "$whaled_bg" ;; esac; false; ` +
      'else whaled_bg=$(cat "$whaled_spid" 2>/dev/null); rm -f "$whaled_spid" 2>/dev/null; ' +
      `case "$whaled_bg" in "" | *[!0-9]* ) rm -f "$whaled_ticket" 2>/dev/null; false;; ` +
      `* ) printf "%s\\n%s\\n" ${WHALED_LAUNCH_SPAWNED_MARKER} "$whaled_bg"; if ${writeWhaledPidAtomicallyCommand('"$whaled_bg"', '$whaled_pid')}; then whaled_wait_exec "$whaled_bg" && { rm -f "$whaled_ticket" 2>/dev/null; cat ${pidFile}; }; ` +
      'else whaled_wait_exec "$whaled_bg"; rm -f "$whaled_ticket" 2>/dev/null; false; fi;; esac; fi; }'
  ]
}

function launchEnvAssignment([name, value, mode]: WhaledLaunchEnvEntry): string {
  if (mode !== 'keep-existing') {
    return `${assertEnvName(name)}=${quotePosixShell(value)}`
  }
  // Inside "${NAME:-default}" quotes are literal, so only quote-free defaults are expressible.
  if (!/^[A-Za-z0-9._=:,/-]+$/.test(value)) {
    throw new Error(`whaled_launch_env_default_invalid:${name}`)
  }
  return `${assertEnvName(name)}="\${${name}:-${value}}"`
}

function assertEnvName(name: string): string {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
    throw new Error(`whaled_launch_env_name_invalid:${name}`)
  }
  return name
}

export function readWhaledReadinessCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  assertPosixHost(host)
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_READINESS_FILENAME)
  )
  return `head -c ${WHALED_READINESS_MAX_BYTES + 1} ${readiness} 2>/dev/null || true`
}

/** LIVE/DEAD/UNKNOWN distinguish proven state from missing/denied identity probes.
 * No PID or readiness file means NEVER_LAUNCHED, which also proves this slot has no process. */
export function whaledLivenessProbeCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return whaledWindowsSlotOpCommand(host, remoteInstallDir, 'liveness', [remoteInstallDir])
  }
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_PID_FILENAME))
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_READINESS_FILENAME)
  )
  const launcher = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_LAUNCHER_FILENAME))
  const server = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_STANDALONE_POSIX_EXECUTABLE)
  )
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    posixProcessArgsShellFunction(),
    // PID reuse needs argv identity; absent ps leaves conservative liveness checks to decide.
    `whaled_launcher=${launcher}; whaled_server=${server}; whaled_standalone=${standalone};`,
    // The probe's own shell, or the shell wrapping it, carries the slot paths in its argv; after a
    // restart either can hold the old PID. A shell elsewhere may be an older launcher's live parent.
    // Match standalone server flag `--json` so BUN_BE_BUN child workers (detached daemon/CLI) never mimic server liveness.
    'whaled_reused() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 0; ' +
      'args=$(whaled_args "$1") && [ -n "$args" ] && ' +
      'case "$args" in *"$whaled_launcher"* | *"$whaled_server"* | *"$whaled_standalone --json"*) return 1;; *) return 0;; esac; };',
    posixSlotProcessScanShellFunction(),
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'case "$pid" in',
    `"" ) if [ -e ${pidFile} ] || [ -e ${readiness} ]; then whaled_unnamed; else echo ${WHALED_NEVER_LAUNCHED}; fi;;`,
    '*[!0-9]* ) whaled_unnamed;;',
    '* ) if whaled_reused "$pid"; then echo DEAD; elif whaled_alive "$pid"; then echo LIVE; else echo DEAD; fi;;',
    'esac'
  ].join(' ')
}

export const WHALED_NEVER_LAUNCHED = 'NEVER_LAUNCHED'

export type WhaledLiveness = 'LIVE' | 'DEAD' | 'UNKNOWN' | typeof WHALED_NEVER_LAUNCHED

export function parseWhaledLiveness(output: string): WhaledLiveness {
  const value = output.trim().split('\n').pop()?.trim()
  return value === 'LIVE' || value === 'DEAD' || value === WHALED_NEVER_LAUNCHED ? value : 'UNKNOWN'
}

/** Only DEAD/NEVER_LAUNCHED permit lifecycle changes; UNKNOWN proves nothing. */
export function whaledLivenessProvenExited(liveness: WhaledLiveness): boolean {
  return liveness === 'DEAD' || liveness === WHALED_NEVER_LAUNCHED
}

export function whaledLivenessAnswerBlocksGc(output: string): boolean {
  return whaledLivenessBlocksGc(parseWhaledLiveness(output))
}

export function whaledLivenessBlocksGc(liveness: WhaledLiveness): boolean {
  return !whaledLivenessProvenExited(liveness)
}

export type WhaledReadinessParse =
  | { state: 'ready'; readiness: ServeReadiness }
  | { state: 'pending' }
  | { state: 'malformed'; reason: string }

/** Treat an unfinished last line as pending; polling can race a candidate stdout append. */
export function parseWhaledReadinessOutput(raw: string): WhaledReadinessParse {
  if (Buffer.byteLength(raw, 'utf8') > WHALED_READINESS_MAX_BYTES) {
    return { state: 'malformed', reason: 'readiness payload exceeds the 256 KiB limit' }
  }
  const lines = raw.split('\n')
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      // Only an unterminated last line can recover from a partial write.
      return index === lines.length - 1
        ? { state: 'pending' }
        : { state: 'malformed', reason: 'readiness line is not valid JSON' }
    }
    if (typeof parsed !== 'object' || parsed === null) {
      continue
    }
    const payload = parsed as { type?: unknown }
    if (payload.type !== 'whale_server_ready') {
      return {
        state: 'malformed',
        reason: `expected an whale_server_ready line, got type=${JSON.stringify(payload.type)}`
      }
    }
    return { state: 'ready', readiness: toServeReadiness(payload as Record<string, unknown>) }
  }
  return { state: 'pending' }
}

function toServeReadiness(payload: Record<string, unknown>): ServeReadiness {
  return {
    runtimeId: typeof payload.runtimeId === 'string' ? payload.runtimeId : '',
    boundEndpoint: typeof payload.boundEndpoint === 'string' ? payload.boundEndpoint : null,
    advertisedEndpoint:
      typeof payload.advertisedEndpoint === 'string' ? payload.advertisedEndpoint : null,
    managedWslCliReconciliation:
      payload.managedWslCliReconciliation === 'pending' ||
      payload.managedWslCliReconciliation === 'failed'
        ? payload.managedWslCliReconciliation
        : 'settled',
    pairing: payload.pairing as ServeReadiness['pairing'],
    ...(payload.health ? { health: payload.health as ServeReadiness['health'] } : {})
  }
}
