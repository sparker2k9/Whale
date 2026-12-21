import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/** Seconds a lock with no endpoint metadata must have stood: a live whaled starting up publishes well within it. */
export const WHALED_UNPUBLISHED_LOCK_MIN_AGE_SECONDS = 30

/** The data-root probe's known answers; the guard maps anything else to OTHER before it reaches stdout. */
export const WHALED_PROBE_ANSWERS = 'CLEAN | REFUSED | MISSING_SOCK | BAD_META | BUSY | UNKNOWN'

/**
 * Case arms that set `whaled_local_reboot=1` when the data-root probe proves a slot whose PID marker
 * names another boot or PID namespace has no live owner. Any other answer keeps the guard closed.
 * MISSING_SOCK and BAD_META are what an whaled killed mid-start or mid-stop leaves (whaled.lock with
 * no or stale endpoint metadata). Like REFUSED they need that lock's holder proven dead, and the
 * lock must name its PID namespace so the holder is never looked up in ours by PID alone.
 */
export function posixRelaunchProbeVerdictCases(
  host: RemoteHostPlatform,
  fileMtimeExpr: (varName: string) => string
): string {
  const lockHolderDead = 'whaled_path_is_local "$whaled_inst_lock" && whaled_inst_lock_dead'
  const oldLock =
    `whaled_bm_mt=$(${fileMtimeExpr('whaled_inst_lock')}) && case "$whaled_bm_mt" in [0-9]*) ` +
    `[ "$(($(date +%s) - whaled_bm_mt))" -gt ${WHALED_UNPUBLISHED_LOCK_MIN_AGE_SECONDS} ] ;; *) false ;; esac`
  // REFUSED also passes with no whaled.lock; the others need a named, dead holder (and BAD_META an old lock).
  const linuxOnly =
    host.os === 'darwin'
      ? ''
      : 'REFUSED | MISSING_SOCK | BAD_META) [ "$whaled_is_local_fs" = 1 ] && [ "$whaled_data_root_owned" = 1 ] && ' +
        `if [ -e "$whaled_inst_lock" ]; then ${lockHolderDead} && { [ "$whaled_ns_probe" = REFUSED ] || { [ -n "$(whaled_jstr linuxPidNs "$whaled_inst_lock")" ] && ` +
        `{ [ "$whaled_ns_probe" = MISSING_SOCK ] || { ${oldLock}; }; }; }; }; else [ "$whaled_ns_probe" = REFUSED ]; fi && whaled_local_reboot=1 ;; `
  const clean =
    'CLEAN) [ "$whaled_data_root_owned" = 1 ] && { whaled_rfile_ready || { [ "$whaled_flk" = flock ] && [ "$whaled_is_local_fs" = 1 ] && [ -n "$whaled_lboot" ] && [ "${whaled_pb%:*}" = "${whaled_lboot%:*}" ] && { [ "$whaled_pb_st" = pre:flock ] || case "$whaled_pm_mt" in [0-9]*) [ "$(($(date +%s) - whaled_pm_mt))" -ge 300 ] ;; *) false ;; esac; }; }; } && whaled_local_reboot=1 ;;'
  return `${linuxOnly}${clean}`
}
