import { hasModernAutomationLaunchSetup } from '../../../../shared/automations/launch/automation-launch-setup'
import { automationCanonicalLaunchSetup } from '../../../../shared/automations/launch/automation-canonical-launch-setup'
import { AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY } from '../../../../shared/automations/automation-runtime-capabilities'
import {
  parseWhaledMigrationCatalogAbortResult,
  parseWhaledMigrationCatalogState
} from '../../../../shared/whaled-migration/whaled-migration-catalog-state'

import type {
  WhaledMigrationCatalogAbortResult,
  WhaledMigrationCatalogState,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'

import {
  findUnsupportedMigrationBlobKind,
  whaledMigrationBlobKindUnsupportedBlocker
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'

import type { WhaledMigrationBlobDescriptor } from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import { whaledMigrationManifestBlobs } from '../../../../shared/whaled-migration/whaled-migration-automation-run-history'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import { assertWhaledMigrationRequestFits } from './whaled-migration-request-budget'
import { hasExtraAgentArgs } from '../../../../shared/agent-launch/startup/automation-extra-agent-args'
import { requiredWhaledMigrationSourceCapability } from '../../../../shared/whaled-migration/whaled-migration-source-kind'
import type { CatalogRequestOptions } from './whaled-migration-request'
import { sendSupportedMigrationRequest } from './whaled-migration-request'

type WhaledCatalogMigrationOperation = 'abort' | 'commit' | 'stage' | 'state'

const METHOD_BY_OPERATION: Record<WhaledCatalogMigrationOperation, string> = {
  abort: 'whaled.migration.abortCatalog',
  commit: 'whaled.migration.commitCatalog',
  stage: 'whaled.migration.stageCatalog',
  state: 'whaled.migration.catalogState'
}

export function stageRemoteWhaledMigrationCatalog(
  pairingCode: string,
  manifest: WhaledMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<WhaledMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'stage', manifest, options)
}

/** Expected blobs make the destination refuse incomplete commits. */
export async function commitRemoteWhaledMigrationCatalog(
  pairingCode: string,
  manifest: WhaledMigrationManifest,
  options: CatalogRequestOptions & {
    expectedBlobs?: readonly WhaledMigrationBlobDescriptor[]
  } = {}
): Promise<WhaledMigrationCatalogState> {
  const result = await request(pairingCode, 'commit', manifest, options, options.expectedBlobs)
  return parseWhaledMigrationCatalogState(result, manifest)
}

export function readRemoteWhaledMigrationCatalogState(
  pairingCode: string,
  manifest: WhaledMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<WhaledMigrationCatalogState> {
  return requestCatalogState(pairingCode, 'state', manifest, options)
}

export async function abortRemoteWhaledMigrationCatalog(
  pairingCode: string,
  manifest: WhaledMigrationManifest,
  options: CatalogRequestOptions = {}
): Promise<WhaledMigrationCatalogAbortResult> {
  const result = await request(pairingCode, 'abort', manifest, options)
  const parsed = parseWhaledMigrationCatalogAbortResult(result, manifest)
  // Older already-absent replies prove no durability, unlike real aborts.
  if (parsed.state === 'absent' && !parsed.aborted && parsed.durableAbsent !== true) {
    throw new Error('whaled_migration_abort_durability_unverifiable:destination_update_required')
  }
  return parsed
}

async function requestCatalogState(
  pairingCode: string,
  operation: Exclude<WhaledCatalogMigrationOperation, 'abort'>,
  manifest: WhaledMigrationManifest,
  options: CatalogRequestOptions
): Promise<WhaledMigrationCatalogState> {
  const result = await request(pairingCode, operation, manifest, options)
  return parseWhaledMigrationCatalogState(result, manifest)
}

async function request(
  pairingCode: string,
  operation: WhaledCatalogMigrationOperation,
  manifest: WhaledMigrationManifest,
  options: CatalogRequestOptions,
  expectedBlobs: readonly WhaledMigrationBlobDescriptor[] = []
): Promise<unknown> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('whaled_migration_pairing_code_invalid')
  }
  // Preserve exact { manifest } wire shape for blob-free and SSH moves.
  const params = expectedBlobs.length > 0 ? { manifest, expectedBlobs } : { manifest }
  // Validation-size limits can exceed sealed-frame capacity; reject before the host closes the socket.
  assertWhaledMigrationRequestFits(params)
  const imports = operation === 'stage' || operation === 'commit'
  const carriesExtraAgentArgs =
    imports &&
    (manifest.payload.dormantState?.automations ?? []).some((automation) =>
      hasExtraAgentArgs(automation.extraAgentArgs)
    )
  // An older host would drop the blob a manifest names and import without its rows.
  const requiredBlobs = imports
    ? [...expectedBlobs, ...whaledMigrationManifestBlobs(manifest)]
    : expectedBlobs
  const response = await sendSupportedMigrationRequest(
    pairing,
    METHOD_BY_OPERATION[operation],
    params,
    options,
    carriesExtraAgentArgs,
    // Recheck source capabilities on every operation; older hosts may misparse non-SSH sources.
    requiredWhaledMigrationSourceCapability(manifest.source),
    // Hosts without blob capability would strip expectedBlobs and commit unchecked.
    (capabilities) => {
      if (
        imports &&
        (manifest.payload.dormantState?.automations ?? []).some((automation) =>
          hasModernAutomationLaunchSetup(automationCanonicalLaunchSetup(automation))
        ) &&
        !capabilities.includes(AUTOMATION_LAUNCH_SETUP_RUNTIME_CAPABILITY)
      ) {
        throw new Error(
          'Update Whale on the destination host to keep automation agent launch settings.'
        )
      }
      const unsupported = findUnsupportedMigrationBlobKind(requiredBlobs, capabilities)
      if (unsupported) {
        throw new Error(whaledMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`whaled_migration_${operation}_failed:${response.error.message}`)
  }
  return response.result
}
