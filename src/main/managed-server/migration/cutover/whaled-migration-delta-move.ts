/** Journal only additions made after conversion to the same server; retain the full journal chain and source rows. Stage conflicts leave the changed mark and source intact; uncertain outcomes keep the journal for resume. */
import {
  WHALED_MIGRATION_SOURCE_CUTOVER_VERSION,
  type WhaledMigrationSourceCutover
} from '../../../../shared/whaled-migration/whaled-migration-source-cutover'
import type { WhaledDeltaMoveResult } from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { recordManagedWhaledMigration } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-whaled-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { SshTarget } from '../../../../shared/remote-runtime/ssh/ssh-types'
import type { Store } from '../../../persistence/loading-store/store'
import {
  abortWhaledMigrationCutover,
  commitWhaledMigrationDestination,
  type WhaledMigrationCutoverContext,
  type WhaledMigrationDestinationCatalog
} from './whaled-migration-cutover-coordinator'
import {
  findWhaledMigrationSourceCutoverForTarget,
  listWhaledMigrationCutoverChainForTarget,
  removeWhaledMigrationSourceCutover,
  writeWhaledMigrationSourceCutover
} from '../../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import {
  committedWhaledMigrationChain,
  whaledDeltaSourceStore,
  planWhaledDeltaMove,
  unfinishedWhaledDelta,
  type WhaledDeltaMovePlan
} from './whaled-migration-delta-plan'
import { assertWhaledMigrationRequestFits } from '../catalog/whaled-migration-request-budget'
import { retainWhaledMigrationSource } from '../../../persistence/migrating-whaled-catalog/retained-source/whaled-migration-source-retention'
import {
  assessWhaledMigrationTerminals,
  type WhaledMigrationTerminalVerdict,
  retireProvenExitedLeases,
  type CensusHostRelayTerminals
} from '../../../ssh/migration-source/whaled-migration-terminal-gate'
import {
  currentWhaledSourceFingerprint,
  whaledCatalogFingerprint,
  unmovedWhaledSourceRows,
  withKeptWhaledSourceRows
} from '../../../persistence/migrating-whaled-catalog/retained-source/whaled-retained-source'
import { collectWhaledMigrationSourceCatalog } from '../../../persistence/migrating-whaled-catalog/source/catalog/whaled-source-catalog'
import type { SshTargetWhaledClaims } from '../../../ssh/targets/ssh-target-whaled-claims'
import { whaledMigrationRefusalReason } from './whaled-migration-refusal-reason'
import { errorMessage } from '../../../../shared/errors/error-message'

type WhaledDeltaMoveArgs = {
  userDataPath: string
  store: Store
  claims: SshTargetWhaledClaims
  target: SshTarget
  environment: KnownRuntimeEnvironment
  /** Build the destination after opening its tunnel: re-pairing during open can replace commit credentials. */
  connectDestination: () => Promise<WhaledMigrationDestinationCatalog>
  /** Host census proves exit or identifies terminals preserved by the legacy bridge. */
  censusHost?: CensusHostRelayTerminals | null
  /** Serialize journal-through-commit with all other lifecycle changes to this host. */
  runTargetLifecycle: <T>(targetId: string, operation: () => Promise<T>) => Promise<T>
  now?: () => Date
}

export async function runWhaledDeltaMove(
  args: WhaledDeltaMoveArgs
): Promise<WhaledDeltaMoveResult> {
  const { userDataPath, store, target } = args
  const now = args.now ?? (() => new Date())
  const plan = planWhaledDeltaMove(userDataPath, store, target, { now })
  // Capture baseline with the manifest before awaiting so both describe the same source.
  const planned = currentWhaledSourceFingerprint(store, target)
  if (!plan.resumes && plan.added.length === 0) {
    return refuse('whaled_delta_nothing_new', 'An older build added nothing new to move.')
  }
  if (plan.blockers.length > 0) {
    return {
      ...refuse('whaled_migration_preflight_blocked', whaledMigrationRefusalReason(plan.blockers)),
      blockers: plan.blockers
    }
  }
  if (!plan.resumes) {
    // Reject before journaling or an unsendable delta could pin the fence permanently.
    assertWhaledMigrationRequestFits({ manifest: plan.manifest })
  }
  const terminals = await assessWhaledMigrationTerminals(store, target.id, args.censusHost)
  if (terminals.verdict !== 'exited' && terminals.verdict !== 'bridged') {
    return refuse('whaled_migration_terminals', terminals.reason)
  }
  const settled: SettledTerminals = terminals
  retireProvenExitedLeases(store, target.id, terminals)
  return args.runTargetLifecycle(target.id, async () => {
    // Another move may have journaled or finished while waiting for the lifecycle lock.
    const changedAt = store.getSshTarget(target.id)?.whaledFence?.sourceChangedAt
    const head = findWhaledMigrationSourceCutoverForTarget(userDataPath, target.id)
    if (!changedAt || head?.migrationId !== (plan.resumes ?? plan.head).migrationId) {
      return refuse('whaled_delta_superseded', 'Another move of this host ran first.')
    }
    // Source remains writable before fencing; edits during census must not silently become the manifest's baseline.
    if (!plan.resumes && planned !== currentWhaledSourceFingerprint(store, target)) {
      return refuse(
        'whaled_delta_source_changed',
        'This host changed while the move was starting. Try the move again.'
      )
    }
    const cutover = plan.resumes ?? journalDelta(args, plan, planned, settled, now)
    return commitDelta(args, plan, cutover, changedAt, now)
  })
}

type SettledTerminals = Extract<WhaledMigrationTerminalVerdict, { verdict: 'exited' | 'bridged' }>

function journalDelta(
  args: WhaledDeltaMoveArgs,
  plan: WhaledDeltaMovePlan,
  planned: string,
  terminals: SettledTerminals,
  now: () => Date
): WhaledMigrationSourceCutover {
  const timestamp = now().toISOString()
  const cutover: WhaledMigrationSourceCutover = {
    version: WHALED_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: plan.manifest.migrationId,
    phase: 'source-fenced',
    startedAt: timestamp,
    updatedAt: timestamp,
    destinationEnvironmentId: plan.environmentId,
    destinationName: plan.head.destinationName,
    sshTargetId: args.target.id,
    sshTargetGeneration: plan.head.sshTargetGeneration,
    manifestSha256: plan.manifest.manifestSha256,
    provenPtyIds: terminals.verdict === 'exited' ? terminals.provenPtyIds : [],
    // COMPAT(legacy-relay-bridge): a move leaves relay terminals running for the bridge too.
    ...(terminals.verdict === 'bridged' ? { bridgedPtyIds: terminals.bridgedPtyIds } : {}),
    supersedesMigrationId: plan.head.migrationId,
    // Retained rows must match the whole source captured with this manifest.
    sourceBaselineFingerprint: planned,
    manifest: plan.manifest
  }
  writeWhaledMigrationSourceCutover(args.userDataPath, cutover)
  return cutover
}

async function commitDelta(
  args: WhaledDeltaMoveArgs,
  plan: WhaledDeltaMovePlan,
  cutover: WhaledMigrationSourceCutover,
  changedAt: string,
  now: () => Date
): Promise<WhaledDeltaMoveResult> {
  const { userDataPath, store, target } = args
  // Clear the changed mark and freeze source for the move.
  store.updateSshTarget(target.id, { whaledFence: { environmentId: plan.environmentId } })
  await args.claims.flush()
  // Record before any new/resumed commit so rollback cannot cross the migration.
  await recordManagedWhaledMigration(userDataPath, plan.environmentId, now().toISOString())
  let destination: WhaledMigrationDestinationCatalog
  try {
    destination = await args.connectDestination()
  } catch (error) {
    // No request reached the server; keep the journal for later resume.
    await restoreChangedMark(args, cutover, changedAt)
    throw error
  }
  const context: WhaledMigrationCutoverContext = {
    userDataPath,
    store: plan.source,
    freshSource: () => whaledDeltaSourceStore(store, target, plan.moved, cutover.manifest),
    claims: args.claims,
    destination,
    now
  }
  try {
    const committed = await commitWhaledMigrationDestination(context, cutover.migrationId)
    if (committed.phase !== 'destination-committed' && committed.phase !== 'source-retired') {
      throw new Error(`whaled_migration_commit_not_proven:${committed.phase}`)
    }
  } catch (error) {
    const released = await releaseUncommittedDelta(args, context, cutover, changedAt)
    if (released === 'released') {
      return refuse('whaled_delta_refused_by_server', errorMessage(error))
    }
    if (released === 'kept') {
      throw error
    }
  }
  await retainWhaledMigrationSource(userDataPath, cutover.migrationId, store, now)
  return { outcome: 'moved', migrationId: cutover.migrationId }
}

/** Release only on proven destination absence; otherwise retain journal for resume. Restore the host's changed mark either way. */
async function releaseUncommittedDelta(
  args: WhaledDeltaMoveArgs,
  context: WhaledMigrationCutoverContext,
  cutover: WhaledMigrationSourceCutover,
  changedAt: string
): Promise<'released' | 'committed' | 'kept'> {
  const restoreMark = (): Promise<void> => restoreChangedMark(args, cutover, changedAt)
  try {
    const result = await abortWhaledMigrationCutover(context, cutover.migrationId, async () => {
      // Restore the mark first so a crash during journal removal leaves a resumable marked host.
      await restoreMark()
      removeWhaledMigrationSourceCutover(args.userDataPath, cutover.migrationId)
    })
    return result.outcome === 'released' ? 'released' : 'committed'
  } catch {
    await restoreMark()
    return 'kept'
  }
}

async function restoreChangedMark(
  args: Pick<WhaledDeltaMoveArgs, 'store' | 'claims'>,
  cutover: WhaledMigrationSourceCutover,
  changedAt: string
): Promise<void> {
  args.store.updateSshTarget(cutover.sshTargetId, {
    whaledFence: { environmentId: cutover.destinationEnvironmentId, sourceChangedAt: changedAt }
  })
  await args.claims.flush()
}

/** Keep older-build changes only in retained profile rows. */
export async function keepWhaledServerVersion(args: {
  userDataPath: string
  store: Store
  claims: SshTargetWhaledClaims
  target: SshTarget
}): Promise<void> {
  const environmentId = args.target.whaledFence?.environmentId
  const chain = listWhaledMigrationCutoverChainForTarget(args.userDataPath, args.target.id)
  if (unfinishedWhaledDelta(chain)) {
    // Unfinished moves may already have copied rows; only commit/abort can decide.
    throw new Error('whaled_delta_move_unfinished')
  }
  const head = committedWhaledMigrationChain(chain).at(-1)
  if (!environmentId || !args.target.whaledFence?.sourceChangedAt || !head) {
    throw new Error('whaled_delta_not_changed')
  }
  const current = collectWhaledMigrationSourceCatalog(args.store, args.target)
  const unmoved = unmovedWhaledSourceRows(current, committedWhaledMigrationChain(chain))
  writeWhaledMigrationSourceCutover(args.userDataPath, {
    ...withKeptWhaledSourceRows(head, unmoved),
    // Explicit reconcile accepts the current retained source as the new baseline.
    sourceBaselineFingerprint: whaledCatalogFingerprint(current)
  })
  args.store.updateSshTarget(args.target.id, { whaledFence: { environmentId } })
  await args.claims.flush()
}

function refuse(
  code: string,
  reason: string
): Extract<WhaledDeltaMoveResult, { outcome: 'refused' }> {
  return { outcome: 'refused', code, reason }
}
