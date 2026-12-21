/** Subtract earlier migrations' currently retained rows/state; export only additions. Never merge overlapping old source copies over server-owned state. */
import type {
  WhaledDeltaMovePreview,
  WhaledDeltaMoveRow
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import type {
  WhaledMigrationCatalogPayload,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import {
  isRetainedWhaledMigrationSourceCutover,
  type WhaledMigrationSourceCutover
} from '../../../../shared/whaled-migration/whaled-migration-source-cutover'

import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import { collectWhaledMigrationSourceCatalog } from '../../../persistence/migrating-whaled-catalog/source/catalog/whaled-source-catalog'
import { listWhaledMigrationCutoverChainForTarget } from '../../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import {
  createWhaledMigrationManifest,
  whaledMigrationCatalogIds,
  type WhaledMigrationCatalogIds
} from '../../../persistence/migrating-whaled-catalog/source/catalog/whaled-migration-manifest-export'
import type { WhaledMigrationSnapshotSource } from '../transfers/whaled-migration-snapshot-coordinator'
import { collectUntransferredDependentBlockers } from '../../../ssh/targets/ssh-target-whaled-dependents'
import type { WhaledMigrationPreflightStore } from '../../../ssh/targets/ssh-target-whaled-preflight'

export type WhaledDeltaSourceStore = WhaledMigrationPreflightStore & WhaledMigrationSnapshotSource

export function unfinishedWhaledDelta(
  chain: readonly WhaledMigrationSourceCutover[]
): WhaledMigrationSourceCutover | null {
  const head = chain.at(-1)
  return head?.supersedesMigrationId &&
    head.phase !== 'source-retired' &&
    !isRetainedWhaledMigrationSourceCutover(head)
    ? head
    : null
}

export function committedWhaledMigrationChain(
  chain: readonly WhaledMigrationSourceCutover[]
): WhaledMigrationSourceCutover[] {
  return (unfinishedWhaledDelta(chain) ? chain.slice(0, -1) : chain).filter(
    (cutover) => cutover.phase === 'destination-committed' || cutover.phase === 'source-retired'
  )
}

export function whaledDeltaSourceStore(
  store: Store,
  target: SshTarget,
  moved: readonly WhaledMigrationSourceCutover[],
  /** Older interrupted deltas may still include server-owned groups. */
  journaled?: WhaledMigrationManifest
): WhaledDeltaSourceStore {
  const ids = whaledMigrationCatalogIds(moved.map((cutover) => cutover.manifest.payload))
  // Never move projects/groups already owned through earlier links.
  const linked = moved.flatMap((cutover) => cutover.linkedRepositoryIds ?? [])
  const linkedGroups = moved.flatMap((cutover) => cutover.linkedProjectGroupIds ?? [])
  const linkedFolders = moved.flatMap((cutover) => cutover.linkedFolderWorkspaceIds ?? [])
  // New rows reference server-owned groups; exporting retained copies could overwrite newer server edits.
  const serverGroups = new Set([...ids.projectGroupIds, ...linkedGroups])
  const exported = new Set(journaled?.payload.projectGroups.map((group) => group.id))
  return whaledSourceStoreWithout(
    store,
    target,
    {
      ...ids,
      repositoryIds: new Set([...ids.repositoryIds, ...linked]),
      folderWorkspaceIds: new Set([...ids.folderWorkspaceIds, ...linkedFolders]),
      projectGroupIds: serverGroups
    },
    moved.at(-1)?.destinationEnvironmentId,
    new Set([...serverGroups].filter((id) => !exported.has(id)))
  )
}

export function whaledSourceStoreWithout(
  store: Store,
  target: SshTarget,
  owned: WhaledMigrationCatalogIds,
  destinationEnvironmentId: string | undefined,
  /** Groups the server's record wins for: never exported, even while a moving row sits in one. */
  serverGroupIds: ReadonlySet<string> = new Set()
): WhaledDeltaSourceStore {
  const ownedNow = createWhaledMigrationManifest(store, target, {
    destinationEnvironmentId,
    onlyCatalog: owned
  })
  const view = store.createWhaledMigrationDeltaView(ownedNow)
  return {
    ...view,
    serverOwnedProjectGroupIds: serverGroupIds,
    getSshTarget: (id) => store.getSshTarget(id),
    getSshRemotePtyLeases: (id) => store.getSshRemotePtyLeases(id),
    readWhaledMigrationSourceSnapshotChunk: (...args) =>
      store.readWhaledMigrationSourceSnapshotChunk(...args)
  }
}

export type WhaledDeltaMovePlan = WhaledDeltaMovePreview & {
  manifest: WhaledMigrationManifest
  moved: WhaledMigrationSourceCutover[]
  head: WhaledMigrationSourceCutover
  resumes: WhaledMigrationSourceCutover | null
  source: WhaledDeltaSourceStore
}

export function planWhaledDeltaMove(
  userDataPath: string,
  store: Store,
  target: SshTarget,
  options: { migrationId?: string; now?: () => Date } = {}
): WhaledDeltaMovePlan {
  const environmentId = target.whaledFence?.environmentId
  if (!environmentId || !target.whaledFence?.sourceChangedAt) {
    throw new Error('whaled_delta_not_changed')
  }
  const chain = listWhaledMigrationCutoverChainForTarget(userDataPath, target.id)
  const resumes = unfinishedWhaledDelta(chain)
  const moved = committedWhaledMigrationChain(chain)
  const head = chain.at(resumes ? -2 : -1)
  if (
    !head ||
    !isRetainedWhaledMigrationSourceCutover(head) ||
    moved.at(-1)?.migrationId !== head.migrationId
  ) {
    throw new Error('whaled_delta_no_retained_migration')
  }
  const source = whaledDeltaSourceStore(store, target, moved, resumes?.manifest)
  const manifest =
    resumes?.manifest ??
    createWhaledMigrationManifest(source, target, {
      migrationId: options.migrationId,
      now: options.now,
      destinationEnvironmentId: environmentId
    })
  const current = collectWhaledMigrationSourceCatalog(store, target)
  return {
    sshTargetId: target.id,
    environmentId,
    added: catalogRows(manifest.payload),
    notReflected: notReflected(
      current,
      moved.map((cutover) => cutover.manifest.payload)
    ),
    blockers: collectUntransferredDependentBlockers(source, manifest),
    manifest,
    moved,
    head,
    resumes,
    source
  }
}

function catalogRows(catalog: WhaledMigrationCatalogPayload): WhaledDeltaMoveRow[] {
  return [
    ...catalog.repositories.map((row) => ({
      kind: 'repository' as const,
      id: row.id,
      label: row.displayName
    })),
    ...catalog.folderWorkspaces.map((row) => ({
      kind: 'folder-workspace' as const,
      id: row.id,
      label: row.name
    })),
    ...catalog.projectGroups.map((row) => ({
      kind: 'project-group' as const,
      id: row.id,
      label: row.name
    }))
  ]
}

/** Rows earlier migrations moved that an older build has since changed or removed. */
function notReflected(
  current: WhaledMigrationCatalogPayload,
  movedPayloads: readonly WhaledMigrationCatalogPayload[]
): WhaledDeltaMovePreview['notReflected'] {
  const latestMoved = new Map<string, { row: WhaledDeltaMoveRow; identity: string }>()
  for (const payload of movedPayloads) {
    for (const row of catalogRows(payload)) {
      latestMoved.set(`${row.kind}:${row.id}`, { row, identity: identityOf(payload, row) })
    }
  }
  const currentByKey = new Map(
    catalogRows(current).map((row) => [`${row.kind}:${row.id}`, identityOf(current, row)])
  )
  const edited: WhaledDeltaMoveRow[] = []
  const removed: WhaledDeltaMoveRow[] = []
  for (const [key, moved] of latestMoved) {
    const identity = currentByKey.get(key)
    if (identity === undefined) {
      removed.push(moved.row)
    } else if (identity !== moved.identity) {
      edited.push(moved.row)
    }
  }
  return { edited, removed }
}

function identityOf(catalog: WhaledMigrationCatalogPayload, row: WhaledDeltaMoveRow): string {
  switch (row.kind) {
    case 'repository': {
      const repo = catalog.repositories.find((entry) => entry.id === row.id)
      return `${repo?.path}\0${repo?.displayName}`
    }
    case 'folder-workspace': {
      const folder = catalog.folderWorkspaces.find((entry) => entry.id === row.id)
      return `${folder?.folderPath}\0${folder?.name}`
    }
    case 'project-group':
      return catalog.projectGroups.find((entry) => entry.id === row.id)?.name ?? ''
  }
}
