import { WhaledWindowsLaunchFailedError } from '../install/whaled-remote-launch-windows'
import { WhaledLaunchReadinessError } from './whaled-active-readiness'

/** A launch that ended a run: it never became ready, or the host reported it could not start. */
export function isWhaledLaunchFailure(error: unknown): error is Error {
  return (
    error instanceof WhaledLaunchReadinessError || error instanceof WhaledWindowsLaunchFailedError
  )
}

/** Only a readiness failure had a running whaled, whose death the next whaled will report. */
export function whaledLaunchFailureRanProcess(error: Error): boolean {
  return error instanceof WhaledLaunchReadinessError
}
