// Win32-OpenSSH kills session jobs; require native breakaway without WMI/PowerShell, then record PID plus creation time.
import {
  WHALED_WINDOWS_BREAKAWAY_CONTRACT,
  parseWindowsBreakawayLaunchReport,
  WINDOWS_BREAKAWAY_ENV_FLAG,
  WINDOWS_BREAKAWAY_LAUNCH_FLAG,
  WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
  WINDOWS_BREAKAWAY_STDERR_FLAG,
  WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
  WINDOWS_BREAKAWAY_STDOUT_FLAG
} from '../../../shared/remote-runtime/whaled-lifecycle/windows-breakaway-launch'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  whaledWindowsNodeCommandLine,
  whaledWindowsSlotOpCommand,
  readWhaledWindowsEncodedAnswer
} from './whaled-remote-windows-node'
import {
  WHALED_WINDOWS_ENTRY_MARKER,
  WHALED_WINDOWS_RUNTIME_MARKER
} from '../host-state/whaled-windows-host-script'
import {
  WHALED_LOG_FILENAME,
  WHALED_READINESS_FILENAME,
  WHALED_WINDOWS_PROCESS_FILENAME
} from './whaled-remote-host-support'
import { whaledManagedLaunchEnv, type WhaledLaunchSpec } from './whaled-remote-launch'
import { WHALED_WINDOWS_LAUNCH_REFUSED_CODE } from '../../whaled/diagnostics/whaled-host-unavailable'

export class WhaledWindowsLaunchRefusedError extends Error {
  readonly code = WHALED_WINDOWS_LAUNCH_REFUSED_CODE
  constructor(reason: string) {
    super(
      `The Windows host refused to start whaled outside the SSH session (${reason}). whaled needs ` +
        'a job that allows breakaway and a slot with the process-tree launcher; it never falls ' +
        'back to WMI.'
    )
    this.name = 'WhaledWindowsLaunchRefusedError'
  }
}

/** The launcher reported that it could not start whaled. */
export class WhaledWindowsLaunchFailedError extends Error {
  constructor(detail: string) {
    super(`whaled's Windows launcher did not start the candidate: ${detail}.`)
    this.name = 'WhaledWindowsLaunchFailedError'
  }
}

/** Resolve pinned slot runtime and remove stale instance-stop intent before launch. */
export function windowsWhaledLaunchRuntimeCommand(
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return whaledWindowsSlotOpCommand(host, slotDir, 'slot-runtime', [slotDir, 'clear-stop-request'])
}

export function readWindowsWhaledSlotRuntime(output: string): string {
  const runtime = readWhaledWindowsEncodedAnswer(output, WHALED_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this whaled slot needs.')
  }
  return runtime
}

/** Older host scripts omit entry, implying the legacy single-file launcher. */
export function readWindowsWhaledSlotEntry(
  output: string,
  host: RemoteHostPlatform,
  slotDir: string
): string {
  return (
    readWhaledWindowsEncodedAnswer(output, WHALED_WINDOWS_ENTRY_MARKER) ??
    joinRemotePath(host, slotDir, 'whaled.js')
  )
}

export function windowsWhaledLaunchCommand(
  host: RemoteHostPlatform,
  spec: WhaledLaunchSpec,
  slotRuntime: string,
  slotEntry = joinRemotePath(host, spec.remoteInstallDir, 'whaled.js')
): string {
  const dir = spec.remoteInstallDir
  return whaledWindowsNodeCommandLine(slotRuntime, [
    ...(slotEntry ? [slotEntry] : []),
    WINDOWS_BREAKAWAY_LAUNCH_FLAG,
    // CREATE_ALWAYS removes stale readiness before the launcher returns.
    WINDOWS_BREAKAWAY_STDOUT_FLAG,
    joinRemotePath(host, dir, WHALED_READINESS_FILENAME),
    WINDOWS_BREAKAWAY_STDERR_FLAG,
    joinRemotePath(host, dir, WHALED_LOG_FILENAME),
    // Preserve previous stderr for crash diagnosis across restart.
    WINDOWS_BREAKAWAY_STDERR_KEEP_PREVIOUS_FLAG,
    WINDOWS_BREAKAWAY_PROCESS_FILE_FLAG,
    joinRemotePath(host, dir, WHALED_WINDOWS_PROCESS_FILENAME),
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `WHALE_VERSION=${spec.fullVersion}`,
    WINDOWS_BREAKAWAY_ENV_FLAG,
    `WHALE_USER_DATA=${spec.userDataDir}`,
    ...whaledManagedLaunchEnv(spec).flatMap(([name, value]) => [
      WINDOWS_BREAKAWAY_ENV_FLAG,
      `${name}=${value}`
    ]),
    WHALED_WINDOWS_BREAKAWAY_CONTRACT.argsFlag,
    '--json',
    '--bind',
    spec.bindHost,
    '--port',
    String(spec.port)
  ])
}

export function hasWindowsWhaledLaunchReport(output: string): boolean {
  return parseWindowsBreakawayLaunchReport(WHALED_WINDOWS_BREAKAWAY_CONTRACT, output) !== null
}

/** Return launched PID or surface native-breakaway refusal/failure. */
export function readWindowsWhaledLaunchReport(output: string): number {
  const report = parseWindowsBreakawayLaunchReport(WHALED_WINDOWS_BREAKAWAY_CONTRACT, output)
  if (report?.method === 'breakaway') {
    return report.pid
  }
  if (report?.method === 'unavailable') {
    throw new WhaledWindowsLaunchRefusedError(
      report.step ? `${report.reason} at ${report.step}` : report.reason
    )
  }
  if (report?.method === 'failed') {
    throw new WhaledWindowsLaunchFailedError(
      `${report.reason}${report.step ? ` at ${report.step}` : ''} (code ${String(report.code ?? 0)})`
    )
  }
  throw new Error("whaled's Windows launcher did not start the candidate: no launch report.")
}
