import { getAppEnvironment, hasAppEnvironment } from '../app-lifecycle/app-environment'

export function getWhaleCliCommandNameForPlatform(platform: NodeJS.Platform): string {
  if (platform === 'linux') {
    return 'whale-ide'
  }
  if (platform === 'win32') {
    return 'whale.cmd'
  }
  return 'whale'
}

/** The GNOME-conflict `whale-ide` rename is desktop-only: SSH relays and headless Whale servers put plain `whale` on PATH. */
export function skipsLinuxWhaleCliRename(isRemote: boolean | undefined): boolean {
  if (isRemote) {
    return true
  }
  // Only a headless server publishes its own launcher; Windows ones (WSL launches) keep the rename.
  const launcher = hasAppEnvironment() ? getAppEnvironment().getCliLauncherPath?.() : null
  return launcher?.endsWith('/whale') ?? false
}
