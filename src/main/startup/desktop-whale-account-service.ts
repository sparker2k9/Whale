import { WhaleAccountService } from '../whale-profiles/whale-account-service'
import { botAccountSwitchBlocker } from '../bots/bot-account-switch-blocker'
import { mainProcessConnectorCloud, refreshSharedBotHosts } from './cloud-startup/cloud-lifecycle'
import { mainProcessState as state } from './main-process-state'
import { redeclarePairedDesktopAccounts } from '../ipc/runtime-environments/connections/runtime-environment-request-connections'
import { broadcastWhaleProfileAuthStatusChanged } from '../ipc/profiles/whale-profile-auth-status-broadcast'
import { scheduleTeamPolicyRefresh } from '../whale-profiles/cloud-auth/team-policy-refresh'
import { demandBotSubsystemsIfSignedIn } from '../core-desktop/bot-subsystems-demand'

export function createDesktopWhaleAccountService(
  openBrowser: (url: string) => Promise<void>
): WhaleAccountService {
  const account = new WhaleAccountService({
    openBrowser,
    accountBoundLinks: botAccountSwitchBlocker({
      bots: () => state.core.runtime?.bots ?? null,
      profileId: () => state.activeWhaleProfile?.profile.id ?? null
    }),
    hooks: {
      onAuthMutation: () => {
        // An auth change retries relay installation after launch-time failure.
        state.core.relayHost?.accountChanged()
        mainProcessConnectorCloud()?.accountChanged()
        demandBotSubsystemsIfSignedIn()
        refreshSharedBotHosts()
        redeclarePairedDesktopAccounts()
        broadcastWhaleProfileAuthStatusChanged()
      },
      onSignedIn: () => mainProcessConnectorCloud()?.signedIn(),
      // Only sign-out fences paired phones; reasonless quit/relaunch must not look like logout.
      onBeforeSignOut: () => {
        state.core.relayHost?.signOutStarted()
        mainProcessConnectorCloud()?.signOutStarted()
        // Sharing hides now, not once the logout request returns.
        refreshSharedBotHosts()
      },
      onAfterSignOut: () => {
        mainProcessConnectorCloud()?.signOutFinished()
        refreshSharedBotHosts()
        redeclarePairedDesktopAccounts()
        // A runtime RPC sign-out has no renderer caller to take the new status.
        broadcastWhaleProfileAuthStatusChanged()
      }
    }
  })
  state.core.stopTeamPolicyRefresh?.()
  state.core.stopTeamPolicyRefresh = scheduleTeamPolicyRefresh(account)
  return account
}
