import type { z } from 'zod'
import {
  WhaledMigrationCatalogParams,
  WhaledMigrationCatalogReferenceParams,
  WhaledMigrationCommitCatalogParams
} from '../../../../../shared/rpc-contract/host-management/whaled-migration-params'
import { parseWhaledMigrationManifest } from '../../../../../shared/whaled-migration/whaled-migration-manifest-validation'
import { WhaledMigrationSnapshotChunkRequestSchema } from '../../../../../shared/whaled-migration/whaled-migration-scrollback'
import { WhaledMigrationBlobChunkRequestSchema } from '../../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import { assertWhaledMigrationManifestDigest } from '../../../../whaled/migration/whaled-migration-manifest-digest'
import { assertWhaledMigrationSourceServedHere } from '../../../../whaled/migration/whaled-migration-wsl-destination'
import { defineMethod, type RpcContext } from '../../core'

export const WHALED_MIGRATION_METHODS = [
  defineMethod({
    name: 'whaled.migration.stageCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageWhaledMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'whaled.migration.commitCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationCommitCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.commitStagedWhaledMigrationCatalog(migrationManifest(params), {
        signal: context.signal,
        ...(params.expectedBlobs ? { expectedBlobs: params.expectedBlobs } : {})
      })
    }
  }),
  defineMethod({
    name: 'whaled.migration.stageSnapshotChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationSnapshotChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageWhaledMigrationSnapshotChunk(params)
    }
  }),
  // A separate method, not a field on stageSnapshotChunk: an older host would strip the field and
  // stage the bytes as a snapshot.
  defineMethod({
    name: 'whaled.migration.stageBlobChunk',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationBlobChunkRequestSchema,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.stageWhaledMigrationBlobChunk(params)
    }
  }),
  defineMethod({
    name: 'whaled.migration.abortCatalog',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedWhaledMigrationCatalog(migrationManifest(params), {
        signal: context.signal
      })
    }
  }),
  // Why a reference: a source fenced on a manifest no request can carry must still be releasable.
  defineMethod({
    name: 'whaled.migration.abortCatalogByReference',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationCatalogReferenceParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.abortStagedWhaledMigrationCatalogByReference(params, {
        signal: context.signal
      })
    }
  }),
  defineMethod({
    name: 'whaled.migration.catalogState',
    permission: 'host-admin',
    share: 'not-shared',
    params: WhaledMigrationCatalogParams,
    handler: async (params, context) => {
      requireMigrationRuntimeClient(context)
      return context.runtime.getWhaledMigrationCatalogState(migrationManifest(params))
    }
  })
]

function migrationManifest(params: z.infer<typeof WhaledMigrationCatalogParams>) {
  const manifest = parseWhaledMigrationManifest(params.manifest)
  // Raw, not parsed: parsing drops fields this host predates, which a newer client signed.
  assertWhaledMigrationManifestDigest(params.manifest)
  assertWhaledMigrationSourceServedHere(manifest.source)
  return manifest
}

function requireMigrationRuntimeClient(context: RpcContext): void {
  if (context.clientKind !== 'runtime' || !context.pairedDeviceId) {
    throw new Error('whaled_migration_runtime_client_required')
  }
}
