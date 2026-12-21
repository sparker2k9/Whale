import { errorMessage } from '../../../shared/errors/error-message'
import {
  WhaledPreflightUnansweredError,
  preflightInstalledWhaled
} from '../install/whaled-remote-preflight'

type WhaledCandidatePreflightFailure = {
  // A failed preflight is remembered as host incompatibility; an unanswered one is retried next connect.
  code: 'whaled_candidate_preflight_failed' | 'whaled_candidate_preflight_unanswered'
  failure: string
}

/** Preflight before any stop; asked to, the candidate also names the daemon generations under the served data root. */
export async function preflightWhaledCandidate(
  options: Omit<Parameters<typeof preflightInstalledWhaled>[0], 'probeDaemonsUnder'> & {
    userDataDir: string
  },
  probeDaemons: boolean
): Promise<
  { hostDaemonProtocols: readonly number[] | undefined } | WhaledCandidatePreflightFailure
> {
  try {
    const answer = await preflightInstalledWhaled({
      ...options,
      ...(probeDaemons ? { probeDaemonsUnder: options.userDataDir } : {})
    })
    return { hostDaemonProtocols: answer.liveDaemonProtocols ?? undefined }
  } catch (error) {
    options.signal?.throwIfAborted()
    return {
      code:
        error instanceof WhaledPreflightUnansweredError
          ? 'whaled_candidate_preflight_unanswered'
          : 'whaled_candidate_preflight_failed',
      failure: `Candidate profile preflight failed; the incumbent was not stopped: ${errorMessage(error)}`
    }
  }
}
