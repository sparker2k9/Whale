import type { PersistedState } from '../../../../shared/whale-profiles/persisted-state-types'

import {
  type WhaledMigrationDormantStatePayload,
  serializeWhaledMigrationValue
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import { canonicalWorktreeIdentity } from '../../../../shared/worktree/identity'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { omitDefaultWorktreeMetaFields } from '../../../../shared/worktree/metadata/meta-persisted-defaults'

export function assertWhaledDestinationCanonicalMetadata(
  state: PersistedState,
  entries: WhaledMigrationDormantStatePayload['worktreeMeta']
): void {
  for (const { worktreeId, meta } of entries) {
    const alias = composeWorktreeHostIdentity('local', worktreeId)
    const identities = state.worktreeIdentityAliases?.[alias] ?? []
    const expectedKey = meta.instanceId
      ? canonicalWorktreeIdentity({
          worktreeId,
          executionHostId: 'local',
          instanceId: meta.instanceId
        })
      : undefined
    const candidates = new Set([
      ...identities,
      ...(expectedKey && state.worktreeMetaByIdentity?.[expectedKey] ? [expectedKey] : [])
    ])
    if (
      candidates.size > 1 ||
      [...candidates].some((key) => {
        const current = state.worktreeMetaByIdentity?.[key]
        return (
          !current ||
          key !== expectedKey ||
          serializeWhaledMigrationValue(omitDefaultWorktreeMetaFields(current)) !==
            serializeWhaledMigrationValue(omitDefaultWorktreeMetaFields(meta))
        )
      })
    ) {
      throw new Error(`whaled_migration_dormant_id_conflict:worktree_meta:${worktreeId}`)
    }
  }
}
