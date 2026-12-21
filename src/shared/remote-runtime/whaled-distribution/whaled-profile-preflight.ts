// Build scripts load this file as raw .ts under Node, so it imports nothing but zod.
import { z } from 'zod'

export const WHALED_PROFILE_PREFLIGHT_FLAG = '--whaled-profile-state-preflight'
export const WHALED_STARTUP_PREFLIGHT_FLAG = '--whaled-startup-preflight'
/** Asks a profile preflight to record the slot's startup qualification; a build that predates it ignores the variable. */
export const WHALED_RECORD_STARTUP_QUALIFICATION_ENV = 'WHALED_RECORD_STARTUP_QUALIFICATION'
export const WHALED_PROFILE_PREFLIGHT_TIMEOUT_MS = 90_000
// Server startup follows the disposable native/SQLite probe on every bundled launch.
export const WHALED_STARTUP_READINESS_TIMEOUT_MS = WHALED_PROFILE_PREFLIGHT_TIMEOUT_MS + 90_000

export const WHALED_PREFLIGHT_RUNTIMES = ['node', 'bun'] as const

/** The runtime the caller launched; the candidate must prove it ran under exactly this one. */
export type WhaledPreflightRuntimeIdentity = {
  runtime: (typeof WHALED_PREFLIGHT_RUNTIMES)[number]
  runtimeVersion: string
}

export const whaledProfilePreflightResponseSchema = z.object({
  type: z.literal('whale_profile_state_ready'),
  nonce: z.string().uuid(),
  runtime: z.enum(WHALED_PREFLIGHT_RUNTIMES),
  runtimeVersion: z.string().min(1),
  artifactVersion: z.string().regex(/^\d+\.\d+\.\d+\+[a-f0-9]{12}$/),
  sqliteVersion: z.string().min(1),
  revision: z.number().int().positive(),
  /** Daemon generations alive under the served data root, when asked; null when unverifiable. */
  liveDaemonProtocols: z.array(z.number().int().positive()).nullable().optional(),
  /** Candidate daemon protocol facts so older updaters can check live daemon compatibility. */
  daemonProtocol: z
    .object({
      protocolVersion: z.number().int().positive(),
      previousProtocolVersions: z.array(z.number().int().positive())
    })
    .optional(),
  /** Declared from the build's own code: it waits for its supervisor's commit and takes no agent work before it. */
  candidateCommit: z
    .object({ supervisorIpc: z.string().min(1), heldIngress: z.boolean() })
    .optional(),
  /** This run recorded the slot's startup qualification for its next launch. */
  startupQualified: z.boolean().optional()
})

export type WhaledProfilePreflightResponse = z.infer<typeof whaledProfilePreflightResponseSchema>

/** A fresh challenge prevents stale or unrelated output from admitting a candidate. */
export function parseWhaledProfilePreflight(
  output: string,
  nonce: string,
  expected: WhaledPreflightRuntimeIdentity | readonly WhaledPreflightRuntimeIdentity[],
  artifactVersion?: string
): WhaledProfilePreflightResponse {
  const response = whaledProfilePreflightResponseSchema.parse(JSON.parse(output.trim()))
  const expectedList = Array.isArray(expected) ? expected : [expected]
  const runtimeMatches = expectedList.some(
    (candidate) =>
      response.runtime === candidate.runtime &&
      (candidate.runtimeVersion === '*' || response.runtimeVersion === candidate.runtimeVersion)
  )
  if (
    response.nonce !== nonce ||
    !runtimeMatches ||
    (artifactVersion !== undefined && response.artifactVersion !== artifactVersion)
  ) {
    throw new Error('Profile preflight did not run under the expected candidate runtime')
  }
  return response
}
