import {
  WHALED_NODE_RUNTIME_DIR_PREFIX,
  WHALED_NODE_RUNTIME_POSIX_EXECUTABLE,
  WHALED_RUNTIMES_DIRNAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { RELAY_REMOTE_DIR } from './remote-install-root'
import { WHALED_MACHINE_HOMES_DIRNAME } from '../host-state/whaled-machine-home'

/** POSIX shell glob words for whaled's pinned Node runtimes; machine homes may hold other architectures, so callers must self-test each match. */
export function whaledPosixNodeRuntimeGlobs(): [string, string] {
  const store = `${RELAY_REMOTE_DIR}/${WHALED_RUNTIMES_DIRNAME}/${WHALED_NODE_RUNTIME_DIR_PREFIX}`
  const executable = `/${WHALED_NODE_RUNTIME_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${WHALED_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(store)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(store)}*${quotePosixShell(executable)}`
  ]
}

/** POSIX shell glob words for installed standalone Bun `whaled` slots (used by stdio bridge when no Node store is present). */
export function whaledPosixStandaloneBinaryGlobs(): [string, string] {
  const base = `${RELAY_REMOTE_DIR}/`
  const executable = `/${WHALED_STANDALONE_POSIX_EXECUTABLE}`
  const machineStores = `${RELAY_REMOTE_DIR}/${WHALED_MACHINE_HOMES_DIRNAME}/`
  return [
    `"$HOME"/${quotePosixShell(base)}*${quotePosixShell(executable)}`,
    `"$HOME"/${quotePosixShell(machineStores)}*/${quotePosixShell(base)}*${quotePosixShell(executable)}`
  ]
}
