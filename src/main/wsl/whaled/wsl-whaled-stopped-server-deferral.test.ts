import { describe, expect, it, vi } from 'vitest'
import type { WhaledTerminalCensus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import { WslWhaledConnectionManager } from './wsl-whaled-connection'
import type { WslWhaledConnectionStatus } from './wsl-whaled-connection-status'
import { wslWhaledDeferredUpdate } from './wsl-whaled-update-admission'

// A dead incumbent with a live attachable daemon (#52171 QA variant 3), as its census reads it.
const stopped: WhaledTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  inProcessSessions: 0,
  incumbentStopped: true
}

// The deploy's deferral reaches the row as a failed connect's status; every row hint must survive.
describe('a stopped-server deferral on a plain connect', () => {
  it('publishes incumbentStopped and the incumbent pin to the host row', async () => {
    const deferredUpdate = await wslWhaledDeferredUpdate(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the slot is read only for a policy refusal.
      {} as never,
      {
        code: 'whaled_update_terminal_census_unavailable',
        reason: 'whaled v1 is not running and could not be started',
        fullVersion: 'v2',
        forceable: true
      },
      '1.0.0',
      { version: 'v1', census: stopped }
    )
    const published: WslWhaledConnectionStatus[] = []
    const manager = new WslWhaledConnectionManager({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed deploy never uses the transport.
      createTransport: () => ({}) as WhaledHostTransport,
      deployAndLaunch: async (distro) => ({ outcome: 'deferred', distro, ...deferredUpdate }),
      onChange: vi.fn((_distro, _connection, status: WslWhaledConnectionStatus) => {
        published.push(status)
      })
    })
    await expect(manager.ensure('Ubuntu')).rejects.toThrow()
    const failed = published.find((status) => status.state === 'failed')
    expect(failed?.state === 'failed' ? failed.deferredUpdate : undefined).toMatchObject({
      code: 'whaled_update_terminal_census_unavailable',
      forceable: true,
      incumbentVersion: 'v1',
      incumbentStopped: true
    })
  })
})
