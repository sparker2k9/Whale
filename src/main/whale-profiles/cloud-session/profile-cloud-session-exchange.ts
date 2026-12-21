import type {
  WhaleCloudCapabilities,
  WhaleCloudOrgSummary,
  WhaleProfileCloudSummary
} from '../../../shared/whale-profiles/whale-profiles'

export type WhaleCloudSessionExchangeResponse = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  cloud: WhaleProfileCloudSummary
  organizations?: WhaleCloudOrgSummary[]
  capabilities: WhaleCloudCapabilities
  /** From a refresh that sent this install's machine id, on an auth service that issues it. */
  wakeToken?: WhaleCloudWakeToken
}

/** Opens the invite wake socket only; refused as any other token. */
export type WhaleCloudWakeToken = { token: string; expiresAt: number }
