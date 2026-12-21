import { WHALE_SESSION_ADDRESS_PREFIX } from '../../../../shared/agent-session/identity/whale-session-address-prefix'

/** Format bare ids as session addresses (NULL stays NULL); never strip addresses and risk matching handles or Runs. */
export function whaleSessionAddressSql(whaleSessionIdSql: string): string {
  return `('${WHALE_SESSION_ADDRESS_PREFIX}' || ${whaleSessionIdSql})`
}

/** The bare id a session address names, NULL for anything else; comparing ids lets the id index serve. */
export function whaleSessionIdOfAddressSql(addressSql: string): string {
  return `(CASE WHEN substr(${addressSql}, 1, ${WHALE_SESSION_ADDRESS_PREFIX.length}) = '${WHALE_SESSION_ADDRESS_PREFIX}'
    THEN substr(${addressSql}, ${WHALE_SESSION_ADDRESS_PREFIX.length + 1}) END)`
}
