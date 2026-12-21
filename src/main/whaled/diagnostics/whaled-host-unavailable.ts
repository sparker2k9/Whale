// Remember repeatable deployment refusals per app version; host-fixable settings must be reprobed.

export class WhaledHostUnsupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WhaledHostUnsupportedError'
  }
}

export class WhaledArtifactsUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WhaledArtifactsUnavailableError'
  }
}

export class WhaledStdioBridgeUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WhaledStdioBridgeUnavailableError'
  }
}

export const WHALED_TUNNEL_UNAVAILABLE_REASON = 'ssh_tunnel_unavailable'
export const WHALED_WINDOWS_LAUNCH_REFUSED_CODE = 'whaled_windows_launch_refused'
export const WHALED_WINDOWS_COMMAND_LINE_UNSAFE_CODE = 'whaled_windows_command_line_unsafe'

export type WhaledHostUnavailableReason =
  | 'unsupported_host'
  | 'artifacts_unavailable'
  | 'libc_unidentified'
  | 'runtime_self_test'
  | 'runtime_noexec'
  | 'windows_build_unsupported'
  | 'windows_no_extractor'
  | 'security_software'
  | 'native_preflight'
  | typeof WHALED_TUNNEL_UNAVAILABLE_REASON

const UNAVAILABLE_BY_ERROR_NAME: Record<string, WhaledHostUnavailableReason> = {
  WhaledHostUnsupportedError: 'unsupported_host',
  WhaledArtifactsUnavailableError: 'artifacts_unavailable',
  WhaledRemoteLaunchUnsupportedError: 'unsupported_host',
  UnidentifiedHostLibcError: 'libc_unidentified',
  RemoteNodeRuntimeSelfTestError: 'runtime_self_test',
  RemoteNodeRuntimeNoexecError: 'runtime_noexec',
  RemoteWindowsBuildUnsupportedError: 'windows_build_unsupported',
  RemoteNodeRuntimeNoExtractorError: 'windows_no_extractor',
  RemoteNodeRuntimeSecurityModifiedError: 'security_software',
  WhaledStdioBridgeUnavailableError: WHALED_TUNNEL_UNAVAILABLE_REASON,
  WhaledWindowsLaunchRefusedError: 'unsupported_host',
  WhaledWindowsCommandLineError: 'unsupported_host'
}

// Native preflight, PTY self-test and permanent Windows refusals repeat; transient races do not.
const UNAVAILABLE_BY_DEFERRAL_CODE: Record<string, WhaledHostUnavailableReason> = {
  whaled_candidate_preflight_failed: 'native_preflight',
  whaled_activation_pty_self_test_failed: 'native_preflight',
  [WHALED_WINDOWS_LAUNCH_REFUSED_CODE]: 'unsupported_host',
  [WHALED_WINDOWS_COMMAND_LINE_UNSAFE_CODE]: 'unsupported_host'
}

// Reprobed on every connect, so fixing or upgrading the host needs no new Whale version.
const FIXABLE_ON_HOST: ReadonlySet<string> = new Set<WhaledHostUnavailableReason>([
  'runtime_noexec',
  'windows_build_unsupported',
  'windows_no_extractor'
])

export function isWhaledHostUnavailableFixableOnHost(reason: string): boolean {
  return FIXABLE_ON_HOST.has(reason)
}

export function whaledCandidateLaunchFailureCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return code === WHALED_WINDOWS_LAUNCH_REFUSED_CODE ||
    code === WHALED_WINDOWS_COMMAND_LINE_UNSAFE_CODE
    ? code
    : 'whaled_candidate_launch_failed'
}

export function classifyWhaledHostUnavailable(
  failure: unknown
): WhaledHostUnavailableReason | null {
  if (failure instanceof Error) {
    return UNAVAILABLE_BY_ERROR_NAME[failure.name] ?? null
  }
  if (failure && typeof failure === 'object' && 'code' in failure) {
    const code = failure.code
    return typeof code === 'string' ? (UNAVAILABLE_BY_DEFERRAL_CODE[code] ?? null) : null
  }
  return null
}
