import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  getManagedWhaledFenceEnvironmentId,
  managedWhaledServerName
} from '../../../shared/remote-runtime/ssh/managed-whaled-ssh-owner'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { findWhaledMigrationSourceCutoverForTarget } from '../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import { abandonWhaledConversion } from '../../managed-server/migration/cutover/whaled-conversion-abandon'
import { retainWhaledMigrationSource } from '../../persistence/migrating-whaled-catalog/retained-source/whaled-migration-source-retention'
import { enableMovedWhaledAutomationsForTarget } from '../../persistence/migrating-whaled-catalog/retained-source/whaled-migration-moved-automations'
import { hasWhaledTemplate } from '../../whaled/artifact-slots/whaled-artifact-materializer'
import { isWhaledHostUnavailableFixableOnHost } from '../../whaled/diagnostics/whaled-host-unavailable'
import { managedServerUpdateDeps } from '../../ssh/host-server/managed-server-update-deps'
import { ensureWhaledManagedTunnel } from '../../managed-server/lifecycle/whaled-managed-tunnel'
import { verifyWhaledManagedServing } from '../../managed-server/lifecycle/whaled-managed-serving-verify'
import { convertSshTargetToManagedWhaled } from '../../managed-server/lifecycle/whaled-runtime-conversion'
import {
  whaledMigrationDestinationFor,
  whaledServerAutomationEnablerFor,
  whaledServerFolderCatalogFor,
  whaledServerRepositoriesFor
} from '../../managed-server/lifecycle/whaled-runtime-conversion-wiring'
import { createManagedWhaledEnvironment } from '../../managed-server/lifecycle/whaled-runtime-deployment'
import type { HostServerOnConnectDeps } from '../../ssh/host-server/ssh-host-server-on-connect'
import {
  censusSshHostRelaysBeforeSession,
  relayTerminalsOnConnect
} from '../../ssh/legacy-relay/endpoints/ssh-host-relay-terminals-on-connect'
import { requireManagedWhaledInfrastructure } from '../../managed-server/lifecycle/whaled-managed-runtime-context'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { setSshHostServerStatus } from '../../ssh/host-server/ssh-host-server-status'
import { trackSshHostServerEvent } from '../../ssh/host-server/ssh-host-server-telemetry'
import { knownSshHostPlatform } from '../../ssh/remote-host/ssh-host-platform-memo'
import { knownWhaledTunnelTransport } from '../../managed-server/lifecycle/whaled-tunnel-transport-memo'
import { getSshTargetRegistryStore } from '../../ssh/targets/ssh-target-registry'
import { releaseUnreachableWhaledSetup } from '../../managed-server/migration/cutover/whaled-unreachable-setup-release'
import { broadcastSshState } from './ssh-renderer-broadcast'
import { connectInFlight } from './ssh-connect-attempt-registry'
import { startLegacyRelayBridge } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-loaded'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'

export function hostServerOnConnectDeps(userDataPath: string): HostServerOnConnectDeps {
  const registry = getSshTargetRegistryStore()!
  const claims = registry.getWhaledRuntimeClaims()
  const store = registry.getWhaledMigrationSource()
  const appVersion = getAppEnvironment().getVersion()
  const isRegistered = async (environmentId: string): Promise<boolean> =>
    (await listEnvironments(userDataPath)).some((entry) => entry.id === environmentId)
  return {
    // A fence alone may be unfinished setup; only registered servers count.
    managedEnvironmentId: async (target) => {
      const environmentId = getManagedWhaledFenceEnvironmentId(target)
      return environmentId && (await isRegistered(environmentId)) ? environmentId : null
    },
    ensureTunnel: async (environmentId) => {
      await ensureWhaledManagedTunnel(userDataPath, environmentId)
    },
    ensureServing: (environmentId) => verifyWhaledManagedServing(userDataPath, environmentId),
    retainCommittedSource: async (target) => {
      const head = findWhaledMigrationSourceCutoverForTarget(userDataPath, target.id)
      if (head?.phase !== 'destination-committed') {
        return 0
      }
      await retainWhaledMigrationSource(userDataPath, head.migrationId, store)
      // Retry what earlier connects could not reach the server to re-enable.
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === head.destinationEnvironmentId
      )
      return environment
        ? enableMovedWhaledAutomationsForTarget(
            userDataPath,
            target.id,
            whaledServerAutomationEnablerFor(environment)
          )
        : 0
    },
    hasTemplate: hasWhaledTemplate,
    recordedUnavailable: (target) =>
      target.managedServerUnavailable?.appVersion === appVersion
        ? target.managedServerUnavailable.reason
        : null,
    recordUnavailable: (target, reason) => {
      if (!isWhaledHostUnavailableFixableOnHost(reason)) {
        registry.updateTarget(target.id, { managedServerUnavailable: { reason, appVersion } })
      }
    },
    ...managedServerUpdateDeps(userDataPath),
    isEmptyHost: (target) => {
      // An interrupted empty-host deploy passes its own claim, recorded by its provisioning intent.
      const environmentId = getManagedWhaledFenceEnvironmentId(target)
      return claims.preflight(
        target.id,
        environmentId
          ? { environmentId, recorded: target.whaledProvisioning !== undefined }
          : undefined
      ).claimable
    },
    relayTerminals: (target) =>
      relayTerminalsOnConnect({
        store,
        targetId: target.id,
        censusHost: async () =>
          censusSshHostRelaysBeforeSession(
            await requireManagedWhaledInfrastructure().connectionManager.connect(target),
            target.id
          )
      }),
    deploy: (target) =>
      createManagedWhaledEnvironment(userDataPath, {
        name: target.whaledProvisioning?.name ?? managedWhaledServerName(target),
        sshTargetId: target.id
      }),
    convert: async (target, hostProof) => {
      // COMPAT(legacy-relay-bridge): find the panes old relays still run before the tabs remount.
      if (hostProof?.bridged) {
        await startLegacyRelayBridge(target.id)
      }
      const converted = await convertSshTargetToManagedWhaled(userDataPath, {
        sshTargetId: target.id,
        name: managedWhaledServerName(target),
        // The connect's own census already answered; a conversion before any session reuses it.
        censusHost: (host) =>
          hostProof ? Promise.resolve(hostProof) : censusHostRelayTerminalsFor(host)(),
        isBridgedPaneLease: isBridgeableLease,
        // Releasing the direct session here would cancel the connect that requested conversion.
        destinationFor: whaledMigrationDestinationFor,
        serverRepositoriesFor: whaledServerRepositoriesFor,
        serverFolderCatalogFor: whaledServerFolderCatalogFor,
        serverAutomationEnablerFor: whaledServerAutomationEnablerFor
      })
      // A quiet retry's refusal is not the user's attempt, so it keeps their consent.
      const quiet = connectInFlight.get(target.id)?.quiet?.active === true
      if (converted.outcome === 'converted' || (converted.outcome === 'refused' && !quiet)) {
        // Move-anyway consent covers one attempt; retain it on failure so held-fence verification can resume.
        registry.updateTarget(target.id, { managedServerLeaveBehind: undefined })
      }
      return converted
    },
    abandonDeploy: async (target) => {
      const environmentId =
        getManagedWhaledFenceEnvironmentId(target) ??
        getManagedWhaledFenceEnvironmentId(registry.getTarget(target.id))
      if (environmentId && !(await isRegistered(environmentId))) {
        claims.release(target.id, environmentId)
        await claims.flush()
      }
    },
    hasUnfinishedConversion: (target) => {
      const head = findWhaledMigrationSourceCutoverForTarget(userDataPath, target.id)
      return (
        head !== null &&
        !head.supersedesMigrationId &&
        (head.phase === 'source-fenced' || head.phase === 'destination-staged')
      )
    },
    abandonConversion: async (target) => {
      await abandonWhaledConversion({
        userDataPath,
        store,
        claims,
        targetId: target.id,
        destinationFor: whaledMigrationDestinationFor
      })
    },
    isFencedBeforeStaging: (target) =>
      findWhaledMigrationSourceCutoverForTarget(userDataPath, target.id)?.phase === 'source-fenced',
    releaseUnreachableSetup: (target) =>
      releaseUnreachableWhaledSetup({ userDataPath, claims, targetId: target.id }),
    // Read at report time: a deploy or conversion learns the platform while the decision runs.
    report: (target, event) =>
      trackSshHostServerEvent(
        event,
        knownSshHostPlatform(target.id),
        knownWhaledTunnelTransport(target.id)
      ),
    progress: (target, phase) => {
      // Cancelled decisions keep running; their progress must not revive connection status.
      const attempt = connectInFlight.get(target.id)
      if (!attempt || attempt.quiet?.active) {
        return
      }
      setSshHostServerStatus(target.id, { kind: 'setting-up', phase })
      broadcastSshState(target.id, {
        targetId: target.id,
        status: 'connecting',
        error: null,
        reconnectAttempt: 0
      })
    }
  }
}
