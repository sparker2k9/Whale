import { agentCliPolicy } from '../../shared/updater/agent-cli-update-mode'
import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartResult
} from '../../shared/whale-profiles/account-deletion'
import type {
  ConnectCurrentWhaleProfileResult,
  CreateCloudLinkedWhaleProfileArgs,
  CreateCloudLinkedWhaleProfileResult,
  WhaleProfileAuthStatus,
  RefreshCurrentWhaleProfileAuthResult,
  SelectWhaleProfileOrgResult,
  SignOutCurrentWhaleProfileResult
} from '../../shared/whale-profiles/whale-profiles'
import { getProfileUserDataPath } from './profile-storage-paths'
import {
  connectCurrentWhaleProfile,
  createCloudLinkedWhaleProfile,
  getCurrentWhaleProfileAuthStatus,
  selectCurrentWhaleProfileOrg,
  signOutCurrentWhaleProfile
} from './cloud-auth/profile-cloud-service'
import {
  previewCurrentWhaleAccountDeletion,
  startCurrentWhaleAccountDeletion
} from './cloud-auth/account-deletion-service'
import { refreshCurrentWhaleProfileAuth } from './cloud-auth/profile-cloud-capability-refresh'
import { openWhaleCloudConsole } from './cloud-console/cloud-console-link'
import type {
  WhaleCloudConsoleOpenResult,
  WhaleCloudConsoleSection
} from '../../shared/whale-cloud-console'
import type { WhaleCloudAuthConfig } from './cloud-auth/profile-cloud-auth-config'
import { signInCurrentWhaleProfileWithCode } from './cloud-auth/profile-cloud-code-sign-in'
import type { WhaleCloudAuthorizationCode } from './cloud-auth/profile-cloud-pkce'
import type {
  CloudAccountTransition,
  CloudSessionCommitGuards
} from './cloud-session/profile-cloud-session-commit'

/** Side effects every account change must run, whichever caller (window or runtime RPC) made it. */
export type WhaleAccountLifecycleHooks = {
  /** After a sign-in, org change or capability refresh succeeds. */
  onAuthMutation?: () => void
  /** After `onAuthMutation`, for a completed sign-in only (never a refresh), even as the same account. */
  onSignedIn?: () => void
  /** Before sign-out touches the network, so nothing keeps running as the old account. */
  onBeforeSignOut?: () => void
  onAfterSignOut?: () => void
}

export type WhaleAccountServicePorts = {
  /** Hosts without a browser (whaled) never start the loopback flow, so they pass a refusing opener. */
  openBrowser: (url: string) => Promise<void>
  userDataPath?: () => string
  hooks?: WhaleAccountLifecycleHooks
  /** Links other features made under an account; while they exist, only that account may be
   * signed in (D5). */
  accountBoundLinks?: AccountBoundLinks
}

export type AccountBoundLinks = {
  /** The profile whose links these are; an account change for any other profile is refused. */
  profileId: () => string | null
  /** Why `nextUserId` may not become the account, or null. A link with no recorded owner belongs
   * to `profileUserId`, the profile's current account. */
  refusal: (nextUserId: string, profileUserId: string | null) => string | null
  /** The accounts the links belong to and the bots that hold them, for a page that warns before a move. */
  holders?: (profileUserId: string | null) => { ownerUserIds: string[]; botNames: string[] }
}

/** One Whale account per host; Electron-free so desktop and whaled share it. */
export class WhaleAccountService {
  private readonly openBrowser: (url: string) => Promise<void>
  private readonly userDataPath: () => string
  private readonly hooks: WhaleAccountLifecycleHooks
  private readonly accountBoundLinks: AccountBoundLinks | undefined
  private readonly signOutListeners = new Set<() => void>()

  constructor(ports: WhaleAccountServicePorts) {
    this.openBrowser = ports.openBrowser
    this.userDataPath = ports.userDataPath ?? getProfileUserDataPath
    this.hooks = ports.hooks ?? {}
    this.accountBoundLinks = ports.accountBoundLinks
  }

  /** Checked against the exchanged identity right before an account is committed. */
  private readonly mayCommit = (transition: CloudAccountTransition): string | null => {
    const links = this.accountBoundLinks
    if (!links) {
      return null
    }
    if (links.profileId() !== transition.profileId) {
      return 'The Whale profile changed during sign-in. Try again.'
    }
    return links.refusal(transition.nextUserId, transition.currentUserId)
  }

  getAuthStatus(): WhaleProfileAuthStatus {
    return getCurrentWhaleProfileAuthStatus(this.userDataPath())
  }

  /** What a sign-in's approval page shows before it moves this host to another account: the
   *  account it was on, and who its bots' links belong to. */
  signInContext(): {
    previous: { userId: string; email: string } | null
    links: { ownerUserIds: string[]; botNames: string[] } | null
  } {
    const cloud = this.getAuthStatus().cloud
    const previous = cloud ? { userId: cloud.userId, email: cloud.email } : null
    const links = this.accountBoundLinks?.holders?.(previous?.userId ?? null) ?? null
    return { previous, links: links && links.ownerUserIds.length > 0 ? links : null }
  }

  async connect(): Promise<ConnectCurrentWhaleProfileResult> {
    const result = await connectCurrentWhaleProfile(
      this.userDataPath(),
      this.openBrowser,
      this.mayCommit
    )
    if (result.status === 'connected') {
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    } else if (result.status === 'failed') {
      console.warn('[whale-account] Sign-in failed:', result.error)
    }
    return result
  }

  /** Finishes a sign-in whose browser leg ran on another device. */
  async signInWithCode(
    config: WhaleCloudAuthConfig,
    code: WhaleCloudAuthorizationCode,
    guards: Pick<
      CloudSessionCommitGuards,
      'signal' | 'requireSealedStorage' | 'expectedLinkEpoch'
    > = {}
  ): Promise<ConnectCurrentWhaleProfileResult> {
    const result = await signInCurrentWhaleProfileWithCode(this.userDataPath(), config, code, {
      ...guards,
      mayCommit: this.mayCommit
    })
    if (result.status === 'connected') {
      this.hooks.onAuthMutation?.()
      this.hooks.onSignedIn?.()
    }
    return result
  }

  async createCloudLinked(
    args: CreateCloudLinkedWhaleProfileArgs,
    initialize?: (profileId: string) => void | Promise<void>
  ): Promise<CreateCloudLinkedWhaleProfileResult> {
    const result = await createCloudLinkedWhaleProfile(this.userDataPath(), args, initialize)
    if (result.status === 'created') {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  openConsole(section: WhaleCloudConsoleSection): Promise<WhaleCloudConsoleOpenResult> {
    return openWhaleCloudConsole(this.userDataPath(), section, this.openBrowser)
  }

  accountDeletionPreview(): Promise<AccountDeletionPreviewResult> {
    return previewCurrentWhaleAccountDeletion(this.userDataPath())
  }

  accountDeletionStart(email: string, expectedUserId: string): Promise<AccountDeletionStartResult> {
    return startCurrentWhaleAccountDeletion(this.userDataPath(), email, expectedUserId)
  }

  async refreshAuth(options?: {
    notifyUnchanged?: boolean
  }): Promise<RefreshCurrentWhaleProfileAuthResult> {
    const previous = options?.notifyUnchanged === false ? this.getAuthStatus() : undefined
    const result = await refreshCurrentWhaleProfileAuth(this.userDataPath())
    const statusChanged =
      result.status === 'refreshed' ||
      (result.status === 'reconnect-required' && previous?.state !== result.auth.state) ||
      (result.status === 'failed' &&
        previous !== undefined &&
        previous.managedGate?.blocked !== result.auth.managedGate?.blocked)
    if (statusChanged && (!previous || authPolicyChanged(previous, result.auth))) {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  async selectOrg(orgId: string): Promise<SelectWhaleProfileOrgResult> {
    const result = await selectCurrentWhaleProfileOrg(this.userDataPath(), orgId)
    if (result.status === 'selected') {
      this.hooks.onAuthMutation?.()
    }
    return result
  }

  /** Every sign-out, whichever caller (window or runtime RPC) made it. */
  onSignOutStarted(listener: () => void): () => void {
    this.signOutListeners.add(listener)
    return () => {
      this.signOutListeners.delete(listener)
    }
  }

  async signOut(): Promise<SignOutCurrentWhaleProfileResult> {
    for (const listener of this.signOutListeners) {
      listener()
    }
    this.hooks.onBeforeSignOut?.()
    return signOutCurrentWhaleProfile(this.userDataPath()).finally(this.hooks.onAfterSignOut)
  }
}

function authPolicyChanged(
  previous: WhaleProfileAuthStatus,
  next: WhaleProfileAuthStatus
): boolean {
  return (
    agentCliPolicy(previous) !== agentCliPolicy(next) ||
    previous.cloud?.activeOrgId !== next.cloud?.activeOrgId ||
    previous.state !== next.state ||
    previous.managedGate?.blocked !== next.managedGate?.blocked ||
    previous.managedGate?.reason !== next.managedGate?.reason ||
    JSON.stringify(previous.capabilities?.flags) !== JSON.stringify(next.capabilities?.flags) ||
    JSON.stringify(previous.capabilities?.teamPolicy) !==
      JSON.stringify(next.capabilities?.teamPolicy)
  )
}
