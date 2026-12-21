import { BOT_ITEM_MAIL_SENDER } from '../../bots/bot-item-mail-sender'

/** Whale's own sender for a chat worker's background-task wake: not the coordinator, and no new work. */
export const BACKGROUND_WAKE_SENDER = 'whale:background-tasks'

/** A background job's exit wake: Whale's sender, or the `whale-bg-wake` helper's name for it. */
export function isBackgroundWakeSender(from: string | undefined): boolean {
  return from === BACKGROUND_WAKE_SENDER || from === 'whale-bg-wake'
}

/** The name a send is stored under: both names of a background-task wake become Whale's one sender. */
export function storedSenderName(from: string | undefined): string | undefined {
  return isBackgroundWakeSender(from) ? BACKGROUND_WAKE_SENDER : from
}

/** Whether mail from this sender gets a `[Reply: ...]` line: Whale's own system senders take no reply. */
export function offersReplyHint(from: string | undefined): boolean {
  return from !== BOT_ITEM_MAIL_SENDER && !isBackgroundWakeSender(from)
}
