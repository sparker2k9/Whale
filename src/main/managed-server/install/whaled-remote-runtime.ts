import {
  WHALED_BUILD_TARGET_FILENAME,
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME,
  WHALED_NODE_RUNTIME_DIR_PREFIX,
  WHALED_NODE_RUNTIME_MARKER_FILENAME,
  WHALED_NODE_RUNTIME_POSIX_EXECUTABLE,
  WHALED_RUNTIMES_DIRNAME,
  whaledBunRuntimeFilename
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { assertPosixWhaledHost } from './whaled-remote-host-support'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

// Assign the long slot path once to reduce command size on the wire.
function assignWhaledSlot(directory: string): string {
  return `whaled_slot=${quotePosixShell(directory.replace(/\/+$/, ''))}; `
}

// Rollback must still accept legacy single-entry slots; standalone binaries need no script entry.
export function selectWhaledSlotEntryCommand(host: RemoteHostPlatform, directory: string): string {
  assertPosixWhaledHost(host)
  const standalone = `"$whaled_slot"/${quotePosixShell(WHALED_STANDALONE_POSIX_EXECUTABLE)}`
  const server = `"$whaled_slot"/${quotePosixShell(WHALED_SERVER_ENTRY_FILENAME)}`
  const launcher = `"$whaled_slot"/${quotePosixShell(WHALED_LAUNCHER_FILENAME)}`
  return (
    `${assignWhaledSlot(directory)}` +
    `if [ -x ${standalone} ]; then whaled_entry=; ` +
    `elif [ -f ${server} ]; then whaled_entry=${server}; else whaled_entry=${launcher}; fi`
  )
}

/** Set $whaled_runtime or exit 78; callers decide what an absent marker means. */
export function whaledNodeSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  dirVar?: string
): string {
  assertPosixWhaledHost(host)
  const slotVar = dirVar ?? 'whaled_slot'
  const nodeMarker = `"$${slotVar}"/${quotePosixShell(WHALED_NODE_RUNTIME_MARKER_FILENAME)}`
  const nodeRuntimePrefix = `"\${${slotVar}%/*}"/${quotePosixShell(
    `${WHALED_RUNTIMES_DIRNAME}/${WHALED_NODE_RUNTIME_DIR_PREFIX}`
  )}`
  const nodeExecutable = quotePosixShell(`/${WHALED_NODE_RUNTIME_POSIX_EXECUTABLE}`)
  return (
    `${dirVar ? '' : assignWhaledSlot(directory)}whaled_node_sha=$(cat ${nodeMarker}) || exit 78; ` +
    // The digest becomes a path segment; reject non-SHA256 values.
    // Leading ( keeps the case pattern parseable inside command substitution.
    'case "$whaled_node_sha" in ("" | *[!0-9a-f]*) exit 78;; esac; ' +
    '[ "${#whaled_node_sha}" -eq 64 ] || exit 78; ' +
    `whaled_runtime=${nodeRuntimePrefix}"$whaled_node_sha"${nodeExecutable}; ` +
    '[ -x "$whaled_runtime" ] || exit 78; '
  )
}

/** Keeps address space small under RLIMIT_AS: undici's WASM memory otherwise reserves 4-9 GiB (#37538).
 * Caps any WASM memory in whaled at 64 MiB. Pinned Node only: older host Node rejects the flag. */
const WHALED_PINNED_NODE_FLAGS = '--disable-wasm-trap-handler --wasm-max-mem-pages=1024'

/** Also sets $whaled_runtime_flags. Legacy host Node fallback must never hide an incomplete Node or Bun slot. */
export function selectWhaledSlotRuntimeCommand(
  host: RemoteHostPlatform,
  directory: string,
  legacyNodePath: string,
  options: { dirVar?: string } = {}
): string {
  assertPosixWhaledHost(host)
  const inDir = (name: string): string =>
    options.dirVar
      ? `"$${options.dirVar}"/${quotePosixShell(name)}`
      : quotePosixShell(joinRemotePath(host, directory, name))
  const standalone = inDir(WHALED_STANDALONE_POSIX_EXECUTABLE)
  const nodeMarker = inDir(WHALED_NODE_RUNTIME_MARKER_FILENAME)
  const runtime = inDir(whaledBunRuntimeFilename(host.os))
  const target = inDir(WHALED_BUILD_TARGET_FILENAME)
  return (
    // One compound command: launch chains it with && after cd.
    `if [ -x ${standalone} ]; then whaled_runtime=${standalone}; whaled_runtime_flags=; ` +
    `elif [ -e ${nodeMarker} ]; then ${whaledNodeSlotRuntimeCommand(host, directory, options.dirVar)}` +
    `whaled_runtime_flags=${quotePosixShell(WHALED_PINNED_NODE_FLAGS)}; ` +
    `elif [ -e ${target} ] || [ -e ${runtime} ]; then ` +
    `[ -x ${runtime} ] || exit 78; whaled_runtime=${runtime}; whaled_runtime_flags=; ` +
    `else whaled_runtime=${quotePosixShell(legacyNodePath)}; whaled_runtime_flags=; fi`
  )
}
