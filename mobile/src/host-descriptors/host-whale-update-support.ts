import {
  REMOTE_SERVER_UPDATE_CAPABILITY,
  REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY
} from '../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import type { HostUpdateSupport } from '../transport/connection/host-status-gates'

/** The phone can download and install the computer's Whale update itself, behind its confirm. */
export function canUpdateWhaleFromPhone(
  capabilities: readonly string[],
  support: HostUpdateSupport | undefined
): boolean {
  return (
    capabilities.includes(REMOTE_SERVER_UPDATE_MOBILE_CAPABILITY) &&
    capabilities.includes(REMOTE_SERVER_UPDATE_CAPABILITY) &&
    support?.automatic === true
  )
}
