// SSH channel closure does not prove host mutation exit; only command output or exit may release the activation fence.
import { WHALED_STATE_MUTATION_DEADLINE_SECONDS } from './whaled-state-snapshot'
import {
  WHALED_STATE_MUTATION_BUSY,
  WHALED_STATE_MUTATION_DEADLINE
} from './whaled-state-snapshot-members'
import type { WhaledRemoteExecTarget } from '../install/whaled-remote-runtime-control'
import {
  execCommand,
  isUnconfirmedSshCommandTermination
} from '../../ssh/remote-exec/remote-exec-command'
import {
  isWhaledFenceLost,
  WhaledFenceLostError
} from '../activation/whaled-activation-fence-scope'

// Let the host deadline kill workload before client observation times out.
export const WHALED_STATE_MUTATION_CLIENT_TIMEOUT_MS =
  (WHALED_STATE_MUTATION_DEADLINE_SECONDS + 60) * 1000

function unconfirmed(error: Error): Error & { sshChannelCloseConfirmed: false } {
  return Object.assign(error, { sshChannelCloseConfirmed: false as const })
}

/** Do not abort observation: caller cancellation cannot stop host-side mutation. */
export async function execWhaledStateMutation(
  target: WhaledRemoteExecTarget,
  command: string
): Promise<string> {
  let output: string
  try {
    output = await execCommand(target.conn, command, {
      wrapCommand: target.host.commandDialect !== 'powershell',
      timeoutMs: WHALED_STATE_MUTATION_CLIENT_TIMEOUT_MS
    })
  } catch (error) {
    // Channel termination flags uncertainty; exit-status errors prove completion.
    if (error instanceof Error && 'sshChannelCloseConfirmed' in error) {
      throw unconfirmed(error)
    }
    throw isWhaledFenceLost(error) ? new WhaledFenceLostError() : error
  }
  const verdict = output.trim().split('\n').pop()?.trim()
  if (verdict === WHALED_STATE_MUTATION_BUSY) {
    throw unconfirmed(
      new Error('Another snapshot capture or restore is still running on the host.')
    )
  }
  if (verdict === WHALED_STATE_MUTATION_DEADLINE) {
    throw unconfirmed(
      new Error(
        `A snapshot capture or restore ran past ${WHALED_STATE_MUTATION_DEADLINE_SECONDS}s and ` +
          'the host stopped it part way through.'
      )
    )
  }
  return output
}

/** Fall back only for finished failures; unconfirmed mutation remains fenced. */
export function execWhaledStateMutationOr(
  target: WhaledRemoteExecTarget,
  command: string,
  fallback = ''
): Promise<string> {
  return execWhaledStateMutation(target, command).catch((error: unknown) => {
    // Lost ownership is a refusal, never a capture failure eligible for fallback.
    if (isUnconfirmedSshCommandTermination(error) || error instanceof WhaledFenceLostError) {
      throw error
    }
    return fallback
  })
}
