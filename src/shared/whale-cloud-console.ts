// The Whale web console, where team and admin settings are managed. The desktop only links to it;
// main opens the page in the system browser through a single-use ticket URL from auth.
import type { WhaleProfileAuthStatus } from './whale-profiles/whale-profiles'

/** The capability auth sets for accounts that can use the web console. */
export const WHALE_CLOUD_CONSOLE_CAPABILITY = 'billing'

const WHALE_CLOUD_CONSOLE_SECTIONS = ['home'] as const
export type WhaleCloudConsoleSection = (typeof WHALE_CLOUD_CONSOLE_SECTIONS)[number]

export type WhaleCloudConsoleOpenArgs = { section: WhaleCloudConsoleSection }

export type WhaleCloudConsoleOpenResult =
  /** `ticketError`: a signed-in desktop's ticket failed or pointed off the allowed origins. */
  | { status: 'opened'; signedIn: boolean; ticketError?: 'failed' | 'rejected' }
  | { status: 'unconfigured' }
  | { status: 'failed'; error: string }

export function isWhaleCloudConsoleSection(value: unknown): value is WhaleCloudConsoleSection {
  return WHALE_CLOUD_CONSOLE_SECTIONS.some((section) => section === value)
}

/** UI only: the console re-checks access server side. */
export function isWhaleCloudConsoleAvailable(auth: WhaleProfileAuthStatus | null): boolean {
  return (
    auth?.state === 'connected' && auth.capabilities?.flags[WHALE_CLOUD_CONSOLE_CAPABILITY] === true
  )
}
