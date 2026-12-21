import {
  findTransport,
  PRIMARY_RUNTIME_METADATA_FILE,
  type RuntimeMetadata
} from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { WHALED_LOCK_FILE_NAME } from '../../whaled/instance-lock/whaled-instance-lock'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  WHALED_PID_FILENAME,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './whaled-remote-host-support'
import {
  WHALED_LAUNCH_REUSED_MARKER,
  posixLaunchBootIdentityAssignment,
  posixMachineIdAssignment,
  posixSlotServerArgsMatchShellFunction,
  writeWhaledPidAtomicallyCommand
} from './whaled-remote-pid-marker'

export const WHALED_RUNTIME_METADATA_MAX_BYTES = 64 * 1024

export function parseEndpointPort(
  endpoint: string | null | undefined,
  options: { websocketOnly?: boolean } = {}
): number | null {
  if (!endpoint) {
    return null
  }
  try {
    const url = new URL(endpoint)
    const isWs = url.protocol === 'ws:' || url.protocol === 'wss:'
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:'
    if (!isWs && (options.websocketOnly || !isHttp)) {
      return null
    }
    const port = url.port
      ? Number(url.port)
      : url.protocol === 'ws:' || url.protocol === 'http:'
        ? 80
        : 443
    return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null
  } catch {
    return null
  }
}

function isTransportEntry(value: unknown): value is RuntimeMetadata['transports'][number] {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    'endpoint' in value &&
    typeof value.endpoint === 'string'
  )
}

function isRuntimeMetadataRecord(value: unknown): value is RuntimeMetadata {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  if (!('pid' in value) || typeof value.pid !== 'number') {
    return false
  }
  if ('transports' in value && value.transports !== undefined) {
    return Array.isArray(value.transports) && value.transports.every(isTransportEntry)
  }
  return 'transport' in value && isTransportEntry(value.transport)
}

/** Extracts a runtime's pid, runtimeId, and websocket port from `whale-runtime.json`. */
export function parseWhaledRuntimeMetadataEndpoint(
  raw: string,
  expectedRuntimeId?: string | null
): { pid: number; port: number; runtimeId: string | null } | null {
  if (!raw.trim() || Buffer.byteLength(raw, 'utf8') > WHALED_RUNTIME_METADATA_MAX_BYTES) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRuntimeMetadataRecord(parsed) || !Number.isSafeInteger(parsed.pid) || parsed.pid <= 0) {
    return null
  }
  const runtimeId =
    typeof parsed.runtimeId === 'string' && parsed.runtimeId ? parsed.runtimeId : null
  if (expectedRuntimeId && runtimeId !== expectedRuntimeId) {
    return null
  }
  const ws = findTransport(parsed, 'websocket')
  const port = parseEndpointPort(ws?.endpoint, { websocketOnly: true })
  return port === null ? null : { pid: parsed.pid, port, runtimeId }
}

export function parseLaunchMarkerPid(output: string, marker: string): number | null {
  const lines = output.split(/\r?\n/u).map((line) => line.trim())
  const idx = lines.lastIndexOf(marker)
  if (idx === -1) {
    return null
  }
  const next = lines[idx + 1] ?? ''
  if (!/^[1-9]\d*$/u.test(next)) {
    return null
  }
  const pid = Number(next)
  return Number.isSafeInteger(pid) ? pid : null
}

export function parseReusedIncumbentPid(output: string): number | null {
  return parseLaunchMarkerPid(output, WHALED_LAUNCH_REUSED_MARKER)
}

/** Shell fragment verifying that `whaled_mm` (metadata mtime) and `whaled.lock` match the current incarnation of `pidExpr`. */
export function posixMetadataIncarnationCheckShell(
  host: RemoteHostPlatform,
  pidExpr: string,
  lockPath: string
): string {
  return host.os === 'darwin'
    ? `whaled_ls=$(TZ=UTC LC_ALL=C ps -o lstart= -p ${pidExpr} 2>/dev/null | sed 's/^ *//; s/  */ /g'); ` +
        'whaled_psec=$(TZ=UTC LC_ALL=C date -j -f "%a %b %e %T %Y" "$whaled_ls" +%s 2>/dev/null); ' +
        'case "$whaled_mm:$whaled_psec" in [0-9]*:[0-9]*) [ "$whaled_mm" -ge "$((whaled_psec - 1))" ] || exit 0 ;; *) exit 0 ;; esac; ' +
        `if [ -e ${lockPath} ]; then whaled_lkp=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); [ "$whaled_lkp" = ${pidExpr} ] || exit 0; fi;`
    : 'whaled_bt=$(while read -r whaled_k whaled_v _; do [ "$whaled_k" = "btime" ] && { printf "%s" "$whaled_v"; break; }; done < /proc/stat 2>/dev/null); ' +
        `whaled_pt=$(whaled_ps=$(cat "/proc/${pidExpr.replace(/^"|"$/gu, '')}/stat" 2>/dev/null) && printf "%s\\n" "\${whaled_ps##*") "}" | { read -r _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ whaled_p20 _ && printf "%s" "$whaled_p20"; }); ` +
        'whaled_hz=$(getconf CLK_TCK 2>/dev/null); case "$whaled_hz" in "" | 0* | *[!0-9]*) whaled_hz=100 ;; esac; ' +
        'case "$whaled_mm:$whaled_bt:$whaled_pt" in [0-9]*:[0-9]*:[0-9]*) whaled_psec=$((whaled_bt + whaled_pt / whaled_hz)); [ "$whaled_mm" -ge "$((whaled_psec - 1))" ] || exit 0 ;; *) exit 0 ;; esac; ' +
        `if [ -e ${lockPath} ]; then ` +
        `whaled_lkp=$(sed -n 's/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); [ "$whaled_lkp" = ${pidExpr} ] || exit 0; ` +
        `whaled_lkt=$(sed -n 's/.*"linuxStartTicks"[[:space:]]*:[[:space:]]*"\\([0-9]*\\)".*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); [ -z "$whaled_lkt" ] || [ "$whaled_lkt" = "$whaled_pt" ] || exit 0; ` +
        `whaled_lkb=$(sed -n 's/.*"bootId"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); whaled_cb=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null); [ -z "$whaled_lkb" ] || { [ -n "$whaled_cb" ] && [ "$whaled_lkb" = "$whaled_cb" ]; } || exit 0; ` +
        `whaled_lkn=$(sed -n 's/.*"linuxPidNs"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p' ${lockPath} 2>/dev/null | head -n 1); whaled_cn=$(readlink /proc/self/ns/pid 2>/dev/null); whaled_cn=\${whaled_cn#*:}; [ -z "$whaled_lkn" ] || { [ -n "$whaled_cn" ] && [ "$whaled_lkn" = "$whaled_cn" ]; } || exit 0; fi;`
}

/** Reads `whale-runtime.json` only after proving `pid` is a live server for this slot and its current incarnation owns the metadata snapshot. */
export function posixLiveSlotMetadataCommand(input: {
  host: RemoteHostPlatform
  userDataDir: string
  remoteInstallDir: string
  pid: number
  legacyNodePath?: string
}): string {
  const metadataPath = quotePosixShell(
    joinRemotePath(input.host, input.userDataDir, PRIMARY_RUNTIME_METADATA_FILE)
  )
  const lockPath = quotePosixShell(
    joinRemotePath(input.host, input.userDataDir, WHALED_LOCK_FILE_NAME)
  )
  const launcher = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_STANDALONE_POSIX_EXECUTABLE)
  )
  const statStampExpr =
    input.host.os === 'darwin'
      ? `stat -f "%m:%i" ${metadataPath} 2>/dev/null`
      : `stat -c "%Y:%i" ${metadataPath} 2>/dev/null`
  const pid = String(input.pid)
  return [
    `[ -r ${metadataPath} ] || exit 0;`,
    `whaled_st1=$(${statStampExpr}); [ -n "$whaled_st1" ] || exit 0;`,
    `whaled_raw=$(head -c ${WHALED_RUNTIME_METADATA_MAX_BYTES + 1} ${metadataPath} 2>/dev/null) || exit 0;`,
    `whaled_st2=$(${statStampExpr}); [ "$whaled_st1" = "$whaled_st2" ] || exit 0;`,
    'whaled_mm=${whaled_st1%%:*};',
    posixProcessAliveShellFunction(),
    posixProcessArgsShellFunction(),
    `whaled_launcher=${launcher}; whaled_server=${server}; whaled_standalone=${standalone}; whaled_legacy_rt=${quotePosixShell(input.legacyNodePath ?? '')};`,
    posixSlotServerArgsMatchShellFunction(),
    `whaled_alive ${pid} && whaled_ma=$(whaled_args ${pid}) && whaled_matches_args "$whaled_ma" || exit 0;`,
    posixMetadataIncarnationCheckShell(input.host, pid, lockPath),
    'printf "%s\\n" "$whaled_raw"'
  ].join(' ')
}

/** Repairs a missing/stale `.whaled-pid` while holding the slot launch mutex and revalidating ownership. */
export function posixRepairVerifiedSlotPidCommand(input: {
  host: RemoteHostPlatform
  userDataDir: string
  remoteInstallDir: string
  pid: number
  runtimeId: string
  legacyNodePath?: string
}): string {
  const pidPath = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_PID_FILENAME)
  )
  const metadataPath = quotePosixShell(
    joinRemotePath(input.host, input.userDataDir, PRIMARY_RUNTIME_METADATA_FILE)
  )
  const lockBase = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, '.whaled-launch.lock')
  )
  const launcher = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(input.host, input.remoteInstallDir, WHALED_STANDALONE_POSIX_EXECUTABLE)
  )
  const pid = String(input.pid)
  return [
    `whaled_pid=${pidPath}; whaled_llock=${lockBase}; whaled_ldir="$whaled_llock.d";`,
    `[ "$(cat "$whaled_pid" 2>/dev/null)" = ${pid} ] && exit 0;`,
    posixProcessAliveShellFunction(),
    posixProcessArgsShellFunction(),
    `whaled_launcher=${launcher}; whaled_server=${server}; whaled_standalone=${standalone}; whaled_legacy_rt=${quotePosixShell(input.legacyNodePath ?? '')};`,
    posixSlotServerArgsMatchShellFunction(),
    `${posixLaunchBootIdentityAssignment(input.host)} whaled_lnode=$(uname -n 2>/dev/null || :);`,
    posixMachineIdAssignment(input.host),
    'whaled_lid=${whaled_lmid:-$whaled_lnode};',
    'whaled_self_start=$(if whaled_ps=$(cat "/proc/$$/stat" 2>/dev/null); then printf "%s\\n" "${whaled_ps##*") "}" | { read -r _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ whaled_p20 _ && printf "%s" "$whaled_p20"; }; else TZ=UTC LC_ALL=C ps -o lstart= -p "$$" 2>/dev/null; fi);',
    'whaled_otag=$(printf "%s" "${whaled_lid:-local}_${whaled_lboot:-noboot}" | tr -c "A-Za-z0-9_-" "_");',
    'whaled_ofile="owner.r_${whaled_otag}.$$"; whaled_ltmp="$whaled_llock.rtmp.${whaled_otag}.$$"; whaled_lheld=0; whaled_flk=;',
    'trap \'rm -f "$whaled_ltmp" 2>/dev/null; if [ "$whaled_lheld" = 1 ]; then rm -f "$whaled_ldir/$whaled_ofile" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; fi; exec 9>&- 2>/dev/null\' EXIT;',
    ...(input.host.os === 'darwin'
      ? []
      : [
          'if command -v flock >/dev/null 2>&1 && { command exec 9>>"$whaled_llock.flk"; } 2>/dev/null; then whaled_fe=$(LC_ALL=C flock -x -n 9 2>&1); whaled_fr=$?; if [ "$whaled_fr" -eq 0 ]; then whaled_flk=flock; elif [ "$whaled_fr" -eq 1 ] && [ -z "$whaled_fe" ]; then exit 0; else exec 9>&-; fi; fi;'
        ]),
    'if mkdir "$whaled_ldir" 2>/dev/null; then',
    'if ( umask 077; printf "%s\\n%s\\n%s\\n%s\\n" "$whaled_lboot" "$whaled_self_start" "$whaled_lid" "$whaled_flk" > "$whaled_ltmp" ) 2>/dev/null && { ln "$whaled_ltmp" "$whaled_ldir/$whaled_ofile" 2>/dev/null || { [ ! -e "$whaled_ldir/$whaled_ofile" ] && command mv "$whaled_ltmp" "$whaled_ldir/$whaled_ofile" 2>/dev/null; }; }; then',
    'rm -f "$whaled_ltmp" 2>/dev/null; whaled_oc=$(ls -1 "$whaled_ldir" 2>/dev/null | grep -c "^owner\\.");',
    'if [ "${whaled_oc:-0}" -eq 1 ] && [ -e "$whaled_ldir/$whaled_ofile" ]; then whaled_lheld=1;',
    `whaled_rpb=$(head -n 1 "$whaled_pid-boot" 2>/dev/null); whaled_rm=$(head -c ${WHALED_RUNTIME_METADATA_MAX_BYTES + 1} ${metadataPath} 2>/dev/null);`,
    'whaled_rm_pid=$(printf "%s\\n" "$whaled_rm" | sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' | head -n 1);',
    `if [ "$(cat "$whaled_pid" 2>/dev/null)" != ${pid} ] && { [ -z "$whaled_rpb" ] || [ "$whaled_rpb" = "$whaled_lboot" ]; } && [ "$whaled_rm_pid" = ${pid} ] && printf "%s\\n" "$whaled_rm" | grep -qF ${quotePosixShell(`"${input.runtimeId}"`)} && whaled_alive ${pid} && whaled_ma=$(whaled_args ${pid}) && whaled_matches_args "$whaled_ma"; then`,
    `( umask 077; ${writeWhaledPidAtomicallyCommand(pid, '$whaled_pid')} ); fi;`,
    'else rm -f "$whaled_ldir/$whaled_ofile" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; fi;',
    'else rm -f "$whaled_ltmp" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; fi; fi'
  ].join(' ')
}
