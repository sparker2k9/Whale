import { isWhaleSessionId, type WhaleSessionId } from './whale-session-address'

/** A literal Whale session id for a test, checked by the same predicate production uses. */
export function testWhaleSessionId(id: string): WhaleSessionId {
  if (!isWhaleSessionId(id)) {
    throw new Error(`Not an Whale session id: ${id}`)
  }
  return id
}
