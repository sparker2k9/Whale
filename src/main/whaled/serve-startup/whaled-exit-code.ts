import { WhaledBindAddressError } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-bind-address'
import { WhaledBundledRuntimeError } from '../runtime-launch/whaled-bundled-runtime'
import { WhaledInstanceLockError } from '../instance-lock/whaled-data-root-privacy'
import { ProfileStateAccessError } from '../../persistence/profile-state/access/profile-state-access-error'
import { WHALED_EXIT_CONFIGURATION } from './whaled-configuration-exit'
import { SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE } from '../../../shared/app-lifecycle/launch/single-instance-exit-code'
import { WHALED_EXIT_TERMINALS_NOT_DURABLE } from '../../../shared/remote-runtime/serve-supervisor/serve-supervised-terminal-durability'
import { WhaledTerminalsNotDurableError } from './whaled-serve-supervision'

export const WHALED_EXIT_FAILED = 1

export function resolveWhaledExitCode(error: unknown): number {
  // Supervisors wait for an existing holder instead of abandoning the host.
  if (
    error instanceof WhaledInstanceLockError &&
    error.code === 'whaled_instance_lock_holder_unverifiable'
  ) {
    return SINGLE_INSTANCE_ALREADY_RUNNING_EXIT_CODE
  }
  if (error instanceof WhaledTerminalsNotDurableError) {
    return WHALED_EXIT_TERMINALS_NOT_DURABLE
  }
  return error instanceof WhaledInstanceLockError ||
    error instanceof WhaledBindAddressError ||
    error instanceof WhaledBundledRuntimeError ||
    error instanceof ProfileStateAccessError
    ? WHALED_EXIT_CONFIGURATION
    : WHALED_EXIT_FAILED
}
