import {
  parseWhaleSessionAddress,
  type WhaleSessionId
} from '../../../../../shared/agent-session/identity/whale-session-address'
import { structuredWorkerWhaleSessionIdForIncarnation } from '../../terminal-authority/structured-sessions/structured-worker-identity'
import { canonicalWhaleSessionId } from './canonical-whale-session-id'

/** Resolve structured incarnations or chat addresses to bare session ids; PTYs have none. */
export function dispatchAssigneeWhaleSessionId(assignee: {
  handle: string
  processIncarnation: string | null | undefined
}): WhaleSessionId | null {
  const whaleSessionId =
    structuredWorkerWhaleSessionIdForIncarnation(assignee.processIncarnation) ??
    parseWhaleSessionAddress(assignee.handle)
  return whaleSessionId === null ? null : canonicalWhaleSessionId(whaleSessionId)
}
