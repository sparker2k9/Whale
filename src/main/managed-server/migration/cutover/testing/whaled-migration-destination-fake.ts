import { vi, type Mock } from 'vitest'
import type {
  WhaledMigrationCatalogState,
  WhaledMigrationManifest
} from '../../../../../shared/whaled-migration/whaled-migration-manifest'
import { parseWhaledMigrationManifest } from '../../../../../shared/whaled-migration/whaled-migration-manifest-validation'
import { advertisedWhaledMigrationDestinationCapabilities } from '../../../../whaled/migration/whaled-migration-destination-capabilities'
import { assertWhaledMigrationManifestDigest } from '../../../../whaled/migration/whaled-migration-manifest-digest'
import type { Store } from '../../../../persistence/loading-store/store'
import type { WhaledMigrationDestinationCatalog } from '../whaled-migration-cutover-coordinator'

type Catalog = WhaledMigrationDestinationCatalog

export type FakeWhaledMigrationDestination = { commits: number } & {
  [Method in keyof Catalog]: Mock<Catalog[Method]>
}

/** Model idempotent stage and receipt-keyed commit with separate catalog state for each migration, including later deltas. */
export function fakeWhaledMigrationDestination(): FakeWhaledMigrationDestination {
  const states = new Map<string, 'absent' | 'staged' | 'committed'>()
  const stateOf = (manifest: Pick<WhaledMigrationManifest, 'migrationId'>) =>
    states.get(manifest.migrationId) ?? 'absent'
  const view = (manifest: WhaledMigrationManifest): WhaledMigrationCatalogState => {
    const state = stateOf(manifest)
    const base = { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 }
    if (state === 'committed') {
      return {
        ...base,
        state,
        receipt: {
          version: 1,
          migrationId: manifest.migrationId,
          manifestSha256: manifest.manifestSha256,
          source: manifest.source,
          importedAt: '2026-10-01T00:00:00.000Z',
          repositoryIds: [],
          projectGroupIds: [],
          folderWorkspaceIds: []
        }
      }
    }
    return state === 'staged'
      ? { ...base, state, stagedAt: '2026-10-01T00:00:00.000Z', snapshotUploads: [] }
      : { ...base, state }
  }
  const destination: FakeWhaledMigrationDestination = {
    commits: 0,
    readState: vi.fn<Catalog['readState']>(async (manifest: WhaledMigrationManifest) =>
      view(manifest)
    ),
    stage: vi.fn<Catalog['stage']>(async (manifest: WhaledMigrationManifest) => {
      if (stateOf(manifest) === 'absent') {
        states.set(manifest.migrationId, 'staged')
      }
      return view(manifest)
    }),
    commit: vi.fn<Catalog['commit']>(async (manifest: WhaledMigrationManifest) => {
      if (stateOf(manifest) === 'staged') {
        states.set(manifest.migrationId, 'committed')
        destination.commits += 1
      }
      return view(manifest)
    }),
    abort: vi.fn<Catalog['abort']>(async (manifest: WhaledMigrationManifest) => {
      const aborted = stateOf(manifest) === 'staged'
      if (aborted) {
        states.set(manifest.migrationId, 'absent')
      }
      return { ...view(manifest), aborted, ...(aborted ? {} : { durableAbsent: true as const }) }
    }),
    abortByReference: vi.fn<Catalog['abortByReference']>(async (manifest) => {
      const identity = {
        migrationId: manifest.migrationId,
        manifestSha256: manifest.manifestSha256
      }
      if (stateOf(manifest) === 'committed') {
        return { ...identity, state: 'committed', aborted: false }
      }
      const aborted = stateOf(manifest) === 'staged'
      states.delete(manifest.migrationId)
      return { ...identity, state: 'absent', aborted, durableAbsent: true }
    }),
    stageChunk: vi.fn<Catalog['stageChunk']>(),
    readCapabilities: vi.fn<Catalog['readCapabilities']>(async () => []),
    stageBlobChunk: vi.fn<Catalog['stageBlobChunk']>()
  }
  return destination
}

/** A host server's real import, behind manifests sent as the RPC handler receives them. */
export function storeBackedWhaledMigrationDestination(server: Store): Catalog {
  const sent = (manifest: WhaledMigrationManifest): WhaledMigrationManifest => {
    const raw = JSON.parse(JSON.stringify(manifest))
    assertWhaledMigrationManifestDigest(raw)
    return parseWhaledMigrationManifest(raw)
  }
  return {
    readState: async (manifest) => server.getWhaledMigrationCatalogState(sent(manifest)),
    stage: async (manifest) => server.stageWhaledMigrationCatalog(sent(manifest)),
    commit: async (manifest) => server.commitStagedWhaledMigrationCatalog(sent(manifest)),
    abort: async (manifest) => {
      const result = server.abortStagedWhaledMigrationCatalog(sent(manifest))
      return result.aborted ? result : { ...result, durableAbsent: true as const }
    },
    abortByReference: async (reference) =>
      server.abortStagedWhaledMigrationCatalogByReference(reference),
    stageChunk: async (request) => server.stageWhaledMigrationSnapshotChunk(request),
    readCapabilities: async () => advertisedWhaledMigrationDestinationCapabilities(),
    stageBlobChunk: async (request) => server.stageWhaledMigrationBlobChunk(request)
  }
}
