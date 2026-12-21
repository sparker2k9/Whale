import type { WhaledMigrationManifest } from '../../../../../shared/whaled-migration/whaled-migration-manifest'
import {
  WHALED_MIGRATION_DEPENDENCY_KINDS,
  type WhaledMigrationDependencyKind
} from '../../../../../shared/whaled-migration/whaled-migration-preflight'
import type { PersistedState } from '../../../../../shared/whale-profiles/persisted-state-types'
import type { TerminalScrollbackSnapshotStorage } from '../../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  inspectWhaledMigrationSourceSessions,
  type WhaledMigrationSourceSessionInspection
} from './whaled-source-session-dependencies'
import {
  collectWhaledMigrationSourceDormantState,
  whaledMigrationLeavesBehind
} from '../dormancy/whaled-source-dormant-state'
import {
  createWhaledMigrationSourceScope,
  whaledMigrationOwnerMatchesScope,
  whaledMigrationPartitionScope,
  type WhaledMigrationSourceScope
} from '../catalog/whaled-source-scope'
import { paneBelongsToTabs } from '../../../../../shared/workspace-session/workspace-session-pane-ownership'

export type WhaledMigrationSourceDependencyCensus = {
  totalCount: number
  counts: Record<WhaledMigrationDependencyKind, number>
  /** Blocker names and remedies where available. */
  names?: Partial<Record<WhaledMigrationDependencyKind, string[]>>
}

export function collectWhaledMigrationUntransferredDependencyCensus(
  state: PersistedState,
  manifest: WhaledMigrationManifest,
  storage?: TerminalScrollbackSnapshotStorage
): WhaledMigrationSourceDependencyCensus {
  const scope = createWhaledMigrationSourceScope({
    source: manifest.source,
    catalog: manifest.payload,
    repos: state.repos
  })
  const sessions = inspectWhaledMigrationSourceSessions(state, {
    hostId: scope.hostId,
    ownerMatches: (ownerKey, partitionHostId) =>
      whaledMigrationOwnerMatchesScope(
        ownerKey,
        whaledMigrationPartitionScope(scope, partitionHostId)
      )
  })
  const dormant = collectWhaledMigrationSourceDormantState(
    state,
    manifest.source,
    manifest.payload,
    storage,
    manifest.destinationEnvironmentId
  )
  const counts: Record<WhaledMigrationDependencyKind, number> = {
    ...dormant.blockedCounts,
    'terminal-lease': state.sshRemotePtyLeases.filter(
      (lease) => lease.targetId === scope.targetId && lease.state !== 'terminated'
    ).length,
    // Retained recoveries can stay behind; the terminal gate still requires exit.
    'terminal-recovery': whaledMigrationLeavesBehind(state, scope.targetId)
      ? 0
      : countTerminalRecoveryState(state, scope, sessions)
  }
  return {
    counts,
    totalCount: WHALED_MIGRATION_DEPENDENCY_KINDS.reduce((total, kind) => total + counts[kind], 0),
    names: {
      ...(dormant.blockedSessionItems.length > 0
        ? { 'workspace-session': dormant.blockedSessionItems }
        : {}),
      ...(dormant.runningAutomationItems.length > 0
        ? { 'automation-run': dormant.runningAutomationItems }
        : {})
    }
  }
}

// The terminal gate proves recovery leases exited; hook aliases add no independent terminal ownership.
function countTerminalRecoveryState(
  state: PersistedState,
  scope: WhaledMigrationSourceScope,
  sessions: WhaledMigrationSourceSessionInspection
): number {
  return state.migrationUnsupportedPtyEntries.filter(
    (entry) =>
      whaledMigrationOwnerMatchesScope(entry.worktreeId, scope) ||
      (entry.tabId ? sessions.tabIds.has(entry.tabId) : false) ||
      sessions.ptyIds.has(entry.ptyId) ||
      (entry.paneKey ? paneBelongsToTabs(entry.paneKey, sessions.tabIds) : false)
  ).length
}
