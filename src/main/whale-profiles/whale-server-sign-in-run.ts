import { hostname } from 'node:os'
import {
  isOnWhaleCloudOrigin,
  type WhaleAccountMachinePlatform,
  type WhaleAccountServerStatus,
  type WhaleAccountSignInIntent,
  type WhaleAccountSignInPrompt
} from '../../shared/whale-account-server-sign-in'
import { HostCopyError } from '../../shared/host-copy/host-copy-error'
import type { CallerOwnedSignInChannel } from '../runtime/caller-owned-sign-in-contract'
import type { WhaleAccountService } from './whale-account-service'
import {
  getWhaleCloudAuthConfig,
  type WhaleCloudAuthConfig
} from './cloud-auth/profile-cloud-auth-config'
import { createWhaleCloudPkceSecrets } from './cloud-auth/profile-cloud-pkce'
import { readWhaleAccountStorage } from './whale-account-server-status'
import {
  probeWhaleServerSignIn,
  type WhaleServerSignInProbe
} from './whale-cloud-server-sign-in-probe'
import { cloudConnectLinkEpoch } from './cloud-auth/profile-cloud-connect-attempts'
import {
  closeServerSignInRequest,
  startServerSignInRequest,
  type ServerSignInMoveContext,
  type ServerSignInRequestBody
} from './whale-cloud-server-sign-in-requests'
import {
  ACCOUNT_CHANGED,
  awaitServerSignInApproval,
  type ServerSignInApprovalDeps
} from './whale-server-sign-in-approval'

const DEFAULT_SERVER_CLIENT_ID = 'whale-server'
const HOSTED_CODE_PAGE_PATH = '/v1/desktop/auth/server-sign-in/code'
// The cloud's code lives 5 minutes; a flow nobody finishes stops holding the host after 10.
const FLOW_TTL_MS = 10 * 60 * 1000

export type SignInCode = { code: string; state: string; redirectUri: string }
export type SignInResult = { account: WhaleAccountServerStatus }
// The flow's kind stays on the host; clients still see only the intent.
export type SignInProvider = WhaleAccountSignInIntent | `${WhaleAccountSignInIntent}:approve`
type SignInChannel = CallerOwnedSignInChannel<WhaleAccountSignInPrompt, SignInCode>

export type WhaleServerSignInDeps = {
  account: Pick<
    WhaleAccountService,
    'getAuthStatus' | 'signInWithCode' | 'selectOrg' | 'signOut' | 'refreshAuth'
  > &
    Partial<Pick<WhaleAccountService, 'onSignOutStarted' | 'signInContext'>>
  probe?: WhaleServerSignInProbe
  env?: NodeJS.ProcessEnv
  machineLabel?: () => string
  platform?: NodeJS.Platform
  startRequest?: typeof startServerSignInRequest
  closeRequest?: typeof closeServerSignInRequest
  approval?: ServerSignInApprovalDeps
}

/** Runs one sign-in on the host: the PKCE secrets are made and kept here, and only the exchange
 * result leaves. Paste mode waits for a relayed code; approve mode polls Whale Cloud. */
export async function runServerSignIn(
  deps: WhaleServerSignInDeps,
  provider: SignInProvider,
  channel: SignInChannel,
  publish: () => WhaleAccountServerStatus
): Promise<SignInResult> {
  // Bound before any await: a sign-out or another sign-in after this point makes this one stale.
  const epoch = cloudConnectLinkEpoch()
  const isSuperseded = (): boolean => cloudConnectLinkEpoch() !== epoch
  const configState = getWhaleCloudAuthConfig(deps.env)
  if (!configState.configured) {
    throw new Error(configState.setupMessage)
  }
  const config = configState.config
  const storage = readWhaleAccountStorage()
  if (storage.kind === 'refused') {
    throw new Error(`Whale can't save your sign-in on this server: ${storage.reason}`)
  }
  assertMayStart(deps, intentOf(provider))
  const clientId = deps.env?.WHALE_CLOUD_SERVER_CLIENT_ID?.trim() || DEFAULT_SERVER_CLIENT_ID
  const probe = deps.probe ?? probeWhaleServerSignIn
  if (!(await probe(config, clientId))) {
    throw new Error("Whale Cloud doesn't support server sign-in yet.")
  }
  const pkce = createWhaleCloudPkceSecrets()
  const authorizeOrigin = new URL(config.authorizeEndpoint).origin
  const hostedCodePageUrl = `${authorizeOrigin}${HOSTED_CODE_PAGE_PATH}`
  const binding = {
    clientId,
    scope: config.scope,
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    state: pkce.state,
    nonce: pkce.nonce,
    localProfileId: deps.account.getAuthStatus().activeProfileId,
    machineLabel: (deps.machineLabel ?? hostname)().slice(0, 256),
    machinePlatform: machinePlatform(deps.platform ?? process.platform)
  } satisfies ServerSignInRequestBody
  let reply: { code: string; redirectUri: string }
  if (provider.endsWith(':approve')) {
    reply = await awaitApproval(deps, config, binding, channel, isSuperseded)
  } else {
    channel.onPrompt({
      ...binding,
      authorizeEndpoint: config.authorizeEndpoint,
      authorizeOrigin,
      hostedCodePageUrl
    })
    const pasted = await withDeadline(channel.nextCode(), FLOW_TTL_MS, channel.signal)
    if (pasted.state !== pkce.state) {
      throw new Error('That code belongs to a different sign-in. Start again.')
    }
    reply = pasted
  }
  channel.signal.throwIfAborted()
  if (isSuperseded()) {
    throw new Error(ACCOUNT_CHANGED)
  }
  // The account service checks link ownership against the exchanged identity at commit, and the
  // commit refuses if the epoch moved while the code was being exchanged.
  const result = await deps.account.signInWithCode(
    config,
    {
      code: reply.code,
      codeVerifier: pkce.codeVerifier,
      nonce: pkce.nonce,
      redirectUri: reply.redirectUri,
      state: pkce.state
    },
    { signal: channel.signal, requireSealedStorage: true, expectedLinkEpoch: epoch }
  )
  if (result.status === 'failed' && result.errorCode) {
    // A coded refusal keeps its code, so the flow can hand it to the client beside the English.
    throw new HostCopyError(result.errorCode, result.errorParams)
  }
  if (result.status !== 'connected') {
    throw new Error(
      result.status === 'failed'
        ? describeExchangeFailure(result.error)
        : 'The sign-in was stopped. Start it again.'
    )
  }
  console.info('[whale-account] Signed in')
  return { account: publish() }
}

/** Starts an Whale Cloud sign-in request and waits for the person to approve it in a browser. */
async function awaitApproval(
  deps: WhaleServerSignInDeps,
  config: WhaleCloudAuthConfig,
  binding: ServerSignInRequestBody,
  channel: SignInChannel,
  isSuperseded: () => boolean
): Promise<{ code: string; redirectUri: string }> {
  const now = deps.approval?.now ?? Date.now
  const request = await (deps.startRequest ?? startServerSignInRequest)(
    config,
    binding,
    channel.signal,
    moveContext(deps)
  )
  // Only show a link on the Whale Cloud this host signs in to.
  if (!isOnWhaleCloudOrigin(request.verificationUrl, config.authorizeEndpoint)) {
    throw new Error('Whale Cloud sent a sign-in link for another site. Start again.')
  }
  channel.onPrompt({
    kind: 'approve-in-browser',
    verificationUrl: request.verificationUrl,
    userCode: request.userCode,
    machineLabel: binding.machineLabel,
    expiresAt: now() + request.expiresInSeconds * 1000
  })
  try {
    return await awaitServerSignInApproval({
      config,
      request,
      signal: channel.signal,
      isSuperseded,
      deps: deps.approval
    })
  } catch (error) {
    // Cancelled or replaced: the page in the browser says so instead of waiting to expire.
    if (channel.signal.aborted) {
      void (deps.closeRequest ?? closeServerSignInRequest)(config, request)
    }
    throw error
  }
}

/** For the approval page: the account this host was on, and who its bots' links belong to. */
function moveContext(deps: WhaleServerSignInDeps): ServerSignInMoveContext | undefined {
  const context = deps.account.signInContext?.()
  if (!context?.previous && !context?.links) {
    return undefined
  }
  return {
    ...(context.previous
      ? { previousUserId: context.previous.userId, previousEmail: context.previous.email }
      : {}),
    ...(context.links
      ? {
          linkOwnerUserIds: context.links.ownerUserIds.slice(0, MOVE_CONTEXT_MAX_OWNERS),
          linkedBotNames: context.links.botNames.slice(0, MOVE_CONTEXT_MAX_BOT_NAMES)
        }
      : {})
  }
}

// Whale Cloud's limits on these fields; the page names five bots at most.
const MOVE_CONTEXT_MAX_OWNERS = 8
const MOVE_CONTEXT_MAX_BOT_NAMES = 5

function assertMayStart(deps: WhaleServerSignInDeps, intent: WhaleAccountSignInIntent): void {
  if (intent === 'sign-in' && deps.account.getAuthStatus().state === 'connected') {
    throw new Error('This server is already signed in. Use Switch account to change it.')
  }
}

export function intentOf(provider: SignInProvider): WhaleAccountSignInIntent {
  return provider.startsWith('switch-account') ? 'switch-account' : 'sign-in'
}

function describeExchangeFailure(error: string): string {
  // The cloud spends the code on first use and expires it after five minutes.
  return /^whale_cloud_request_failed_4\d\d$/.test(error)
    ? "Whale Cloud didn't accept that code. It may have expired or already been used. Start again."
    : error
}

function machinePlatform(platform: NodeJS.Platform): WhaleAccountMachinePlatform {
  return platform === 'darwin' ? 'macos' : platform === 'win32' ? 'windows' : 'linux'
}

function withDeadline<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('This sign-in expired. Start it again.')), ms)
    timer.unref?.()
    const settle = (): void => clearTimeout(timer)
    signal.addEventListener('abort', settle, { once: true })
    promise.then(
      (value) => {
        settle()
        resolve(value)
      },
      (error: unknown) => {
        settle()
        reject(error)
      }
    )
  })
}
