import { createHash, randomUUID } from 'node:crypto'

import {
  WHALED_MIGRATION_MANIFEST_VERSION,
  parseWhaledMigrationManifest
} from '../../../../../shared/whaled-migration/whaled-migration-manifest-validation'

import type {
  WhaledMigrationCatalogPayload,
  WhaledMigrationManifest
} from '../../../../../shared/whaled-migration/whaled-migration-manifest'

import {
  WHALED_MIGRATION_BLOB_KIND_CONTRACTS,
  type WhaledMigrationBlobDescriptor
} from '../../../../../shared/whaled-migration/whaled-migration-blob-transfer'

import {
  whaledMigrationAutomationRunHistoryBlob,
  serializeWhaledMigrationAutomationRunHistory,
  withWhaledMigrationAutomationRunHistory
} from '../../../../../shared/whaled-migration/whaled-migration-automation-run-history'

import type { SshTarget } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../loading-store/store'
import { collectWhaledMigrationSourceCatalog } from './whaled-source-catalog'
import { computeWhaledMigrationManifestSha256 } from '../../../../whaled/migration/whaled-migration-manifest-digest'
import {
  IDENTITY_WHALED_MIGRATION_PATH_REWRITER,
  rewriteWhaledMigrationPayloadPaths,
  type WhaledMigrationPathRewriter
} from '../../path-rewrite/whaled-migration-path-rewrite'

import {
  WHALED_MIGRATION_MANIFEST_TOO_LARGE,
  describeOversizedWhaledMigrationPayload
} from '../../../../managed-server/migration/catalog/whaled-migration-payload-capacity'

import { formatFileSize } from '../../../../../shared/text/format-bytes'

import { hasDormantState } from '../dormancy/whaled-migration-dormant-state'

export type WhaledMigrationExportStore = Pick<
  Store,
  | 'collectWhaledMigrationSourceDormantState'
  | 'getFolderWorkspaces'
  | 'getProjectGroups'
  | 'getRepos'
> & {
  /** Groups the server's record wins for: still read for row ownership, never exported. */
  serverOwnedProjectGroupIds?: ReadonlySet<string>
}

export type WhaledMigrationManifestExportOptions = {
  migrationId?: string
  now?: () => Date
  destinationEnvironmentId?: string
  onlyCatalog?: WhaledMigrationCatalogIds
  /** Maps source paths to destination paths before signing; identity for an SSH host. */
  rewrite?: WhaledMigrationPathRewriter
  /** Re-export a journal written before run history moved out of the manifest, as it was signed. */
  inlineAutomationRuns?: boolean
}

export type WhaledMigrationExportedBlob = {
  descriptor: WhaledMigrationBlobDescriptor
  bytes: Buffer
}

export type WhaledMigrationManifestExport = {
  manifest: WhaledMigrationManifest
  /** The bytes of every blob the manifest names. */
  blobs: WhaledMigrationExportedBlob[]
}

export function createWhaledMigrationManifest(
  store: WhaledMigrationExportStore,
  target: SshTarget,
  options: WhaledMigrationManifestExportOptions = {}
): WhaledMigrationManifest {
  return exportWhaledMigrationManifest(store, target, options).manifest
}

export function exportWhaledMigrationManifest(
  store: WhaledMigrationExportStore,
  target: SshTarget,
  options: WhaledMigrationManifestExportOptions = {}
): WhaledMigrationManifestExport {
  const rewrite = options.rewrite ?? IDENTITY_WHALED_MIGRATION_PATH_REWRITER
  const collected = restrictCatalog(
    collectWhaledMigrationSourceCatalog(store, target),
    options.onlyCatalog
  )
  const serverOwned = store.serverOwnedProjectGroupIds
  const sourcePayload = serverOwned
    ? {
        ...collected,
        projectGroups: collected.projectGroups.filter((group) => !serverOwned.has(group.id))
      }
    : collected
  const source = {
    sshTargetId: target.id,
    sshTargetGeneration: target.generation ?? null,
    targetLabel: target.label
  }
  const dormantState = store.collectWhaledMigrationSourceDormantState(
    source,
    sourcePayload,
    options.destinationEnvironmentId
  )
  // Select dormant state using source identities before rewriting destination paths.
  const rewritten = rewriteWhaledMigrationPayloadPaths(
    { ...sourcePayload, ...(hasDormantState(dormantState) ? { dormantState } : {}) },
    rewrite
  )
  const { payload, runHistory } = options.inlineAutomationRuns
    ? { payload: rewritten, runHistory: null }
    : moveAutomationRunsToBlob(rewritten)
  const unsigned = {
    version: WHALED_MIGRATION_MANIFEST_VERSION,
    migrationId: options.migrationId ?? randomUUID(),
    createdAt: (options.now ?? (() => new Date()))().toISOString(),
    source,
    payload,
    ...(options.destinationEnvironmentId
      ? { destinationEnvironmentId: options.destinationEnvironmentId }
      : {})
  }
  try {
    // Sign what the journal and the host read back: the parsed form (the parser keeps only the fields
    // it knows) of the JSON (a value with toJSON serializes differently), never the live objects.
    const { manifestSha256: _unsigned, ...normalized } = parseWhaledMigrationManifest({
      ...JSON.parse(JSON.stringify(unsigned)),
      manifestSha256: UNSIGNED_DIGEST
    })
    if (runHistory) {
      // Refuse here what the destination's commit would refuse, while nothing is fenced.
      withWhaledMigrationAutomationRunHistory(normalized, runHistory.bytes.toString('utf8'))
    }
    return {
      manifest: { ...normalized, manifestSha256: computeWhaledMigrationManifestSha256(normalized) },
      blobs: runHistory ? [runHistory] : []
    }
  } catch (error) {
    if (error instanceof Error && error.message === WHALED_MIGRATION_MANIFEST_TOO_LARGE) {
      throw new Error(describeOversizedWhaledMigrationPayload(payload))
    }
    throw error
  }
}

/** Run history scales with every run ever kept, so it travels beside the manifest, never in it. */
function moveAutomationRunsToBlob(payload: WhaledMigrationCatalogPayload): {
  payload: WhaledMigrationCatalogPayload
  runHistory: WhaledMigrationExportedBlob | null
} {
  if (!payload.dormantState?.automationRuns?.length) {
    return { payload, runHistory: null }
  }
  const { automationRuns, ...dormantState } = payload.dormantState
  // The JSON round trip matches what the manifest's own normalization keeps.
  const bytes = Buffer.from(
    serializeWhaledMigrationAutomationRunHistory(JSON.parse(JSON.stringify(automationRuns))),
    'utf8'
  )
  const maxBytes = WHALED_MIGRATION_BLOB_KIND_CONTRACTS['automation-run-history'].maxBytes
  if (bytes.length > maxBytes) {
    throw new Error(
      `This SSH host's automation run history is too large to move to its Whale server ` +
        `(${formatFileSize(bytes.length, 'up')}, limit ${formatFileSize(maxBytes, 'down')}). ` +
        `Delete automations you no longer need from this host's projects; their run history goes ` +
        `with them. Then reconnect. ` +
        `(whaled_migration_automation_run_history_too_large)`
    )
  }
  const ref = { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }
  return {
    payload: {
      ...payload,
      dormantState: { ...dormantState, automationRunHistory: ref }
    },
    runHistory: { descriptor: whaledMigrationAutomationRunHistoryBlob(ref), bytes }
  }
}

const UNSIGNED_DIGEST = '0'.repeat(64)

export type WhaledMigrationCatalogIds = {
  repositoryIds: ReadonlySet<string>
  folderWorkspaceIds: ReadonlySet<string>
  projectGroupIds: ReadonlySet<string>
}

export function whaledMigrationCatalogIds(
  payloads: readonly WhaledMigrationCatalogPayload[]
): WhaledMigrationCatalogIds {
  return {
    repositoryIds: new Set(payloads.flatMap((p) => p.repositories.map((row) => row.id))),
    folderWorkspaceIds: new Set(payloads.flatMap((p) => p.folderWorkspaces.map((row) => row.id))),
    projectGroupIds: new Set(payloads.flatMap((p) => p.projectGroups.map((row) => row.id)))
  }
}

function restrictCatalog(
  payload: WhaledMigrationCatalogPayload,
  ids: WhaledMigrationCatalogIds | undefined
): WhaledMigrationCatalogPayload {
  if (!ids) {
    return payload
  }
  return {
    repositories: payload.repositories.filter((row) => ids.repositoryIds.has(row.id)),
    folderWorkspaces: payload.folderWorkspaces.filter((row) => ids.folderWorkspaceIds.has(row.id)),
    projectGroups: payload.projectGroups.filter((row) => ids.projectGroupIds.has(row.id))
  }
}
