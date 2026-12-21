import type {
  WhaledMigrationCatalogAbortResult,
  WhaledMigrationCatalogReference,
  WhaledMigrationCatalogReferenceAbortResult,
  WhaledMigrationCatalogState,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import type { WhaledMigrationBlobDescriptor } from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import type { Store } from '../../../persistence/loading-store/store'

/** A moved history waits while a shell runs in its worktree: that shell would overwrite it. */
type WorktreeHasLiveShells = (worktreeId: string) => boolean

type WhaledMigrationCatalogFlushStore = Partial<Pick<Store, 'flushPendingOrThrowAsync'>>
type WhaledMigrationCatalogStageStore = WhaledMigrationCatalogFlushStore &
  Partial<Pick<Store, 'stageWhaledMigrationCatalog'>>
type WhaledMigrationCatalogCommitStore = WhaledMigrationCatalogFlushStore &
  Partial<Pick<Store, 'commitStagedWhaledMigrationCatalog' | 'installWhaledMigrationReceivedBlobs'>>
type WhaledMigrationCatalogAbortStore = WhaledMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedWhaledMigrationCatalog'>>
type WhaledMigrationCatalogAbortByReferenceStore = WhaledMigrationCatalogFlushStore &
  Partial<Pick<Store, 'abortStagedWhaledMigrationCatalogByReference'>>

export async function stageWhaledMigrationCatalogDurably(args: {
  store: WhaledMigrationCatalogStageStore
  manifest: WhaledMigrationManifest
  signal?: AbortSignal
}): Promise<WhaledMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.stageWhaledMigrationCatalog!(args.manifest)
  await flushMigrationState(args.store, args.signal)
  return result
}

export async function commitStagedWhaledMigrationCatalogDurably(args: {
  store: WhaledMigrationCatalogCommitStore
  manifest: WhaledMigrationManifest
  signal?: AbortSignal
  expectedBlobs?: readonly WhaledMigrationBlobDescriptor[]
  onDurableCommit: () => void
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): Promise<WhaledMigrationCatalogState> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.commitStagedWhaledMigrationCatalog!(
    args.manifest,
    args.expectedBlobs ? { expectedBlobs: args.expectedBlobs } : {}
  )
  await flushMigrationState(args.store, args.signal)
  args.onDurableCommit()
  installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  return result
}

/** After the durable commit, on its retries and state queries; the store load retries too. */
function installReceivedBlobs(
  store: Partial<Pick<Store, 'installWhaledMigrationReceivedBlobs'>>,
  manifest: WhaledMigrationManifest,
  worktreeHasLiveShells: WorktreeHasLiveShells | undefined
): void {
  try {
    store.installWhaledMigrationReceivedBlobs?.(manifest, { worktreeHasLiveShells })
  } catch (error) {
    // The catalog is committed; a failed install keeps its blob for the next retry.
    console.error('[whaled-migration] installing received blobs failed:', error)
  }
}

export async function abortStagedWhaledMigrationCatalogDurably(args: {
  store: WhaledMigrationCatalogAbortStore
  manifest: WhaledMigrationManifest
  signal?: AbortSignal
}): Promise<WhaledMigrationCatalogAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedWhaledMigrationCatalog!(args.manifest)
  // An already-absent retry may follow an in-memory abort whose flush failed.
  if (result.state === 'absent') {
    await flushMigrationState(args.store, args.signal)
    return { ...result, durableAbsent: true }
  }
  return result
}

export async function abortStagedWhaledMigrationCatalogByReferenceDurably(args: {
  store: WhaledMigrationCatalogAbortByReferenceStore
  reference: WhaledMigrationCatalogReference
  signal?: AbortSignal
}): Promise<WhaledMigrationCatalogReferenceAbortResult> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.abortStagedWhaledMigrationCatalogByReference!(args.reference)
  await flushMigrationState(args.store, args.signal)
  // Either answer is flushed first, so a source that cannot re-send the manifest may act on it.
  return result.state === 'absent'
    ? { ...result, durableAbsent: true }
    : { ...result, durableCommitted: true }
}

export function getWhaledMigrationCatalogState(args: {
  store: Partial<
    Pick<Store, 'getWhaledMigrationCatalogState' | 'installWhaledMigrationReceivedBlobs'>
  >
  manifest: WhaledMigrationManifest
  worktreeHasLiveShells?: WorktreeHasLiveShells
}): WhaledMigrationCatalogState {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  const result = args.store.getWhaledMigrationCatalogState!(args.manifest)
  if (result.state === 'committed') {
    installReceivedBlobs(args.store, args.manifest, args.worktreeHasLiveShells)
  }
  return result
}

function flushMigrationState(
  store: WhaledMigrationCatalogFlushStore,
  signal?: AbortSignal
): Promise<void> {
  // SAFETY: Returned or mutable Store slots retain their original native missing-method failure.
  return store.flushPendingOrThrowAsync!({
    signal,
    drainToStableGeneration: false
  })
}
