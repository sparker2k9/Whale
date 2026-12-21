import type {
  WhaledMigrationCatalogAbortResult,
  WhaledMigrationCatalogReference,
  WhaledMigrationCatalogReferenceAbortResult,
  WhaledMigrationCatalogState,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import type {
  WhaledMigrationSnapshotChunkRequest,
  WhaledMigrationSnapshotChunkResult
} from '../../../../shared/whaled-migration/whaled-migration-scrollback'
import type {
  WhaledMigrationBlobChunkRequest,
  WhaledMigrationBlobChunkResult,
  WhaledMigrationBlobDescriptor
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import {
  abortStagedWhaledMigrationCatalogByReferenceDurably,
  abortStagedWhaledMigrationCatalogDurably,
  commitStagedWhaledMigrationCatalogDurably,
  getWhaledMigrationCatalogState,
  stageWhaledMigrationCatalogDurably
} from './whaled-migration-catalog-import'
import { WhaleRuntimeWithTerminalTurnStops } from '../../terminal/stop/terminal-turn-stop-request'
import type { RuntimeStore } from '../../construction/runtime-store-contract'

type MigrationStoreKey =
  | 'stageWhaledMigrationCatalog'
  | 'commitStagedWhaledMigrationCatalog'
  | 'stageWhaledMigrationSnapshotChunk'
  | 'stageWhaledMigrationBlobChunk'
  | 'abortStagedWhaledMigrationCatalog'
  | 'abortStagedWhaledMigrationCatalogByReference'
  | 'getWhaledMigrationCatalogState'
  | 'flushPendingOrThrowAsync'

export abstract class WhaleRuntimeWithMigrationCatalog extends WhaleRuntimeWithTerminalTurnStops {
  async stageWhaledMigrationCatalog(
    manifest: WhaledMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<WhaledMigrationCatalogState> {
    return stageWhaledMigrationCatalogDurably({
      store: this.requireMigrationStore('stageWhaledMigrationCatalog', 'flushPendingOrThrowAsync'),
      manifest,
      signal: options.signal
    })
  }

  async commitStagedWhaledMigrationCatalog(
    manifest: WhaledMigrationManifest,
    options: {
      signal?: AbortSignal
      expectedBlobs?: readonly WhaledMigrationBlobDescriptor[]
    } = {}
  ): Promise<WhaledMigrationCatalogState> {
    return commitStagedWhaledMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'commitStagedWhaledMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal,
      expectedBlobs: options.expectedBlobs,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells,
      onDurableCommit: () => {
        this.invalidateResolvedWorktreeCache()
        this.notifyReposChanged()
      }
    })
  }

  stageWhaledMigrationSnapshotChunk(
    request: WhaledMigrationSnapshotChunkRequest
  ): WhaledMigrationSnapshotChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageWhaledMigrationSnapshotChunk')
      .stageWhaledMigrationSnapshotChunk!(request)
  }

  stageWhaledMigrationBlobChunk(
    request: WhaledMigrationBlobChunkRequest
  ): WhaledMigrationBlobChunkResult {
    // SAFETY: The virtual Store may differ from the checked Store; preserve its native failure.
    return this.requireMigrationStore('stageWhaledMigrationBlobChunk')
      .stageWhaledMigrationBlobChunk!(request)
  }

  async abortStagedWhaledMigrationCatalog(
    manifest: WhaledMigrationManifest,
    options: { signal?: AbortSignal } = {}
  ): Promise<WhaledMigrationCatalogAbortResult> {
    return abortStagedWhaledMigrationCatalogDurably({
      store: this.requireMigrationStore(
        'abortStagedWhaledMigrationCatalog',
        'flushPendingOrThrowAsync'
      ),
      manifest,
      signal: options.signal
    })
  }

  async abortStagedWhaledMigrationCatalogByReference(
    reference: WhaledMigrationCatalogReference,
    options: { signal?: AbortSignal } = {}
  ): Promise<WhaledMigrationCatalogReferenceAbortResult> {
    return abortStagedWhaledMigrationCatalogByReferenceDurably({
      store: this.requireMigrationStore(
        'abortStagedWhaledMigrationCatalogByReference',
        'flushPendingOrThrowAsync'
      ),
      reference,
      signal: options.signal
    })
  }

  getWhaledMigrationCatalogState(manifest: WhaledMigrationManifest): WhaledMigrationCatalogState {
    return getWhaledMigrationCatalogState({
      store: this.requireMigrationStore('getWhaledMigrationCatalogState'),
      manifest,
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  /** Install deferred migrated history after host-shell discovery; unanswered inventory retries on the next catalog query. */
  async installPendingWhaledMigrationShellHistory(): Promise<void> {
    const store = this.store
    // Every daemon start calls this; no pending blobs must cost no inventory.
    if (
      !store?.installPendingWhaledMigrationReceivedBlobs ||
      !store.hasPendingWhaledMigrationShellHistory?.()
    ) {
      return
    }
    // Inventory first to find restart-surviving shells; real worktrees preserve their restored orchestration receipts.
    if (
      this.ptyController?.listProcesses &&
      !(await this.refreshPtyWorktreeRecordsWithControllerInventory([
        ...(await this.getResolvedWorktreeMap()).values()
      ]))
    ) {
      console.warn('[whaled-migration] shell history waits: the terminal inventory did not answer')
      return
    }
    store.installPendingWhaledMigrationReceivedBlobs({
      worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
    })
  }

  override onPtyExit(
    ...args: Parameters<WhaleRuntimeWithTerminalTurnStops['onPtyExit']>
  ): ReturnType<WhaleRuntimeWithTerminalTurnStops['onPtyExit']> {
    const worktreeId = this.ptysById.get(args[0])?.worktreeId
    const result = super.onPtyExit(...args)
    if (worktreeId) {
      try {
        this.store?.installDeferredWhaledMigrationShellHistory?.(worktreeId, {
          worktreeHasLiveShells: this.migrationWorktreeHasLiveShells
        })
      } catch (error) {
        console.error('[whaled-migration] installing deferred shell history failed:', error)
      }
    }
    return result
  }

  // Migrated history belongs here; same-id SSH twins never write it.
  private readonly migrationWorktreeHasLiveShells = (worktreeId: string): boolean =>
    this.getLivePtyIdsForWorktree(worktreeId, 'every', undefined, { resolvedConnectionId: null })
      .size > 0

  // Check the captured Store, not a potentially different virtual return.
  private requireMigrationStore(...methods: MigrationStoreKey[]): RuntimeStore {
    const store = this.store
    if (!store || methods.some((method) => typeof store[method] !== 'function')) {
      throw new Error('runtime_unavailable')
    }
    return this.requireStore()
  }
}
