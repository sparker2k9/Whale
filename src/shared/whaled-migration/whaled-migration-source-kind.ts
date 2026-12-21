/** Legacy SSH omits source.kind to preserve signed bytes/digests. Other kinds must set kind and omit sshTargetId:
 * older destinations strip unknown fields, then fail parsing instead of importing a non-SSH source as SSH. */
import type {
  WhaledMigrationLocalWslManifestSource,
  WhaledMigrationManifestSource,
  WhaledMigrationSshManifestSource
} from './whaled-migration-manifest'
import { WHALED_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY } from '../remote-runtime/protocol/whaled-runtime-capabilities'

export const WHALED_MIGRATION_SSH_RELAY_SOURCE_KIND = 'ssh-relay' as const

/** Non-SSH kinds and the destination capability that proves a destination parses each one. */
export const WHALED_MIGRATION_SOURCE_KIND_CAPABILITIES = {
  'local-wsl': WHALED_MIGRATION_LOCAL_WSL_SOURCE_RUNTIME_CAPABILITY
} as const

export type WhaledMigrationNonSshSourceKind = keyof typeof WHALED_MIGRATION_SOURCE_KIND_CAPABILITIES
export type WhaledMigrationSourceKind =
  | typeof WHALED_MIGRATION_SSH_RELAY_SOURCE_KIND
  | WhaledMigrationNonSshSourceKind

export const WHALED_MIGRATION_SOURCE_KIND_UNKNOWN = 'whaled_migration_source_kind_unknown'

/** A manifest source as it travels: this build may not know every field a newer peer signed. */
export type WhaledMigrationWireSource = Readonly<Record<string, unknown>>

export function whaledMigrationManifestSourceKind(
  source: WhaledMigrationWireSource
): WhaledMigrationSourceKind {
  if (source.kind === undefined) {
    return WHALED_MIGRATION_SSH_RELAY_SOURCE_KIND
  }
  // An explicit 'ssh-relay' is refused too: SSH has exactly one encoding, so one digest.
  if (isNonSshSourceKind(source.kind)) {
    return source.kind
  }
  throw new Error(WHALED_MIGRATION_SOURCE_KIND_UNKNOWN)
}

function isNonSshSourceKind(kind: unknown): kind is WhaledMigrationNonSshSourceKind {
  return typeof kind === 'string' && Object.hasOwn(WHALED_MIGRATION_SOURCE_KIND_CAPABILITIES, kind)
}

/** The capability a destination must advertise before it may see this source; null for SSH. */
export function requiredWhaledMigrationSourceCapability(
  source: WhaledMigrationWireSource
): string | null {
  const kind = whaledMigrationManifestSourceKind(source)
  return kind === WHALED_MIGRATION_SSH_RELAY_SOURCE_KIND
    ? null
    : WHALED_MIGRATION_SOURCE_KIND_CAPABILITIES[kind]
}

export function isWhaledMigrationLocalWslSource(
  source: WhaledMigrationManifestSource
): source is WhaledMigrationLocalWslManifestSource {
  return 'kind' in source && source.kind === 'local-wsl'
}

/** For the SSH conversion's own steps: a WSL manifest reaching them is a bug, never a fallback. */
export function requireWhaledMigrationSshSource(
  source: WhaledMigrationManifestSource
): WhaledMigrationSshManifestSource {
  if (isWhaledMigrationLocalWslSource(source)) {
    throw new Error('whaled_migration_source_not_ssh')
  }
  return source
}
