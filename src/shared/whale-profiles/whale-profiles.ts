import './constants'
import { WHALE_BROWSER_PARTITION } from '../browser/browser-session-partition'
import type { ExecutionHostId } from '../execution-host/execution-host'
import type { HostCopyCode } from '../host-copy/host-copy'
import type { WhaleCloudCapabilities } from './whale-cloud-capabilities'
import type { WhaleManagedAuthGateState } from './whale-managed-policy'

export const WHALE_PROFILE_INDEX_SCHEMA_VERSION = 1
export const DEFAULT_LOCAL_WHALE_PROFILE_ID = 'local-default'
export const DEFAULT_LOCAL_WHALE_PROFILE_NAME = 'Personal'
export {
  WHALE_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  WHALE_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from './whale-profile-channels'
const LEGACY_WHALE_BROWSER_SESSION_PARTITION_PREFIX = 'persist:whale-browser-session-'

export type WhaleProfileAvatar = {
  kind: 'initials'
  initials: string
  color: 'neutral'
}

export type WhaleProfileKind = 'local' | 'cloud-linked'

export type WhaleProfileCloudSummary = {
  cloudProfileId: string
  userId: string
  email: string
  displayName?: string
  activeOrgId?: string
  activeOrgName?: string
  linkedAt: number
  lastAgentCliLock?: {
    profileId: string
    userId: string
    cloudProfileId: string
    mode: 'not_governed' | 'member' | 'off' | 'remind' | 'auto' | 'unknown'
  }
  /** Persisted when a revoked/rejected session is cleared; cleared on sign-in or explicit sign-out. */
  unexpectedSignoutEventId?: string
}

export type WhaleCloudOrgSummary = {
  orgId: string
  name: string
  role?: string
}

export type { WhaleCloudCapabilities, WhaleCloudCapabilityFlags } from './whale-cloud-capabilities'

export type WhaleCloudSessionPersistence = 'none' | 'encrypted' | 'memory-only' | 'dev-plaintext'

export type WhaleProfileAuthState = 'local' | 'unconfigured' | 'connected' | 'reconnect-required'

export type WhaleProfileAuthStatus = {
  activeProfileId: string
  configured: boolean
  /** Configured Whale Cloud sign-in origin (e.g. production or staging), when cloud auth is configured. */
  signInOrigin?: string
  state: WhaleProfileAuthState
  persistence: WhaleCloudSessionPersistence
  cloud?: WhaleProfileCloudSummary
  organizations?: WhaleCloudOrgSummary[]
  capabilities?: WhaleCloudCapabilities
  managedGate?: WhaleManagedAuthGateState
  credentialError?: string
  setupMessage?: string
}

export type WhaleProfileSummary = {
  id: string
  name: string
  avatar: WhaleProfileAvatar
  kind: WhaleProfileKind
  createdAt: number
  updatedAt: number
  lastOpenedAt: number
  cloud?: WhaleProfileCloudSummary
}

export type WhaleProfileIndex = {
  schemaVersion: number
  activeProfileId: string
  profiles: WhaleProfileSummary[]
}

export type WhaleProfileListState = {
  activeProfileId: string
  profiles: WhaleProfileSummary[]
}

export type WhaleProfileListResult = WhaleProfileListState & {
  // Gate the multi-profile switcher; default builds use one-profile account menus.
  multiProfileUi: boolean
}

export type CreateLocalWhaleProfileArgs = {
  name?: string
}

export type CreateLocalWhaleProfileResult = WhaleProfileListState & {
  profile: WhaleProfileSummary
}

export type CreateCloudLinkedWhaleProfileArgs = {
  orgId?: string
  name?: string
}

export type SwitchWhaleProfileArgs = {
  profileId: string
}

/** A committed switch or move always quits; relaunch-failed means the user must reopen Whale. */
export type WhaleProfileAppExit = 'relaunching' | 'relaunch-failed'

export type SwitchWhaleProfileResult = {
  status: 'already-active' | WhaleProfileAppExit
}

export type TransferWhaleProfileProjectMode = 'move' | 'copy'

export type TransferWhaleProfileProjectArgs = {
  sourceProfileId: string
  targetProfileId: string
  repoId: string
  mode: TransferWhaleProfileProjectMode
}

export type FindWhaleProfileProjectsByPathArgs = {
  path: string
  connectionId?: string | null
  executionHostId?: ExecutionHostId | null
  excludeProfileId?: string | null
}

export type WhaleProfileProjectPresence = {
  profileId: string
  profileName: string
  profileKind: WhaleProfileKind
  repoId: string
  repoName: string
}

export type FindWhaleProfileProjectsByPathResult = {
  projects: WhaleProfileProjectPresence[]
}

export type TransferWhaleProfileProjectResult =
  | {
      status: 'transferred'
      mode: TransferWhaleProfileProjectMode
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      targetRepoId: string
      targetProjectId: string | null
      appExit?: WhaleProfileAppExit
    }
  | {
      status: 'duplicate-target'
      sourceProfileId: string
      targetProfileId: string
      sourceRepoId: string
      duplicateRepoId: string
    }

/** A sign-in in flight; `link` is set only while the browser has not answered yet. */
export type WhaleCloudSignInProgress = { link: string | null }

export type ConnectCurrentWhaleProfileResult =
  | {
      status: 'connected'
      auth: WhaleProfileAuthStatus
      activeProfileId: string
      profiles: WhaleProfileSummary[]
    }
  | {
      status: 'unconfigured'
      auth: WhaleProfileAuthStatus
    }
  | {
      status: 'cancelled'
      auth: WhaleProfileAuthStatus
    }
  | {
      status: 'timed-out'
      auth: WhaleProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: WhaleProfileAuthStatus
      error: string
      /** A HOST_COPY code for `error`, so a client can show it in its own language. */
      errorCode?: HostCopyCode
      errorParams?: Record<string, string>
    }

export type CreateCloudLinkedWhaleProfileResult =
  | {
      status: 'created'
      auth: WhaleProfileAuthStatus
      activeProfileId: string
      profiles: WhaleProfileSummary[]
      profile: WhaleProfileSummary
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: WhaleProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: WhaleProfileAuthStatus
      error: string
    }

export type SignOutCurrentWhaleProfileResult = {
  status: 'signed-out'
  auth: WhaleProfileAuthStatus
  activeProfileId: string
  profiles: WhaleProfileSummary[]
}

export type SelectWhaleProfileOrgArgs = {
  orgId: string
}

export type SelectWhaleProfileOrgResult =
  | {
      status: 'selected'
      auth: WhaleProfileAuthStatus
      activeProfileId: string
      profiles: WhaleProfileSummary[]
    }
  | {
      status: 'unconfigured' | 'reconnect-required'
      auth: WhaleProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: WhaleProfileAuthStatus
      error: string
    }

export type RefreshCurrentWhaleProfileAuthResult =
  | {
      status: 'refreshed'
      auth: WhaleProfileAuthStatus
      activeProfileId: string
      profiles: WhaleProfileSummary[]
    }
  | {
      status: 'local' | 'unconfigured' | 'reconnect-required'
      auth: WhaleProfileAuthStatus
    }
  | {
      status: 'failed'
      auth: WhaleProfileAuthStatus
      error: string
    }

export function createDefaultLocalWhaleProfile(now: number): WhaleProfileSummary {
  return {
    id: DEFAULT_LOCAL_WHALE_PROFILE_ID,
    name: DEFAULT_LOCAL_WHALE_PROFILE_NAME,
    avatar: { kind: 'initials', initials: 'P', color: 'neutral' },
    kind: 'local',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now
  }
}

function profilePartitionHash(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function getWhaleProfileBrowserPartitionSegment(profileId: string): string {
  const safe = profileId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'profile'
  return `${safe}-${profilePartitionHash(profileId)}`
}

export function getWhaleProfileBrowserDefaultPartition(profileId: string): string {
  if (profileId === DEFAULT_LOCAL_WHALE_PROFILE_ID) {
    return WHALE_BROWSER_PARTITION
  }
  return `persist:whale-profile-${getWhaleProfileBrowserPartitionSegment(profileId)}-browser-default`
}

export function getWhaleProfileBrowserSessionPartition(
  profileId: string,
  browserSessionProfileId: string
): string {
  if (profileId === DEFAULT_LOCAL_WHALE_PROFILE_ID) {
    return `${LEGACY_WHALE_BROWSER_SESSION_PARTITION_PREFIX}${browserSessionProfileId}`
  }
  return `persist:whale-profile-${getWhaleProfileBrowserPartitionSegment(
    profileId
  )}-browser-session-${browserSessionProfileId}`
}
