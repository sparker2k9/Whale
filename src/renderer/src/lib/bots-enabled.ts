// Whether bots are on: the user's setting, unless their Whale Cloud team blocks them. Kept apart from the bot
// catalog so workspace activation and the app rail can read it without importing the catalog (which imports them).
import type { AppState } from '@/store/types'
import {
  isWhaleCloudTeamFeatureBlocked,
  WHALE_CLOUD_TEAM_POLICY_FLAGS
} from '../../../shared/whale-profiles/whale-cloud-team-policy'

export function selectBotsEnabled(
  state: Pick<AppState, 'settings' | 'whaleProfileAuthStatus'>
): boolean {
  return (
    state.settings?.botsEnabled !== false &&
    !isWhaleCloudTeamFeatureBlocked(
      state.whaleProfileAuthStatus,
      WHALE_CLOUD_TEAM_POLICY_FLAGS.bots
    )
  )
}
