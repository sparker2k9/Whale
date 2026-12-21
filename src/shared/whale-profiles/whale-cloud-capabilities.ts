import type { WhaleCloudTeamPolicy } from './whale-cloud-team-policy'

export type WhaleCloudCapabilityFlags = Record<string, boolean>

export type WhaleCloudCapabilities = {
  flags: WhaleCloudCapabilityFlags
  refreshedAt: number
  refreshedAtSource?: 'server' | 'fallback'
  receivedAt?: number
  teamPolicy?: WhaleCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
}

/**
 * The Relay one-link rollout, resolved per account by Whale Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const WHALE_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by Whale Cloud; absent means off. */
export const WHALE_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'

/** Feishu/Lark connector off switch: on when absent, off for an account Whale Cloud sends false to. */
export const WHALE_CLOUD_LARK_CONNECTOR_FLAG = 'bots.larkConnector'

/** Telegram connector off switch: on when absent, off for an account Whale Cloud sends false to. */
export const WHALE_CLOUD_TELEGRAM_CONNECTOR_FLAG = 'bots.telegramConnector'
