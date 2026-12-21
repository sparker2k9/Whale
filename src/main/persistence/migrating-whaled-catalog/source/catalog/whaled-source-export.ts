// Export copies of relay-hosted SSH state without mutating source rows.
import {
  WHALED_MIGRATION_SCROLLBACK_CHUNK_BYTES,
  type WhaledMigrationTerminalScrollbackSnapshot
} from '../../../../../shared/whaled-migration/whaled-migration-scrollback'
import type {
  WhaledMigrationCatalogPayload,
  WhaledMigrationDormantStatePayload,
  WhaledMigrationManifest,
  WhaledMigrationManifestSource
} from '../../../../../shared/whaled-migration/whaled-migration-manifest'
import { assertWhaledMigrationManifestDigest } from '../../../../whaled/migration/whaled-migration-manifest-digest'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import {
  collectWhaledMigrationUntransferredDependencyCensus,
  type WhaledMigrationSourceDependencyCensus
} from '../sessions/whaled-source-dependency-census'
import {
  collectWhaledMigrationSourceDormantState,
  type WhaledMigrationSourceDormantInspection
} from '../dormancy/whaled-source-dormant-state'
import { readWhaledMigrationSourceScrollbackChunk } from '../scrollback/whaled-source-scrollback-state'
import {
  createWhaledMigrationDeltaView,
  type WhaledMigrationDeltaView
} from './whaled-source-delta-view'
import { syncWhaledMigrationScrollbackRetention } from '../scrollback/whaled-source-scrollback-retention'
import { createWhaledMigrationLeaveBehindView } from './whaled-source-leave-behind-view'
import {
  collectWhaledMigrationSourceDrafts,
  type WhaledMigrationSourceDrafts
} from '../worktrees/whaled-source-draft-rename'

type WhaledSourceExportRuntime = Pick<
  StoreRuntimeState,
  'state' | 'terminalScrollbackSnapshotStorage' | 'retainedScrollbackRefsByMigrationId'
>

const whaledSourceExportContext = Symbol('WhaledSourceExportPersistence')

export class WhaledSourceExportPersistence {
  readonly [whaledSourceExportContext]: WhaledSourceExportRuntime

  constructor(runtime: WhaledSourceExportRuntime) {
    this[whaledSourceExportContext] = runtime
  }

  collectWhaledMigrationSourceDormantState(
    source: WhaledMigrationManifestSource,
    catalog: WhaledMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ): WhaledMigrationDormantStatePayload {
    const runtime = this[whaledSourceExportContext]
    return collectWhaledMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId
    ).payload
  }

  /** The export plus what it could not carry, for a move that must refuse rather than drop rows. */
  inspectWhaledMigrationSourceDormantState(
    source: WhaledMigrationManifestSource,
    catalog: WhaledMigrationCatalogPayload,
    destinationEnvironmentId?: string,
    daemonHistoryLeaf?: (tabId: string, leafId: string) => boolean
  ): WhaledMigrationSourceDormantInspection {
    const runtime = this[whaledSourceExportContext]
    return collectWhaledMigrationSourceDormantState(
      runtime.state,
      source,
      catalog,
      runtime.terminalScrollbackSnapshotStorage,
      destinationEnvironmentId,
      daemonHistoryLeaf
    )
  }

  collectWhaledMigrationSourceDrafts(
    manifest: WhaledMigrationManifest
  ): WhaledMigrationSourceDrafts {
    return collectWhaledMigrationSourceDrafts(this[whaledSourceExportContext].state, manifest)
  }

  createWhaledMigrationDeltaView(moved: WhaledMigrationManifest): WhaledMigrationDeltaView {
    return createWhaledMigrationDeltaView(this[whaledSourceExportContext], moved)
  }

  /** Preview "Move anyway" without recording consent. */
  createWhaledMigrationLeaveBehindView(targetId: string): WhaledMigrationDeltaView {
    return createWhaledMigrationLeaveBehindView(this[whaledSourceExportContext], targetId)
  }

  inspectWhaledMigrationUntransferredDependencies(
    manifest: WhaledMigrationManifest
  ): WhaledMigrationSourceDependencyCensus {
    const runtime = this[whaledSourceExportContext]
    return collectWhaledMigrationUntransferredDependencyCensus(
      runtime.state,
      manifest,
      runtime.terminalScrollbackSnapshotStorage
    )
  }

  /** Retain unfinished migrations' snapshots even if their tabs close. */
  syncWhaledMigrationScrollbackRetention(pending: readonly WhaledMigrationManifest[]): void {
    syncWhaledMigrationScrollbackRetention(this[whaledSourceExportContext], pending)
  }

  /** Verify snapshot bytes against the signed manifest so changed buffers cannot be transferred. */
  readWhaledMigrationSourceSnapshotChunk(
    manifest: WhaledMigrationManifest,
    ref: string,
    offset: number
  ): { bytesBase64: string; totalBytes: number; eof: boolean } {
    assertWhaledMigrationManifestDigest(manifest)
    const descriptor: WhaledMigrationTerminalScrollbackSnapshot | undefined =
      manifest.payload.dormantState?.terminalScrollbackSnapshots?.find((entry) => entry.ref === ref)
    if (!descriptor) {
      throw new Error('whaled_migration_source_snapshot_unknown')
    }
    const runtime = this[whaledSourceExportContext]
    return readWhaledMigrationSourceScrollbackChunk({
      state: runtime.state,
      descriptor,
      retained: [...runtime.retainedScrollbackRefsByMigrationId.values()].some((refs) =>
        refs.has(ref)
      ),
      offset,
      length: WHALED_MIGRATION_SCROLLBACK_CHUNK_BYTES,
      storage: runtime.terminalScrollbackSnapshotStorage
    })
  }
}
