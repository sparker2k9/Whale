import { WHALED_MIGRATION_SSH_RELAY_SOURCE_KIND } from '../../../shared/whaled-migration/whaled-migration-source-kind'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { collectWhaledMigrationSourceCatalog } from '../../persistence/migrating-whaled-catalog/source/catalog/whaled-source-catalog'
import type { Store } from '../../persistence/loading-store/store'
import { createWhaledMigrationManifest } from '../../persistence/migrating-whaled-catalog/source/catalog/whaled-migration-manifest-export'
import { IDENTITY_WHALED_MIGRATION_PATH_REWRITER } from '../../persistence/migrating-whaled-catalog/path-rewrite/whaled-migration-path-rewrite'
import type {
  WhaledMigrationSource,
  WhaledMigrationSourceCutoverPort
} from '../../managed-server/migration/cutover/whaled-migration-source'
import { assertWhaledMigrationSourceUnchanged } from './whaled-migration-source-assertions'
import {
  fenceWhaledMigrationSource,
  releaseWhaledMigrationFence,
  resolveWhaledMigrationFence
} from './whaled-migration-source-fence'
import {
  assessWhaledMigrationTerminals,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from './whaled-migration-terminal-gate'
import type { SshTargetWhaledClaims } from '../targets/ssh-target-whaled-claims'
import type { WhaledMigrationPreflightStore } from '../targets/ssh-target-whaled-preflight'
import type { WhaledMigrationPaneLeasePredicate } from './whaled-migration-bridged-panes'

type SshRelayCutoverDeps = {
  userDataPath: string
  store: WhaledMigrationPreflightStore
  claims: SshTargetWhaledClaims
  /** Rebuild copied stores for every check so later edits remain visible. */
  freshSource?: () => WhaledMigrationPreflightStore
  signal?: AbortSignal
}

export function sshRelayMigrationCutoverPort(
  deps: SshRelayCutoverDeps
): WhaledMigrationSourceCutoverPort {
  return {
    verifyFence: (cutover) =>
      assertWhaledMigrationSourceUnchanged(
        { userDataPath: deps.userDataPath, store: deps.freshSource?.() ?? deps.store },
        cutover
      ),
    releaseFence: (cutover) => releaseWhaledMigrationFence(deps, cutover)
  }
}

export function createSshRelayMigrationSource(
  deps: SshRelayCutoverDeps & {
    store: WhaledMigrationPreflightStore &
      Pick<Store, 'getSshRemotePtyLeases' | 'markSshRemotePtyLease'>
    target: SshTarget
    /** Every relay endpoint on the host's account; without it exit can never be proven. */
    censusHost?: CensusHostRelayTerminals | null
    isBridgedPaneLease?: WhaledMigrationPaneLeasePredicate
  }
): WhaledMigrationSource {
  const { userDataPath, store, target } = deps
  return {
    ...sshRelayMigrationCutoverPort(deps),
    kind: WHALED_MIGRATION_SSH_RELAY_SOURCE_KIND,
    journalKey: target.id,
    collectCatalog: () => collectWhaledMigrationSourceCatalog(store, target),
    exportManifest: (options = {}) =>
      createWhaledMigrationManifest(store, target, {
        ...options,
        rewrite: IDENTITY_WHALED_MIGRATION_PATH_REWRITER
      }),
    assessTerminals: () => assessWhaledMigrationTerminals(store, target.id, deps.censusHost),
    retireProvenExitedTerminals: (proof) => retireProvenExitedLeases(store, target.id, proof),
    resolveFence: () => resolveWhaledMigrationFence(userDataPath, target),
    acquireFence: (args) =>
      fenceWhaledMigrationSource({
        userDataPath,
        store,
        claims: deps.claims,
        targetId: target.id,
        isBridgedPaneLease: deps.isBridgedPaneLease,
        ...args
      })
  }
}
