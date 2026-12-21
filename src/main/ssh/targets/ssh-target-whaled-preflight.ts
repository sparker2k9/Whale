/** Read-only export preflight: catalog rows and representable dormant state can migrate; ownership, live leases and untransferred dependencies block. */
import { isLiveSshPtyLease } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../persistence/loading-store/store'
import type {
  WhaledMigrationBlocker,
  WhaledMigrationPreflight
} from '../../../shared/whaled-migration/whaled-migration-preflight'
import {
  createWhaledMigrationManifest,
  type WhaledMigrationExportStore
} from '../../persistence/migrating-whaled-catalog/source/catalog/whaled-migration-manifest-export'
import {
  collectTargetCatalogBlockers,
  resolveWhaledPreflightTarget
} from './ssh-target-whaled-claims'
import { collectUntransferredDependentBlockers } from './ssh-target-whaled-dependents'
import {
  preservesWhaledMigrationBridgedPanes,
  type WhaledMigrationPaneLeasePredicate
} from '../migration-source/whaled-migration-bridged-panes'

export type WhaledMigrationPreflightStore = WhaledMigrationExportStore &
  Pick<
    Store,
    'getSshTarget' | 'getSshRemotePtyLeases' | 'inspectWhaledMigrationUntransferredDependencies'
  >

/** `owner` passes the environment's own fence only when its migration journal is on disk. */
export function preflightWhaledMigrationExport(
  store: WhaledMigrationPreflightStore,
  targetId: string,
  owner?: { environmentId: string; recorded: boolean },
  /** COMPAT(legacy-relay-bridge): leases a bridged proof left running for the bridge. */
  bridgedPtyIds: readonly string[] = []
): WhaledMigrationPreflight {
  const resolved = resolveWhaledPreflightTarget(store, targetId, owner)
  if ('result' in resolved) {
    return resolved.result
  }
  const { target } = resolved
  const blockers: WhaledMigrationBlocker[] = [...collectTargetCatalogBlockers(store, target)]
  const terminalLeases = store
    .getSshRemotePtyLeases(targetId)
    .filter((lease) => isLiveSshPtyLease(lease) && !bridgedPtyIds.includes(lease.ptyId))
    .map(({ ptyId, worktreeId, tabId, leafId, state, updatedAt }) => ({
      ptyId,
      worktreeId,
      tabId,
      leafId,
      state,
      updatedAt
    }))
  if (terminalLeases.length > 0) {
    // A relay PTY cannot move to whaled; its work must finish first.
    blockers.push({
      code: 'whaled_migration_direct_ssh_terminal_leases',
      category: 'live-or-unverifiable',
      terminalLeases
    })
  }
  blockers.push(
    ...collectUntransferredDependentBlockers(store, createWhaledMigrationManifest(store, target))
  )
  return {
    targetId,
    targetLabel: target.label,
    claimable: !blockers.some(isBlockingWhaledMigrationBlocker),
    blockers
  }
}

/** Confirmed Move anyway can leave saved state, but desktop drafts that cannot be left still block. */
export function leaveBehindClearsWhaledMigrationBlockers(
  store: WhaledMigrationPreflightStore & Pick<Store, 'createWhaledMigrationLeaveBehindView'>,
  targetId: string,
  bridgedPtyIds: readonly string[] = [],
  isBridgedPaneLease?: WhaledMigrationPaneLeasePredicate
): boolean {
  const view = store.createWhaledMigrationLeaveBehindView(targetId)
  const preflight = preflightWhaledMigrationExport(
    {
      ...view,
      getSshTarget: (id) => store.getSshTarget(id),
      getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id)
    },
    targetId,
    undefined,
    bridgedPtyIds
  )
  const target = store.getSshTarget(targetId)
  return (
    preflight.claimable &&
    target !== undefined &&
    preservesWhaledMigrationBridgedPanes(
      createWhaledMigrationManifest(view, target).payload,
      store.getSshRemotePtyLeases(targetId),
      bridgedPtyIds,
      isBridgedPaneLease
    )
  )
}

/** Only saved state blocks: a confirmed "Move anyway" may leave it on this desktop. */
export function onlyLeavableWhaledMigrationBlockers(
  blockers: readonly WhaledMigrationBlocker[]
): boolean {
  const blocking = blockers.filter(isBlockingWhaledMigrationBlocker)
  return (
    blocking.length > 0 &&
    blocking.every((blocker) => blocker.code === 'whaled_migration_dependent_state')
  )
}

export function isBlockingWhaledMigrationBlocker(blocker: WhaledMigrationBlocker): boolean {
  return (
    blocker.category !== 'drainable-static-state' &&
    blocker.code !== 'whaled_migration_saved_port_forwards'
  )
}
