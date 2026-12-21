// Feishu/Lark is on by default, signed in or not. Whale Cloud can still turn it off for an account
// by sending the flag as false, so the connector can be switched off without a release.
import { WHALE_CLOUD_LARK_CONNECTOR_FLAG } from '../../shared/whale-profiles/whale-cloud-capabilities'
import {
  isActiveCloudFlagOff,
  onTeamCapabilitiesInvalidated
} from '../whale-profiles/cloud-auth/active-team-capabilities'

export function larkConnectorOn(): boolean {
  return !isActiveCloudFlagOff(WHALE_CLOUD_LARK_CONNECTOR_FLAG)
}

export function onLarkConnectorSwitched(listener: (on: boolean) => void): () => void {
  let on = larkConnectorOn()
  return onTeamCapabilitiesInvalidated(() => {
    const next = larkConnectorOn()
    if (next !== on) {
      on = next
      listener(on)
    }
  })
}
