import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { botAccountSwitchBlocker } from '../bots/bot-account-switch-blocker'
import { WhaleAccountService } from '../whale-profiles/whale-account-service'
import { flushUnsavedCloudSessions } from '../whale-profiles/cloud-session/profile-cloud-session-owner'
import { installWhaleServerSignIn, WhaleServerSignIn } from '../whale-profiles/whale-server-sign-in'
import { GoogleConnect, installGoogleConnect } from '../google/google-connect'
import type { BotController } from '../bots/bot-controller'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import type { WhaledRelay } from './whaled-relay'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { whaledServedProfileId } from './whaled-served-profile'
import type * as WhaledConnector from './whaled-connector'
import { scheduleTeamPolicyRefresh } from '../whale-profiles/cloud-auth/team-policy-refresh'

/** The daemon's relay host and its Whale account, which signs the relay in and out. */
export async function installWhaledRelayAndAccount(
  runtime: Parameters<typeof installWhaledWhaleAccount>[0],
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): Promise<WhaledRelay> {
  const { createWhaledRelay } = await import('./whaled-relay')
  const relay = createWhaledRelay(registerCleanup)
  installWhaledWhaleAccount(runtime, relay, registerCleanup)
  return relay
}

/** The daemon's connector host, loaded on first use like its relay. */
export async function installWhaledConnectorHost(
  ...args: Parameters<typeof WhaledConnector.installWhaledConnector>
): Promise<ReturnType<typeof WhaledConnector.installWhaledConnector>> {
  const { installWhaledConnector } = await import('./whaled-connector')
  return installWhaledConnector(...args)
}

/** whaled's Whale account: signed in only through a client that relays the code, never a browser here. */
export function installWhaledWhaleAccount(
  runtime: {
    bots: Pick<BotController, 'list'>
    serveWhaleProfile: (profileId: string) => void
    getConnectorCloud: () => Pick<
      ConnectorCloud,
      'accountChanged' | 'signOutStarted' | 'signOutFinished' | 'signedIn'
    > | null
  },
  relay: Pick<WhaledRelay, 'accountChanged' | 'signOutStarted'>,
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  /** The profile whaled serves, chosen at startup. */
  profileId = whaledServedProfileId()
): void {
  if (profileId) {
    runtime.serveWhaleProfile(profileId)
  }
  const account = new WhaleAccountService({
    openBrowser: async () => {
      throw new Error(
        'This server has no browser. Sign it in from a paired client or `whale auth login`.'
      )
    },
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => runtime.bots,
      profileId: () => profileId
    }),
    // A sign-out or switch on this server stops its relay and connector at once, as on the desktop.
    hooks: {
      onAuthMutation: () => {
        relay.accountChanged()
        runtime.getConnectorCloud()?.accountChanged()
      },
      onSignedIn: () => runtime.getConnectorCloud()?.signedIn(),
      onBeforeSignOut: () => {
        relay.signOutStarted()
        runtime.getConnectorCloud()?.signOutStarted()
      },
      onAfterSignOut: () => runtime.getConnectorCloud()?.signOutFinished()
    }
  })
  const server = new WhaleServerSignIn({ account })
  installWhaleServerSignIn(server)
  server.startDailyRefresh()
  registerCleanup(scheduleTeamPolicyRefresh(account))
  // A rotation saved only in memory would be replayed after restart and end the session family.
  getAppEnvironment().onWillQuit(flushUnsavedCloudSessions)
  registerCleanup(() => installWhaleServerSignIn(null))
  // No browser here: Google sign-in prints its link and takes the pasted address, or a paired desktop's.
  installGoogleConnect(new GoogleConnect())
  registerCleanup(() => installGoogleConnect(null))
}
