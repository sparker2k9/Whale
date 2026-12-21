import { getWhaleUninstallStepStates } from '../../../../../../shared/uninstall/whale-uninstall-steps'
import {
  WHALE_UNINSTALL_STEPS,
  type WhaleUninstallAgentEntry,
  type WhaleUninstallEntryState,
  type WhaleUninstallHostEntry,
  type WhaleUninstallPlan,
  type WhaleUninstallRunStepArgs
} from '../../../../../../shared/uninstall/whale-uninstall-types'

export function isWhaleUninstallProblem(state: WhaleUninstallEntryState): boolean {
  return state === 'error' || state === 'needs-user'
}

export function countWhaleUninstallProblems(plan: WhaleUninstallPlan): number {
  return WHALE_UNINSTALL_STEPS.flatMap((step) => getWhaleUninstallStepStates(plan, step)).filter(
    isWhaleUninstallProblem
  ).length
}

/** Kept for a reason that can still clear (an agent that failed), not because another Whale build uses it. */
export function countWhaleUninstallPendingKept(plan: WhaleUninstallPlan): number {
  if (plan.otherWhaleBuildName) {
    return 0
  }
  return WHALE_UNINSTALL_STEPS.flatMap((step) => getWhaleUninstallStepStates(plan, step)).filter(
    (state) => state === 'kept-shared'
  ).length
}

// An entry the step ran on but the returned plan no longer lists is gone from disk.
function mergeById<T extends { state: WhaleUninstallEntryState }>(
  previous: T[],
  next: T[],
  idOf: (entry: T) => string,
  only: readonly string[] | undefined
): T[] {
  const nextById = new Map(next.map((entry) => [idOf(entry), entry]))
  return previous.map((entry) => {
    const id = idOf(entry)
    if (only && !only.includes(id)) {
      return entry
    }
    return nextById.get(id) ?? { ...entry, state: 'removed' }
  })
}

function mergeSimple<T extends { state: WhaleUninstallEntryState }>(
  previous: T | null,
  next: T | null
): T | null {
  if (!previous) {
    return null
  }
  return next ?? { ...previous, state: 'removed' }
}

const agentId = (entry: WhaleUninstallAgentEntry): string => entry.agent
const hostId = (entry: WhaleUninstallHostEntry): string => entry.hostId

/** Takes only the entries the step ran on, so a backend rescan can't drop rows the user is reading. */
export function mergeWhaleUninstallStepResult(
  previous: WhaleUninstallPlan,
  next: WhaleUninstallPlan,
  { step, only }: WhaleUninstallRunStepArgs
): WhaleUninstallPlan {
  switch (step) {
    case 'agent-hooks':
      return {
        ...previous,
        agents: mergeById(previous.agents, next.agents, agentId, only),
        hookScripts:
          previous.hookScripts?.state === 'removed' || next.hookScripts?.state === 'kept-shared'
            ? previous.hookScripts
            : mergeSimple(previous.hookScripts, next.hookScripts)
      }
    case 'cli-command':
      return { ...previous, cliCommand: mergeSimple(previous.cliCommand, next.cliCommand) }
    case 'background-service':
      return {
        ...previous,
        backgroundService: mergeSimple(previous.backgroundService, next.backgroundService)
      }
    case 'hook-scripts':
      return { ...previous, hookScripts: mergeSimple(previous.hookScripts, next.hookScripts) }
    case 'ssh-hosts':
      return { ...previous, hosts: mergeById(previous.hosts, next.hosts, hostId, only) }
    case 'terminal-daemon':
      return {
        ...previous,
        terminalDaemon: mergeSimple(previous.terminalDaemon, next.terminalDaemon)
      }
  }
}
