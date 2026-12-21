import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  isWhaleCloudTeamFeatureBlocked,
  type WhaleCloudTeamFeatureFlag
} from '../../../shared/whale-profiles/whale-cloud-team-policy'

export function useWhaleTeamFeatureBlocked(flag: WhaleCloudTeamFeatureFlag): boolean {
  return useAppStoreKey('whaleProfileAuthStatus', (whaleProfileAuthStatus) =>
    isWhaleCloudTeamFeatureBlocked(whaleProfileAuthStatus, flag)
  )
}
