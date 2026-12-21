// Telegram is on by default, signed in or not. Set WHALE_TELEGRAM_CONNECTOR=0 (or false) locally,
// or let Whale Cloud send bots.telegramConnector=false for a signed-in account to turn it off.
import { WHALE_CLOUD_TELEGRAM_CONNECTOR_FLAG } from '../../shared/whale-profiles/whale-cloud-capabilities'
import {
  isActiveCloudFlagOff,
  onTeamCapabilitiesInvalidated
} from '../whale-profiles/cloud-auth/active-team-capabilities'

export const TELEGRAM_CONNECTOR_ENV = 'WHALE_TELEGRAM_CONNECTOR'

export function isTelegramConnectorEnabled(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}
): boolean {
  const raw = env[TELEGRAM_CONNECTOR_ENV]?.trim().toLowerCase()
  return (
    raw !== '0' && raw !== 'false' && !isActiveCloudFlagOff(WHALE_CLOUD_TELEGRAM_CONNECTOR_FLAG)
  )
}

export function telegramConnectorOn(): boolean {
  return isTelegramConnectorEnabled()
}

export function onTelegramConnectorSwitched(listener: (on: boolean) => void): () => void {
  let on = telegramConnectorOn()
  return onTeamCapabilitiesInvalidated(() => {
    const next = telegramConnectorOn()
    if (next !== on) {
      on = next
      listener(on)
    }
  })
}
