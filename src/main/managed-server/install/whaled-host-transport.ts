import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WslWhaledHostTarget } from '../../wsl/whaled/wsl-whaled-host-target'
import type { RemoteInstallTransport } from './remote-install-transport'
import type { WhaledLaunchDetach } from './whaled-remote-launch'

/** Host target for in-place local Linux whaled management without SSH or WSL. */
export type LocalWhaledHostTarget = {
  readonly kind: 'local'
  readonly id: string
  readonly label: string
}

/** Only id/label have the same meaning across host kinds. */
export type WhaledHostTarget = SshTarget | WslWhaledHostTarget | LocalWhaledHostTarget

export function isWslWhaledHostTarget(target: WhaledHostTarget): target is WslWhaledHostTarget {
  return 'kind' in target && target.kind === 'wsl'
}

export function isLocalWhaledHostTarget(target: WhaledHostTarget): target is LocalWhaledHostTarget {
  return 'kind' in target && target.kind === 'local'
}

export function isSshWhaledHostTarget(target: WhaledHostTarget): target is SshTarget {
  return !isWslWhaledHostTarget(target) && !isLocalWhaledHostTarget(target)
}

export type WhaledHostTransport = RemoteInstallTransport & {
  readonly cleanupTransport?: WhaledHostTransport
  /** Verify bytes in a new private payload. The caller owns publication and cleanup. */
  readonly uploadPrivatePayload?: (
    source: string,
    destination: string,
    signal?: AbortSignal
  ) => Promise<void>
  getTarget(): WhaledHostTarget
  /** Absent on SSH, which detaches with nohup. */
  readonly whaledLaunchDetach?: WhaledLaunchDetach
  /** Pass client-only host facts at launch; SSH adds none. */
  readonly whaledLaunchEnv?: (
    launch: WhaledLaunchEnvRequest
  ) => Promise<readonly WhaledLaunchEnvEntry[]>
  /** The same host with `signal` also cancelling every command; its cleanup transport stays uncancelled. */
  readonly withOperationSignal?: (signal: AbortSignal) => WhaledHostTransport
  /** POSIX transport whose every host command first runs the fence statement. */
  readonly withCommandFence?: (fence: string) => WhaledHostTransport
  /** True when exec channels forward an SSH agent over a persistent SSH session (ssh2 or ControlMaster). */
  readonly hasPersistentAgentForwarding?: () => boolean
  /** True once the underlying SSH session has been permanently disposed. */
  readonly isDisposed?: () => boolean
  /** Current SSH connection status when backed by an SshConnection. */
  readonly getState?: () => { status: string }
}

/** The slot being launched; entries only its own build understands must check the version. */
export type WhaledLaunchEnvRequest = { readonly fullVersion: string }

/** `keep-existing` applies the value only when the launching shell has none, so a user's own setting wins. */
export type WhaledLaunchEnvEntry = readonly [name: string, value: string, mode?: 'keep-existing']
