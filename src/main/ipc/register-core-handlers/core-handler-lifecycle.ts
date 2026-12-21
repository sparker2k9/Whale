import type { WhaleAccountService } from '../../whale-profiles/whale-account-service'
import type {
  AiVaultPrepareSessionResumeArgs,
  AiVaultPrepareSessionResumeResult
} from '../../../shared/ai-vault/resume/ai-vault-resume-preparation'
import type { WhaleRuntimeService } from '../../runtime/whale-runtime'
import type { RendererShutdownCheckpointService } from '../../core-desktop/renderer-shutdown-checkpoint-service'
import type { PluginService } from '../../plugins/plugin-service'
import { settleWithinMs } from '../../startup/quit/quit-teardown-deadline'

const RELAUNCH_DISMISSAL_CLOSE_TIMEOUT_MS = 2_000

export async function closeNotificationDismissalsBeforeRelaunch(
  runtime: WhaleRuntimeService
): Promise<void> {
  const result = await settleWithinMs(
    runtime.closeNotificationDismissals(),
    RELAUNCH_DISMISSAL_CLOSE_TIMEOUT_MS
  )
  if (result.outcome === 'timed-out') {
    console.warn('[notifications] Relaunching before dismissal recovery state finished saving')
  }
}

export type CoreHandlerLifecycleOptions = {
  deferHostInitialization?: boolean
  hostInitialization?: Promise<void>
  onBeforeRelaunch?: () => void | Promise<void>
  onRelaunchCommitted?: () => void
  onQuit?: () => void
  whaleAccount?: WhaleAccountService
  rendererCheckpoint?: RendererShutdownCheckpointService
  getAdditionalAiVaultCodexHomePaths?: () => readonly string[]
  prepareAiVaultSessionResume?: (
    args: AiVaultPrepareSessionResumeArgs
  ) => Promise<AiVaultPrepareSessionResumeResult>
  getPluginService?: () => PluginService | null | undefined
  isPluginInitializationInFlight?: () => boolean
  ensurePluginsInitialized?: () => Promise<PluginService | null>
  onPluginsInitialized?: (listener: () => void) => void
}
