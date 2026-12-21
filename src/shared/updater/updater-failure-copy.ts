// One English table for updater failures: main builds the English `message`, the renderer translates by code.
export const UPDATER_FAILURE_COPY = {
  automaticInstallTerminalBusy:
    'Some terminals would end on restart. Whale will try again on a later update check.',
  macStagingTimeout:
    'macOS is still preparing the update. If this persists, quit and reopen Whale.',
  automaticInstallCheckpointFailed:
    'Whale could not save the current window before restarting. Try installing the update again.',
  restartToInstallFailedMac:
    'Could not restart to install the update. Quit and reopen Whale, then try again.',
  installerStartFailed: 'Could not start the update installer. Whale remains open.',
  runningInstancesCheckFailed:
    'Could not check for other running Whale instances. Whale remains open. Try again. If the check keeps failing, close the other Whale instances and background whale serve servers, then quit Whale to let the update install on exit. Reopen Whale afterwards.',
  serveRestartPrepareFailed:
    'Could not prepare the supervised server restart. Whale remains running.',
  serveNotSupervised:
    'This whale serve process was not started by an update-capable supervisor. Keep it running and update Whale through its service manager.',
  serveUpdateIncomplete: 'The server update did not complete: {{reason}}',
  releaseNotReady: "A newer release isn't available for this device yet. Check again later.",
  updateServerUnreachable: "Couldn't reach the update server. Try again in a few minutes.",
  daemonProtocolDowngrade:
    'This build may run an older terminal service than this copy of Whale, so installing it here could cut off your open terminals and chats. To use it anyway, close your terminals and chats, quit Whale, and install it manually from its release page.',
  profileStateRollbackRequired:
    'This build predates SQLite profile storage. Quit Whale and run the current CLI’s “{{command}}” for each profile before installing it manually.',
  channelUnsupportedPlatform: '{{channel}} builds are produced only for macOS, Windows, and Linux.',
  unsignedDevChannel:
    "{{channel}} builds are unsigned, and this signed build only installs updates signed by Whale's publisher. Download the installer from the release page and run it once — updates work normally from there, including back to Stable.",
  linuxPackageMissing:
    'The downloaded package is no longer in the update cache. Download the update again, or get it from the official release page.',
  linuxPackageNotRegular:
    'The downloaded package is no longer a valid file in the update cache. Download the update again, or get it from the official release page.',
  linuxPackageHashMismatch:
    'The downloaded package no longer matches the verified release, so Whale will not hand it to a package manager. Download the update again, or get it from the official release page.',
  linuxPackageReadFailed:
    'Whale could not read the downloaded package. Download the update again, or get it from the official release page.',
  linuxPackageNoSudo:
    'No sudo command was found in the system directories, so Whale cannot build a safe install command. Show the package and install it with your package manager.',
  linuxPackageNoPackageManager:
    'No supported package manager was found in the system directories, so Whale cannot build a safe install command. Show the package and install it with your package manager.',
  linuxPackageInvalidPath:
    'The downloaded package is not at a usable path, so Whale cannot build a safe install command. Show the package and install it with your package manager.',
  linuxPackageMarkerUnusable:
    'Whale could not verify the installed Linux package format, so it will not install this update automatically. Download the update from the official release page and install it manually.',
  linuxPackageExternallyManaged:
    'This copy of Whale is managed by your system package manager, so Whale cannot install updates itself. Update Whale through your distribution instead.',
  linuxPackageManualInstall: 'Quit Whale before running the system package install command.',
  linuxPackageMetadataUnusable:
    'The downloaded package metadata could not be verified. Quit Whale before downloading and installing the update from the official release page.',
  unknownReleaseChannel: 'Unknown release channel "{{channel}}".',
  teamUpdatePolicy: 'Your team manages Whale updates.',
  invalidReleaseTag: '"{{tag}}" is not a valid release tag.',
  releaseRepoNotFound: 'No releases repository found at {{repo}}.',
  releaseListFailed: 'Could not list {{channel}} builds (HTTP {{status}}).',
  releaseListUnreadable: 'Could not read the {{channel}} release list.',
  rateLimitedSoon: 'GitHub rate limit reached. Try again in a few minutes.',
  rateLimitedSoonSignedOut:
    "GitHub rate limit reached. Try again in a few minutes, or run `gh auth login` so Whale can use your account's higher limit.",
  rateLimitedInMinute: 'GitHub rate limit reached. Try again in about a minute.',
  rateLimitedInMinuteSignedOut:
    "GitHub rate limit reached. Try again in about a minute, or run `gh auth login` so Whale can use your account's higher limit.",
  // Only for two or more minutes; one minute uses rateLimitedInMinute.
  rateLimitedInMinutes: 'GitHub rate limit reached. Try again in about {{count}} minutes.',
  rateLimitedInMinutesSignedOut:
    "GitHub rate limit reached. Try again in about {{count}} minutes, or run `gh auth login` so Whale can use your account's higher limit."
} as const

export type UpdaterFailureCode = keyof typeof UPDATER_FAILURE_COPY

export type UpdaterFailureParams = Record<string, string | number>

/** Wire shape: `message` stays English for older readers; code and params let the renderer translate it. */
export type UpdaterCodedMessage = {
  message: string
  messageCode?: string
  messageParams?: UpdaterFailureParams
}

// One pass, so a value containing "{{status}}" stays verbatim.
export function updaterFailureText(
  code: UpdaterFailureCode,
  params: UpdaterFailureParams = {}
): string {
  return UPDATER_FAILURE_COPY[code].replace(/\{\{(\w+)\}\}/g, (slot, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : slot
  )
}

export function updaterCodedMessage(
  code: UpdaterFailureCode,
  params?: UpdaterFailureParams
): UpdaterCodedMessage {
  return {
    message: updaterFailureText(code, params),
    messageCode: code,
    ...(params ? { messageParams: params } : {})
  }
}
