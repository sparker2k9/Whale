// Exit 0 means JSON was printed; read its outcome. Exit 64 is invalid input, 1 is failure without exit proof.
import {
  WHALED_CANCEL_MANAGED_STOP_FLAG,
  WHALED_COMPLETE_MANAGED_STOP_FLAG,
  WHALED_MANAGED_STOP_REQUEST_FILE_FLAG,
  WhaledManagedStopRequestSchema,
  type WhaledManagedStopCancellation,
  type WhaledManagedStopCompletion,
  type WhaledManagedStopRequest
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { cancelWhaledManagedStop } from './whaled-managed-stop-cancellation'
import { readWhaledCompletedStopReceipt } from './whaled-completed-stop-receipt'
import { readWhaledManagedStopRequest } from './whaled-managed-stop-request'
import { ZodError } from 'zod'
import {
  completeWhaledManagedStop,
  type WhaledManagedStopCompletionOptions
} from './whaled-managed-stop-completion'

export async function runWhaledManagedStopCommand(
  argv: readonly string[],
  options: WhaledManagedStopCompletionOptions = {}
): Promise<WhaledManagedStopCompletion> {
  const request = parseRequestArgument(argv, WHALED_COMPLETE_MANAGED_STOP_FLAG)
  const verdict = await completeWhaledManagedStop(request, options)
  const retirement =
    verdict === 'exited' && request.retireIdleDaemon
      ? readWhaledCompletedStopReceipt(request)?.retirement
      : undefined
  const completion: WhaledManagedStopCompletion = {
    ...request,
    kind: 'whaled_managed_stop_completion',
    verdict,
    receiptPersisted: verdict === 'exited',
    ...(retirement ? { retirement } : {})
  }
  process.stdout.write(`${JSON.stringify(completion)}\n`)
  return completion
}

export function runWhaledManagedStopCancelCommand(
  argv: readonly string[]
): WhaledManagedStopCancellation {
  const request = parseRequestArgument(argv, WHALED_CANCEL_MANAGED_STOP_FLAG)
  const cancellation: WhaledManagedStopCancellation = {
    ...request,
    kind: 'whaled_managed_stop_cancellation',
    outcome: cancelWhaledManagedStop(request)
  }
  process.stdout.write(`${JSON.stringify(cancellation)}\n`)
  return cancellation
}

function parseRequestArgument(argv: readonly string[], flag: string): WhaledManagedStopRequest {
  if (argv[0] !== flag) {
    throw new Error('whaled_managed_stop_invalid_arguments')
  }
  if (argv[1] === WHALED_MANAGED_STOP_REQUEST_FILE_FLAG) {
    if (argv.length !== 3 || !argv[2]) {
      throw new Error('whaled_managed_stop_invalid_arguments')
    }
    return readWhaledManagedStopRequest(argv[2])
  }
  if (argv.length !== 2 || !argv[1]) {
    throw new Error('whaled_managed_stop_invalid_arguments')
  }
  return WhaledManagedStopRequestSchema.parse(JSON.parse(argv[1]))
}

export const WHALED_MANAGED_STOP_EXIT_VERDICT = 0
export const WHALED_MANAGED_STOP_EXIT_FAILED = 1
export const WHALED_MANAGED_STOP_EXIT_USAGE = 64

export async function runWhaledManagedStopCommandAndExit(argv: readonly string[]): Promise<void> {
  let code = WHALED_MANAGED_STOP_EXIT_VERDICT
  try {
    if (argv[0] === WHALED_CANCEL_MANAGED_STOP_FLAG) {
      runWhaledManagedStopCancelCommand(argv)
    } else {
      await runWhaledManagedStopCommand(argv)
    }
  } catch (error) {
    console.error('whaled: managed stop failed:', error)
    code =
      error instanceof ZodError ||
      error instanceof SyntaxError ||
      (error instanceof Error && error.message === 'whaled_managed_stop_invalid_arguments')
        ? WHALED_MANAGED_STOP_EXIT_USAGE
        : WHALED_MANAGED_STOP_EXIT_FAILED
  }
  // Drain stdout before exit: callers read the result to EOF.
  process.stdout.write('', () => process.exit(code))
}
