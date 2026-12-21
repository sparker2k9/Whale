import { WHALE_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/whale-profiles/whale-cloud-team-policy'
import { isTeamFeatureBlocked } from '../whale-profiles/cloud-auth/active-team-capabilities'

export function isKeepAwakeBlockedByTeam(): boolean {
  return isTeamFeatureBlocked(WHALE_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
}
