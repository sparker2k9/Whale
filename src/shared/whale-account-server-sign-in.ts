import type { HostAccountSignInPhase } from './agent-accounts/host-account-sign-in-types'
import type { WhaleCloudOrgSummary } from './whale-profiles/whale-profiles'

/** Where the host saves its sign-in; sign-in is refused unless it is sealed. */
export type WhaleAccountStorage =
  | { kind: 'os-keychain' }
  /** Sealed with a key kept on the host; `warning` is shown at sign-in and in status. */
  | { kind: 'host-key'; warning: string }
  | { kind: 'refused'; reason: string }

/** The host's one Whale account as it reports it to a client. */
export type WhaleAccountServerStatus = {
  state: 'signed-in' | 'signed-out' | 'reconnect-required' | 'unconfigured'
  userId?: string
  email?: string
  displayName?: string
  orgId?: string
  orgName?: string
  organizations?: WhaleCloudOrgSummary[]
  /** When Whale Cloud last confirmed the session (capability refresh), epoch ms. */
  lastConfirmedAt?: number
  /** Why the host signed out on its own, when it knows. */
  reason?: string
  storage: WhaleAccountStorage
}

/** `switch-account` replaces a signed-in account; `sign-in` is refused while one is signed in. */
export type WhaleAccountSignInIntent = 'sign-in' | 'switch-account'

export type WhaleAccountMachinePlatform = 'macos' | 'linux' | 'windows'

/** Everything the client needs to build the authorize link; the verifier stays on the host. */
export type WhaleAccountAuthorizeRequest = {
  authorizeEndpoint: string
  /** The client refuses when this is not its own Whale Cloud, before spending the single-use code. */
  authorizeOrigin: string
  clientId: string
  scope: string
  codeChallenge: string
  codeChallengeMethod: 'S256'
  state: string
  nonce: string
  localProfileId: string
  machineLabel: string
  machinePlatform: WhaleAccountMachinePlatform
  /** The page that shows a code to paste, for terminal and phone sign-ins. */
  hostedCodePageUrl: string
}

/** Approve in any browser: the person opens the link, checks the code matches, and approves;
 * the host learns of it from Whale Cloud, so nothing is copied back. */
export type WhaleAccountApprovalPrompt = {
  kind: 'approve-in-browser'
  verificationUrl: string
  /** Shown in the terminal and on the approval page, so the person can tell the two belong together. */
  userCode: string
  machineLabel: string
  expiresAt: number
}

// Why a fixed list: a paired computer sends this link and the phone opens it, so the phone can't take
// that computer's word for which site its Whale Cloud is.
// Why a prefix and not `new URL().origin`: React Native's URL reads parts with regexes, not a real
// parser. The computer always sends the normalized link, so its text starts with the origin and `/`.
// Keep in step with PRODUCTION_API_BASE_URL in profile-cloud-auth-config.ts if the sign-in host moves.
const WHALE_CLOUD_SIGN_IN_PAGE_PREFIXES: readonly string[] = ['https://login.onwhale.dev/']

/** Whether `url` has the same http(s) origin as `expectedUrl` (an origin or endpoint URL) with no userinfo. */
export function isOnWhaleCloudOrigin(url: string, expectedUrl: string): boolean {
  try {
    const actual = new URL(url)
    const expected = new URL(expectedUrl)
    return (
      (actual.protocol === 'https:' || actual.protocol === 'http:') &&
      actual.origin === expected.origin &&
      !actual.username &&
      !actual.password
    )
  } catch {
    return false
  }
}

/** Whether `url` is a page of Whale Cloud's own sign-in site (configured origin, or production by default). */
export function isWhaleCloudSignInPage(url: string, configuredOrigin?: string | null): boolean {
  if (configuredOrigin) {
    return isOnWhaleCloudOrigin(url, configuredOrigin)
  }
  return WHALE_CLOUD_SIGN_IN_PAGE_PREFIXES.some((prefix) => url.startsWith(prefix))
}

export type WhaleAccountSignInPrompt = WhaleAccountAuthorizeRequest | WhaleAccountApprovalPrompt

export function isWhaleAccountApprovalPrompt(
  prompt: WhaleAccountSignInPrompt | undefined
): prompt is WhaleAccountApprovalPrompt {
  return prompt !== undefined && 'kind' in prompt && prompt.kind === 'approve-in-browser'
}

export type WhaleAccountSignInStatus = {
  flowId: string
  provider: WhaleAccountSignInIntent
  revision: number
  phase: HostAccountSignInPhase
  prompt?: WhaleAccountSignInPrompt
  error?: string
  /** A HOST_COPY code for `error`; a client that knows it shows its own words, else `error`. */
  errorCode?: string
  errorParams?: Record<string, string>
  account?: WhaleAccountServerStatus
}

export type WhaleAccountSignInFrom = 'desktop' | 'terminal' | 'phone'

/** Whether a host's sign-in belongs to the Whale Cloud this client signs in to. */
export function isSameWhaleCloudOrigin(
  request: Pick<WhaleAccountAuthorizeRequest, 'authorizeOrigin' | 'authorizeEndpoint'>,
  clientAuthorizeEndpoint: string
): boolean {
  try {
    const client = new URL(clientAuthorizeEndpoint).origin
    return (
      request.authorizeOrigin === client &&
      isOnWhaleCloudOrigin(request.authorizeEndpoint, clientAuthorizeEndpoint)
    )
  } catch {
    return false
  }
}

/** The client builds the link itself and never opens one a host sends. */
export function buildWhaleAccountAuthorizeUrl(
  request: WhaleAccountAuthorizeRequest,
  redirectUri: string,
  signInFrom: WhaleAccountSignInFrom
): string {
  const url = new URL(request.authorizeEndpoint)
  url.searchParams.set('client_id', request.clientId)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', request.scope)
  url.searchParams.set('nonce', request.nonce)
  url.searchParams.set('state', request.state)
  url.searchParams.set('code_challenge', request.codeChallenge)
  url.searchParams.set('code_challenge_method', request.codeChallengeMethod)
  url.searchParams.set('local_profile_id', request.localProfileId)
  url.searchParams.set('machine_label', request.machineLabel)
  url.searchParams.set('machine_platform', request.machinePlatform)
  url.searchParams.set('sign_in_from', signInFrom)
  return url.toString()
}
