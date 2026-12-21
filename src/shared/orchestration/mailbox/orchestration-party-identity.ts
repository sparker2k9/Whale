import type { WhaleSessionId } from '../../agent-session/identity/whale-session-address'

/** PTY parties use terminal handle/pane, structured parties use Whale session identity (whale_session_id:<id>).
 * Structured workers also have handles/panes; ordinary chats do not. Build identity at lookup boundaries and pass it whole. */
export type OrchestrationPartyIdentity = Readonly<{
  /** Mailbox address the party sends from and reads: its terminal handle, else its session address. */
  address: string
  terminalHandle: string | null
  paneKey: string | null
  /** The bare Whale session id the party is addressed by; mail spells it `whale_session_id:<id>`. */
  whaleSessionId: WhaleSessionId | null
}>
