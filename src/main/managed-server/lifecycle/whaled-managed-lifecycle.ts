import { assertRuntimeEnvironmentNotReconciling } from '../../../shared/remote-runtime/host-catalog/runtime-environment-reconciliation-record'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import { rebuildWhaledManagedTunnel } from './whaled-managed-tunnel'
import { requireManagedWhaledEnvironment } from './whaled-managed-runtime-context'

export type LifecycleArgs = { selector: string; signal?: AbortSignal }

export async function withManagedWhaledLifecycle<T>(
  userDataPath: string,
  selector: string,
  run: (managed: Awaited<ReturnType<typeof requireManagedWhaledEnvironment>>) => Promise<T>
): Promise<T> {
  const { environment, deployment } = await requireManagedWhaledEnvironment(userDataPath, selector)
  return runTargetLifecycle(deployment.sshTargetId, async () => {
    // Re-read in the lifecycle queue because reconciliation/stop may have won first.
    const current = await requireManagedWhaledEnvironment(userDataPath, environment.id)
    assertRuntimeEnvironmentNotReconciling(current.environment)
    return run(current)
  })
}

/** Rebuild forwarding when a launched slot binds a different port. */
export async function followLaunchedServerPort(
  userDataPath: string,
  environmentId: string
): Promise<void> {
  try {
    await rebuildWhaledManagedTunnel(userDataPath, environmentId)
  } catch (error) {
    // Server already launched; if tunnel rebuild fails, the next connect can forward its bound port.
    console.warn('[ssh] Could not forward to the relaunched managed Whale server:', error)
  }
}
