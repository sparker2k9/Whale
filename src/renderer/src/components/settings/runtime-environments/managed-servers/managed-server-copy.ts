import {
  WHALED_UPDATE_CHATS_RUNNING_CODE,
  WHALED_UPDATE_CHATS_UNCOUNTED_CODE,
  type WhaledManagedPendingMigrationRow,
  type WhaledManagedRuntimeStatus
} from '../../../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { countWhaledTerminals } from '../../../../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import type { WhaledMigrationBlocker } from '../../../../../../shared/whaled-migration/whaled-migration-preflight'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  WHALED_HOST_NEWER_DEFERRAL_CODE,
  WHALED_UPDATE_WSL_MOVE_RUNNING_CODE
} from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { dependencyKindLabel } from './managed-server-dependency-kinds'

export function migrationPhaseLabel(
  phase: WhaledManagedPendingMigrationRow['phase'],
  t: Translate = translate
): string {
  switch (phase) {
    case 'source-fenced':
      return t('auto.components.settings.managedServers.phase.fenced', 'Host locked')
    case 'destination-staged':
      return t('auto.components.settings.managedServers.phase.staged', 'Copy staged')
    case 'destination-committed':
      return t('auto.components.settings.managedServers.phase.committed', 'Copy committed')
    case 'source-retired':
      return t('auto.components.settings.managedServers.phase.retired', 'Finished')
  }
}

export function recoveryLabel(
  recovery: NonNullable<WhaledManagedRuntimeStatus['recovery']>,
  t: Translate = translate
): string {
  switch (recovery.operation) {
    case 'activate':
      return t(
        'auto.components.settings.managedServers.recovery.activate',
        'An update was interrupted'
      )
    case 'rollback':
      return t(
        'auto.components.settings.managedServers.recovery.rollback',
        'A rollback was interrupted'
      )
    case 'decommission':
      return t(
        'auto.components.settings.managedServers.recovery.decommission',
        'A stop was interrupted'
      )
  }
}

/** `null` counts are unknown, never zero: the server did not answer. */
export function terminalCensusLabel(
  terminals: WhaledManagedRuntimeStatus['terminals'],
  t: Translate = translate
): string {
  const count = countWhaledTerminals(terminals)
  if (count === null) {
    return t(
      'auto.components.settings.managedServers.terminals.unknown',
      'Running terminals: unknown'
    )
  }
  return t(
    'auto.components.settings.managedServers.terminals.count',
    'Running terminals: {{count}}',
    { count }
  )
}

/** Copy for Update anyway; it states only what the forced update was verified to keep. */
export function forceUpdateMessage(
  t: Translate = translate,
  held: { uncounted?: true; liveTerminals?: number } = {}
): string {
  if (held.uncounted) {
    return uncountedForceUpdateMessage(t)
  }
  if (held.liveTerminals !== undefined) {
    return t('localBuild.liveTerminals', '{{count}} live terminals will reconnect after restart.', {
      count: held.liveTerminals,
      defaultValue_one: '{{count}} live terminal will reconnect after restart.'
    })
  }
  return t(
    'auto.components.settings.managedServers.row.forceUpdate',
    'Terminals keep running and reconnect after the server restarts.'
  )
}

/** Copy for forcing past a terminal count nobody answered: in-process terminals end with the restart. */
export function uncountedForceUpdateMessage(t: Translate = translate): string {
  return t(
    'auto.components.settings.managedServers.row.forceUpdateUncounted',
    'Whale couldn’t count the terminals on this host. The update goes ahead only if no terminal daemon is running there, and any terminals Whale’s server runs itself will end.'
  )
}

export function conversionBlockerLabel(blocker: WhaledMigrationBlocker): string {
  switch (blocker.code) {
    case 'whaled_migration_target_not_found':
      return translate(
        'auto.components.settings.managedServers.blocker.notFound',
        'The SSH host is gone.'
      )
    case 'whaled_migration_target_owned':
    case 'whaled_migration_owner_unrecorded':
      return translate(
        'auto.components.settings.managedServers.blocker.owned',
        'Whale already runs on this SSH host.'
      )
    case 'whaled_migration_direct_ssh_repositories':
    case 'whaled_migration_direct_ssh_folder_workspaces':
      return translate(
        'auto.components.settings.managedServers.blocker.catalog',
        'Projects on this host cannot move yet.'
      )
    case 'whaled_migration_direct_ssh_terminal_leases':
      return translate(
        'auto.components.settings.managedServers.blocker.terminals',
        'Terminals on this host are still running ({{count}}). Close them first.',
        { count: blocker.terminalLeases.length }
      )
    case 'whaled_migration_saved_port_forwards':
      return translate(
        'auto.components.settings.managedServers.blocker.portForwards',
        'Saved port forwards stay with the SSH host.'
      )
    case 'whaled_migration_dependent_state':
      return translate(
        'auto.components.settings.managedServers.blocker.dependents',
        'State that cannot move yet: {{kinds}}.',
        {
          kinds: blocker.dependencies
            .map((dependency) => `${dependencyKindLabel(dependency.kind)} (${dependency.count})`)
            .join(', ')
        }
      )
    case 'whaled_migration_dependency_unverifiable':
      return translate(
        'auto.components.settings.managedServers.blocker.unverifiable',
        'Whale could not read its saved {{sources}}, so it cannot tell what would move.',
        { sources: blocker.sources.map(dependencyKindLabel).join(', ') }
      )
  }
}

// Main's refusal codes, grouped by what the user does next; its English `reason` never reaches UI.
const LIVE_TERMINAL_CODES = new Set([
  'whaled_initial_runtime_live',
  'whaled_update_strands_live_terminals',
  'whaled_update_terminals_running',
  'whaled_update_ends_in_process_terminals',
  'whaled_rollback_orphans_live_terminals',
  'whaled_rollback_strands_live_terminals',
  'whaled_recovery_orphans_live_terminals',
  'whaled_stop_still_running'
])
const UNVERIFIABLE_CODES = new Set([
  'whaled_initial_runtime_unverifiable',
  'whaled_update_terminal_census_unavailable',
  'whaled_update_daemon_protocol_unverifiable',
  'whaled_incumbent_identity_unverifiable',
  'whaled_candidate_preflight_unanswered',
  'whaled_rollback_active_identity_unverifiable',
  'whaled_rollback_census_unavailable',
  'whaled_rollback_daemon_protocol_unverifiable',
  'whaled_rollback_snapshot_unverifiable',
  'whaled_recovery_census_required',
  'whaled_recovery_unverifiable',
  'whaled_stop_cancel_unverifiable'
])
const MIGRATION_CODES = new Set([
  'whaled_rollback_migration_in_progress',
  'whaled_rollback_crosses_migration'
])

export function managedServerOutcomeLabel(
  result: {
    outcome: string
    code?: string
    verdict?: string
  },
  t: Translate = translate
): string {
  const code = result.code ?? ''
  if (code === 'whaled_stop_active_environment') {
    return t(
      'auto.components.settings.managedServers.outcome.defaultServerRowMenu',
      'Not done: this server is the default host for new projects. Change the default from a server’s ⋯ menu before stopping it.'
    )
  }
  // Checked before verdicts: Stop reports a held host as unverifiable.
  if (code === 'whaled_activation_recovery_required') {
    return t(
      'auto.components.settings.managedServers.outcome.recoveryRequired',
      'Not done: an interrupted update or stop holds this host. Use Recover or Cancel stop if Whale offers it, then try again.'
    )
  }
  if (code === 'whaled_snapshot_space_insufficient') {
    return t(
      'auto.components.settings.managedServers.outcome.snapshotSpace',
      'Not done: this host has no room for the copy Whale takes before updating. Free space on the host, then try again.'
    )
  }
  if (code === 'whaled_activation_policy_refused') {
    return t(
      'auto.components.settings.managedServers.outcome.policyRefused',
      'Not done: Whale won’t activate this build on this host. Check the host and update again, or update Whale first if a newer Whale last ran it.'
    )
  }
  if (code === WHALED_HOST_NEWER_DEFERRAL_CODE) {
    return t(
      'auto.components.settings.managedServers.outcome.hostNewer',
      'Not done: a newer Whale last ran this host’s server. Update Whale, then try again.'
    )
  }
  if (code === 'whaled_candidate_preflight_failed') {
    return t(
      'auto.components.settings.managedServers.outcome.preflightFailed',
      'Not done: the new Whale server failed its startup check on this host, so Whale left the host as it was.'
    )
  }
  if (code === WHALED_UPDATE_CHATS_RUNNING_CODE) {
    return t(
      'auto.components.settings.managedServers.outcome.chatsRunning',
      'Not done yet: chats are running on this host. Update when they finish.'
    )
  }
  if (code === WHALED_UPDATE_CHATS_UNCOUNTED_CODE) {
    return t(
      'auto.components.settings.managedServers.outcome.chatsUncounted',
      'Not done yet: this host’s server can’t say whether chats are running, and updating would end them. Update when the host is idle.'
    )
  }
  if (result.verdict === 'live' || LIVE_TERMINAL_CODES.has(code)) {
    return t(
      'auto.components.settings.managedServers.outcome.live',
      'Not done: terminals or kept chats on this server are still active. Close them and try again.'
    )
  }
  if (result.verdict === 'unverifiable' || UNVERIFIABLE_CODES.has(code)) {
    return t(
      'auto.components.settings.managedServers.outcome.unverifiable',
      'Not done: Whale couldn’t confirm what is running on this server. Try again when the host is reachable.'
    )
  }
  if (code === WHALED_UPDATE_WSL_MOVE_RUNNING_CODE) {
    return t(
      'auto.components.settings.managedServers.outcome.wslMoveRunning',
      'Not done: a project is moving onto this server. Whale updates it once the move finishes.'
    )
  }
  if (MIGRATION_CODES.has(code)) {
    return t(
      'auto.components.settings.managedServers.outcome.migration',
      'Not done: a move onto this server is unfinished. Resume it first.'
    )
  }
  if (code === 'whaled_outgoing_stop_incomplete') {
    return t(
      'auto.components.settings.managedServers.outcome.stopIncomplete',
      'Not done: Whale couldn’t confirm the current server exited, so it did not start the update. Check whaled.log in the server’s install folder under ~/.whale-remote on the host before trying again.'
    )
  }
  if (code === 'whaled_rollback_stop_incomplete') {
    return t(
      'auto.components.settings.managedServers.outcome.rollbackStopIncomplete',
      'Not done: Whale couldn’t confirm the current server exited, so it did not roll back. Check whaled.log in the server’s install folder under ~/.whale-remote on the host before trying again.'
    )
  }
  if (result.outcome === 'deferred' || result.outcome === 'pending') {
    return t(
      'auto.components.settings.managedServers.outcome.deferred',
      'Not done yet: the server isn’t ready for this. Try again later.'
    )
  }
  return t(
    'auto.components.settings.managedServers.outcome.failed',
    'Whale couldn’t finish this on the server. Try again.'
  )
}
