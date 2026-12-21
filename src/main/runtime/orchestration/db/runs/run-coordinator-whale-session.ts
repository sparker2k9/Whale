import { whaleSessionAddressSql } from '../whale-session-address-sql'
import type { WhaleSessionId } from '../../../../../shared/agent-session/identity/whale-session-address'
import type { RunRow } from '../orchestration-records'

type RunCoordinatorWhaleSessionFields = Pick<
  RunRow,
  'coordinator_whale_session_id' | 'coordinator_whale_session_id_generation' | 'consumer_generation'
>

/** Count a coordinator session id only at its stamped consumer generation; older writers bump generation without clearing it. */
export function currentRunCoordinatorWhaleSessionId(
  run: RunCoordinatorWhaleSessionFields
): WhaleSessionId | null {
  return run.coordinator_whale_session_id_generation === run.consumer_generation
    ? run.coordinator_whale_session_id
    : null
}

/** The same rule in SQL, for a `runs` row named `row` (a table name, alias, or `NEW`). */
export function currentRunCoordinatorWhaleSessionIdSql(row: string): string {
  return `(CASE WHEN ${row}.coordinator_whale_session_id_generation = ${row}.consumer_generation
    THEN ${row}.coordinator_whale_session_id END)`
}

/** The coordinator's `whale_session_id:<id>` address in SQL; NULL when it has no current Whale session id. */
export function currentRunCoordinatorSessionAddressSql(row: string): string {
  return whaleSessionAddressSql(currentRunCoordinatorWhaleSessionIdSql(row))
}
