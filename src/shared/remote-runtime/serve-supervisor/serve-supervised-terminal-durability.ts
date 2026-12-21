/** Set by `whale serve` on its whaled child: '1' when a service manager supervises it, '' otherwise. */
export const WHALE_SERVE_SUPERVISED_ENV = 'WHALE_SERVE_SUPERVISED'

/** EX_TEMPFAIL: a supervised whaled had no terminal daemon, so its terminals would die on restart. */
export const WHALED_EXIT_TERMINALS_NOT_DURABLE = 75
