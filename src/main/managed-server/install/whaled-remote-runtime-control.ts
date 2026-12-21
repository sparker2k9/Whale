import { WHALED_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/whaled-distribution/whaled-profile-preflight'
import {
  WHALED_LAUNCH_REUSED_MARKER,
  WHALED_LAUNCH_SPAWNED_MARKER
} from './whaled-remote-pid-marker'
import {
  parseLaunchMarkerPid,
  parseReusedIncumbentPid,
  posixRepairVerifiedSlotPidCommand
} from './whaled-runtime-metadata-parse'
import {
  whaledLaunchCommand,
  parseWhaledReadinessOutput,
  type WhaledLaunchSpec,
  type WhaledReadinessParse
} from './whaled-remote-launch'
import {
  hasWindowsWhaledLaunchReport,
  readWindowsWhaledLaunchReport,
  readWindowsWhaledSlotRuntime,
  readWindowsWhaledSlotEntry,
  windowsWhaledLaunchCommand,
  windowsWhaledLaunchRuntimeCommand
} from './whaled-remote-launch-windows'
import {
  WHALED_READINESS_WAIT_MAX_SECONDS,
  whaledLaunchExitedDuringWait,
  whaledReadinessWaitCommand,
  parseWhaledReadinessWaitOutput
} from './whaled-remote-readiness-wait'
import type { WhaledHostTransport } from './whaled-host-transport'
import { whaledLaunchBlockTracker } from '../activation/whaled-launch-blocked'
import { readinessMatchesReusedIncumbent } from './whaled-reused-incumbent-readiness'
import { isRemoteTransportRefusal } from './remote-install-transport'
import { prepareWhaledLaunchSshAuth } from './whaled-ssh-auth-sock'
import { errorMessage } from '../../../shared/errors/error-message'
import {
  execCommand,
  isSshCommandExitError,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import {
  currentWhaledFence,
  isWhaledFenceLost,
  WhaledFenceLostError,
  posixWhaledFenceGuard
} from '../activation/whaled-activation-fence-scope'
import { whaledWindowsHomeOpCommand } from './whaled-remote-windows-node'
import { WHALED_WINDOWS_FENCE_ARG } from '../host-state/whaled-windows-host-fence-ops'
import {
  isWindowsRemoteHost,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

// Pause even after early host answers to avoid a tight retry loop.
const READINESS_RETRY_PAUSE_MS = 1_000

export type WhaledRemoteExecTarget = {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  /** Locates the runtime store for host-record scripts; required on Windows, unused elsewhere. */
  remoteHome?: string
}

/** A held activation fence must still name this run before any host step. */
export async function execWhaledRemote(
  target: WhaledRemoteExecTarget,
  command: string,
  signal = target.signal,
  beforeDispatch?: () => void
): Promise<string> {
  const fence = currentWhaledFence()
  const run = (line: string): Promise<string> =>
    execCommand(target.conn, line, {
      wrapCommand: target.host.commandDialect !== 'powershell',
      signal
    })
  try {
    if (!fence) {
      beforeDispatch?.()
      return await run(command)
    }
    if (!isWindowsRemoteHost(target.host)) {
      beforeDispatch?.()
      return await run(`${posixWhaledFenceGuard(fence)} ${command}`)
    }
    // Host ops check ownership internally; other commands need a preceding check.
    if (!command.includes(WHALED_WINDOWS_FENCE_ARG) && target.remoteHome) {
      await run(whaledWindowsHomeOpCommand(target.host, target.remoteHome, 'fence-check', []))
    }
    beforeDispatch?.()
    return await run(command)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    throw isWhaledFenceLost(error) ? new WhaledFenceLostError() : error
  }
}

/** Only confirmed failures use fallback; unconfirmed failures and lost fences propagate. */
export function execWhaledRemoteOr(
  target: WhaledRemoteExecTarget,
  command: string,
  fallback = ''
): Promise<string> {
  return execWhaledRemote(target, command).catch((error: unknown) => {
    if (isUnconfirmedSshCommandTermination(error) || error instanceof WhaledFenceLostError) {
      throw error
    }
    return fallback
  })
}

/** Recovery paths must finish even when the request that started them was cancelled. */
export function withoutAbortSignal<T extends { signal?: AbortSignal }>(
  options: T
): Omit<T, 'signal'> {
  const { signal: _signal, ...rest } = options
  return rest
}

/**
 * A readiness read that failed this way will fail the same way on every retry, so the wait ends.
 * A refused transport (a WSL no-boot connect whose distro stopped) starts nothing more; retrying
 * it until the startup deadline only holds up the user connect queued behind it.
 */
function endsReadinessWait(error: unknown): boolean {
  return (
    isRemoteTransportRefusal(error) ||
    isUnconfirmedSshCommandTermination(error) ||
    error instanceof WhaledFenceLostError
  )
}

export type WhaledLaunchOwnership = 'launched' | 'reused' | 'blocked'
export type WhaledLaunchReadinessResult = WhaledReadinessParse & { reusedIncumbent?: boolean }

export async function launchWhaledAndAwaitReadiness(
  target: WhaledRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
    onLaunchOwnership?: (ownership: WhaledLaunchOwnership, spawnedPid?: number | null) => void
  },
  spec: WhaledLaunchSpec
): Promise<WhaledLaunchReadinessResult> {
  let reusedIncumbent = false
  let reusedPid: number | null = null
  const launchBlocks = whaledLaunchBlockTracker(target.conn, spec.activationRoot, target.host.os)
  if (isWindowsRemoteHost(target.host)) {
    const slotAnswer = await execWhaledRemote(
      target,
      windowsWhaledLaunchRuntimeCommand(target.host, spec.remoteInstallDir)
    )
    const slotRuntime = readWindowsWhaledSlotRuntime(slotAnswer)
    const slotEntry = readWindowsWhaledSlotEntry(slotAnswer, target.host, spec.remoteInstallDir)
    target.onLaunchOwnership?.('launched')
    readWindowsWhaledLaunchReport(
      await windowsLaunchReportOutput(
        target,
        windowsWhaledLaunchCommand(target.host, spec, slotRuntime, slotEntry)
      )
    )
  } else {
    const launchDetach = target.conn.whaledLaunchDetach ?? 'nohup'
    const authSock = await prepareWhaledLaunchSshAuth(target, spec.userDataDir)
    const launchCommand = whaledLaunchCommand(
      target.host,
      spec,
      launchDetach,
      (await target.conn.whaledLaunchEnv?.({ fullVersion: spec.fullVersion })) ?? [],
      authSock.options
    )
    let launchOutput: string
    try {
      launchOutput = await execWhaledRemote(target, launchCommand)
    } catch (error) {
      if (
        isSshCommandExitError(error) &&
        error.stdout.split(/\r?\n/u).some((line) => line.trim() === WHALED_LAUNCH_SPAWNED_MARKER)
      ) {
        target.onLaunchOwnership?.(
          'launched',
          parseLaunchMarkerPid(error.stdout, WHALED_LAUNCH_SPAWNED_MARKER)
        )
      } else {
        await authSock.handleLaunchError(error, target)
      }
      throw launchBlocks.refusal(error)
    }
    const outputLines = launchOutput.split(/\r?\n/u).map((line) => line.trim())
    if (outputLines.includes(WHALED_LAUNCH_REUSED_MARKER)) {
      reusedIncumbent = true
      reusedPid = parseReusedIncumbentPid(launchOutput)
      target.onLaunchOwnership?.('reused')
    } else if (outputLines.includes(WHALED_LAUNCH_SPAWNED_MARKER)) {
      target.onLaunchOwnership?.(
        'launched',
        parseLaunchMarkerPid(launchOutput, WHALED_LAUNCH_SPAWNED_MARKER)
      )
    }
    await authSock.handleDeferred(outputLines, target, spec.userDataDir)
  }
  const deadline = Date.now() + (target.readinessTimeoutMs ?? WHALED_STARTUP_READINESS_TIMEOUT_MS)
  const sleep = target.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let last = parseWhaledReadinessOutput('')
  let lastWaitError: unknown
  // Always read once, even if client scheduling outlasted the deadline.
  for (let first = true; first || Date.now() < deadline; first = false) {
    target.signal?.throwIfAborted()
    const waitSeconds = Math.min(
      WHALED_READINESS_WAIT_MAX_SECONDS,
      Math.ceil((deadline - Date.now()) / 1000)
    )
    let output: string
    try {
      output = await execWhaledRemote(
        target,
        whaledReadinessWaitCommand(target.host, spec.remoteInstallDir, waitSeconds)
      )
    } catch (error) {
      if (endsReadinessWait(error)) {
        throw error
      }
      // Failed reads do not prove launch failure; stopping here could kill a healthy candidate.
      lastWaitError = error
      console.warn(`[whaled] readiness wait failed; retrying: ${errorMessage(error)}`)
      await sleep(READINESS_RETRY_PAUSE_MS)
      continue
    }
    target.signal?.throwIfAborted()
    last = parseWhaledReadinessWaitOutput(target.host, output)
    if (last.state === 'ready' && reusedIncumbent) {
      let matched = false
      if (reusedPid !== null) {
        try {
          matched = await readinessMatchesReusedIncumbent(
            (command) => execWhaledRemote(target, command),
            { host: target.host, spec, pid: reusedPid },
            last.readiness
          )
        } catch (error) {
          if (endsReadinessWait(error)) {
            throw error
          }
          lastWaitError = error
          console.warn(
            `[whaled] readiness metadata validation failed; retrying: ${errorMessage(error)}`
          )
          await sleep(READINESS_RETRY_PAUSE_MS)
          continue
        }
      }
      if (!matched) {
        last = { state: 'pending' }
      } else if (reusedPid !== null) {
        await execWhaledRemoteOr(
          target,
          posixRepairVerifiedSlotPidCommand({
            host: target.host,
            userDataDir: spec.userDataDir,
            remoteInstallDir: spec.remoteInstallDir,
            pid: reusedPid,
            runtimeId: last.readiness.runtimeId,
            legacyNodePath: spec.nodePath
          })
        )
      }
    }
    lastWaitError = undefined
    // An exited launch answers as the deadline would, so callers attach the same log tail.
    const launchExited = !reusedIncumbent && whaledLaunchExitedDuringWait(target.host, output)
    if (last.state !== 'pending' || launchExited) {
      launchBlocks.settle(last.state)
      return reusedIncumbent ? { ...last, reusedIncumbent: true } : last
    }
    await sleep(READINESS_RETRY_PAUSE_MS)
  }
  if (lastWaitError !== undefined) {
    throw lastWaitError
  }
  return reusedIncumbent ? { ...last, reusedIncumbent: true } : last
}

/** The launcher writes its report before exiting nonzero, so a failed launch still names its cause. */
async function windowsLaunchReportOutput(
  target: WhaledRemoteExecTarget,
  command: string
): Promise<string> {
  try {
    return await execWhaledRemote(target, command)
  } catch (error) {
    // Without a report the command error carries the better diagnostic.
    if (isSshCommandExitError(error) && hasWindowsWhaledLaunchReport(error.stdout)) {
      return error.stdout
    }
    throw error
  }
}
