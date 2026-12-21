import { randomUUID } from 'node:crypto'
import { WHALED_NODE_RUNTIME_IDENTITY } from '../../../shared/remote-runtime/whaled-distribution/whaled-node-runtime-identity'
import { WHALED_NODE_RUNTIME_MARKER_FILENAME } from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import {
  WHALED_PROFILE_PREFLIGHT_FLAG,
  WHALED_PROFILE_PREFLIGHT_TIMEOUT_MS,
  WHALED_RECORD_STARTUP_QUALIFICATION_ENV,
  parseWhaledProfilePreflight,
  type WhaledPreflightRuntimeIdentity,
  type WhaledProfilePreflightResponse
} from '../../../shared/remote-runtime/whaled-distribution/whaled-profile-preflight'
import { assertPosixWhaledHost } from './whaled-remote-host-support'
import {
  whaledWindowsNodeCommandLine,
  whaledWindowsSlotOpCommand,
  readWhaledWindowsEncodedAnswer
} from './whaled-remote-windows-node'
import { readWindowsWhaledSlotEntry } from './whaled-remote-launch-windows'
import { WHALED_WINDOWS_RUNTIME_MARKER } from '../host-state/whaled-windows-host-script'
import { whaledNodeSlotRuntimeCommand, selectWhaledSlotEntryCommand } from './whaled-remote-runtime'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { SYSTEM_SSH_TRANSPORT_EXIT_CODE } from '../../ssh/system-transport/system-ssh-operation-lifecycle'
import { errorMessage } from '../../../shared/errors/error-message'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import type { WhaledHostTransport } from './whaled-host-transport'

/** The preflight timed out or lost its channel before the host answered, so it proves nothing about the host. */
export class WhaledPreflightUnansweredError extends Error {
  constructor(cause: unknown) {
    super(errorMessage(cause), { cause })
    this.name = 'WhaledPreflightUnansweredError'
  }
}

export function whaledProfilePreflightCommand(
  host: RemoteHostPlatform,
  directory: string,
  nonce: string,
  probeDaemonsUnder?: string,
  recordStartupQualification = false
): string {
  assertPosixWhaledHost(host)
  const standalone = quotePosixShell(
    joinRemotePath(host, directory, WHALED_STANDALONE_POSIX_EXECUTABLE)
  )
  // New candidates use either a standalone binary or pinned Node; host Node fallback could mask an incomplete slot.
  const marker = quotePosixShell(
    joinRemotePath(host, directory, WHALED_NODE_RUNTIME_MARKER_FILENAME)
  )
  const launch = [
    'WHALE_BACKGROUND_LAUNCH=1',
    ...(recordStartupQualification ? [`${WHALED_RECORD_STARTUP_QUALIFICATION_ENV}=1`] : []),
    '"$whaled_runtime"',
    '${whaled_entry:+"$whaled_entry"}',
    WHALED_PROFILE_PREFLIGHT_FLAG,
    quotePosixShell(nonce),
    ...(probeDaemonsUnder === undefined ? [] : [quotePosixShell(probeDaemonsUnder)])
  ].join(' ')
  return (
    `if [ -x ${standalone} ]; then whaled_runtime=${standalone}; whaled_entry=; ` +
    `elif [ -e ${marker} ]; then ${whaledNodeSlotRuntimeCommand(host, directory)}${selectWhaledSlotEntryCommand(host, directory)}; ` +
    `else exit 78; fi; unset BUN_BE_BUN BUN_OPTIONS; ${launch}`
  )
}

/** Qualify the candidate; given the served data root, it also names the daemon generations alive there. */
export async function preflightInstalledWhaled(options: {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  remoteInstallDir: string
  probeDaemonsUnder?: string
  /** POSIX only: the candidate records its startup qualification once its full check passes. */
  recordStartupQualification?: boolean
  fullVersion: string
  /** Override for cross-version updates whose bundled Node differs from the running build's pin. */
  expectedRuntimeIdentity?: WhaledPreflightRuntimeIdentity
  signal?: AbortSignal
}): Promise<WhaledProfilePreflightResponse> {
  const nonce = randomUUID()
  const command = isWindowsRemoteHost(options.host)
    ? await windowsWhaledProfilePreflightCommand(options, nonce)
    : whaledProfilePreflightCommand(
        options.host,
        options.remoteInstallDir,
        nonce,
        options.probeDaemonsUnder,
        options.recordStartupQualification
      )
  const output = await execPreflightCommand(options.conn, command, {
    signal: options.signal,
    timeoutMs: WHALED_PROFILE_PREFLIGHT_TIMEOUT_MS,
    wrapCommand: !isWindowsRemoteHost(options.host)
  })
  return parseWhaledProfilePreflight(
    output,
    nonce,
    options.expectedRuntimeIdentity ?? [
      WHALED_NODE_RUNTIME_IDENTITY,
      { runtime: 'bun', runtimeVersion: '*' }
    ],
    options.fullVersion
  )
}

async function execPreflightCommand(
  conn: WhaledHostTransport,
  command: string,
  options: NonNullable<Parameters<typeof execCommand>[2]>
): Promise<string> {
  const systemSsh = conn.usesSystemSshTransport?.() === true
  try {
    return await execCommand(conn, command, options)
  } catch (error) {
    // Only the remote command's own exit is the host's answer; OpenSSH exits 255 for itself.
    const hostExited =
      isSshCommandExitError(error) &&
      !(systemSsh && error.exitCode === SYSTEM_SSH_TRANSPORT_EXIT_CODE)
    if (hostExited || options.signal?.aborted) {
      throw error
    }
    throw new WhaledPreflightUnansweredError(error)
  }
}

// Windows uses plain argv; whaled opens no window and needs no background-launch environment.
async function windowsWhaledProfilePreflightCommand(
  options: {
    conn: WhaledHostTransport
    host: RemoteHostPlatform
    remoteInstallDir: string
    probeDaemonsUnder?: string
    signal?: AbortSignal
  },
  nonce: string
): Promise<string> {
  const { host, remoteInstallDir } = options
  const slotAnswer = await execPreflightCommand(
    options.conn,
    whaledWindowsSlotOpCommand(host, remoteInstallDir, 'slot-runtime', [remoteInstallDir]),
    { signal: options.signal, wrapCommand: false }
  )
  const runtime = readWhaledWindowsEncodedAnswer(slotAnswer, WHALED_WINDOWS_RUNTIME_MARKER)
  if (!runtime) {
    throw new Error('The Windows host did not name the runtime this whaled slot needs.')
  }
  const slotEntry = readWindowsWhaledSlotEntry(slotAnswer, host, remoteInstallDir)
  return whaledWindowsNodeCommandLine(runtime, [
    ...(slotEntry ? [slotEntry] : []),
    WHALED_PROFILE_PREFLIGHT_FLAG,
    nonce,
    ...(options.probeDaemonsUnder === undefined ? [] : [options.probeDaemonsUnder])
  ])
}
