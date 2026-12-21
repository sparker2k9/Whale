import type { WhaledInstanceLock } from '../../whaled/instance-lock/whaled-instance-lock-hold'

// Only Electron preflight can nominate its acquired lock. Other hosts still run the proof.
let desktop: WhaledInstanceLock | undefined

export async function setJournalRetirementDesktop(
  lock: WhaledInstanceLock,
  packaged: boolean,
  serveMode: boolean
): Promise<void> {
  desktop = undefined
  if (!packaged || serveMode || lock.record.role !== 'desktop') {
    return
  }
  if (process.platform === 'linux') {
    const { isWslGuestProcessAsync } =
      await import('../../wsl/filesystem/wsl-guest-windows-drive-path')
    if (await isWslGuestProcessAsync()) {
      return
    }
  }
  desktop = lock
}

export function journalRetirementDesktop(): WhaledInstanceLock | undefined {
  return desktop
}
