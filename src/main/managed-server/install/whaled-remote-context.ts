import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'
import { readWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import { resolveWhaledRuntimeTarget } from '../lifecycle/whaled-runtime-target'
import { LINUX_LIBC_FIRST_PROBE } from '../../node-runtime/linux-libc-probe'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { prepareWindowsWhaledHost } from '../host-state/whaled-windows-host-preparation'
import {
  isWslWhaledHostTarget,
  type WhaledHostTarget,
  type WhaledHostTransport
} from './whaled-host-transport'
import {
  decideWhaledMachineHome,
  whaledMachineDataRoot,
  whaledMachineHomeDir,
  whaledMachineHomeProbeCommand,
  whaledMachineOwnershipUnresolvedMessage,
  parseWhaledMachineHomeProbe
} from '../host-state/whaled-machine-home'
import {
  whaledMachineClaimCommand,
  readWhaledMachineClaimAnswer
} from '../host-state/whaled-machine-claim-command'
import { execWhaledRemote, type WhaledRemoteExecTarget } from './whaled-remote-runtime-control'
import { readRemoteHomeCommand } from '../../ssh/remote-exec/ssh-remote-commands'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  normalizeRemoteHome,
  validateRemoteHome,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'
import { detectRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform-detection'
import { WhaledHostUnsupportedError } from '../../whaled/diagnostics/whaled-host-unavailable'
import { rememberSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'

/** Default SSH generic retains compatibility with lifecycle consumers requiring SSH-only fields. */
export type WhaledRemoteContext<Target extends WhaledHostTarget = SshTarget> = {
  activationRecord: WhaledActivationRecord
  /** Select a compatible runtime when host glibc is below the default pin's floor. */
  serverTarget: NodeRuntimeTarget
  connection: WhaledHostTransport
  host: RemoteHostPlatform
  /** Login or machine-specific home for shared-home isolation; userDataDir must follow the same owner. */
  remoteHome: string
  target: Target
  userDataDir: string
}

export async function resolveWhaledRemoteContext<Target extends WhaledHostTarget = SshTarget>(
  target: Target,
  connection: WhaledHostTransport,
  signal?: AbortSignal,
  detectedHost?: RemoteHostPlatform,
  /**
   * Facts the caller already read on this host. `loginHome` serves only login-home placement;
   * `firstLibcProbeOutput` answers the libc probe's first command, whose fallbacks still run.
   */
  known: {
    loginHome?: string
    firstLibcProbeOutput?: string
    /** Replaces the plain activation record read; WSL reads its connect snapshot here. */
    readActivationRecord?: (
      target: WhaledRemoteExecTarget & { remoteHome: string; userDataDir: string }
    ) => Promise<WhaledActivationRecord>
  } = {}
): Promise<WhaledRemoteContext<Target>> {
  const host = detectedHost ?? (await detectRemoteHostPlatform(connection, { signal }))
  if (!host) {
    throw new WhaledHostUnsupportedError(
      isWslWhaledHostTarget(target)
        ? 'Whale’s server doesn’t support this WSL distro’s platform. Use an x64 or arm64 Linux distro.'
        : 'Whale’s server doesn’t support this SSH host’s platform.'
    )
  }
  const remote = { conn: connection, host, signal }
  const { whaledHome: remoteHome, userDataDir } = await resolveWhaledMachineHome(
    remote,
    !isWslWhaledHostTarget(target),
    known.loginHome
  )
  let firstLibcProbeOutput = known.firstLibcProbeOutput
  const serverTarget = await resolveWhaledRuntimeTarget({
    conn: connection,
    host,
    signal,
    ...(firstLibcProbeOutput === undefined
      ? {}
      : {
          exec: async (command: string) => {
            if (command === LINUX_LIBC_FIRST_PROBE && firstLibcProbeOutput !== undefined) {
              const output = firstLibcProbeOutput
              firstLibcProbeOutput = undefined
              return output
            }
            // The fallbacks run exactly as the default exec would.
            return execCommand(connection, command, { signal })
          }
        })
  })
  if (!isWslWhaledHostTarget(target)) {
    rememberSshHostPlatform(target.id, host, serverTarget)
  }
  if (isWindowsRemoteHost(host)) {
    // Prepare pinned Node before even reading activation state on Windows.
    await prepareWindowsWhaledHost({
      conn: connection,
      host,
      remoteHome,
      serverTarget,
      signal
    })
  }
  const activationRecord = await (known.readActivationRecord ?? readWhaledActivationRecord)({
    ...remote,
    remoteHome,
    userDataDir
  })
  return {
    activationRecord,
    serverTarget,
    connection,
    host,
    remoteHome,
    target,
    userDataDir
  }
}

/** Resolve per-machine state for shared POSIX homes; Windows and WSL retain login-home placement. */
export async function resolveWhaledMachineHome(
  remote: WhaledRemoteExecTarget,
  keyByMachine: boolean,
  knownLoginHome?: string
): Promise<{ loginHome: string; whaledHome: string; userDataDir: string }> {
  const { host } = remote
  if (!keyByMachine || isWindowsRemoteHost(host)) {
    const loginHome = normalizeRemoteHome(
      knownLoginHome ?? (await execWhaledRemote(remote, readRemoteHomeCommand(host))),
      host
    )
    if (!validateRemoteHome(loginHome, host)) {
      throw new Error(`Remote home is not a valid path: ${loginHome.slice(0, 100)}`)
    }
    return {
      loginHome,
      whaledHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.whale')
    }
  }
  const probe = parseWhaledMachineHomeProbe(
    await execWhaledRemote(remote, whaledMachineHomeProbeCommand(host)),
    host
  )
  const { loginHome } = probe
  let decision = decideWhaledMachineHome(probe, host)
  if (decision.kind === 'unresolved') {
    throw new Error(
      whaledMachineOwnershipUnresolvedMessage(
        decision.machineKey,
        probe.identity?.hostname ?? null,
        decision.cause
      )
    )
  }
  if (decision.kind === 'claim') {
    const won = readWhaledMachineClaimAnswer(
      await execWhaledRemote(
        remote,
        whaledMachineClaimCommand(host, loginHome, decision.machineKey)
      )
    )
    if (won.state !== 'present') {
      throw new Error(won.message)
    }
    decision =
      won.machineKey === decision.machineKey
        ? { kind: 'login-home' }
        : { kind: 'machine-home', machineKey: decision.machineKey }
  }
  if (decision.kind === 'login-home') {
    return {
      loginHome,
      whaledHome: loginHome,
      userDataDir: joinRemotePath(host, loginHome, '.whale')
    }
  }
  const whaledHome = whaledMachineHomeDir(host, loginHome, decision.machineKey)
  await execWhaledRemote(remote, `umask 077; mkdir -p ${quotePosixShell(whaledHome)}`)
  return {
    loginHome,
    whaledHome,
    userDataDir: whaledMachineDataRoot(host, loginHome, decision.machineKey)
  }
}
