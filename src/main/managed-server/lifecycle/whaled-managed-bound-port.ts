// Preferred ports may belong to other runtimes; tunnel to the active slot's published bound port.
import {
  getRuntimeSshAccess,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { PRIMARY_RUNTIME_METADATA_FILE } from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { WHALED_LOCK_FILE_NAME } from '../../whaled/instance-lock/whaled-instance-lock'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import type { ServeReadiness } from '../../server/serve-readiness'
import { managedWhaledInstallDir } from './whaled-managed-runtime-context'
import {
  resolveWhaledRemoteContext,
  type WhaledRemoteContext
} from '../install/whaled-remote-context'
import {
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from '../install/whaled-remote-host-support'
import { posixSlotServerArgsMatchShellFunction } from '../install/whaled-remote-pid-marker'
import { selectWhaledSlotRuntimeCommand } from '../install/whaled-remote-runtime'
import {
  parseWhaledReadinessWaitOutput,
  readWhaledReadinessNowCommand
} from '../install/whaled-remote-readiness-wait'
import {
  execWhaledRemote,
  type WhaledRemoteExecTarget
} from '../install/whaled-remote-runtime-control'
import { refreshManagedWhaledSshAuthSock } from '../install/whaled-ssh-auth-sock'
import {
  WHALED_RUNTIME_METADATA_MAX_BYTES,
  parseEndpointPort,
  parseWhaledRuntimeMetadataEndpoint,
  posixMetadataIncarnationCheckShell
} from '../install/whaled-runtime-metadata-parse'
import type { WhaledHostTarget, WhaledHostTransport } from '../install/whaled-host-transport'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'

export { parseEndpointPort, parseWhaledRuntimeMetadataEndpoint }

export type WhaledTunnelPortInput = {
  environment: KnownRuntimeEnvironment
  target: SshTarget
  connection: WhaledHostTransport
}

export function whaledBoundPort(readiness: Pick<ServeReadiness, 'boundEndpoint'>): number | null {
  return parseEndpointPort(readiness.boundEndpoint)
}

async function readLiveRuntimeMetadataPort(
  context: WhaledRemoteContext,
  remoteInstallDir: string
): Promise<number | null> {
  if (isWindowsRemoteHost(context.host)) {
    return null
  }
  const metadataPath = quotePosixShell(
    joinRemotePath(context.host, context.userDataDir, PRIMARY_RUNTIME_METADATA_FILE)
  )
  const launcher = quotePosixShell(
    joinRemotePath(context.host, remoteInstallDir, WHALED_LAUNCHER_FILENAME)
  )
  const server = quotePosixShell(
    joinRemotePath(context.host, remoteInstallDir, WHALED_SERVER_ENTRY_FILENAME)
  )
  const standalone = quotePosixShell(
    joinRemotePath(context.host, remoteInstallDir, WHALED_STANDALONE_POSIX_EXECUTABLE)
  )
  const lockPath = quotePosixShell(
    joinRemotePath(context.host, context.userDataDir, WHALED_LOCK_FILE_NAME)
  )
  const statStampExpr =
    context.host.os === 'darwin'
      ? `stat -f "%m:%i" ${metadataPath} 2>/dev/null`
      : `stat -c "%Y:%i" ${metadataPath} 2>/dev/null`
  const incarnationCheck = posixMetadataIncarnationCheckShell(
    context.host,
    '"$whaled_mpid"',
    lockPath
  )
  // Read, validate incarnation, and emit the exact same metadata snapshot in one command so a concurrent rewrite cannot split port and PID checks.
  const probe = [
    `[ -r ${metadataPath} ] || exit 0;`,
    `whaled_st1=$(${statStampExpr}); [ -n "$whaled_st1" ] || exit 0;`,
    `whaled_raw=$(head -c ${WHALED_RUNTIME_METADATA_MAX_BYTES + 1} ${metadataPath} 2>/dev/null) || exit 0;`,
    `whaled_st2=$(${statStampExpr}); [ "$whaled_st1" = "$whaled_st2" ] || exit 0;`,
    'whaled_mm=${whaled_st1%%:*};',
    'whaled_mpid=$(printf "%s\\n" "$whaled_raw" | sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' | head -n 1);',
    'case "$whaled_mpid" in "" | 0* | *[!0-9]* | ??????????*) exit 0 ;; esac;',
    posixProcessAliveShellFunction(),
    posixProcessArgsShellFunction(),
    `whaled_runtime=$( { ${selectWhaledSlotRuntimeCommand(context.host, remoteInstallDir, '')}; } >/dev/null 2>&1 && printf "%s" "$whaled_runtime" ) || whaled_runtime=;`,
    `whaled_launcher=${launcher}; whaled_server=${server}; whaled_standalone=${standalone};`,
    posixSlotServerArgsMatchShellFunction(),
    'whaled_alive "$whaled_mpid" || exit 0;',
    'whaled_ma=$(whaled_args "$whaled_mpid") && whaled_matches_args "$whaled_ma" || exit 0;',
    incarnationCheck,
    'printf "%s\\n%s\\n" "$whaled_mpid" "$whaled_raw"'
  ].join(' ')
  const output = await execWhaledRemote({ conn: context.connection, host: context.host }, probe)
  const newline = output.indexOf('\n')
  if (newline === -1) {
    return null
  }
  const validatedPid = Number(output.slice(0, newline).trim())
  const candidate = parseWhaledRuntimeMetadataEndpoint(output.slice(newline + 1))
  return candidate && candidate.pid === validatedPid ? candidate.port : null
}

async function readManagedWhaledSlotReadiness(
  target: WhaledRemoteExecTarget & { remoteInstallDir: string }
): Promise<ServeReadiness | null> {
  const parsed = parseWhaledReadinessWaitOutput(
    target.host,
    await execWhaledRemote(
      target,
      readWhaledReadinessNowCommand(target.host, target.remoteInstallDir)
    )
  )
  return parsed.state === 'ready' ? parsed.readiness : null
}

export async function readActiveManagedWhaledReadiness(input: {
  target: WhaledHostTarget
  connection: WhaledHostTransport
}): Promise<ServeReadiness | null> {
  const context = await resolveWhaledRemoteContext(input.target, input.connection)
  const active = context.activationRecord.active
  if (!active) {
    return null
  }
  return readManagedWhaledSlotReadiness({
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    remoteInstallDir: managedWhaledInstallDir(context, active)
  })
}

async function readActiveSlotBoundPort(
  input: WhaledTunnelPortInput,
  options?: { refreshSshAuthSock?: boolean }
): Promise<number | null> {
  if (!input.environment.whaledDeployment) {
    return null
  }
  const context = await resolveWhaledRemoteContext(input.target, input.connection)
  if (options?.refreshSshAuthSock) {
    await refreshManagedWhaledSshAuthSock(context)
  }
  const active = context.activationRecord.active
  if (!active) {
    return null
  }
  const remoteInstallDir = managedWhaledInstallDir(context, active)
  // Prefer the active slot's live runtime metadata so a restarted server or stale readiness never pins an obsolete port.
  try {
    const livePort = await readLiveRuntimeMetadataPort(context, remoteInstallDir)
    if (livePort !== null) {
      return livePort
    }
  } catch {
    // Fall back to the slot readiness file when live metadata probing fails.
  }
  const readiness = await readManagedWhaledSlotReadiness({
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    remoteInstallDir
  })
  return readiness ? whaledBoundPort(readiness) : null
}

export async function resolveManagedWhaledTunnelPort(
  input: WhaledTunnelPortInput
): Promise<number> {
  const access = getRuntimeSshAccess(input.environment)
  if (!access) {
    throw new Error('Managed whaled environment is missing its SSH tunnel dependency.')
  }
  try {
    return (await readActiveSlotBoundPort(input, { refreshSshAuthSock: true })) ?? access.remotePort
  } catch (error) {
    // Post-forward identity validation still detects a wrong server when falling back.
    console.warn(
      '[ssh] Could not read the managed Whale server port; trying the preferred one:',
      error
    )
    return access.remotePort
  }
}

/** Missing or unreadable published ports never justify moving an existing tunnel. */
export async function readManagedWhaledPublishedPort(
  input: WhaledTunnelPortInput
): Promise<number | null> {
  try {
    return await readActiveSlotBoundPort(input)
  } catch {
    return null
  }
}

/** The server key the active slot offers to new pairings; null when unpublished or unreadable. */
export async function readManagedWhaledPublishedKey(
  input: WhaledTunnelPortInput
): Promise<string | null> {
  if (!input.environment.whaledDeployment) {
    return null
  }
  try {
    const readiness = await readActiveManagedWhaledReadiness(input)
    return readiness?.pairing.available
      ? (parsePairingCode(readiness.pairing.url)?.publicKeyB64 ?? null)
      : null
  } catch {
    return null
  }
}
