/**
 * Lets a WSL distro stop once its whaled idle-stops with nothing left to keep (R40). The desktop's
 * holder keeps the distro up; it reads this request and ends after whaled's pid exits.
 */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { WHALED_WSL_HOLDER_RELEASE_FILENAME } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-idle-exit'
import { writeSecureFile } from '../../../shared/secure-storage/secure-file'
import { WHALED_WSL_HOST_ENV } from '../../../shared/remote-runtime/serve-supervisor/whaled-server-launch-env'
import type { WhaledDaemonRetirement } from '../daemon/whaled-daemon-retirement'

export function whaledWslHolderReleasePath(userDataPath: string): string {
  return join(userDataPath, WHALED_WSL_HOLDER_RELEASE_FILENAME)
}

/**
 * Only a WSL-host launch has a holder, and only a daemon that proved itself empty and left shows
 * no terminal would die with the distro. Why the launch marker: a setsid'd whaled may lack WSL_DISTRO_NAME.
 */
export function idleStopMayReleaseWslHolder(
  env: NodeJS.ProcessEnv,
  daemon: WhaledDaemonRetirement
): boolean {
  return env[WHALED_WSL_HOST_ENV] === '1' && daemon.retirement === 'retired'
}

export function requestWhaledWslHolderRelease(userDataPath: string, pid = process.pid): void {
  writeSecureFile(whaledWslHolderReleasePath(userDataPath), `${pid}\n`)
}

/**
 * A starting whaled may be given work, so any earlier request no longer stands. WSL-host launches
 * only; never throws, so a locked or unwritable data root cannot fail a start or a stop.
 */
export function withdrawWhaledWslHolderRelease(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): void {
  if (env[WHALED_WSL_HOST_ENV] !== '1') {
    return
  }
  try {
    rmSync(whaledWslHolderReleasePath(userDataPath), { force: true })
  } catch (error) {
    console.error('[whaled] could not withdraw the WSL holder release request:', error)
  }
}
