// Remember failures only for this session so restarting retries once.
export type WhaledUpdateFailureHost = { kind: 'ssh' | 'wsl'; id: string }

export type WhaledUpdateFailure = { code: string; reason: string }

const failedThisLaunch = new Map<string, WhaledUpdateFailure>()

function key(host: WhaledUpdateFailureHost): string {
  return `${host.kind}:${host.id}`
}

export function recordWhaledUpdateFailedThisLaunch(
  host: WhaledUpdateFailureHost,
  failure: WhaledUpdateFailure
): void {
  failedThisLaunch.set(key(host), failure)
}

export function whaledUpdateFailureThisLaunch(
  host: WhaledUpdateFailureHost
): WhaledUpdateFailure | null {
  return failedThisLaunch.get(key(host)) ?? null
}

export function whaledUpdateFailedThisLaunch(host: WhaledUpdateFailureHost): boolean {
  return failedThisLaunch.has(key(host))
}

export function clearWhaledUpdateFailedThisLaunch(host: WhaledUpdateFailureHost): void {
  failedThisLaunch.delete(key(host))
}
