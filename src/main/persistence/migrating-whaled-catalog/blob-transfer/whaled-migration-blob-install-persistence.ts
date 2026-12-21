import { WHALED_MIGRATION_BLOB_KIND_CONTRACTS } from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import type { WhaledMigrationManifest } from '../../../../shared/whaled-migration/whaled-migration-manifest'
import type { PersistedState } from '../../../../shared/whale-profiles/persisted-state-types'
import { resolveTerminalWorkspacePath } from '../../../../shared/shell/launch/terminal-startup-cwd'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { getDaemonHistoryDir } from '../../../daemon/launch/daemon-launch-paths'
import { getHistoryRoot } from '../../../pty/history/terminal-history-paths'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  findWhaledMigrationImportReceipt,
  isWhaledMigrationCommitDurable
} from '../catalog-commit/whaled-catalog-receipt-ledger'
import {
  installWhaledMigrationReceivedBlobs,
  installWhaledMigrationReceivedTerminalHistory,
  type WhaledMigrationBlobInstall
} from './whaled-migration-blob-installers'
import { listWhaledMigrationReceivedBlobNames } from './whaled-migration-blob-staging'
import {
  whaledMigrationStagingKey,
  type WhaledMigrationRequestIdentity
} from './whaled-migration-staged-file'

type WhaledMigrationBlobInstallRuntime = Pick<
  StoreRuntimeState,
  | 'state'
  | 'whaledMigrationBlobRoot'
  | 'whaledTerminalRestoreHints'
  | 'paneShellPath'
  | 'deferredShellHistoryWorktreeIds'
  | 'writeGeneration'
  | 'lastDurableWriteGeneration'
  | 'whaledMigrationCommitWriteGenerations'
>

type ClockOptions = { now?: () => Date }
type InstallOptions = ClockOptions & {
  /** Defer history installation while shells run in its worktree. */
  worktreeHasLiveShells?: (worktreeId: string) => boolean
}

const whaledMigrationBlobInstallContext = Symbol('WhaledMigrationBlobInstallPersistence')
type WhaledMigrationBlobInstallContext = {
  runtime: WhaledMigrationBlobInstallRuntime
  /** One terminal-history install at a time, so two never race on a blob; it never rejects. */
  terminalHistoryInstalls: Promise<void>
  /** Migrations queued but not started: a repeated trigger (state polls) adds no second install. */
  queuedTerminalHistory: Set<string>
}

export class WhaledMigrationBlobInstallPersistence {
  readonly [whaledMigrationBlobInstallContext]: WhaledMigrationBlobInstallContext

  constructor(runtime: WhaledMigrationBlobInstallRuntime) {
    this[whaledMigrationBlobInstallContext] = {
      runtime,
      terminalHistoryInstalls: Promise.resolve(),
      queuedTerminalHistory: new Set()
    }
  }

  /** Settles once every terminal-history install queued so far has finished or failed. */
  whenWhaledMigrationTerminalHistoryInstalled(): Promise<void> {
    return this[whaledMigrationBlobInstallContext].terminalHistoryInstalls
  }

  /** Wait for durable commit or a restart could lose both the catalog and its consumed blobs. */
  installWhaledMigrationReceivedBlobs(
    manifest: WhaledMigrationManifest,
    options: InstallOptions = {}
  ): void {
    const receipt = findWhaledMigrationImportReceipt(
      this[whaledMigrationBlobInstallContext].runtime.state,
      manifest
    )
    if (receipt?.manifestSha256 !== manifest.manifestSha256) {
      return
    }
    installCommitted(this[whaledMigrationBlobInstallContext], manifest, options)
  }

  /** Recover interrupted installs; disk-loaded receipts already prove durability. */
  installPendingWhaledMigrationReceivedBlobs(options: InstallOptions = {}): void {
    const context = this[whaledMigrationBlobInstallContext]
    const { runtime } = context
    for (const receipt of [
      ...(runtime.state.whaledMigrationImportReceipts ?? []),
      ...(runtime.state.whaledMigrationEvictedReceipts ?? [])
    ]) {
      try {
        installCommitted(context, receipt, options)
      } catch (error) {
        console.error(
          `[whaled-migration] installing received blobs for ${receipt.migrationId} failed:`,
          error
        )
      }
    }
  }

  /** Only the runtime installs pending shell history. */
  hasPendingWhaledMigrationShellHistory(): boolean {
    const { runtime } = this[whaledMigrationBlobInstallContext]
    return [
      ...(runtime.state.whaledMigrationImportReceipts ?? []),
      ...(runtime.state.whaledMigrationEvictedReceipts ?? [])
    ].some((receipt) =>
      listWhaledMigrationReceivedBlobNames(
        runtime.whaledMigrationBlobRoot,
        receipt,
        'shell-history'
      ).some((key) => WHALED_MIGRATION_BLOB_KIND_CONTRACTS['shell-history'].key.test(key))
    )
  }

  installDeferredWhaledMigrationShellHistory(
    worktreeId: string,
    options: InstallOptions = {}
  ): void {
    const { runtime } = this[whaledMigrationBlobInstallContext]
    if (runtime.deferredShellHistoryWorktreeIds.has(worktreeId)) {
      this.installPendingWhaledMigrationReceivedBlobs(options)
    }
  }

  /** Read without consuming. */
  peekWhaledMigrationTerminalRestoreHint(
    paneKey: string,
    worktreeId: string,
    options: ClockOptions = {}
  ): string | null {
    return this[whaledMigrationBlobInstallContext].runtime.whaledTerminalRestoreHints.peek(
      paneKey,
      worktreeId,
      clock(options)
    )
  }

  /** Consume after spawn, even if it used a different cwd. */
  consumeWhaledMigrationTerminalRestoreHint(paneKey: string, options: ClockOptions = {}): void {
    this[whaledMigrationBlobInstallContext].runtime.whaledTerminalRestoreHints.consume(
      paneKey,
      clock(options)
    )
  }
}

function installCommitted(
  context: WhaledMigrationBlobInstallContext,
  migration: WhaledMigrationRequestIdentity,
  options: InstallOptions
): void {
  if (!isWhaledMigrationCommitDurable(context.runtime, migration)) {
    return
  }
  const install = blobInstall(context.runtime, migration, options)
  queueTerminalHistoryInstall(context, install)
  installWhaledMigrationReceivedBlobs(install)
}

function queueTerminalHistoryInstall(
  context: WhaledMigrationBlobInstallContext,
  install: WhaledMigrationBlobInstall
): void {
  const key = whaledMigrationStagingKey(install.migration)
  if (context.queuedTerminalHistory.has(key)) {
    return
  }
  context.queuedTerminalHistory.add(key)
  context.terminalHistoryInstalls = context.terminalHistoryInstalls.then(async () => {
    context.queuedTerminalHistory.delete(key)
    try {
      await installWhaledMigrationReceivedTerminalHistory(install)
    } catch (error) {
      console.error(
        `[whaled-migration] installing terminal history for ${install.migration.migrationId} failed:`,
        error
      )
    }
  })
}

function blobInstall(
  runtime: WhaledMigrationBlobInstallRuntime,
  migration: WhaledMigrationRequestIdentity,
  options: InstallOptions
): WhaledMigrationBlobInstall {
  return {
    migration,
    root: runtime.whaledMigrationBlobRoot,
    terminalRestoreHints: runtime.whaledTerminalRestoreHints,
    shellHistoryRoot: getHistoryRoot(),
    terminalHistoryRoot: getDaemonHistoryDir(),
    paneShellPath: () => runtime.paneShellPath(runtime.state.settings?.terminalDefaultShell),
    worktreeHasLiveShells: options.worktreeHasLiveShells,
    deferredShellHistoryWorktreeIds: runtime.deferredShellHistoryWorktreeIds,
    paneWorktreeId: (paneKey) => findPaneWorktreeId(runtime.state, paneKey),
    workspacePath: (worktreeId) => findWorkspacePath(runtime.state, worktreeId),
    now: clock(options)
  }
}

function clock(options: ClockOptions): number {
  return (options.now ?? (() => new Date()))().getTime()
}

// Same root a new terminal in this workspace opens at.
function findWorkspacePath(state: PersistedState, worktreeId: string): string | null {
  return resolveTerminalWorkspacePath(
    worktreeId,
    (id) => state.folderWorkspaces.find((folder) => folder.id === id)?.folderPath
  )
}

// The commit merged the moved session in with its worktree ids unchanged.
function findPaneWorktreeId(state: PersistedState, paneKey: string): string | null {
  const tabId = parsePaneKey(paneKey)?.tabId
  if (!tabId) {
    return null
  }
  const sessions = [state.workspaceSession, ...Object.values(state.workspaceSessionsByHostId ?? {})]
  for (const session of sessions) {
    for (const [worktreeId, tabs] of Object.entries(session?.tabsByWorktree ?? {})) {
      if (tabs.some((tab) => tab.id === tabId)) {
        return worktreeId
      }
    }
  }
  return null
}
