import {
  isWhaleSessionId,
  type WhaleSessionId
} from '../../../../../shared/agent-session/identity/whale-session-address'
import {
  clearedInto,
  readAgentSessionRecordStore,
  type AgentSessionRecordReader
} from './structured-session-lineage'

type ClearLineageReader = Pick<
  AgentSessionRecordReader,
  'listRecords' | 'lineageRevision' | 'listClearedFrom' | 'latestClearedFrom'
>

/** Address by the /clear root to preserve Runs and mail; without records, retain the supplied id. */
export function canonicalWhaleSessionId(
  whaleSessionId: WhaleSessionId,
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): WhaleSessionId {
  return createCanonicalWhaleSessionResolver(store)(whaleSessionId)
}

/** A chat row's Whale session ID: its conversation's /clear root, from one lineage index. */
export function createChatWhaleSessionIdResolver(
  store: ClearLineageReader | null = readAgentSessionRecordStore()
): (sessionId: string) => string {
  const root = createCanonicalWhaleSessionResolver(store)
  return (sessionId) => (isWhaleSessionId(sessionId) ? root(sessionId) : sessionId)
}

/** Clear edges per lineage revision: mail checks ask per message, and must not rescan every record each time. */
const clearEdgesByRevision = new WeakMap<object, ReadonlyMap<string, string>>()

export function createCanonicalWhaleSessionResolver(
  store: ClearLineageReader | null
): (id: WhaleSessionId) => WhaleSessionId {
  if (!store) {
    return (id) => id
  }
  if (store.latestClearedFrom) {
    return (id) =>
      canonicalWhaleSessionFromPredecessor(
        id,
        (session) => store.latestClearedFrom!(session) ?? undefined
      )
  }
  if (store.listClearedFrom) {
    return (id) =>
      canonicalWhaleSessionFromPredecessor(id, (session) => store.listClearedFrom!(session).at(-1))
  }
  const revision = store.lineageRevision?.()
  let clearedFrom = revision ? clearEdgesByRevision.get(revision) : undefined
  if (!clearedFrom) {
    const edges = new Map<string, string>()
    for (const record of store.listRecords()) {
      const next = clearedInto(record)
      if (next) {
        edges.set(next, record.sessionId)
      }
    }
    clearedFrom = edges
    if (revision) {
      clearEdgesByRevision.set(revision, edges)
    }
  }
  const edges = clearedFrom
  return (id) => canonicalWhaleSessionFromEdges(id, edges)
}

export function canonicalWhaleSessionFromEdges(
  whaleSessionId: WhaleSessionId,
  clearedFrom: ReadonlyMap<string, string>
): WhaleSessionId {
  return canonicalWhaleSessionFromPredecessor(whaleSessionId, (id) => clearedFrom.get(id))
}

function canonicalWhaleSessionFromPredecessor(
  whaleSessionId: WhaleSessionId,
  predecessor: (id: string) => string | undefined
): WhaleSessionId {
  // The visited set bounds corrupt chains; valid clear lineage is acyclic.
  let root: string = whaleSessionId
  const earlier = new Set([root])
  let prior = predecessor(root)
  while (prior && !earlier.has(prior)) {
    earlier.add(prior)
    root = prior
    prior = predecessor(root)
  }
  // Record ids are minted as Whale session ids; one that is not cannot name the conversation.
  return isWhaleSessionId(root) ? root : whaleSessionId
}
