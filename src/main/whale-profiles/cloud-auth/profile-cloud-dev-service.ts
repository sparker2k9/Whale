import type {
  CreateCloudLinkedWhaleProfileArgs,
  WhaleProfileListState
} from '../../../shared/whale-profiles/whale-profiles'
import type { ActiveWhaleProfileState } from '../profile-index-store'
import { createCloudLinkedWhaleProfileRecord, linkWhaleProfileToCloud } from './profile-cloud-index'
import { readCloudSession, signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { createDevWhaleCloudSession } from './profile-cloud-dev-auth'

type DevCreateProfileResult =
  | {
      status: 'created'
      list: Awaited<ReturnType<typeof createCloudLinkedWhaleProfileRecord>>
    }
  | { status: 'reconnect-required' }

type DevMutationResult =
  | {
      status: 'updated'
      list: WhaleProfileListState
    }
  | { status: 'reconnect-required' }

export function connectDevWhaleCloudProfile(
  active: ActiveWhaleProfileState,
  userDataPath: string
): WhaleProfileListState {
  const session = createDevWhaleCloudSession({ localProfileId: active.profile.id })
  signInCloudSession(active.profile.id, userDataPath, session)
  return linkWhaleProfileToCloud(
    active.profile.id,
    session.cloud,
    userDataPath,
    session.capabilities
  )
}

export async function createDevCloudLinkedWhaleProfile(
  active: ActiveWhaleProfileState,
  userDataPath: string,
  args: CreateCloudLinkedWhaleProfileArgs,
  initialize?: (profileId: string) => void | Promise<void>
): Promise<DevCreateProfileResult> {
  if (readCloudSession(active.profile.id, userDataPath).status !== 'found') {
    return { status: 'reconnect-required' }
  }
  const session = createDevWhaleCloudSession({ orgId: args.orgId })
  const list = await createCloudLinkedWhaleProfileRecord(
    session.cloud,
    { name: args.name, capabilities: session.capabilities },
    userDataPath,
    (profileId) => signInCloudSession(profileId, userDataPath, session),
    initialize
  )
  return { status: 'created', list }
}

export function refreshDevWhaleCloudProfile(
  active: ActiveWhaleProfileState,
  userDataPath: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevWhaleCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId: active.profile.cloud.activeOrgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkWhaleProfileToCloud(
      active.profile.id,
      session.cloud,
      userDataPath,
      session.capabilities
    )
  }
}

export function selectDevWhaleCloudOrg(
  active: ActiveWhaleProfileState,
  userDataPath: string,
  orgId: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevWhaleCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkWhaleProfileToCloud(
      active.profile.id,
      session.cloud,
      userDataPath,
      session.capabilities
    )
  }
}
