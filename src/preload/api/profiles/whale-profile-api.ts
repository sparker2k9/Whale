import type {
  AccountDeletionPreviewResult,
  AccountDeletionStartArgs,
  AccountDeletionStartResult
} from '../../../shared/whale-profiles/account-deletion'
import type {
  WhaleCloudSignInProgress,
  ConnectCurrentWhaleProfileResult,
  CreateCloudLinkedWhaleProfileArgs,
  CreateCloudLinkedWhaleProfileResult,
  CreateLocalWhaleProfileArgs,
  CreateLocalWhaleProfileResult,
  FindWhaleProfileProjectsByPathArgs,
  FindWhaleProfileProjectsByPathResult,
  WhaleProfileAuthStatus,
  WhaleProfileListResult,
  RefreshCurrentWhaleProfileAuthResult,
  SelectWhaleProfileOrgArgs,
  SelectWhaleProfileOrgResult,
  SignOutCurrentWhaleProfileResult,
  SwitchWhaleProfileArgs,
  SwitchWhaleProfileResult,
  TransferWhaleProfileProjectArgs,
  TransferWhaleProfileProjectResult
} from '../../../shared/whale-profiles/whale-profiles'
import type {
  WhaleCloudConsoleOpenArgs,
  WhaleCloudConsoleOpenResult
} from '../../../shared/whale-cloud-console'

export type WhaleProfileApi = {
  /** True when main detected an OS managed policy at birth, before async authStatus resolves. */
  initialManagedDevice?: boolean
  list: () => Promise<WhaleProfileListResult>
  authStatus: () => Promise<WhaleProfileAuthStatus>
  /** Fires when main changed the stored auth status on its own (e.g. a revoked session). */
  onAuthStatusChanged: (callback: () => void) => () => void
  createLocal: (args?: CreateLocalWhaleProfileArgs) => Promise<CreateLocalWhaleProfileResult>
  createCloudLinked: (
    args?: CreateCloudLinkedWhaleProfileArgs
  ) => Promise<CreateCloudLinkedWhaleProfileResult>
  switchProfile: (args: SwitchWhaleProfileArgs) => Promise<SwitchWhaleProfileResult>
  transferProject: (
    args: TransferWhaleProfileProjectArgs
  ) => Promise<TransferWhaleProfileProjectResult>
  findProjectProfiles: (
    args: FindWhaleProfileProjectsByPathArgs
  ) => Promise<FindWhaleProfileProjectsByPathResult>
  connectCurrent: () => Promise<ConnectCurrentWhaleProfileResult>
  signInProgress: () => Promise<WhaleCloudSignInProgress | null>
  onSignInProgressChanged: (
    callback: (progress: WhaleCloudSignInProgress | null) => void
  ) => () => void
  cancelSignIn: () => Promise<void>
  refreshAuth: () => Promise<RefreshCurrentWhaleProfileAuthResult>
  signOutCurrent: () => Promise<SignOutCurrentWhaleProfileResult>
  selectOrg: (args: SelectWhaleProfileOrgArgs) => Promise<SelectWhaleProfileOrgResult>
  /** Opens a web console page in the system browser, signed in when auth issues a ticket. */
  openCloudConsole: (args: WhaleCloudConsoleOpenArgs) => Promise<WhaleCloudConsoleOpenResult>
  accountDeletionPreview: () => Promise<AccountDeletionPreviewResult>
  accountDeletionStart: (args: AccountDeletionStartArgs) => Promise<AccountDeletionStartResult>
}
