// #49559: a connect that may install never inherits the launch connect's install refusal.
import { describe, expect, it, vi } from 'vitest'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import type { WslWhaledDeployOptions, WslWhaledLaunch } from './wsl-whaled-launch-contract'
import { WslWhaledNotInstalledError } from './wsl-whaled-connection-errors'
import { WslWhaledConnectionManager } from './wsl-whaled-connection'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stubbed deploy never uses it
const transport = {} as WhaledHostTransport
const running = async (): Promise<boolean> => true

function managerWithDeploys() {
  const launchGate = Promise.withResolvers<void>()
  const deploys: WslWhaledDeployOptions[] = []
  const deployAndLaunch = vi.fn(
    async (distro: string, options: WslWhaledDeployOptions): Promise<WslWhaledLaunch> => {
      deploys.push(options)
      if (options.requireInstalled) {
        await launchGate.promise
        throw new WslWhaledNotInstalledError(distro)
      }
      // The joiner's own connect would install here; it fails so the test needs no bridge.
      throw new Error('own connect ran')
    }
  )
  const manager = new WslWhaledConnectionManager({
    deployAndLaunch,
    createTransport: () => transport
  })
  return { manager, deploys, release: () => launchGate.resolve() }
}

describe('joining the launch connect', () => {
  it('runs its own connect once the launch connect refuses to install', async () => {
    const { manager, deploys, release } = managerWithDeploys()
    const launch = manager.ensure('Ubuntu', { requireRunning: running, requireInstalled: true })
    const focus = manager.ensure('Ubuntu', { requireRunning: running })
    await vi.waitFor(() => expect(deploys).toHaveLength(1))
    release()
    await expect(launch).rejects.toBeInstanceOf(WslWhaledNotInstalledError)
    await expect(focus).rejects.toThrow('own connect ran')
    expect(deploys.map((options) => options.requireInstalled)).toEqual([true, undefined])
  })

  it('lets another launch connect share the refusal', async () => {
    const { manager, deploys, release } = managerWithDeploys()
    const first = manager.ensure('Ubuntu', { requireRunning: running, requireInstalled: true })
    const second = manager.ensure('Ubuntu', { requireRunning: running, requireInstalled: true })
    release()
    await expect(first).rejects.toBeInstanceOf(WslWhaledNotInstalledError)
    await expect(second).rejects.toBeInstanceOf(WslWhaledNotInstalledError)
    expect(deploys).toHaveLength(1)
  })
})
