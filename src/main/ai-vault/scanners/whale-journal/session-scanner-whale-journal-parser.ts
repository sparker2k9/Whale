import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { shouldCaptureFullFirstUserPrompt } from '../../prompts/session-scanner-first-user-prompt'
import { throwIfAiVaultScanCancelled } from '../../scan-lifecycle/ai-vault-scan-cancellation'
import { parseWhaleJournalSessionViaWorker } from './session-scanner-whale-journal-worker'

/** List metadata only; transcript consumers read journals through readWhaleJournalTranscript. */
export async function parseWhaleJournalSession(args: {
  dbPath: string
  whaleSessionId: string
  platform: NodeJS.Platform
  signal?: AbortSignal
  folderWorkspacePathsById?: Readonly<Record<string, string>>
}): Promise<AiVaultSession | null> {
  throwIfAiVaultScanCancelled(args.signal)
  return parseWhaleJournalSessionViaWorker({
    dbPath: args.dbPath,
    whaleSessionId: args.whaleSessionId,
    platform: args.platform,
    fullFirstUserPrompt: shouldCaptureFullFirstUserPrompt(),
    folderWorkspacePathsById: args.folderWorkspacePathsById,
    signal: args.signal
  })
}
