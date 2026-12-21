import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import {
  getPreferredPairingOffer,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { disconnectRegisteredSshTarget } from '../../ipc/ssh/ssh-session-teardown'
import type { WhaledMigrationDestinationCatalog } from '../migration/cutover/whaled-migration-cutover-coordinator'
import {
  abortRemoteWhaledMigrationCatalog,
  commitRemoteWhaledMigrationCatalog,
  readRemoteWhaledMigrationCatalogState,
  stageRemoteWhaledMigrationCatalog
} from '../migration/catalog/whaled-migration-catalog-client'
import {
  listRemoteWhaledRepositories,
  type WhaledServerRepository
} from '../migration/linking/whaled-server-repositories'
import {
  stageRemoteWhaledMigrationBlobChunk,
  stageRemoteWhaledMigrationSnapshotChunk
} from '../migration/transfers/whaled-migration-chunk-client'
import { readRemoteWhaledMigrationCapabilities } from '../migration/catalog/whaled-migration-capabilities-client'
import { abortRemoteWhaledMigrationCatalogByReference } from '../migration/catalog/whaled-migration-catalog-reference-client'
import {
  enableRemoteWhaledAutomation,
  type EnableServerAutomation
} from '../../persistence/migrating-whaled-catalog/retained-source/whaled-migration-moved-automations'
import { censusHostRelayTerminalsFor } from '../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import { isBridgeableLease } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-leases'
import type { WhaledManagedConversionArgs } from './whaled-runtime-conversion'

import {
  listRemoteWhaledFolderCatalog,
  type WhaledServerFolderCatalog
} from '../migration/linking/whaled-server-folder-workspaces'

export function whaledMigrationDestinationFor(
  environment: KnownRuntimeEnvironment
): WhaledMigrationDestinationCatalog {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return {
    readState: (manifest) => readRemoteWhaledMigrationCatalogState(pairingCode, manifest, options),
    stage: (manifest) => stageRemoteWhaledMigrationCatalog(pairingCode, manifest, options),
    commit: (manifest) => commitRemoteWhaledMigrationCatalog(pairingCode, manifest, options),
    abort: (manifest) => abortRemoteWhaledMigrationCatalog(pairingCode, manifest, options),
    abortByReference: (manifest) =>
      abortRemoteWhaledMigrationCatalogByReference(pairingCode, manifest, options),
    stageChunk: (request) => stageRemoteWhaledMigrationSnapshotChunk(pairingCode, request, options),
    readCapabilities: () => readRemoteWhaledMigrationCapabilities(pairingCode, options),
    stageBlobChunk: (request) => stageRemoteWhaledMigrationBlobChunk(pairingCode, request, options)
  }
}

export function whaledServerRepositoriesFor(
  environment: KnownRuntimeEnvironment
): Promise<WhaledServerRepository[]> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteWhaledRepositories(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function whaledServerFolderCatalogFor(
  environment: KnownRuntimeEnvironment
): Promise<WhaledServerFolderCatalog> {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  return listRemoteWhaledFolderCatalog(
    pairingCode,
    environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  )
}

export function whaledServerAutomationEnablerFor(
  environment: KnownRuntimeEnvironment
): EnableServerAutomation {
  const pairingCode = encodePairingOffer(getPreferredPairingOffer(environment))
  const options = environment.runtimeId ? { expectedRuntimeId: environment.runtimeId } : {}
  return (automation) => enableRemoteWhaledAutomation(pairingCode, automation, options)
}

export function conversionCollaborators(): Pick<
  WhaledManagedConversionArgs,
  | 'destinationFor'
  | 'serverRepositoriesFor'
  | 'serverFolderCatalogFor'
  | 'serverAutomationEnablerFor'
  | 'censusHost'
  | 'isBridgedPaneLease'
  | 'releaseDirectSession'
> {
  return {
    destinationFor: whaledMigrationDestinationFor,
    serverRepositoriesFor: whaledServerRepositoriesFor,
    serverFolderCatalogFor: whaledServerFolderCatalogFor,
    serverAutomationEnablerFor: whaledServerAutomationEnablerFor,
    censusHost: (target) => censusHostRelayTerminalsFor(target)(),
    isBridgedPaneLease: isBridgeableLease,
    releaseDirectSession: disconnectRegisteredSshTarget
  }
}
