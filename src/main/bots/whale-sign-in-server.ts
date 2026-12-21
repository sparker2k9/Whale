import { hostname } from 'node:os'
import type { WhaleSignInServer } from '../../shared/bots/host-whale-sign-in'

/** This host's name for its signed-out copy when it is a headless Whale server (`whale serve`, whaled),
 *  as `whale auth login` names it; null on a computer with Whale's window. */
export function whaleSignInServer(runtime: { servesWithoutWindow(): boolean }): WhaleSignInServer {
  return runtime.servesWithoutWindow() ? hostname().slice(0, 256) : null
}
