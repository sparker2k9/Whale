/** Reclaim this desktop's exited-holder lock early only with unchanged token/instance and three quiet heartbeats (BUG-23). sshd can outlive the desktop: fence takeover also requires an absent mutation lock, holds it during the steal, and makes admitted mutations recheck ownership. */
import {
  WHALED_FENCE_OWNER_FILENAME,
  posixWhaledFenceOwnedTest
} from './whaled-activation-fence-scope'
import {
  forgetHeldWhaledFence,
  whaledFenceTokensHeldByExitedProcesses
} from './whaled-held-fence-tokens'
import {
  eligibleAbandonedInstallLockTokens,
  forgetAbandonedInstallLock,
  getAbandonedInstallLockRevision
} from './whaled-abandoned-install-locks'
import { readBoundedWhaledRemoteRecord } from '../install/whaled-remote-record-file'
import {
  execWhaledRemote,
  type WhaledRemoteExecTarget
} from '../install/whaled-remote-runtime-control'
import {
  installWhaledWindowsHostScript,
  whaledWindowsHostOpCommand
} from '../install/whaled-remote-windows-node'
import {
  WHALED_EXITED_OWN_LOCK_QUIET_SECONDS,
  WHALED_STATE_MUTATION_LOCK_DIRNAME
} from '../host-state/whaled-state-snapshot-members'
import { CMD_EXE_COMMAND_LINE_MAX_CHARS } from '../../providers/shell-launch/windows/shell-args'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { InstallLockExitedOwnerProof } from '../install/remote-install-lock'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

// Bound Windows command length; omitted older tokens simply wait for normal stale-lock arbitration.
const MAX_WINDOWS_CANDIDATES = 16

type ExitedOwnLockScope = { baseDir: string; guardsStateMutation: boolean }

export function exitedOwnLockProof(
  target: WhaledRemoteExecTarget,
  scope: ExitedOwnLockScope
): InstallLockExitedOwnerProof {
  return {
    find: async (lockDir) => {
      const abandoned = scope.guardsStateMutation ? [] : eligibleAbandonedInstallLockTokens()
      const exited = whaledFenceTokensHeldByExitedProcesses()
      if (abandoned.length === 0 && exited.length === 0) {
        return null
      }
      try {
        if (isWindowsRemoteHost(target.host)) {
          if (exited.length === 0) {
            return null
          }
          const token = await findOnWindows(
            target,
            lockDir,
            scope,
            exited.slice(-MAX_WINDOWS_CANDIDATES)
          )
          return token !== null && exited.includes(token) ? { token } : null
        }
        return await findOnPosix(target, lockDir, scope, exited, abandoned)
      } catch {
        // Unanswered: the stale window still applies.
        return null
      }
    },
    reclaimed: (token) => {
      forgetHeldWhaledFence(token)
      forgetAbandonedInstallLock(token)
    },
    quietSeconds: WHALED_EXITED_OWN_LOCK_QUIET_SECONDS,
    mutationLock: mutationLockOf(target, scope) ?? undefined,
    ...(!scope.guardsStateMutation ? { abandonedRevision: getAbandonedInstallLockRevision } : {})
  }
}

type ExitedOwnLockMatch = { token: string; quietSeconds?: number }

/** Return an exited local holder's token (or in-process abandoned install lock) only while the lock still names it; null leaves normal stale-lock arbitration. */
export async function findExitedOwnLockToken(
  target: WhaledRemoteExecTarget,
  lockDir: string,
  scope: ExitedOwnLockScope
): Promise<string | null> {
  const found = await exitedOwnLockProof(target, scope).find(lockDir)
  return found === null ? null : typeof found === 'string' ? found : found.token
}

function mutationLockOf(target: WhaledRemoteExecTarget, scope: ExitedOwnLockScope): string | null {
  return scope.guardsStateMutation
    ? joinRemotePath(target.host, scope.baseDir, WHALED_STATE_MUTATION_LOCK_DIRNAME)
    : null
}

async function findOnPosix(
  target: WhaledRemoteExecTarget,
  lockDir: string,
  scope: ExitedOwnLockScope,
  exited: string[],
  abandoned: string[]
): Promise<ExitedOwnLockMatch | null> {
  const owner = await readBoundedWhaledRemoteRecord(
    target,
    joinRemotePath(target.host, lockDir, WHALED_FENCE_OWNER_FILENAME),
    64
  )
  const token = owner.state === 'present' ? owner.raw.trim() : ''
  if (!token) {
    return null
  }
  if (abandoned.includes(token)) {
    const command = exitedOwnLockCheckCommand({ lockDir, token }, null, false)
    return (await execWhaledRemote(target, command)).trim() === 'EXITED_OWNER'
      ? { token, quietSeconds: -1 }
      : null
  }
  if (!exited.includes(token)) {
    return null
  }
  const command = exitedOwnLockCheckCommand({ lockDir, token }, mutationLockOf(target, scope), true)
  return (await execWhaledRemote(target, command)).trim() === 'EXITED_OWNER' ? { token } : null
}

/** Read ownership in the host script so one node.exe invocation returns the proven token. */
async function findOnWindows(
  target: WhaledRemoteExecTarget,
  lockDir: string,
  scope: ExitedOwnLockScope,
  exited: string[]
): Promise<string | null> {
  const command = whaledWindowsHostOpCommand(target.host, scope.baseDir, 'fence-exited-owner', [
    lockDir,
    scope.guardsStateMutation ? '1' : '0',
    ...exited
  ])
  // Overlong sshd/cmd.exe commands cannot prove ownership; retain the normal stale window.
  if (command.length > CMD_EXE_COMMAND_LINE_MAX_CHARS) {
    return null
  }
  await installWhaledWindowsHostScript(target, scope.baseDir)
  const output = await execWhaledRemote(target, command)
  const match = /^EXITED_OWNER (\S+)$/u.exec(output.trim().split(/\r?\n/u).at(-1) ?? '')
  return match ? match[1] : null
}

function exitedOwnLockCheckCommand(
  lock: { lockDir: string; token: string },
  mutationLock: string | null,
  requireQuietWindow: boolean
): string {
  const quiet = (path: string): string =>
    `[ -n "$(find ${path} -maxdepth 0 -mmin +${WHALED_EXITED_OWN_LOCK_QUIET_SECONDS / 60} 2>/dev/null)" ]`
  return [
    requireQuietWindow
      ? `${posixWhaledFenceOwnedTest(lock)} && ${quiet(quotePosixShell(lock.lockDir))} || exit 0;`
      : `${posixWhaledFenceOwnedTest(lock)} || exit 0;`,
    ...(mutationLock
      ? [
          // Refuse any mutation lock, matching the steal's absent-lock requirement.
          `[ -e ${quotePosixShell(mutationLock)} ] && exit 0;`
        ]
      : []),
    'echo EXITED_OWNER'
  ].join(' ')
}
