// Let the active slot gather lock evidence and apply nonce-pinned confirmation; clients only relay it.
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import {
  WHALED_RECLAIM_STALE_LOCK_FLAG,
  WHALED_STALE_LOCK_DATA_ROOT_FLAG,
  WHALED_STALE_LOCK_EXPECT_NONCE_FLAG
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stale-lock-reclaim'
import type {
  WhaledManagedStaleLockReclaimRequest,
  WhaledManagedStaleLockReclaimResult
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { withWhaledActivationLock } from '../activation/whaled-activation-lock'
import { readWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import { followLaunchedServerPort, withManagedWhaledLifecycle } from './whaled-managed-lifecycle'
import { managedWhaledSlot, resolveLinkedWhaledContext } from './whaled-managed-runtime-context'
import { selectWhaledSlotRuntimeCommand } from '../install/whaled-remote-runtime'
import { execWhaledRemote } from '../install/whaled-remote-runtime-control'
import { whaledSlotDir, type WhaledSlotOptions } from '../activation/whaled-recovery-slot'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { wakeStoppedManagedWhaled } from './whaled-managed-wake'
import { WHALED_LOCK_FILE_NAME } from '../../whaled/instance-lock/whaled-instance-lock'
import { errorMessage } from '../../../shared/errors/error-message'
import { translateMain } from '../../i18n/main-i18n'

const ReclaimStatusSchema = lazyZodSchema(() =>
  z.enum(['none', 'eligible', 'refused', 'reclaimed'])
)

// Unknown newer statuses map to no-answer rather than failing reply parsing.
const ReclaimAnswerSchema = lazyZodSchema(() =>
  z.object({
    status: z.string(),
    lockPath: z.string(),
    message: z.string(),
    evidence: z
      .object({
        pid: z.number(),
        host: z.string(),
        bootId: z.string(),
        currentBootId: z.string(),
        ageMinutes: z.number(),
        nonce: z.string().optional()
      })
      .optional()
  })
)

const RECLAIM_UNSUPPORTED_SENTINEL = 'WHALE_STALE_LOCK_RECLAIM_UNSUPPORTED'
const RECLAIM_UNPINNED_SENTINEL = 'WHALE_STALE_LOCK_RECLAIM_UNPINNED'

type ReclaimAnswer = Omit<z.infer<typeof ReclaimAnswerSchema>, 'status'> & {
  status: z.infer<typeof ReclaimStatusSchema>
}

type SlotReclaim =
  | { status: 'answered'; answer: ReclaimAnswer }
  /** Slots without nonce pinning require manual reclamation. */
  | { status: 'unsupported' | 'unpinned' | 'no-answer' | 'busy'; message: string }

export async function runManagedWhaledStaleLockReclaim(
  userDataPath: string,
  selector: string,
  request: WhaledManagedStaleLockReclaimRequest
): Promise<WhaledManagedStaleLockReclaimResult> {
  return await withManagedWhaledLifecycle(
    userDataPath,
    selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedWhaledContext(environment, deployment)
      if (context.host.os !== 'linux') {
        return unsupported(
          translateMain(
            'settings.recoverServer.errors.noStaleLockRecovery',
            'This host’s Whale server has no stale-lock recovery.'
          )
        )
      }
      const slot = managedWhaledSlot(context, deployment.remotePort)
      // Serialize reclamation with launch so wake cannot race lock removal.
      const ran = await withWhaledActivationLock(
        slot,
        () => runOnActiveSlot(slot, request),
        (): SlotReclaim => ({
          status: 'busy',
          message: translateMain(
            'settings.recoverServer.errors.busy',
            'An update, rollback or recovery holds this host; try again when it finishes.'
          )
        })
      )
      if (ran.status === 'unsupported') {
        const lockPath = joinRemotePath(slot.host, slot.userDataDir, WHALED_LOCK_FILE_NAME)
        return { status: 'unsupported', message: ran.message, lockPath }
      }
      if (ran.status === 'unpinned') {
        return { status: 'unsupported', message: ran.message, reclaimWithoutPin: true }
      }
      if (ran.status !== 'answered') {
        return { status: ran.status, message: ran.message }
      }
      const { answer } = ran
      if (answer.status !== 'reclaimed') {
        return { ...answer, status: answer.status }
      }
      const reclaimed = {
        status: 'reclaimed',
        environmentId: environment.id,
        message: answer.message,
        lockPath: answer.lockPath,
        ...(answer.evidence ? { evidence: answer.evidence } : {})
      } as const
      const notRestarted = await restartAfterReclaim(userDataPath, environment.id, slot)
      return notRestarted ? { ...reclaimed, notRestarted } : reclaimed
    }
  )
}

/** Preserve successful reclamation even if restart fails; return the restart warning. */
async function restartAfterReclaim(
  userDataPath: string,
  environmentId: string,
  slot: WhaledSlotOptions
): Promise<string | null> {
  try {
    const wake = await wakeStoppedManagedWhaled(slot)
    if (wake.outcome !== 'started' && wake.outcome !== 'serving') {
      return wake.outcome === 'recovery-refused'
        ? wake.reason
        : translateMain(
            'settings.recoverServer.errors.clearedButDidNotStartOutcome',
            'The lock was cleared, but this host’s Whale server did not start ({{outcome}}); reconnect to start it.',
            { outcome: wake.outcome }
          )
    }
    await followLaunchedServerPort(userDataPath, environmentId)
    return null
  } catch (error) {
    // Still return a result so callers can reconnect and clear stale notes.
    return translateMain(
      'settings.recoverServer.errors.clearedButDidNotStartDetail',
      'The lock was cleared, but this host’s Whale server did not start: {{detail}}',
      { detail: errorMessage(error) }
    )
  }
}

async function runOnActiveSlot(
  slot: WhaledSlotOptions,
  request: WhaledManagedStaleLockReclaimRequest
): Promise<SlotReclaim> {
  // Another client may change the active slot while this one waits for the lock.
  const active = (await readWhaledActivationRecord(slot)).active
  if (!active) {
    return {
      status: 'unsupported',
      message: translateMain(
        'settings.recoverServer.errors.noActivatedServer',
        'This host has no activated Whale server.'
      )
    }
  }
  const slotDir = whaledSlotDir(slot, active)
  const standalone = joinRemotePath(slot.host, slotDir, 'whaled')
  const entry = joinRemotePath(slot.host, slotDir, WHALED_LAUNCHER_FILENAME)
  const bundle = joinRemotePath(slot.host, slotDir, WHALED_SERVER_ENTRY_FILENAME)
  const confirm = request.yes
    ? ` ${WHALED_STALE_LOCK_EXPECT_NONCE_FLAG} ${quotePosixShell(request.expectNonce)} --yes`
    : ''
  // Check support first: old slots might start serving or reclaim an unapproved replacement lock.
  const command =
    `if [ -x ${quotePosixShell(standalone)} ]; then ` +
    `unset BUN_BE_BUN BUN_OPTIONS; ` +
    `${quotePosixShell(standalone)} ${WHALED_RECLAIM_STALE_LOCK_FLAG} ` +
    `${WHALED_STALE_LOCK_DATA_ROOT_FLAG} ${quotePosixShell(slot.userDataDir)} --json${confirm}; ` +
    `elif grep -qF -- ${quotePosixShell(WHALED_STALE_LOCK_EXPECT_NONCE_FLAG)} ${quotePosixShell(bundle)} 2>/dev/null; then ` +
    `${selectWhaledSlotRuntimeCommand(slot.host, slotDir, '')} && ` +
    `"$whaled_runtime" ${quotePosixShell(entry)} ${WHALED_RECLAIM_STALE_LOCK_FLAG} ` +
    `${WHALED_STALE_LOCK_DATA_ROOT_FLAG} ${quotePosixShell(slot.userDataDir)} --json${confirm}; ` +
    `elif grep -qF -- ${quotePosixShell(WHALED_RECLAIM_STALE_LOCK_FLAG)} ${quotePosixShell(bundle)} 2>/dev/null; then ` +
    `echo ${RECLAIM_UNPINNED_SENTINEL}; else echo ${RECLAIM_UNSUPPORTED_SENTINEL}; fi`
  let output: string
  try {
    output = await execWhaledRemote(slot, command)
  } catch (error) {
    // Non-reclaimed outcomes exit nonzero but still print structured replies.
    if (!isSshCommandExitError(error)) {
      throw error
    }
    output = error.stdout
  }
  const lines = output.split('\n').map((line) => line.trim())
  if (lines.includes(RECLAIM_UNSUPPORTED_SENTINEL)) {
    return unsupported(
      translateMain(
        'settings.recoverServer.errors.predatesRecovery',
        'This host’s Whale server predates the stale-lock recovery.'
      )
    )
  }
  if (lines.includes(RECLAIM_UNPINNED_SENTINEL)) {
    return {
      status: 'unpinned',
      message: translateMain(
        'settings.recoverServer.errors.serverTooOld',
        'This host’s Whale server is too old for Whale to clear the lock from here.'
      )
    }
  }
  const answer = parseReclaimAnswer(output)
  return answer
    ? { status: 'answered', answer }
    : {
        status: 'no-answer',
        message: translateMain(
          'settings.recoverServer.errors.unreadableAnswer',
          'This host’s Whale server gave no answer Whale understands to the stale-lock check.'
        )
      }
}

function parseReclaimAnswer(output: string): ReclaimAnswer | null {
  const line = output
    .trim()
    .split('\n')
    .findLast((candidate) => candidate.trim().startsWith('{'))
  if (!line) {
    return null
  }
  try {
    const parsed = ReclaimAnswerSchema.safeParse(JSON.parse(line))
    const status = ReclaimStatusSchema.safeParse(parsed.data?.status)
    return parsed.success && status.success ? { ...parsed.data, status: status.data } : null
  } catch {
    return null
  }
}

function unsupported(message: string): { status: 'unsupported'; message: string } {
  return { status: 'unsupported', message }
}
