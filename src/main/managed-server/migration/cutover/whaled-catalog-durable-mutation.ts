import type { WhaledMigrationCatalogState } from '../../../../shared/whaled-migration/whaled-migration-manifest'

export async function resolveDurableWhaledCatalogMutation(
  mutate: () => Promise<WhaledMigrationCatalogState>,
  read: () => Promise<WhaledMigrationCatalogState>,
  accepted: (state: WhaledMigrationCatalogState) => boolean
) {
  try {
    return await mutate()
  } catch (mutationError) {
    let observed: WhaledMigrationCatalogState
    try {
      observed = await read()
    } catch {
      throw mutationError
    }
    if (!accepted(observed)) {
      throw mutationError
    }
  }
  // State reads may reflect unflushed mutations; an idempotent acknowledgment proves durability.
  return mutate()
}
