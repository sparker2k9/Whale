// This window's Whale account, signed in or out, for tests and screenshots of what waits on sign-in.
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { WhaleProfileAuthStatus } from '../../../../shared/whale-profiles/whale-profiles'
import type { NativeChatBotKickoffView } from '../native-chat/native-chat-bot-kickoff-view'

export const WHALE_CONNECTED: WhaleProfileAuthStatus = {
  activeProfileId: 'p1',
  configured: true,
  state: 'connected',
  persistence: 'encrypted'
}
export const WHALE_SIGNED_OUT: WhaleProfileAuthStatus = { ...WHALE_CONNECTED, state: 'local' }

/** Sign in as the browser would finish it: `before` runs, then the window is signed in. */
export function whaleSignIn(before?: () => unknown): AppState['connectCurrentWhaleProfile'] {
  return async () => {
    await before?.()
    useAppStore.setState({ whaleProfileAuthStatus: WHALE_CONNECTED })
    return { status: 'connected', auth: WHALE_CONNECTED, activeProfileId: 'p1', profiles: [] }
  }
}

/** A bot chat that takes every send. */
export function chatTakingSends(
  send: (text: string) => Promise<boolean>
): NativeChatBotKickoffView {
  return {
    live: false,
    send,
    sendBlockedReason: () => undefined,
    bot: null,
    sessionId: 'chat-1',
    firstScreen: null,
    firstKickoffId: null
  }
}
