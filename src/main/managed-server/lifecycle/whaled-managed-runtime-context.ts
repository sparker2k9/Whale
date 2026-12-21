import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  isWhaledUncountedTerminalsDeferral,
  WHALED_UPDATE_TERMINALS_RUNNING_CODE
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import {
  getWhaledSshDeployment,
  type KnownRuntimeEnvironment,
  type WhaledSshDeploymentLink
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { getManagedWhaledFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-whaled-ssh-owner'
import type { ServeReadiness } from '../../server/serve-readiness'
import { computeLocalWhaledBuildHash } from '../install/whaled-local-build-hash'

import type { WhaledHostTarget } from '../install/whaled-host-transport'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'
import {
  admitConfirmedIncumbent,
  admitWhaledRecordForIntent,
  type WhaledUpdateIntent
} from './whaled-managed-update-decision'
import {
  type WhaledTerminalCensus,
  UNVERIFIABLE_WHALED_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import { probeActiveWhaledReadiness } from '../activation/whaled-active-readiness'
import {
  resolveWhaledRemoteContext,
  type WhaledRemoteContext
} from '../install/whaled-remote-context'
import { WHALED_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'

const WHALED_BIND_HOST = '127.0.0.1'

// Pinned slots must fail on absent markers rather than silently use host Node.
const MANAGED_WHALED_LEGACY_NODE_PATH = ''

export function requireManagedWhaledInfrastructure() {
  const targetStore = requireManagedWhaledTargetStore()
  const connectionManager = getSshConnectionManager()
  if (!connectionManager) {
    throw new Error('SSH is unavailable on this client; this host’s Whale server is unverifiable.')
  }
  return { connectionManager, targetStore, claims: targetStore.getWhaledRuntimeClaims() }
}

export function requireManagedWhaledTargetStore() {
  const targetStore = getSshTargetRegistryStore()
  if (!targetStore) {
    throw new Error('SSH target state is unavailable; this host’s Whale server is unverifiable.')
  }
  return targetStore
}

export const WSL_HOST_SERVER_ACTION_MESSAGE =
  'Whale runs this server in a WSL distro for you. To stop it, remove the WSL host in Whale; to remove the host without contacting its distro, run `whale environment forget --environment <name> --yes`.'

export async function requireManagedWhaledEnvironment(
  userDataPath: string,
  selector: string
): Promise<{ environment: KnownRuntimeEnvironment; deployment: WhaledSshDeploymentLink }> {
  const environment = await resolveEnvironment(userDataPath, selector)
  const deployment = getWhaledSshDeployment(environment)
  // #49180: a WSL host's server is stopped by removing the host, not by these SSH actions.
  if (environment.whaledDeployment?.kind === 'wsl') {
    throw new Error(WSL_HOST_SERVER_ACTION_MESSAGE)
  }
  if (!deployment || environment.connectionDependency !== 'ssh-tunnel') {
    throw new Error('This server is not managed through an whaled SSH deployment.')
  }
  return { environment, deployment }
}

export async function resolveLinkedWhaledContext(
  environment: KnownRuntimeEnvironment,
  deployment: WhaledSshDeploymentLink,
  signal?: AbortSignal
): Promise<WhaledRemoteContext> {
  const { connectionManager, targetStore } = requireManagedWhaledInfrastructure()
  const target = targetStore.getTarget(deployment.sshTargetId)
  if (
    !target ||
    target.generation !== deployment.sshTargetGeneration ||
    getManagedWhaledFenceEnvironmentId(target) !== environment.id
  ) {
    throw new Error('The SSH registration for this host’s Whale server is no longer valid.')
  }
  const connection = await connectionManager.connect(target)
  return resolveWhaledRemoteContext(target, connection, signal)
}

export function managedWhaledSlot(
  context: WhaledRemoteContext<WhaledHostTarget>,
  port: number,
  signal?: AbortSignal
) {
  return {
    conn: context.connection,
    host: context.host,
    remoteHome: context.remoteHome,
    nodePath: MANAGED_WHALED_LEGACY_NODE_PATH,
    userDataDir: context.userDataDir,
    bindHost: WHALED_BIND_HOST,
    port,
    signal
  }
}

export function managedWhaledInstallDir(
  context: WhaledRemoteContext<WhaledHostTarget>,
  version: string
): string {
  return computeRemoteInstallDir(
    WHALED_INSTALL_MODEL,
    context.remoteHome,
    version,
    context.host.pathFlavor
  )
}

/** Accept readiness only from the build this client holds. */
export function probeManagedWhaledReadiness(
  context: WhaledRemoteContext<WhaledHostTarget>,
  localWhaledDir: string,
  fullVersion: string,
  signal?: AbortSignal
): Promise<ServeReadiness> {
  return probeActiveWhaledReadiness(
    {
      conn: context.connection,
      host: context.host,
      remoteInstallDir: managedWhaledInstallDir(context, fullVersion),
      signal
    },
    { buildHash: computeLocalWhaledBuildHash(localWhaledDir), fullVersion }
  )
}

export function managedWhaledDeployPolicy(
  context: Pick<WhaledRemoteContext<WhaledHostTarget>, 'activationRecord'>,
  appVersion: string,
  intent: WhaledUpdateIntent,
  /** Update anyway's confirmed incumbent: a build activated since then is refused. */
  confirmed?: { incumbentVersion: string | null }
): {
  census: WhaledTerminalCensus
  recountCensus: () => Promise<WhaledTerminalCensus>
  releaseIncumbentAdmission: () => Promise<void>
  censusRecord: WhaledActivationRecord
  admitRecord: (record: WhaledActivationRecord, candidateVersion: string) => string | null
} {
  // Only the active daemon can count sessions; guessing zero risks restarting live terminals.
  const census: WhaledTerminalCensus = context.activationRecord.active
    ? UNVERIFIABLE_WHALED_TERMINAL_CENSUS
    : { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: null }
  return {
    census,
    recountCensus: async () => census,
    releaseIncumbentAdmission: async () => {},
    censusRecord: context.activationRecord,
    // Only the fenced read can reject newer migrated state or rolled-back builds on this unlinked path.
    admitRecord: confirmed
      ? admitConfirmedIncumbent(
          admitWhaledRecordForIntent(intent, appVersion),
          confirmed.incumbentVersion
        )
      : admitWhaledRecordForIntent(intent, appVersion)
  }
}

// Force can override live terminal counts, and an answered uncounted census once the planner proves no daemon is running.
export function isForceableWhaledDeferral(deferral: { code: string; forceable?: true }): boolean {
  return (
    deferral.code === WHALED_UPDATE_TERMINALS_RUNNING_CODE ||
    (deferral.forceable === true && isWhaledUncountedTerminalsDeferral(deferral.code))
  )
}
