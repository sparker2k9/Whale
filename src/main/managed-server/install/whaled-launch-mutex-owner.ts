import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/**
 * `whaled_owner_gone`: 0 when the launch-mutex owner file being judged (`$whaled_of`, PID
 * `$whaled_lp`, lines `$whaled_oh` boot, `$whaled_os` start, `$whaled_omid` machine, `$whaled_oflk`
 * flock) provably has no live owner, so the guard may remove it.
 * - An owner of this instance (exact boot line) is judged by its PID and start time alone.
 * - An owner naming this boot and PID-namespace id under another PID 1 start (a restarted instance
 *   that got the ended namespace's id back) is judged by its PID first. If that proves nothing (the
 *   PID now names a process we can't signal, or no start time), the cross-instance rules still
 *   apply: a held flock, an ended namespace, an owner file older than this boot.
 * - Any other owner gets only the cross-instance rules.
 */
export function posixLaunchMutexOwnerGoneFunction(
  host: RemoteHostPlatform,
  fileMtimeExpr: (varName: string) => string
): string {
  const endedNamespace =
    host.os === 'darwin'
      ? []
      : ['whaled_owner_ns_ended "$whaled_of" "$whaled_oh" "$whaled_omid" && return 0;']
  return [
    'whaled_owner_gone() {',
    'whaled_omm=0; { { [ -n "$whaled_lid" ] && [ "$whaled_omid" = "$whaled_lid" ]; } || { [ -z "$whaled_lmid" ] && whaled_path_is_local "$whaled_of"; }; } && whaled_omm=1;',
    'whaled_oexact=0; { { [ -n "$whaled_lboot" ] && [ "$whaled_oh" = "$whaled_lboot" ] && [ "$whaled_omm" = 1 ]; } || { [ -z "$whaled_lboot" ] && [ -z "$whaled_oh" ] && whaled_path_is_local "$whaled_of"; }; } && whaled_oexact=1;',
    'if [ "$whaled_oexact" = 1 ] || { [ "$whaled_omm" = 1 ] && whaled_owner_here "$whaled_oh"; }; then',
    'whaled_pid_state "$whaled_lp"; whaled_lps=$?; [ "$whaled_lps" -eq 1 ] && return 0;',
    'if [ "$whaled_lps" -eq 0 ] && [ -n "$whaled_os" ]; then whaled_cs=$(whaled_pstart "$whaled_lp" 2>/dev/null); [ -n "$whaled_cs" ] && [ "$whaled_cs" != "$whaled_os" ] && return 0; fi;',
    '[ "$whaled_oexact" = 1 ] && return 1; fi;',
    // Kernel flock spans Linux PID namespaces: holding FD 9 proves a same-kernel local flock owner exited.
    '[ "$whaled_flk" = flock ] && [ "$whaled_oflk" = flock ] && [ -n "$whaled_lboot" ] && [ "${whaled_oh%:*}" = "${whaled_lboot%:*}" ] && whaled_path_is_local "$whaled_of" && return 0;',
    // Without flock on both sides, a same-kernel owner from an ended WSL PID namespace is still provably gone; otherwise require reboot.
    ...endedNamespace,
    `whaled_om=$(${fileMtimeExpr('whaled_of')});`,
    'case "$whaled_om:$whaled_bt" in [0-9]*:[0-9]*) [ "$whaled_om" -lt "$whaled_bt" ] && whaled_path_is_local "$whaled_of" && return 0 ;; esac; return 1; };'
  ].join(' ')
}
