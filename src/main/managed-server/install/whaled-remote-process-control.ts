// SIGKILL skips durable shutdown and instance-lock release; preserve owners that outlast the stop wait.
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import {
  WHALED_READINESS_FILENAME,
  WHALED_READINESS_MAX_BYTES,
  WHALED_PID_FILENAME,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './whaled-remote-host-support'
import { posixSlotServerArgsMatchShellFunction } from './whaled-remote-pid-marker'
import {
  WHALED_STOP_REQUEST_FILENAME,
  WHALED_STOP_REQUESTS_CAPABILITY
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { selectWhaledSlotRuntimeCommand } from './whaled-remote-runtime'
import { whaledWindowsSlotOpCommand } from './whaled-remote-windows-node'

/** Corroborate the readiness PID before stopping; justLaunched also covers pre-readiness exits. */
export function stopWhaledCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string,
  options: { waitSeconds: number } & (
    | { justLaunched: true; expectedPid?: number; nodePath?: string }
    | { justLaunched?: false; nodePath: string }
  )
): string {
  if (isWindowsRemoteHost(host)) {
    // Windows termination skips durable shutdown; use the stop-request file.
    return whaledWindowsSlotOpCommand(host, remoteInstallDir, 'stop', [
      remoteInstallDir,
      String(options.waitSeconds),
      options.justLaunched === true ? '1' : '0'
    ])
  }
  const pidFile = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_PID_FILENAME))
  const readiness = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_READINESS_FILENAME)
  )
  const requestFile = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_STOP_REQUEST_FILENAME)
  )
  const readRuntimePid = [
    `const fs = require('node:fs');`,
    `const cap = ${String(WHALED_READINESS_MAX_BYTES)};`,
    `let fd;`,
    `try {`,
    `  fd = fs.openSync(process.argv[1], 'r');`,
    `  const buf = Buffer.alloc(cap);`,
    `  let n = 0;`,
    `  while (n < cap) { const c = fs.readSync(fd, buf, n, cap - n, null); if (c <= 0) break; n += c; }`,
    `  let r = null;`,
    `  for (const line of buf.subarray(0, n).toString('utf8').split('\\n')) {`,
    `    const t = line.trim();`,
    `    if (!t.startsWith('{')) continue;`,
    `    try { const p = JSON.parse(t); if (p && typeof p === 'object' && p.type === 'whale_server_ready') { r = p; break; } } catch {}`,
    `  }`,
    `  const pid = r?.health?.pid ?? null;`,
    `  if (!Number.isSafeInteger(pid) || pid <= 1) process.exit(1);`,
    `  const mode = r.health?.stopRequests === ${WHALED_STOP_REQUESTS_CAPABILITY} ? 'request' : 'signal';`,
    `  process.stdout.write(String(pid) + ':' + mode);`,
    `} finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }`
  ].join(' ')
  // Legacy AOT binaries parse readiness whole; pipe each candidate line via /dev/stdin without BUN_BE_BUN.
  const aotReadinessFallback = [
    `head -c ${String(WHALED_READINESS_MAX_BYTES)} ${readiness} 2>/dev/null | {`,
    'while IFS= read -r whaled_rl || [ -n "$whaled_rl" ]; do',
    // Leading "(" keeps bash 3.2 (macOS /bin/sh) from closing $( at the case pattern's ")".
    `case "$whaled_rl" in (*'{'*'"type":"whale_server_ready"'* | *'{'*'"type": "whale_server_ready"'*)`,
    'printf "%s\\n" "$whaled_rl" | "$whaled_runtime" --whale-internal-child read-readiness-pid /dev/stdin 2>/dev/null && exit 0;;',
    'esac; done; exit 1; }'
  ].join(' ')
  const slotIdentitySetup = [
    posixProcessArgsShellFunction(),
    `whaled_runtime=$( { ${selectWhaledSlotRuntimeCommand(host, remoteInstallDir, options.nodePath ?? '')}; } >/dev/null 2>&1 && printf "%s" "$whaled_runtime" ) || whaled_runtime=;`,
    `whaled_launcher=${quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_LAUNCHER_FILENAME))};`,
    `whaled_server=${quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_SERVER_ENTRY_FILENAME))};`,
    `whaled_standalone=${quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_STANDALONE_POSIX_EXECUTABLE))};`,
    `whaled_legacy_rt=${quotePosixShell(options.nodePath ?? '')};`,
    posixSlotServerArgsMatchShellFunction()
  ].join(' ')
  const waitSeconds = Math.max(0, Math.floor(options.waitSeconds))
  // Wait long enough for whaled's 1s stop-request poll, then fall back to graceful SIGTERM (skipped when waitSeconds <= 1).
  const requestFallbackAt = Math.min(3, Math.max(1, Math.floor(waitSeconds / 2)))
  return [
    posixProcessAliveShellFunction({ refuseUnverifiable: true }),
    `pid=$(cat ${pidFile} 2>/dev/null);`,
    'whaled_has_pid=1;',
    ...(options.justLaunched && options.expectedPid !== undefined
      ? [
          `if [ -z "$pid" ]; then whaled_has_pid=0; elif [ "$pid" != ${String(options.expectedPid)} ]; then echo UNKNOWN; exit 0; fi;`,
          `pid=${String(options.expectedPid)};`,
          'whaled_alive "$pid" || { [ "$whaled_has_pid" = 1 ] && echo ALREADY_EXITED || echo NO_PID; exit 0; };',
          slotIdentitySetup,
          'whaled_ma=$(whaled_args "$pid") && whaled_matches_args "$whaled_ma" || { echo UNKNOWN; exit 0; };'
        ]
      : ['case "$pid" in "" | *[!0-9]* ) echo NO_PID; exit 0;; esac;']),
    'stop_mode=signal;',
    // Older launchers recorded a waiting shell, whose exit does not prove runtime exit.
    ...(options.justLaunched
      ? []
      : [
          slotIdentitySetup,
          `runtime_answer=$(cd ${quotePosixShell(remoteInstallDir)} >/dev/null 2>&1 || exit 1; unset BUN_OPTIONS BUN_BE_BUN; ` +
            '[ -n "$whaled_runtime" ] || exit 1; ' +
            `if [ -f "$(dirname "$whaled_runtime")/.aot" ] && [ "$(cat "$(dirname "$whaled_runtime")/.aot" 2>/dev/null)" = "1" ]; then ` +
            `"$whaled_runtime" --whale-internal-child read-readiness-pid ${readiness} 2>/dev/null || { ${aotReadinessFallback}; } || { [ -n "$whaled_legacy_rt" ] && [ -x "$whaled_legacy_rt" ] && "$whaled_legacy_rt" -e ${quotePosixShell(readRuntimePid)} ${readiness} 2>/dev/null; }; ` +
            `else BUN_BE_BUN=1 "$whaled_runtime" -e ${quotePosixShell(readRuntimePid)} ${readiness} 2>/dev/null; fi) || { echo UNKNOWN; exit 0; };`,
          '[ "$pid" = "${runtime_answer%%:*}" ] || { echo UNKNOWN; exit 0; };',
          'stop_mode=${runtime_answer#*:};'
        ]),
    'whaled_alive "$pid" || { echo ALREADY_EXITED; exit 0; };',
    'whaled_used_request=0;',
    'if [ "$stop_mode" = request ]; then',
    `if ( umask 077; : > ${requestFile} ) 2>/dev/null; then whaled_used_request=1;`,
    // Only fall back to SIGTERM after proving the live PID still belongs to this slot.
    'else whaled_ma=$(whaled_args "$pid") && whaled_matches_args "$whaled_ma" || { whaled_alive "$pid" || { echo ALREADY_EXITED; exit 0; }; echo UNKNOWN; exit 0; }; kill -TERM "$pid" 2>/dev/null || { echo SIGNAL_FAILED; exit 0; }; fi;',
    'else kill -TERM "$pid" 2>/dev/null || { echo SIGNAL_FAILED; exit 0; }; fi;',
    // Past here the stop may be under way, so a lost or unknown answer must keep the fence.
    'echo SIGNALED;',
    `i=0; while [ "$i" -lt ${String(waitSeconds)} ]; do`,
    `whaled_alive "$pid" || { [ "$whaled_used_request" = 1 ] && rm -f ${requestFile} 2>/dev/null || :; [ "$whaled_has_pid" = 1 ] && echo STOPPED || echo NO_PID; exit 0; };`,
    `if [ "$whaled_used_request" = 1 ] && [ "$i" -eq ${String(requestFallbackAt)} ] && [ -e ${requestFile} ]; then if whaled_ma=$(whaled_args "$pid") && whaled_matches_args "$whaled_ma"; then rm -f ${requestFile} 2>/dev/null || :; whaled_used_request=0; kill -TERM "$pid" 2>/dev/null || :; else whaled_alive "$pid" || { rm -f ${requestFile} 2>/dev/null || :; [ "$whaled_has_pid" = 1 ] && echo STOPPED || echo NO_PID; exit 0; }; fi; fi;`,
    'sleep 1; i=$((i + 1)); done;',
    `whaled_alive "$pid" || { [ "$whaled_used_request" = 1 ] && rm -f ${requestFile} 2>/dev/null || :; [ "$whaled_has_pid" = 1 ] && echo STOPPED || echo NO_PID; exit 0; };`,
    'echo STILL_RUNNING'
  ].join(' ')
}

export type WhaledStopOutcome =
  | 'stopped'
  | 'already-exited'
  | 'no-pid'
  | 'still-running'
  | 'signal-failed'
  /** Windows build lacks graceful stop support. */
  | 'unsupported'
  /** Proven unknown before sending a stop. */
  | 'unknown'
  /** A stop may have been sent; the host may still be changing. */
  | 'unconfirmed'

export function parseWhaledStopOutcome(output: string): WhaledStopOutcome {
  const lines = output
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim())
  const last = lines.at(-1) ?? ''
  if (last === 'UNKNOWN' && !lines.includes('SIGNALED')) {
    return 'unknown'
  }
  switch (last) {
    case 'STOPPED':
      return 'stopped'
    case 'ALREADY_EXITED':
      return 'already-exited'
    case 'NO_PID':
      return 'no-pid'
    case 'STILL_RUNNING':
      return 'still-running'
    case 'SIGNAL_FAILED':
      return 'signal-failed'
    case 'UNSUPPORTED':
      return 'unsupported'
    default:
      return 'unconfirmed'
  }
}

export function whaledStopFreedTheHost(outcome: WhaledStopOutcome): boolean {
  return outcome === 'stopped' || outcome === 'already-exited'
}
