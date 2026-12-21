import { WHALED_IDLE_TIMEOUT_ENV } from '../whaled-lifecycle/whaled-idle-exit-env'
import { WHALED_MANAGED_ACTIVATION_ROOT_ENV } from './whaled-managed-launch-env'

/** WSL-host launch marker; SSH guests and WSLg retain their original PATH. */
export const WHALED_WSL_HOST_ENV = 'WHALE_WSL_WHALED_HOST'

/** Desktop-provided registry ID; guests cannot read it themselves. */
export const WHALED_WSL_DISTRO_GUID_ENV = 'WHALE_WSL_DISTRO_GUID'

/** The AppImage file `whale serve` runs from: whaled's slot has no Electron, so its browser helper launches this. */
export const WHALE_SERVE_APPIMAGE_ENV = 'WHALE_SERVE_APPIMAGE'

/**
 * What a client puts in a server's launch env. A user's own `whaled` started from one of the
 * server's shells is not that server, so every pane scrubs these.
 */
export const WHALED_SERVER_LAUNCH_ENV_KEYS = [
  // Not client-managed.
  WHALED_MANAGED_ACTIVATION_ROOT_ENV,
  // Keeps the default idle window.
  WHALED_IDLE_TIMEOUT_ENV,
  // Not a WSL host: no migration capabilities, no /mnt/c refusal, no account-push wait.
  WHALED_WSL_HOST_ENV,
  WHALED_WSL_DISTRO_GUID_ENV,
  // A user's own whaled must look up its own installed app.
  WHALE_SERVE_APPIMAGE_ENV
] as const
