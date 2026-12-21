import { useEffect } from 'react'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import type { SourceControlWorktreeOperationState } from '../panel/use-worktree-operation-state'
import type { WhaleRebaseMarker } from '../panel/worktree-operation-store'
import { whaleRebaseMarkerIsRetired, whaleRebaseMarkerMatches } from './whale-rebase-marker'

/** After Whale's own rebase, hide Pull/Sync/FF/Push while the branch still diverges from the same tip. */
export function useWhaleRebaseMarker({
  branchName,
  operationStore,
  whaleRebase,
  remoteStatus
}: {
  branchName: string
  operationStore: SourceControlWorktreeOperationState['operationStore']
  whaleRebase: WhaleRebaseMarker | null
  remoteStatus: GitUpstreamStatus | undefined
}): boolean {
  const applies =
    whaleRebase !== null && whaleRebaseMarkerMatches(whaleRebase, branchName, remoteStatus)
  const retired =
    whaleRebase !== null && whaleRebaseMarkerIsRetired(whaleRebase, branchName, remoteStatus)
  // Readings right after the rebase are still pre-rebase ones; only a seen match arms mismatch retirement.
  const promote = applies && whaleRebase?.state === 'done'
  const matchedBehind = remoteStatus?.behind
  useEffect(() => {
    const current = operationStore.getState().whaleRebase
    if (retired) {
      operationStore.setState({ whaleRebase: null })
    } else if (promote && current) {
      operationStore.setState({
        whaleRebase: { ...current, state: 'active', behind: matchedBehind }
      })
    }
  }, [matchedBehind, operationStore, promote, retired])
  return applies && !retired
}
