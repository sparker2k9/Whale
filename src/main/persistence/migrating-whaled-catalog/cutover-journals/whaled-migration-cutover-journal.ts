/** Persist journals in owner-only profile sidecars: older profile schemas drop unknown fields but retain fences, so an in-profile journal could vanish on downgrade. Unreadable journals fail closed. */
import {
  MAX_WHALED_MIGRATION_SOURCE_CUTOVERS,
  isRetainedWhaledMigrationSourceCutover,
  parseWhaledMigrationSourceCutover,
  type WhaledMigrationSourceCutover
} from '../../../../shared/whaled-migration/whaled-migration-source-cutover'
import {
  createMigrationJournalDirectory,
  orderMigrationJournalChain
} from './migration-journal-directory'

class WhaledMigrationCutoverJournalUnreadableError extends Error {
  constructor(detail: string) {
    super(`The migration journal cannot be read, so the SSH host stays fenced: ${detail}`)
    this.name = 'WhaledMigrationCutoverJournalUnreadableError'
  }
}

type JournalChangeListener = (userDataPath: string) => void
let journalChangeListener: JournalChangeListener | null = null

export function setWhaledMigrationJournalChangeListener(
  listener: JournalChangeListener | null
): void {
  journalChangeListener = listener
}

const journals = createMigrationJournalDirectory({
  directoryName: 'whaled-migration-cutovers',
  // A manifest carries catalog rows and dormant session state, never scrollback bytes.
  maxFileBytes: 16 * 1024 * 1024,
  parse: parseWhaledMigrationSourceCutover,
  unreadable: (detail) => new WhaledMigrationCutoverJournalUnreadableError(detail),
  onChange: (userDataPath) => journalChangeListener?.(userDataPath)
})

export function whaledMigrationCutoverJournalDirectory(userDataPath: string): string {
  return journals.directory(userDataPath)
}

/** Never skip an unreadable or untrusted journal. */
export function listWhaledMigrationSourceCutovers(
  userDataPath: string
): WhaledMigrationSourceCutover[] {
  return journals.list(userDataPath)
}

export function findWhaledMigrationSourceCutoverForTarget(
  userDataPath: string,
  sshTargetId: string
): WhaledMigrationSourceCutover | null {
  const chain = listWhaledMigrationCutoverChainForTarget(userDataPath, sshTargetId)
  return chain.at(-1) ?? null
}

/** Oldest first; throws unless the target's journals form one chain of delta moves. */
export function listWhaledMigrationCutoverChainForTarget(
  userDataPath: string,
  sshTargetId: string
): WhaledMigrationSourceCutover[] {
  const matches = listWhaledMigrationSourceCutovers(userDataPath).filter(
    (cutover) => cutover.sshTargetId === sshTargetId
  )
  return orderMigrationJournalChain(
    matches,
    (detail) => new WhaledMigrationCutoverJournalUnreadableError(detail),
    `SSH target ${sshTargetId}`
  )
}

/** Flush before returning so later fence writes always have a durable journal. */
export function writeWhaledMigrationSourceCutover(
  userDataPath: string,
  cutover: WhaledMigrationSourceCutover
): void {
  const parsed = parseWhaledMigrationSourceCutover(cutover)
  const existing = listWhaledMigrationSourceCutovers(userDataPath)
  // Finished retained cutovers can wait two releases; only in-flight journals count toward the bound.
  const inFlight = existing.filter(
    (entry) => entry.phase !== 'source-retired' && !isRetainedWhaledMigrationSourceCutover(entry)
  )
  if (
    !existing.some((entry) => entry.migrationId === parsed.migrationId) &&
    inFlight.length >= MAX_WHALED_MIGRATION_SOURCE_CUTOVERS
  ) {
    throw new Error('whaled_migration_cutover_capacity_exceeded')
  }
  journals.write(userDataPath, parsed)
}

export function removeWhaledMigrationSourceCutover(
  userDataPath: string,
  migrationId: string
): void {
  journals.remove(userDataPath, migrationId)
}

export function removeWhaledMigrationJournalsForDestination(
  userDataPath: string,
  sshTargetId: string,
  environmentId: string
): void {
  for (const cutover of listWhaledMigrationSourceCutovers(userDataPath)) {
    if (cutover.sshTargetId === sshTargetId && cutover.destinationEnvironmentId === environmentId) {
      removeWhaledMigrationSourceCutover(userDataPath, cutover.migrationId)
    }
  }
}
