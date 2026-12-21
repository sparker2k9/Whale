import { uptime } from 'node:os'
import type { WhaledUnexpectedExit } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-unexpected-exit'
import type { WhaledLockRecord } from '../instance-lock/whaled-instance-lock-record'

/** A reclaimed whaled lock from this boot means that run died; without boot evidence a reboot cannot be ruled out. */
export function reclaimedUnexpectedExit(
  holder: WhaledLockRecord,
  self: Pick<WhaledLockRecord, 'bootId'>,
  // Linux reads the kernel boot time; elsewhere the OS uptime gives it.
  bootStartedAtMs: number = Date.now() - uptime() * 1000
): WhaledUnexpectedExit | null {
  const sameBoot =
    holder.bootId && self.bootId
      ? holder.bootId === self.bootId
      : Date.parse(holder.acquiredAt) >= bootStartedAtMs
  return holder.role !== 'desktop' && sameBoot
    ? { pid: holder.pid, version: holder.version, acquiredAt: holder.acquiredAt }
    : null
}

let previousUnexpectedExit: WhaledUnexpectedExit | null = null
let runFailed = false

/** A fatal stop keeps the instance lock, so the next start reports this run as unexpected. */
export function markWhaledRunFailed(): void {
  runFailed = true
}

export function whaledRunFailed(): boolean {
  return runFailed
}

/** Set once from the startup lock acquisition, before readiness publishes health. */
export function recordWhaledPreviousUnexpectedExit(exit: WhaledUnexpectedExit | null): void {
  previousUnexpectedExit = exit
}

export function whaledPreviousUnexpectedExit(): WhaledUnexpectedExit | null {
  return previousUnexpectedExit
}
