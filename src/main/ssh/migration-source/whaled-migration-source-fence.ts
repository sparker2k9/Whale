/** Persist journal, fence, then profile flush before remote calls. Crashes may leave a non-authoritative stale journal; a fence without a journal requires destination evidence before release. */
import { randomUUID } from 'node:crypto'
import { getManagedWhaledFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-whaled-ssh-owner'
import type { WhaledMigrationBlocker } from '../../../shared/whaled-migration/whaled-migration-preflight'
import {
  WHALED_MIGRATION_SOURCE_CUTOVER_VERSION,
  type WhaledMigrationSourceCutover
} from '../../../shared/whaled-migration/whaled-migration-source-cutover'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { assertWhaledMigrationRequestFits } from '../../managed-server/migration/catalog/whaled-migration-request-budget'
import { createWhaledMigrationManifest } from '../../persistence/migrating-whaled-catalog/source/catalog/whaled-migration-manifest-export'
import {
  findWhaledMigrationSourceCutoverForTarget,
  removeWhaledMigrationSourceCutover,
  writeWhaledMigrationSourceCutover
} from '../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import {
  confirmWhaledMigrationTerminalsUnderFence,
  type WhaledMigrationTerminalVerdict
} from './whaled-migration-terminal-gate'
import type { SshTargetWhaledClaims } from '../targets/ssh-target-whaled-claims'
import {
  isBlockingWhaledMigrationBlocker,
  preflightWhaledMigrationExport,
  type WhaledMigrationPreflightStore
} from '../targets/ssh-target-whaled-preflight'
import { whaledMigrationRefusalReason } from '../../managed-server/migration/cutover/whaled-migration-refusal-reason'
import {
  preservesWhaledMigrationBridgedPanes,
  type WhaledMigrationPaneLeasePredicate
} from './whaled-migration-bridged-panes'

export const WHALED_MIGRATION_LEAVE_BEHIND_TERMINALS = 'whaled_migration_leave_behind_terminals'
export const WHALED_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON =
  'Move anyway needs every terminal on this host closed first, and Whale could not confirm they all exited. Close them, or end them on the host, then connect again.'

export type WhaledMigrationFenceState =
  | { state: 'none' }
  | { state: 'fenced'; cutover: WhaledMigrationSourceCutover }
  /** Empty-host deploys record provisioning intent instead of a migration journal. */
  | { state: 'owned-by-deploy'; environmentId: string }
  /** Unexplained ownership requires recovery, never automatic release. */
  | { state: 'fenced-unverifiable'; environmentId: string }
  /** Stale journals grant no staging authority. */
  | { state: 'stale-journal'; cutover: WhaledMigrationSourceCutover }

/** Throws when the journal cannot be read: an unreadable record keeps the host fenced. */
export function resolveWhaledMigrationFence(
  userDataPath: string,
  target: SshTarget
): WhaledMigrationFenceState {
  const cutover = findWhaledMigrationSourceCutoverForTarget(userDataPath, target.id)
  const ownerEnvironmentId = getManagedWhaledFenceEnvironmentId(target)
  if (cutover) {
    return ownerEnvironmentId === cutover.destinationEnvironmentId &&
      target.generation === cutover.sshTargetGeneration
      ? { state: 'fenced', cutover }
      : { state: 'stale-journal', cutover }
  }
  if (!ownerEnvironmentId) {
    return { state: 'none' }
  }
  return target.whaledProvisioning
    ? { state: 'owned-by-deploy', environmentId: ownerEnvironmentId }
    : { state: 'fenced-unverifiable', environmentId: ownerEnvironmentId }
}

export type WhaledMigrationFenceResult =
  | { outcome: 'fenced'; cutover: WhaledMigrationSourceCutover; resumed: boolean }
  | {
      outcome: 'refused'
      verdict: 'live' | 'unverifiable'
      code: string
      reason: string
      blockers?: WhaledMigrationBlocker[]
    }

export async function fenceWhaledMigrationSource(args: {
  userDataPath: string
  store: WhaledMigrationPreflightStore
  claims: SshTargetWhaledClaims
  targetId: string
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: WhaledMigrationTerminalVerdict
  isBridgedPaneLease?: WhaledMigrationPaneLeasePredicate
  now?: () => Date
  signal?: AbortSignal
}): Promise<WhaledMigrationFenceResult> {
  const target = args.store.getSshTarget(args.targetId)
  if (!target) {
    return refuse('unverifiable', 'whaled_migration_target_not_found', 'The SSH host is gone.')
  }
  const existing = resolveWhaledMigrationFence(args.userDataPath, target)
  if (existing.state === 'fenced') {
    return existing.cutover.destinationEnvironmentId === args.destinationEnvironmentId
      ? { outcome: 'fenced', cutover: existing.cutover, resumed: true }
      : refuse('live', 'whaled_migration_in_progress', 'Another migration holds this SSH host.')
  }
  if (existing.state !== 'none') {
    return refuse(
      'unverifiable',
      `whaled_migration_${existing.state.replaceAll('-', '_')}`,
      fenceStateReason(existing)
    )
  }
  const proof = args.terminalProof
  if (proof.verdict !== 'exited' && proof.verdict !== 'bridged') {
    return refuse(proof.verdict, 'whaled_migration_terminals', proof.reason)
  }
  const preflight = preflightWhaledMigrationExport(
    args.store,
    target.id,
    undefined,
    proof.verdict === 'bridged' ? proof.bridgedPtyIds : []
  )
  if (!preflight.claimable) {
    return {
      ...refuse(
        // Only a proven blocker reads live; one that is merely unanswered stays unverifiable.
        preflight.blockers
          .filter(isBlockingWhaledMigrationBlocker)
          .every((blocker) => blocker.category === 'live-or-unverifiable')
          ? 'unverifiable'
          : 'live',
        'whaled_migration_preflight_blocked',
        whaledMigrationRefusalReason(preflight.blockers)
      ),
      blockers: preflight.blockers
    }
  }
  const generation = args.claims.ensureGeneration(target.id)
  const now = (args.now ?? (() => new Date()))().toISOString()
  const manifest = createWhaledMigrationManifest(
    args.store,
    { ...target, generation },
    { migrationId: randomUUID(), destinationEnvironmentId: args.destinationEnvironmentId }
  )
  if (
    proof.verdict === 'bridged' &&
    target.managedServerLeaveBehind &&
    !preservesWhaledMigrationBridgedPanes(
      manifest.payload,
      args.store.getSshRemotePtyLeases(target.id),
      proof.bridgedPtyIds,
      args.isBridgedPaneLease
    )
  ) {
    return refuse(
      proof.relayVerdict,
      WHALED_MIGRATION_LEAVE_BEHIND_TERMINALS,
      WHALED_MIGRATION_LEAVE_BEHIND_TERMINALS_REASON
    )
  }
  // Reject before journaling so an unsendable manifest cannot pin the fence.
  assertWhaledMigrationRequestFits({ manifest })
  const cutover: WhaledMigrationSourceCutover = {
    version: WHALED_MIGRATION_SOURCE_CUTOVER_VERSION,
    migrationId: manifest.migrationId,
    phase: 'source-fenced',
    startedAt: now,
    updatedAt: now,
    destinationEnvironmentId: args.destinationEnvironmentId,
    destinationName: args.destinationName,
    sshTargetId: target.id,
    sshTargetGeneration: generation,
    manifestSha256: manifest.manifestSha256,
    provenPtyIds: proof.verdict === 'exited' ? proof.provenPtyIds : [],
    ...(proof.verdict === 'bridged' ? { bridgedPtyIds: proof.bridgedPtyIds } : {}),
    // Capture before commit; this journaled export is the evidence of what the destination receives.
    manifest
  }
  writeWhaledMigrationSourceCutover(args.userDataPath, cutover)
  args.claims.fenceForMigration(target.id, args.destinationEnvironmentId, generation)
  await args.claims.flush(args.signal)
  // Recheck under fence for terminals started after the original proof.
  const underFence = confirmWhaledMigrationTerminalsUnderFence(
    args.store,
    target.id,
    args.terminalProof
  )
  if (underFence.verdict !== 'exited' && underFence.verdict !== 'bridged') {
    await releaseUnstagedFence(args, cutover)
    return refuse(underFence.verdict, 'whaled_migration_terminals', underFence.reason)
  }
  return { outcome: 'fenced', cutover, resumed: false }
}

type FenceReleaseArgs = {
  userDataPath: string
  claims: SshTargetWhaledClaims
  signal?: AbortSignal
}

async function releaseUnstagedFence(
  args: FenceReleaseArgs,
  cutover: WhaledMigrationSourceCutover
): Promise<void> {
  if (cutover.phase !== 'source-fenced') {
    throw new Error('whaled_migration_fence_release_after_stage')
  }
  await releaseWhaledMigrationFence(args, cutover)
}

/** Drop owner before journal so an interrupted release leaves a harmless stale journal, never unexplained ownership. */
export async function releaseWhaledMigrationFence(
  args: FenceReleaseArgs,
  cutover: WhaledMigrationSourceCutover
): Promise<void> {
  args.claims.release(cutover.sshTargetId, cutover.destinationEnvironmentId)
  await args.claims.flush(args.signal)
  removeWhaledMigrationSourceCutover(args.userDataPath, cutover.migrationId)
}

/** Unregistered destinations could stage nothing; registered destinations must prove durable abort instead. */
export async function releaseUndeployedMigrationFence(args: {
  userDataPath: string
  claims: SshTargetWhaledClaims
  targetId: string
  isDestinationRegistered: (environmentId: string) => boolean | Promise<boolean>
  signal?: AbortSignal
}): Promise<'released' | 'none'> {
  const cutover = findWhaledMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  if (!cutover) {
    return 'none'
  }
  if (await args.isDestinationRegistered(cutover.destinationEnvironmentId)) {
    throw new Error('whaled_migration_destination_registered')
  }
  await releaseUnstagedFence(args, cutover)
  return 'released'
}

function fenceStateReason(state: WhaledMigrationFenceState): string {
  switch (state.state) {
    case 'owned-by-deploy':
      return 'Whale already runs on this SSH host.'
    case 'fenced-unverifiable':
      return 'This SSH host is held for a migration whose record is missing. Recover it from this host’s Whale server first.'
    case 'stale-journal':
      return 'A migration record names this SSH host but its fence is gone. Resolve that migration first.'
    case 'fenced':
    case 'none':
      return 'This SSH host is not in a state a migration can start from.'
  }
}

function refuse(
  verdict: 'live' | 'unverifiable',
  code: string,
  reason: string
): Extract<WhaledMigrationFenceResult, { outcome: 'refused' }> {
  return { outcome: 'refused', verdict, code, reason }
}
