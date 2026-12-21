// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest'
import { publishBots, stampBotHost } from '@/lib/bot-catalog-snapshot'
import { refreshBotHostWhaleAccount } from '@/lib/bot-host-whale-account'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { WhaleAccountServerStatus } from '../../../../../shared/whale-account-server-sign-in'
import type { WhaleProfileAuthStatus } from '../../../../../shared/whale-profiles/whale-profiles'
import { initialSlackSetupStep } from './slack-setup-step'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))

const localBot: Bot = {
  id: 'scout',
  name: 'Scout',
  hostId: 'local',
  folder: 'release',
  folderWorkspaceId: 'fw-release',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}
const bot = stampBotHost('runtime:build-box', localBot)
const email = 'owner@example.test'
const signedIn: WhaleAccountServerStatus = {
  state: 'signed-in',
  userId: 'owner',
  email,
  storage: { kind: 'os-keychain' }
}
const signedOut: WhaleAccountServerStatus = {
  state: 'signed-out',
  storage: { kind: 'os-keychain' }
}
const desktopAuth: WhaleProfileAuthStatus = {
  state: 'connected',
  configured: true,
  activeProfileId: 'local',
  persistence: 'encrypted',
  cloud: { cloudProfileId: 'profile', userId: 'owner', email, linkedAt: 1 }
}

afterEach(() => {
  publishBots([])
  useAppStore.setState({ whaleProfileAuthStatus: null })
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('offers all desktop workspaces using an account read sent after Slack setup starts', async () => {
  publishBots([
    { ...localBot, slack: { appId: 'A1', teamId: 'T1' } },
    { ...localBot, id: 'release', slack: { appId: 'A2', teamId: 'T2' } }
  ])
  useAppStore.setState({ whaleProfileAuthStatus: desktopAuth })
  vi.stubGlobal('api', {
    whaleProfiles: { authStatus: async () => desktopAuth }
  })
  const oldRead = Promise.withResolvers<WhaleAccountServerStatus>()
  vi.mocked(callRuntimeRpc).mockReturnValueOnce(oldRead.promise).mockResolvedValueOnce(signedIn)
  const earlier = refreshBotHostWhaleAccount(bot.hostId)
  const step = initialSlackSetupStep(bot, { state: 'not_created' }, undefined, undefined, undefined)
  oldRead.resolve(signedOut)
  await earlier

  expect(await step).toMatchObject({
    kind: 'pick',
    teamIds: ['T1', 'T2'],
    sharedAccountId: 'owner'
  })

  const newRead = Promise.withResolvers<WhaleAccountServerStatus>()
  vi.mocked(callRuntimeRpc).mockReturnValueOnce(newRead.promise)
  const retry = initialSlackSetupStep(
    bot,
    { state: 'not_created' },
    undefined,
    undefined,
    undefined
  )
  await vi.waitFor(() => expect(callRuntimeRpc).toHaveBeenCalledTimes(3))
  useAppStore.setState({
    whaleProfileAuthStatus: { ...desktopAuth, state: 'local', cloud: undefined }
  })
  newRead.resolve(signedIn)

  expect(await retry).toMatchObject({ kind: 'token' })

  useAppStore.setState({ whaleProfileAuthStatus: desktopAuth })
  vi.mocked(callRuntimeRpc).mockResolvedValueOnce({ ...signedIn, userId: undefined })
  expect(
    await initialSlackSetupStep(bot, { state: 'not_created' }, undefined, undefined, undefined)
  ).toMatchObject({ kind: 'token' })
})

it.each(['local auth', 'pending host read'] as const)(
  'starts no account read after setup closes during %s',
  async (closeDuring) => {
    publishBots([{ ...localBot, slack: { appId: 'A1', teamId: 'T1' } }])
    useAppStore.setState({ whaleProfileAuthStatus: desktopAuth })
    const own = Promise.withResolvers<WhaleProfileAuthStatus>()
    const old = Promise.withResolvers<WhaleAccountServerStatus>()
    const rpc = vi.mocked(callRuntimeRpc).mockReturnValue(old.promise)
    vi.stubGlobal('api', { whaleProfiles: { authStatus: () => own.promise } })
    const earlier =
      closeDuring === 'pending host read' ? refreshBotHostWhaleAccount(bot.hostId) : null
    const setup = new AbortController()
    const step = initialSlackSetupStep(
      bot,
      { state: 'not_created' },
      undefined,
      undefined,
      undefined,
      setup.signal
    )
    if (earlier) {
      own.resolve(desktopAuth)
      await own.promise
    }
    setup.abort()
    own.resolve(desktopAuth)
    old.resolve(signedIn)
    await earlier

    expect(await step).toMatchObject({ kind: 'token' })
    expect(rpc).toHaveBeenCalledTimes(earlier ? 1 : 0)
  }
)

it('does not pin Connect Slack to a removed old team when cloud still has a stale created app', async () => {
  const staleCloud = { state: 'created' as const, teamId: 'T-OLD', appId: 'A-OLD' }
  expect(
    await initialSlackSetupStep(localBot, staleCloud, undefined, undefined, undefined)
  ).toEqual({ kind: 'token', reconnect: false, error: null })

  // Another bot on this computer is in an active workspace: offer that instead of the removed one.
  publishBots([{ ...localBot, id: 'other', slack: { appId: 'A-NEW', teamId: 'T-NEW' } }])
  expect(
    await initialSlackSetupStep(localBot, staleCloud, undefined, undefined, undefined)
  ).toMatchObject({ kind: 'prepare', teamId: 'T-NEW', update: false })

  // Naming the workspace explicitly (e.g. Finish setup on its card) still resumes that workspace.
  expect(
    await initialSlackSetupStep(localBot, staleCloud, 'T-OLD', undefined, undefined)
  ).toMatchObject({ kind: 'prepare', teamId: 'T-OLD', update: false })
})
