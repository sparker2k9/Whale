import { app } from 'electron'
import { join } from 'node:path'

let whaleProfileDirectory: string | null = null

/** Browser profile ids repeat across Whale profiles ("default"), so their extension data lives per Whale profile. */
export function configureBrowserExtensionProfileDataDirectory(profileDirectory: string): void {
  whaleProfileDirectory = profileDirectory
}

/** Root of the per-browser-profile extension stores (sync storage, grants and state, DNR). */
export function getBrowserExtensionProfileDataDirectory(): string {
  return join(whaleProfileDirectory ?? app.getPath('userData'), 'browser-extensions')
}
