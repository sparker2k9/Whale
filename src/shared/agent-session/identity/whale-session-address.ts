import { isAgentSessionId } from './agent-session-id'
import { isTerminalHandle } from '../../terminal/terminal-handle-prefix'
import { WHALE_SESSION_ADDRESS_PREFIX } from './whale-session-address-prefix'

/** Whale-minted structured session identity (record id/WHALE_AGENT_SESSION_ID), never provider identity. Orchestration stores bare lineage-root ids after /clear,
 * not live replacement ids; derive mail spelling whale_session_id:<id> alongside run:/dispatch: addresses.
 * Resolve execution location from records. PTYs have no id today; never use pane keys because later agents inherit panes. */

declare const whaleSessionIdBrand: unique symbol
declare const whaleSessionAddressBrand: unique symbol

/** A bare Whale session id; only `isWhaleSessionId` and `parseWhaleSessionAddress` produce one. */
export type WhaleSessionId = string & { readonly [whaleSessionIdBrand]: true }
/** An `whale_session_id:<id>` mail address; only `formatWhaleSessionAddress` produces one. */
export type WhaleSessionAddress = string & { readonly [whaleSessionAddressBrand]: true }

export function isWhaleSessionId(id: string): id is WhaleSessionId {
  return isAgentSessionId(id) && !isTerminalHandle(id)
}

/** A plain random UUID; the agent is on the record, never in the ID. */
export function createWhaleSessionId(randomUuid: () => string): WhaleSessionId {
  const id = randomUuid()
  // Always true for a UUID; the check brands the id without a type assertion.
  if (!isWhaleSessionId(id)) {
    throw new Error(`Not an Whale session id: ${id}`)
  }
  return id
}

export function formatWhaleSessionAddress(whaleSessionId: WhaleSessionId): WhaleSessionAddress {
  const address = `${WHALE_SESSION_ADDRESS_PREFIX}${whaleSessionId}`
  // Always true for a checked id; the check brands the address without a type assertion.
  if (!isWhaleSessionAddress(address)) {
    throw new Error(`Not an Whale session id: ${whaleSessionId}`)
  }
  return address
}

/** The bare Whale session id of an `whale_session_id:<id>` address; anything else reads as null. */
export function parseWhaleSessionAddress(
  address: string | null | undefined
): WhaleSessionId | null {
  if (!address?.startsWith(WHALE_SESSION_ADDRESS_PREFIX)) {
    return null
  }
  const id = address.slice(WHALE_SESSION_ADDRESS_PREFIX.length)
  return isWhaleSessionId(id) ? id : null
}

function isWhaleSessionAddress(address: string): address is WhaleSessionAddress {
  return parseWhaleSessionAddress(address) !== null
}
