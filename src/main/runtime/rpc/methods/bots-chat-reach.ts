// Whether one of a bot's chats takes mail, is confirmed closed, or is unavailable/unverifiable.
import type { Bot } from '../../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { isWhaleSessionId } from '../../../../shared/agent-session/identity/whale-session-address'
import { createCanonicalWhaleSessionResolver } from '../../orchestration/addressing/session-lineage/canonical-whale-session-id'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession
} from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { structuredSessionMailReach } from '../../orchestration/mailbox/routing/structured-session-mail-address'
import { isBotBackgroundRun } from '../../../bots/bot-background-run-records'
import type { WhaleRuntimeService } from '../../whale-runtime'

export type BotChatMailReach =
  | { kind: 'reachable'; title: string | null; sessionId: string }
  | { kind: 'closed' }
  | { kind: 'unavailable' }

/** Whether one of a bot's chats takes mail, is confirmed closed, or is unavailable/unverifiable. */
export async function botChatMailReach(
  runtime: Pick<
    WhaleRuntimeService,
    'ensureStructuredAgentSessionHost' | 'getOrchestrationDb' | 'lookAround'
  >,
  bot: Pick<Bot, 'folderWorkspaceId' | 'chatSessionId' | 'shares'>,
  id: string
): Promise<BotChatMailReach> {
  await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  return botChatMailReachNow(runtime, bot, id)
}

/** Discriminated reach check for a named chat: distinguishes confirmed closure from transient
 *  unverifiable lineage, other-host, or missing store/record. */
export function botChatMailReachNow(
  runtime: Pick<WhaleRuntimeService, 'getOrchestrationDb' | 'lookAround'>,
  bot: Pick<Bot, 'folderWorkspaceId'>,
  id: string
): BotChatMailReach {
  const store = readAgentSessionRecordStore()
  const record = store?.getRecord(id)
  if (!store || !record || !isWhaleSessionId(id)) {
    return { kind: 'unavailable' }
  }
  const reach = structuredSessionMailReach(store, record, runtime.getOrchestrationDb())
  const root = createCanonicalWhaleSessionResolver(store)
  if (reach.kind === 'ended') {
    // Whichever session of the chat was named: a /clear successor's id closes with its chat too.
    return botOfHomeWorkspace([bot], record.location.workspaceId) &&
      !isBotBackgroundRun(runtime.lookAround, record)
      ? { kind: 'closed' }
      : { kind: 'unavailable' }
  }
  if (reach.kind !== 'reachable') {
    return { kind: 'unavailable' }
  }
  const live = reach.session
  if (
    !isWhaleSessionId(live.sessionId) ||
    root(live.sessionId) !== id ||
    !botOfHomeWorkspace([bot], live.location.workspaceId) ||
    isBotBackgroundRun(runtime.lookAround, live)
  ) {
    return { kind: 'unavailable' }
  }
  return { kind: 'reachable', title: live.conversationName ?? null, sessionId: live.sessionId }
}

/** One of a bot's chats that takes mail, by the id `whale bot chats` prints, with the session running
 *  it now (a /clear moves it on); null when the bot has no such chat or it was closed. */
export async function botChatTakingMail(
  runtime: Pick<
    WhaleRuntimeService,
    'ensureStructuredAgentSessionHost' | 'getOrchestrationDb' | 'lookAround'
  >,
  bot: Pick<Bot, 'folderWorkspaceId' | 'chatSessionId' | 'shares'>,
  id: string
): Promise<{ title: string | null; sessionId: string } | null> {
  const reach = await botChatMailReach(runtime, bot, id)
  return reach.kind === 'reachable' ? { title: reach.title, sessionId: reach.sessionId } : null
}

/** Resolves one of a bot's chats for `bots.chats.open`, including closed chats so they can be reopened. */
export async function botChatForOpen(
  runtime: Pick<
    WhaleRuntimeService,
    'ensureStructuredAgentSessionHost' | 'getOrchestrationDb' | 'lookAround'
  >,
  bot: Pick<Bot, 'folderWorkspaceId' | 'chatSessionId' | 'shares'>,
  id: string
): Promise<{ title: string | null; sessionId: string } | null> {
  const reach = await botChatMailReach(runtime, bot, id)
  if (reach.kind === 'reachable') {
    return { title: reach.title, sessionId: reach.sessionId }
  }
  if (reach.kind !== 'closed') {
    return null
  }
  const store = readAgentSessionRecordStore()
  if (!store || !isWhaleSessionId(id)) {
    return null
  }
  const resolved = resolveLineageRunningSession(store, id)
  if (resolved.kind !== 'here') {
    return null
  }
  const live = resolved.record
  if (
    !isWhaleSessionId(live.sessionId) ||
    !botOfHomeWorkspace([bot], live.location.workspaceId) ||
    isBotBackgroundRun(runtime.lookAround, live)
  ) {
    return null
  }
  return { title: live.conversationName ?? null, sessionId: live.sessionId }
}

/** Recheck the named chat after an awaited attachment claim, before committing its mail. */
export function botChatTakingMailNow(
  runtime: Pick<WhaleRuntimeService, 'getOrchestrationDb' | 'lookAround'>,
  bot: Pick<Bot, 'folderWorkspaceId'>,
  id: string
): { title: string | null; sessionId: string } | null {
  const reach = botChatMailReachNow(runtime, bot, id)
  return reach.kind === 'reachable' ? { title: reach.title, sessionId: reach.sessionId } : null
}
