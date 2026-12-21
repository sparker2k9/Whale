/**
 * WSL reads an active slot's liveness, readiness and pid in one guest command; SSH keeps
 * `probeActiveWhaledReadiness`'s separate reads. The answers are judged exactly as those are.
 */
import type { WhaledHostTarget } from '../../managed-server/install/whaled-host-transport'
import type { WhaledRemoteContext } from '../../managed-server/install/whaled-remote-context'
import { whaledLivenessProbeCommand } from '../../managed-server/install/whaled-remote-launch'
import { readWhaledReadinessNowCommand } from '../../managed-server/install/whaled-remote-readiness-wait'
import { execWhaledRemote } from '../../managed-server/install/whaled-remote-runtime-control'
import { WHALED_PID_FILENAME } from '../../managed-server/install/whaled-remote-host-support'
import { managedWhaledInstallDir } from '../../managed-server/lifecycle/whaled-managed-runtime-context'
import {
  activeWhaledReadinessFromOutput,
  assertActiveWhaledLive,
  WhaledActiveReadinessError
} from '../../managed-server/activation/whaled-active-readiness'
import { computeLocalWhaledBuildHash } from '../../managed-server/install/whaled-local-build-hash'
import type { ServeReadiness } from '../../server/serve-readiness'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { WHALED_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-server-launch-env'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

const SECTION_END = '__WHALE_WSL_ACTIVE_PROBE_END__'
const WSL_HOST_LAUNCH = '__WHALE_WSL_HOST_LAUNCH__'
const OTHER_LAUNCH = '__WHALE_OTHER_LAUNCH__'

/**
 * How the serving whaled was started: by a WSL host (it carries the marker), some other way
 * (usually an SSH host pointed at the distro, #43632), or unknown when its environment is unreadable.
 */
export type WslWhaledLaunchMode = 'wsl-host' | 'other' | 'unknown'

type WslContext = WhaledRemoteContext<WhaledHostTarget>

function pidFile(context: WslContext, fullVersion: string): string {
  return quotePosixShell(
    joinRemotePath(context.host, managedWhaledInstallDir(context, fullVersion), WHALED_PID_FILENAME)
  )
}

function pidCommand(context: WslContext, fullVersion: string): string {
  return `cat ${pidFile(context, fullVersion)} 2>/dev/null || true`
}

/**
 * The readiness file says nothing of the launch, so read the process's own environment. An
 * unreadable or empty one (another user's process, a kernel thread) prints nothing: unknown.
 */
function launchModeCommand(context: WslContext, fullVersion: string): string {
  return (
    `whaled_lp=$(cat ${pidFile(context, fullVersion)} 2>/dev/null); case "$whaled_lp" in "" | *[!0-9]*) ;; ` +
    `*) whaled_le=$(tr '\\0' '\\n' 2>/dev/null < "/proc/$whaled_lp/environ"); ` +
    `if [ -n "$whaled_le" ]; then if printf '%s\\n' "$whaled_le" | ` +
    `grep -qx ${quotePosixShell(`${WHALED_WSL_HOST_ENV}=1`)}; then echo ${WSL_HOST_LAUNCH}; ` +
    `else echo ${OTHER_LAUNCH}; fi; fi;; esac`
  )
}

function parseLaunchMode(output: string): WslWhaledLaunchMode {
  // A pid file without its newline runs the pid and the answer together.
  return output.includes(WSL_HOST_LAUNCH)
    ? 'wsl-host'
    : output.includes(OTHER_LAUNCH)
      ? 'other'
      : 'unknown'
}

function parsePid(output: string): number | null {
  const pid = Number.parseInt(output, 10)
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null
}

export async function readWslWhaledPid(
  context: WslContext,
  fullVersion: string,
  signal?: AbortSignal
): Promise<number | null> {
  return parsePid(
    await execCommand(context.connection, pidCommand(context, fullVersion), { signal })
  )
}

/** Each section ends with a marker on its own line; the newline before it is the probe's own. */
export function wslWhaledActiveProbeCommand(context: WslContext, fullVersion: string): string {
  const installDir = managedWhaledInstallDir(context, fullVersion)
  const end = `printf '\\n%s\\n' ${SECTION_END}`
  return [
    whaledLivenessProbeCommand(context.host, installDir),
    end,
    readWhaledReadinessNowCommand(context.host, installDir),
    end,
    pidCommand(context, fullVersion),
    // Same section as the pid: parsePid reads only its first number.
    launchModeCommand(context, fullVersion)
  ].join('\n')
}

export async function probeWslActiveWhaled(
  context: WslContext,
  localWhaledDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<{ readiness: ServeReadiness; pid: number | null; launch: WslWhaledLaunchMode }> {
  const output = await execWhaledRemote(
    { conn: context.connection, host: context.host, signal },
    wslWhaledActiveProbeCommand(context, fullVersion)
  )
  const sections = output.split(`\n${SECTION_END}\n`)
  if (sections.length !== 3) {
    throw new WhaledActiveReadinessError(
      'unverifiable',
      `whaled ${fullVersion} process state is unverifiable.`
    )
  }
  const [liveness = '', readiness = '', pid = ''] = sections
  const expectation = { buildHash: computeLocalWhaledBuildHash(localWhaledDir), fullVersion }
  assertActiveWhaledLive(liveness, expectation)
  return {
    readiness: activeWhaledReadinessFromOutput(context.host, readiness, expectation),
    pid: parsePid(pid),
    launch: parseLaunchMode(pid)
  }
}
