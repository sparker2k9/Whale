// Stage pinned Node and a content-addressed host script so Windows operations share verified bytes without replacing running clients' code.
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteWhaledNodeRuntime } from '../install/whaled-remote-node-runtime'
import {
  installWhaledWindowsHostScript,
  whaledRemoteBaseDir
} from '../install/whaled-remote-windows-node'
import { materializeNodeRuntimeArchive } from '../../node-runtime/pinned-runtime-materializer'
import type { WhaledHostTransport } from '../install/whaled-host-transport'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

export async function prepareWindowsWhaledHost(options: {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  serverTarget: NodeRuntimeTarget
  signal?: AbortSignal
}): Promise<void> {
  const baseDir = whaledRemoteBaseDir(options.host, options.remoteHome)
  await ensureRemoteWhaledNodeRuntime({
    conn: options.conn,
    host: options.host,
    // The runtime store is a sibling of slots; only this synthetic slot's parent is used.
    slotDir: joinRemotePath(options.host, baseDir, 'whaled-host'),
    target: options.serverTarget,
    archivePath: () =>
      materializeNodeRuntimeArchive(
        options.serverTarget,
        join(getAppEnvironment().getPath('userData'), 'whaled-artifacts'),
        { signal: options.signal }
      ),
    signal: options.signal
  })
  await installWhaledWindowsHostScript(options, baseDir)
}
