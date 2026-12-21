/** The host's own Whale account sign-in, which a phone runs on the host it names; spread into the
 *  execution-host routes. Signing in/out needs the same power as running commands on the host. */
export const MOBILE_WHALE_ACCOUNT_RPC_METHODS = [
  'whaleAccount.selectOrg',
  'whaleAccount.signIn.cancel',
  'whaleAccount.signIn.complete',
  'whaleAccount.signIn.start',
  'whaleAccount.signIn.wait',
  'whaleAccount.signOut',
  'whaleAccount.status',
  'whaleAccount.subscribe',
  'whaleAccount.unsubscribe'
] as const
