import { describe, expect, it } from 'vitest'
import type { WhaledTerminalCensus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import { emptyWhaledActivationRecord } from '../activation/whaled-activation-record'
import { CURRENT_WHALED_DAEMON_PROTOCOL } from '../activation/whaled-daemon-protocol-crossing'
import { planWhaledUpdate } from '../activation/whaled-update-plan'
import { managedWhaledUpdateForce } from './whaled-managed-update-decision'

// What a released whaled answers when its daemon never started: no session or in-process count.
const OLDER_SERVER_UNCOUNTED: WhaledTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  answered: true
}

function planWith(force: ReturnType<typeof managedWhaledUpdateForce>) {
  return planWhaledUpdate({
    record: { ...emptyWhaledActivationRecord(), active: 'v1' },
    candidateVersion: 'v2',
    census: OLDER_SERVER_UNCOUNTED,
    candidateDaemonProtocol: CURRENT_WHALED_DAEMON_PROTOCOL,
    // The candidate proved no daemon alive: the only terminals left run inside whaled.
    hostDaemonProtocols: [],
    force
  })
}

describe('managedWhaledUpdateForce', () => {
  it('keeps a bare force (CLI --force) deferring over an uncounted census', () => {
    const force = managedWhaledUpdateForce({ force: true })
    expect(force).toBe('live-terminals')
    expect(planWith(force)).toMatchObject({ action: 'defer', forceable: true })
  })

  it('lets a confirmed force (CLI --force --yes) pass once no daemon is alive', () => {
    const force = managedWhaledUpdateForce({ force: true, endInProcessTerminals: true })
    expect(force).toBe(true)
    expect(planWith(force)).toMatchObject({ action: 'proceed', preservesLiveDaemon: false })
  })

  it('ignores the confirmation without force', () => {
    expect(managedWhaledUpdateForce({ force: false, endInProcessTerminals: true })).toBe(false)
    expect(managedWhaledUpdateForce({ endInProcessTerminals: true })).toBeUndefined()
  })

  it('keeps the desktop Update anyway levels', () => {
    expect(
      managedWhaledUpdateForce({
        force: true,
        pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
      })
    ).toBe(true)
    expect(managedWhaledUpdateForce({ pastLiveTerminals: { incumbentVersion: 'v1' } })).toBe(
      'live-terminals'
    )
  })
})
