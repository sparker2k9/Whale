import { WHALED_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_BUILD_HASH_FILENAME } from '../../../shared/remote-runtime/whaled-distribution/whaled-build-identity'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { execWhaledRemote, type WhaledRemoteExecTarget } from './whaled-remote-runtime-control'
import { whaledWindowsSlotOpCommand } from './whaled-remote-windows-node'
import { remoteSha256Command } from './remote-sha256-command'
import { WHALED_BUILD_HASH_MARKER as BUILD_HASH_MARKER } from '../host-state/whaled-windows-host-script'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../ssh/remote-host/ssh-remote-platform'

export async function readRemoteWhaledBuildHash(
  target: WhaledRemoteExecTarget,
  remoteInstallDir: string
): Promise<string> {
  const output = await execWhaledRemote(
    target,
    remoteWhaledBuildHashCommand(target.host, remoteInstallDir)
  )
  const match = output.match(new RegExp(`${BUILD_HASH_MARKER}\\s+([a-fA-F0-9]{16})`, 'u'))
  if (!match?.[1]) {
    throw new Error('Could not verify the installed whaled build hash.')
  }
  return match[1].toLowerCase()
}

export function remoteWhaledBuildHashCommand(
  host: RemoteHostPlatform,
  remoteInstallDir: string
): string {
  if (isWindowsRemoteHost(host)) {
    return whaledWindowsSlotOpCommand(host, remoteInstallDir, 'build-hash', [
      joinRemotePath(host, remoteInstallDir, WHALED_LAUNCHER_FILENAME)
    ])
  }
  const buildHashPath = quotePosixShell(
    joinRemotePath(host, remoteInstallDir, WHALED_BUILD_HASH_FILENAME)
  )
  const standalonePath = quotePosixShell(joinRemotePath(host, remoteInstallDir, 'whaled'))
  const path = quotePosixShell(joinRemotePath(host, remoteInstallDir, WHALED_LAUNCHER_FILENAME))
  // Prefer precomputed `.build-hash` for standalone Bun slots (avoids hashing a ~95 MB binary over SSH);
  // fall back to sha256sum/shasum on the launcher or standalone executable.
  return [
    `if [ -f ${standalonePath} ] && [ -r ${buildHashPath} ]; then`,
    `whale_hash=$(tr -d '\\r\\n' < ${buildHashPath});`,
    `case "$whale_hash" in [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) printf '%s %s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$whale_hash"; exit 0;; esac; fi;`,
    `if [ -f ${standalonePath} ] && [ -r ${standalonePath} ]; then whale_target=${standalonePath};`,
    `elif [ -f ${path} ] && [ -r ${path} ]; then whale_target=${path}; else exit 1; fi;`,
    `whale_hash=$(${remoteSha256Command('"$whale_target"')});`,
    `case "$whale_hash" in [0-9a-fA-F][0-9a-fA-F]*) printf '%s %.16s\\n' ${quotePosixShell(BUILD_HASH_MARKER)} "$whale_hash";; esac`
  ].join(' ')
}
