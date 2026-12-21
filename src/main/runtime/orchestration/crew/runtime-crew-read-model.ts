import {
  formatWhaleSessionAddress,
  isWhaleSessionId,
  parseWhaleSessionAddress
} from '../../../../shared/agent-session/identity/whale-session-address'
import type { OrchestrationWorkerApprovalsFrame } from '../../../../shared/orchestration/orchestration-crew'
import { getPublishedHostDescriptor } from '../../hosts/platform-probe/host-descriptor'
import type { WhaleRuntimeWithCrewOperations } from '../../workspaces/persisted-surfaces/crew-operations'
import { workerDockSourceOfSession } from '../dock/worker-dock-source'
import { readCrewApprovals } from './crew-query'
import { CrewReadModel } from './crew-read-model'
import { readCrewRuntimeInputs, watchCrewRuntimeSources } from './crew-runtime-watch'
import { subscribeWorkerApprovals } from './worker-approval-stream'

const crewReadModels = new WeakMap<WhaleRuntimeWithCrewOperations, CrewReadModel>()

function getCrewReadModel(runtime: WhaleRuntimeWithCrewOperations): CrewReadModel {
  let model = crewReadModels.get(runtime)
  if (!model) {
    const host = runtime.getCrewReadModelHost()
    model = new CrewReadModel(
      (previous) =>
        readCrewRuntimeInputs(
          host.crewRuntimeReaders(),
          host.getOrchestrationDb(),
          host.hasUnboundOrchestrationDbFile(),
          getPublishedHostDescriptor(host.runtimeId)?.installationId ?? host.runtimeId,
          previous
        ),
      (wake, relevance, idle) =>
        watchCrewRuntimeSources(
          {
            store: host.getStore(),
            watchChanges: host.crewChanges.subscribeWithIdle,
            watchFreshness: host.crewStatusFreshness.subscribe,
            watchTransitions: (listener) => host.agentTransitions.subscribe(listener),
            watchClient: host.onClientEvent
          },
          wake,
          relevance,
          idle
        )
    )
    crewReadModels.set(runtime, model)
  }
  return model
}

/** A chat coordinator's worker approvals: its own mailbox and its Runs', read only on their changes. */
export function subscribeOrchestrationWorkerApprovals(
  runtime: WhaleRuntimeWithCrewOperations,
  party: string,
  emit: (frame: OrchestrationWorkerApprovalsFrame) => void
): () => void {
  const host = runtime.getCrewReadModelHost()
  const parsed = parseWhaleSessionAddress(party)
  return subscribeWorkerApprovals(
    {
      mailboxes: () => {
        const db = host.getOrchestrationDb()
        // Workers address a cleared chat (a bot's Home Chat) at its /clear root.
        const whaleSessionId = parsed && workerDockSourceOfSession(parsed)
        return db && whaleSessionId && isWhaleSessionId(whaleSessionId)
          ? [
              ...new Set([party, formatWhaleSessionAddress(whaleSessionId)]),
              ...db
                .runsBoundToCoordinator({ whaleSessionId, paneKey: null, terminalHandle: null })
                .map((run) => `run:${run.id}`)
            ]
          : []
      },
      approvals: (mailboxes) => {
        const db = host.getOrchestrationDb()
        return db ? readCrewApprovals(db, mailboxes) : []
      },
      workers: () => getCrewReadModel(runtime).read(party).sections.managing,
      // Terminal identity notices (every agent status or title change) say nothing about approvals.
      watch: host.orchestrationDbChanges.subscribe
    },
    emit
  )
}
