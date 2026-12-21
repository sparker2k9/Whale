// Host-advertised: whaleAccount.* lets a client sign this host's Whale account in and out.
export const WHALE_ACCOUNT_SERVER_SIGN_IN_RUNTIME_CAPABILITY =
  'whale-account.server-sign-in.v1' as const

// Host-advertised: `whaleAccount.signIn.start` takes `approveInBrowser`, so nothing is pasted back.
export const WHALE_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY =
  'whale-account.server-sign-in.approve-in-browser.v1' as const
