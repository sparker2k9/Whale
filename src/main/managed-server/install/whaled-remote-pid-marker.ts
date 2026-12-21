import { WHALED_BUN_RUNTIME_FILENAME } from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { PRIMARY_RUNTIME_METADATA_FILE } from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { E2EE_KEYPAIR_FILENAME } from '../../../shared/remote-runtime/host-store/runtime-e2ee-keypair-file'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { WHALED_LOCK_FILE_NAME } from '../../whaled/instance-lock/whaled-instance-lock'
import { HOST_INSTALLATION_FILENAME } from '../../runtime/hosts/platform-probe/host-descriptor'
import { DEVICE_REGISTRY_FILENAME } from '../../runtime/rpc/server/pairing/mobile-pairing-files'
import {
  WHALED_LAUNCH_MACHINE_COMMAND,
  WHALED_PID_FILENAME,
  WHALED_PID_MACHINE_FILENAME,
  WHALED_READINESS_MAX_BYTES,
  POSIX_NO_SUCH_PROCESS_CASE,
  posixProcessAliveShellFunction,
  posixProcessArgsShellFunction
} from './whaled-remote-host-support'
import { posixCurrentBootIdentityAssignment } from './remote-install-lock-boot-identity'
import { posixEndedPidNamespaceShellFunction } from './whaled-ended-pid-namespace-shell'
import { posixLaunchMutexOwnerGoneFunction } from './whaled-launch-mutex-owner'
import {
  WHALED_PROBE_ANSWERS,
  posixRelaunchProbeVerdictCases
} from './whaled-relaunch-probe-verdict'

// A slot's PID marker can be empty or garbled after a crash; these shell pieces write it safely and judge it fail-closed (#51014).

/** Shell that records `value` at `path` via temp file and rename, so an interrupted write leaves no empty marker. */
export function writeWhaledPidAtomicallyCommand(value: string, path: string): string {
  return `{ echo ${value} > "${path}.tmp.$$" && mv -f "${path}.tmp.$$" "${path}" || { rm -f "${path}.tmp.$$"; false; }; }`
}

/** Defines `whaled_slot_busy L S [B]` (0 another process's argv names an entry, 1 none, 2 unprovable) and `whaled_unnamed`. */
export function posixSlotProcessScanShellFunction(): string {
  // The glob expands before this shell forks a reader, so only $$ and $PPID can be the probe.
  // A listed process whose argv cannot be read may run the slot, so it is unprovable, not absent.
  const viaProc =
    'for whaled_sp in /proc/[0-9]*; do whaled_sp=${whaled_sp#/proc/}; ' +
    '{ [ "$whaled_sp" = "$$" ] || [ "$whaled_sp" = "$PPID" ]; } && continue; ' +
    'whaled_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$whaled_sp/cmdline") || ' +
    '{ [ -e "/proc/$whaled_sp" ] && return 2; continue; }; ' +
    'case "$whaled_sa" in *"$1"* | *"$2"*) return 0;; esac; ' +
    // Standalone Bun slots also run BUN_BE_BUN children (detached PTY daemon, CLI); match the server flag.
    'if [ -n "$3" ]; then case "$whaled_sa" in *"$3 --json"*) return 0;; esac; fi; done; return 1;'
  // A subshell that has not exec'd ps yet carries this shell's argv, so skip this shell's children.
  // The match is printed, not exited on, so no shell's last-pipeline-stage semantics matter.
  const viaPs =
    'whaled_sl=$(ps -A -ww -o pid= -o ppid= -o args= 2>/dev/null) && [ -n "$whaled_sl" ] || return 2; ' +
    'whaled_sm=$(printf "%s\\n" "$whaled_sl" | while read -r whaled_sp whaled_spp whaled_sa; do ' +
    '{ [ "$whaled_sp" = "$$" ] || [ "$whaled_sp" = "$PPID" ] || [ "$whaled_spp" = "$$" ]; } && continue; ' +
    // The leading "(" keeps older bash parsers from closing $( at the pattern's ")".
    'case "$whaled_sa" in (*"$1"* | *"$2"*) echo busy; break;; esac; ' +
    'if [ -n "$3" ]; then case "$whaled_sa" in (*"$3 --json"*) echo busy; break;; esac; fi; done); ' +
    '[ -n "$whaled_sm" ] && return 0; return 1;'
  return (
    `whaled_slot_busy() { if [ -r /proc/self/cmdline ]; then ${viaProc} fi; ${viaPs} }; ` +
    // A marker naming no PID is stale only when no process runs this slot.
    'whaled_unnamed() { whaled_slot_busy "$whaled_launcher" "$whaled_server" "$whaled_standalone"; ' +
    'case $? in 1) echo DEAD;; *) echo UNKNOWN;; esac; };'
  )
}

/** Marker line printed before the incumbent PID when a launch reuses an already-running slot process (#59592). */
export const WHALED_LAUNCH_REUSED_MARKER = 'WHALED_LAUNCH_REUSED'
/** Marker line printed before exiting nonzero when the launch guard aborts before spawning any process (#59592). */
export const WHALED_LAUNCH_BLOCKED_MARKER = 'WHALED_LAUNCH_BLOCKED'
/** Key of the line after that marker naming the refusing check, a short code that `describeWhaledLaunchBlocked` spells out. */
export const WHALED_LAUNCH_BLOCKED_REASON_KEY = 'WHALED_LAUNCH_BLOCKED_REASON'
/** Marker line printed immediately after this launch attempt spawns a candidate process (#59592). */
export const WHALED_LAUNCH_SPAWNED_MARKER = 'WHALED_LAUNCH_SPAWNED'

/** Defines `whaled_matches_args ARGS` verifying strict server argv boundaries (never shells or probes mentioning the path). */
export function posixSlotServerArgsMatchShellFunction(): string {
  return (
    'whaled_matches_args() { whaled_s=$1; ' +
    'while :; do case "$whaled_s" in " "* | "\t"*) whaled_s=${whaled_s#?} ;; *) break ;; esac; done; ' +
    '[ -n "$whaled_s" ] || return 1; ' +
    'for whaled_f in --json --bind --port; do ' +
    'case "$whaled_s" in "$whaled_standalone $whaled_f" | "$whaled_standalone $whaled_f "*) return 0 ;; esac; done; ' +
    'whaled_pre=; ' +
    'for whaled_e in "$whaled_launcher" "$whaled_server"; do for whaled_f in --json --bind --port; do ' +
    'case "$whaled_s" in *" $whaled_e $whaled_f" | *" $whaled_e $whaled_f "*) whaled_pre=${whaled_s%%" $whaled_e $whaled_f"*}; break 2 ;; esac; done; done; ' +
    '[ -n "$whaled_pre" ] || return 1; ' +
    // Strip trailing runtime --flags from the end so paths containing " -- " (e.g. "/home/dev -- work/.../node") stay intact.
    'whaled_rt=$whaled_pre; while :; do case "$whaled_rt" in ' +
    '*" --"*) whaled_tail=${whaled_rt##*" "}; case "$whaled_tail" in ' +
    '--*) case "$whaled_tail" in */* | *\'"\'* | *"\'"* | *";"* | *"*"* | *"?"* | *"["*) break ;; ' +
    '*) whaled_rt=${whaled_rt%" $whaled_tail"} ;; esac ;; *) break ;; esac ;; *) break ;; esac; done; ' +
    'case "$whaled_rt" in "") return 1 ;; /*) [ -x "$whaled_rt" ] || case "$whaled_rt" in *\'"\'* | *";"* | *"|"* | *"&"* | *" -"* | *" /"*) return 1 ;; esac ;; *" "* | *"\t"*) return 1 ;; esac; ' +
    'if { [ -n "${whaled_runtime:-}" ] && [ "$whaled_rt" = "$whaled_runtime" ]; } || { [ -n "${whaled_legacy_rt:-}" ] && [ "$whaled_rt" = "$whaled_legacy_rt" ]; }; then return 0; fi; ' +
    `case "\${whaled_rt##*/}" in node | node[0-9.]* | nodejs | bun | bun[0-9.]* | ${WHALED_BUN_RUNTIME_FILENAME} | electron) return 0;; *) return 1;; esac; };`
  )
}

/** Defines `whaled_slot_live_pid`: 0 found (`whaled_live_pid`), 1 confirmed none, 2 inconclusive, 3 a matching server we cannot signal: kill -0 failed with anything but ESRCH (EPERM in practice, another UID). */
export function posixSlotLivePidShellFunction(): string {
  // Under hidepid=1 or shared hosts only processes whose UID can own this slot (or unverifiable UID) make unreadable /proc cmdline inconclusive.
  const procOwnFn =
    'whaled_proc_own() { whaled_pid_state "$1"; [ $? -ne 1 ] || return 1; whaled_puid=$(stat -c %u "/proc/$1" 2>/dev/null); ' +
    '[ -z "$whaled_puid" ] || [ -z "$whaled_suid" ] || [ "$whaled_puid" = "$whaled_suid" ] || { [ -n "$whaled_puid_pid" ] && [ "$whaled_puid" = "$whaled_puid_pid" ]; }; }; '
  // Prefer one `ps` snapshot (O(1) spawns on busy hosts), falling back to raw /proc if `ps` truncates argv despite -ww, and checking raw /proc cmdline for Unicode paths (#65477).
  const viaPs =
    'whaled_sl=$(ps -A -ww -o pid= -o ppid= -o args= 2>/dev/null) || whaled_sl=; ' +
    'if [ -n "$whaled_sl" ] && [ -r "/proc/$$/cmdline" ]; then whaled_scl=$(tr "\\000" " " 2>/dev/null < "/proc/$$/cmdline"); whaled_sps=$(ps -ww -o args= -p "$$" 2>/dev/null); [ "${#whaled_sps}" -lt "$(( ${#whaled_scl} - 4 ))" ] && whaled_sl=; fi; ' +
    'if [ -n "$whaled_sl" ]; then ' +
    'whaled_ps_res=$(printf "%s\\n" "$whaled_sl" | { whaled_ps_hit=0; while read -r whaled_sp whaled_spp whaled_sa; do ' +
    '{ [ "$whaled_sp" = "$$" ] || [ "$whaled_sp" = "$PPID" ] || [ "$whaled_spp" = "$$" ]; } && continue; ' +
    'if whaled_matches_args "$whaled_sa"; then ' +
    'whaled_pid_state "$whaled_sp"; case $? in (0) printf "PID:%s\\n" "$whaled_sp"; whaled_ps_hit=1; break;; (2) printf "EPERM\\n"; whaled_ps_hit=1; break;; esac; fi; ' +
    'case "$whaled_sa" in (\\[?*) if [ -e "/proc/$whaled_sp" ] && [ ! -r "/proc/$whaled_sp/cmdline" ] && whaled_proc_own "$whaled_sp"; then printf "UNK\\n"; whaled_ps_hit=1; break; fi ;; (*"whaled.js"* | *"whaled-server.js"* | *"/whaled --"*) ' +
    'if [ -r "/proc/$whaled_sp/cmdline" ]; then ' +
    'if whaled_raw=$(tr "\\000" " " 2>/dev/null < "/proc/$whaled_sp/cmdline"); then ' +
    'if whaled_matches_args "$whaled_raw"; then whaled_pid_state "$whaled_sp"; case $? in (0) printf "PID:%s\\n" "$whaled_sp"; whaled_ps_hit=1; break;; (2) printf "EPERM\\n"; whaled_ps_hit=1; break;; esac; fi; ' +
    'elif [ -e "/proc/$whaled_sp" ] && whaled_proc_own "$whaled_sp"; then printf "UNK\\n"; whaled_ps_hit=1; break; fi; ' +
    'elif [ -e "/proc/$whaled_sp" ] && [ -r /proc/self/cmdline ] && whaled_proc_own "$whaled_sp"; then printf "UNK\\n"; whaled_ps_hit=1; break; fi;; esac; done; [ "$whaled_ps_hit" = 0 ] && printf "NONE\\n"; }); ' +
    'case "$whaled_ps_res" in PID:*) whaled_live_pid=${whaled_ps_res#PID:}; return 0;; NONE) return 1;; EPERM) return 3;; *) return 2;; esac; fi; '
  const viaProc =
    '[ -r /proc/self/cmdline ] || return 2; ' +
    'whaled_unreadable=0; ' +
    'for whaled_sp in /proc/[0-9]*; do whaled_sp=${whaled_sp#/proc/}; ' +
    '{ [ "$whaled_sp" = "$$" ] || [ "$whaled_sp" = "$PPID" ]; } && continue; ' +
    'whaled_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$whaled_sp/cmdline") || whaled_sa=$(tr "\\000" " " 2>/dev/null < "/proc/$whaled_sp/cmdline") || { whaled_proc_own "$whaled_sp" && whaled_unreadable=1; continue; }; ' +
    'if whaled_matches_args "$whaled_sa"; then whaled_pid_state "$whaled_sp"; case $? in 0) whaled_live_pid=$whaled_sp; return 0;; 2) return 3;; esac; fi; done; ' +
    '[ "$whaled_unreadable" = 1 ] && return 2; return 1;'
  return `${procOwnFn}whaled_slot_live_pid() { whaled_live_pid=; if [ -r /proc/self/cmdline ]; then whaled_suid=$(stat -c %u "$whaled_ldir" 2>/dev/null || id -u 2>/dev/null); whaled_puid_pid=$(stat -c %u "$whaled_pid" 2>/dev/null); fi; ${viaPs}${viaProc} };`
}

/** Assigns `whaled_lboot` (boot + PID-namespace identity) and `whaled_pns` (Linux PID-ns inode) consistently across mutex holders. */
export function posixLaunchBootIdentityAssignment(host: RemoteHostPlatform): string {
  const pidNs =
    host.os === 'darwin'
      ? 'whaled_pns=;'
      : 'whaled_pns=$(readlink /proc/self/ns/pid 2>/dev/null); whaled_pns=${whaled_pns#*:}; ' +
        'if [ -z "$whaled_lboot" ] && [ -n "$kernel_boot_id" ] && [ -n "$whaled_pns" ]; then whaled_lboot="linux:$kernel_boot_id:/$whaled_pns"; ' +
        'elif [ -n "$whaled_lboot" ] && [ -n "$whaled_pns" ]; then case "$whaled_lboot" in *:*:*) whaled_lboot="$whaled_lboot/$whaled_pns" ;; *:*) whaled_lboot="$whaled_lboot:$whaled_pns" ;; esac; fi;'
  return `${posixCurrentBootIdentityAssignment(host, 'whaled_lboot')} ${pidNs}`
}

/** Assigns validated persistent `whaled_lmid` matching `profileStateAccessMachineIdentity()` (rejecting all-zero placeholders). */
export function posixMachineIdAssignment(host: RemoteHostPlatform): string {
  return host.os === 'darwin'
    ? 'whaled_lmid=$(ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | sed -n \'s/.*"IOPlatformUUID" = "\\([^"]*\\)".*/\\1/p\' | head -n 1 | tr "A-Z" "a-z"); case "$whaled_lmid" in *[!0-9a-f-]* | 00000000-0000-0000-0000-000000000000) whaled_lmid= ;; ????????-????-????-????-????????????) ;; *) whaled_lmid= ;; esac;'
    : 'whaled_lmid=$(cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null || :); whaled_lmid=$(printf "%s" "$whaled_lmid" | tr "A-Z" "a-z"); case "$whaled_lmid" in *[!0-9a-f]* | 00000000000000000000000000000000) whaled_lmid= ;; ????????????????????????????????) ;; *) whaled_lmid= ;; esac;'
}

/** Per-slot mutex + live-incumbent guard so duplicate/concurrent launches never clobber live markers (#59592). */
export function posixSlotLaunchGuardCommands(args: {
  host: RemoteHostPlatform
  lockPath: string
  pidFile: string
  readinessFile: string
  slotBootTag: string
  crossNsProbe: string
  launcher: string
  server: string
  standalone: string
  legacyNodePath?: string
}): string[] {
  const machineIdAssignment = posixMachineIdAssignment(args.host)
  const dataRootOwnedCheck =
    // Prove userDataDir belongs to this host/launch before treating REFUSED or CLEAN probes as exit evidence.
    'whaled_data_root_owned=0; if [ "$whaled_is_local_fs" = 1 ] || [ "$whaled_same_machine" = 1 ]; then ' +
    'if [ -n "$whaled_pb" ]; then [ "$(cat "$whaled_data_boot" 2>/dev/null)" = "$whaled_pb" ] && whaled_data_root_owned=1; ' +
    'elif [ "$whaled_is_local_fs" = 1 ]; then whaled_pm_bid=$(head -n 1 "$whaled_pm_file" 2>/dev/null); whaled_cur_bid=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null); ' +
    '[ -n "$whaled_pm_bid" ] && [ "$whaled_pm_bid" = "$whaled_cur_bid" ] && whaled_legacy_data_owned && whaled_data_root_owned=1; fi; fi;'
  const bootTimeAssignment =
    args.host.os === 'darwin'
      ? 'whaled_bt=${whaled_lboot#darwin:};'
      : 'whaled_bt=$(while read -r whaled_k whaled_v _; do [ "$whaled_k" = "btime" ] && { printf "%s" "$whaled_v"; break; }; done < /proc/stat 2>/dev/null);'
  const localPathCheckFn =
    args.host.os === 'darwin'
      ? 'whaled_path_is_local() { [ "$(df -l "$1" 2>/dev/null | wc -l)" -ge 2 ]; };'
      : 'whaled_path_is_local() { ' +
        'whaled_mp=$(stat -c %m "$1" 2>/dev/null); ' +
        'case "$whaled_mp" in /*) ;; *) whaled_mp=$(df -P "$1" 2>/dev/null | { read -r _; read -r _ _ _ _ _ whaled_m && printf "%s" "$whaled_m"; }) ;; esac; ' +
        'case "$whaled_mp" in *" "* | *"\\\\"*) whaled_mp_esc=$(printf "%s" "$whaled_mp" | sed \'s/\\\\/\\\\134/g; s/ /\\\\040/g\') ;; *) whaled_mp_esc=$whaled_mp ;; esac; ' +
        'whaled_fstype=; whaled_fsrc=; ' +
        'if [ -n "$whaled_mp_esc" ] && [ -r /proc/self/mountinfo ]; then ' +
        'while read -r _ _ _ _ whaled_m5 whaled_mrest; do ' +
        'if [ "$whaled_m5" = "$whaled_mp_esc" ]; then whaled_mafter=${whaled_mrest#*" - "}; ' +
        'if [ "$whaled_mafter" != "$whaled_mrest" ]; then whaled_fstype=${whaled_mafter%% *}; whaled_fsrc=${whaled_mafter#* }; whaled_fsrc=${whaled_fsrc%% *}; fi; fi; ' +
        'done < /proc/self/mountinfo; fi; ' +
        'case "$whaled_fsrc" in //*) whaled_fstype= ;; /dev/*) ;; *:*) whaled_fstype= ;; esac; ' +
        'case "$whaled_fstype" in ' +
        'ext2 | ext3 | ext4 | xfs | btrfs | zfs | f2fs | jfs | reiserfs | bcachefs | tmpfs | ramfs | overlay | overlayfs | ecryptfs | vfat | exfat | ntfs | ntfs3 | apfs | hfsplus | ufs | nilfs2 | erofs | squashfs) return 0 ;; ' +
        'fuseblk) case "$whaled_fsrc" in /dev/*) return 0 ;; esac ;; esac; return 1; };'
  const devFlag = args.host.os === 'darwin' ? '-f %d' : '-c %d'
  const fileMtimeExpr = (varName: string): string =>
    args.host.os === 'darwin'
      ? `stat -f %m "$${varName}" 2>/dev/null`
      : `stat -c %Y "$${varName}" 2>/dev/null`
  const flockAcquire =
    args.host.os === 'darwin'
      ? ''
      : 'if whaled_path_is_local "$whaled_sd" && command -v flock >/dev/null 2>&1 && { command exec 9>>"$whaled_llock.flk"; } 2>/dev/null; then while :; do whaled_fe=$(LC_ALL=C flock -x -n 9 2>&1); whaled_fr=$?; if [ "$whaled_fr" -eq 0 ]; then whaled_flk=flock; break; elif [ "$whaled_fr" -eq 1 ] && [ -z "$whaled_fe" ]; then [ "$(date +%s)" -ge "$whaled_lend" ] && whaled_guard_abort M1; whaled_wstep; else exec 9>&-; break; fi; done; fi; '
  const localRebootCheck =
    `whaled_pm_mt=$(${fileMtimeExpr('whaled_need_reboot_check')}); ` +
    'whaled_is_local_fs=0; whaled_path_is_local "$whaled_need_reboot_check" && whaled_is_local_fs=1; ' +
    'whaled_same_machine=0; [ -n "$whaled_lmid" ] && [ "$whaled_pb_mid" = "$whaled_lmid" ] && whaled_same_machine=1; ' +
    'if [ "$whaled_is_local_fs" = 1 ]; then ' +
    'case "$whaled_pm_mt:$whaled_bt" in [0-9]*:[0-9]*) [ "$whaled_pm_mt" -lt "$whaled_bt" ] && whaled_local_reboot=1 ;; esac; fi; ' +
    'if [ "$whaled_local_reboot" = 0 ]; then ' +
    `${dataRootOwnedCheck} whaled_ns_probe=$(whaled_ns_probe_fn); ` +
    `case "$whaled_ns_probe" in ${posixRelaunchProbeVerdictCases(args.host, fileMtimeExpr)} esac; fi;`
  const inData = (name: string): string => `"$whaled_ud/${name}"`
  return [
    `whaled_llock=${args.lockPath}; whaled_rfile=${args.readinessFile}; whaled_data_boot=${inData(`.whaled-launch-boot-${args.slotBootTag}`)}; whaled_devices_file=${inData(DEVICE_REGISTRY_FILENAME)};`,
    `whaled_host_inst_file=${inData(HOST_INSTALLATION_FILENAME)}; whaled_keypair_file=${inData(E2EE_KEYPAIR_FILENAME)}; whaled_meta_file=${inData(PRIMARY_RUNTIME_METADATA_FILE)}; whaled_inst_lock=${inData(WHALED_LOCK_FILE_NAME)};`,
    // Define once so WSL direct-exec commands stay well under MAX_COMMAND_LINE_CHARS.
    // The answer is the probe's last non-empty line (a runtime may warn on stdout first); only a known answer is echoed.
    `whaled_ns_probe_fn() { whaled_npo=$( { ${args.crossNsProbe}; } | LC_ALL=C tr -d '\\r' | LC_ALL=C sed -n '/[^[:space:]]/h; \${x;p;}'); case "$whaled_npo" in ${WHALED_PROBE_ANSWERS}) echo "$whaled_npo" ;; *) echo OTHER ;; esac; }; whaled_login_umask=$(umask); umask 077; ` +
      `whaled_rfile_ready() { [ -s "$whaled_rfile" ] || return 1; [ "$(head -c ${WHALED_READINESS_MAX_BYTES + 1} "$whaled_rfile" 2>/dev/null | wc -c)" -le ${WHALED_READINESS_MAX_BYTES} ] || return 2; head -c ${WHALED_READINESS_MAX_BYTES} "$whaled_rfile" 2>/dev/null | grep -q '"whale_server_ready"'; };`,
    'whaled_jstr() { sed -n \'s/.*"\'"$1"\'"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p\' ${2:+"$2"} 2>/dev/null | head -n 1; }; ' +
      'whaled_legacy_data_owned() { ' +
      'whaled_rfile_ready || return 1; ' +
      `whaled_rdev=$(head -c ${WHALED_READINESS_MAX_BYTES} "$whaled_rfile" 2>/dev/null | whaled_jstr deviceId); ` +
      '[ -n "$whaled_rdev" ] && grep -qF "\\"$whaled_rdev\\"" "$whaled_devices_file" 2>/dev/null && return 0; ' +
      `whaled_rcode=$(head -c ${WHALED_READINESS_MAX_BYTES} "$whaled_rfile" 2>/dev/null | sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"whale:\\/\\/pair?code=\\([^"&]*\\)".*/\\1/p' | head -n 1); ` +
      'if [ -n "$whaled_rcode" ]; then ' +
      'case $(( ${#whaled_rcode} % 4 )) in 2) whaled_rcode="$whaled_rcode==" ;; 3) whaled_rcode="$whaled_rcode=" ;; esac; ' +
      'whaled_rdec=$(printf "%s" "$whaled_rcode" | tr "_-" "/+" | { base64 -d 2>/dev/null || base64 -D 2>/dev/null; }); ' +
      'whaled_inst=$(whaled_jstr installationId "$whaled_host_inst_file"); [ -n "$whaled_inst" ] && case "$whaled_rdec" in *"\\"$whaled_inst\\""*) return 0 ;; esac; ' +
      'whaled_pk=$(whaled_jstr publicKeyB64 "$whaled_keypair_file"); [ -n "$whaled_pk" ] && case "$whaled_rdec" in *"\\"$whaled_pk\\""*) return 0 ;; esac; fi; ' +
      '{ [ -n "$whaled_rdev" ] || [ -n "$whaled_rcode" ]; } && return 1; ' +
      `if [ -e "$whaled_meta_file" ]; then whaled_rrt=$(head -c ${WHALED_READINESS_MAX_BYTES} "$whaled_rfile" 2>/dev/null | whaled_jstr runtimeId); [ -n "$whaled_rrt" ] && grep -qF "\\"$whaled_rrt\\"" "$whaled_meta_file" 2>/dev/null; return $?; fi; ` +
      // Cleanly stopped legacy slot with pairing.available:false: boundEndpoint was already probed non-Whale/refused; require same local mount as slot.
      `${args.host.os === 'darwin' ? '' : '[ -n "$whaled_pm" ] && '}{ [ -z "$whaled_need_reboot_check" ] || [ "$whaled_need_reboot_check" = "$whaled_pm_file" ]; } && head -c ${WHALED_READINESS_MAX_BYTES} "$whaled_rfile" 2>/dev/null | grep -q '"boundEndpoint"[[:space:]]*:[[:space:]]*"ws://' && whaled_path_is_local "$whaled_sd" && whaled_path_is_local "$whaled_ud" && whaled_sdev=$(stat ${devFlag} "$whaled_sd" 2>/dev/null) && whaled_udev=$(stat ${devFlag} "$whaled_ud" 2>/dev/null) && [ -n "$whaled_sdev" ] && [ "$whaled_sdev" = "$whaled_udev" ]; };`,
    // Require kernel reboot or verified same-PID-namespace identity before treating whaled.lock as dead on Linux.
    ...posixEndedPidNamespaceShellFunction(args.host),
    `whaled_inst_lock_dead() { ` +
      'whaled_lk_mid=$(whaled_jstr machineIdentity "$whaled_inst_lock"); ' +
      '{ [ -z "$whaled_lk_mid" ] || { [ -n "$whaled_lmid" ] && [ "$whaled_lk_mid" = "$whaled_lmid" ]; }; } || return 1; ' +
      `whaled_lkm=$(${fileMtimeExpr('whaled_inst_lock')}); ` +
      'case "$whaled_lkm:$whaled_bt" in [0-9]*:[0-9]*) [ "$whaled_lkm" -lt "$whaled_bt" ] && return 0 ;; esac; ' +
      `${
        args.host.os === 'darwin'
          ? 'whaled_lk_pid=$(sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' "$whaled_inst_lock" 2>/dev/null | head -n 1); case "$whaled_lk_pid" in "" | 0* | *[!0-9]* | ??????????*) return 1 ;; esac; whaled_pid_state "$whaled_lk_pid"; [ $? -eq 1 ]; };'
          : 'whaled_lk_bid=$(whaled_jstr bootId "$whaled_inst_lock"); whaled_cur_bid=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null); [ -n "$whaled_lk_bid" ] && [ -n "$whaled_cur_bid" ] && [ "$whaled_lk_bid" != "$whaled_cur_bid" ] && return 0; ' +
            'whaled_lk_pns=$(whaled_jstr linuxPidNs "$whaled_inst_lock"); if [ -n "$whaled_lk_pns" ]; then [ -n "$whaled_pns" ] || return 1; if [ "$whaled_lk_pns" != "$whaled_pns" ]; then [ -n "$whaled_lk_bid" ] && [ "$whaled_lk_bid" = "$whaled_cur_bid" ] && [ -n "$whaled_lk_mid" ] && [ -n "$whaled_lmid" ] && whaled_pns_ended "$whaled_lk_pns"; return $?; fi; else whaled_lk_host=$(whaled_jstr host "$whaled_inst_lock"); { [ -z "$whaled_lk_host" ] || [ "$whaled_lk_host" = "$whaled_lnode" ]; } || return 1; case "$whaled_lkm" in [0-9]*) [ "$(($(date +%s) - whaled_lkm))" -ge 300 ] || return 1 ;; *) return 1 ;; esac; fi; ' +
            'whaled_lk_pid=$(sed -n \'s/.*"pid"[[:space:]]*:[[:space:]]*\\([1-9][0-9]*\\).*/\\1/p\' "$whaled_inst_lock" 2>/dev/null | head -n 1); case "$whaled_lk_pid" in "" | 0* | *[!0-9]* | ??????????*) return 1 ;; esac; ' +
            'whaled_lk_st=$(whaled_jstr linuxStartTicks "$whaled_inst_lock"); case "$whaled_lk_st" in *[!0-9]*) whaled_lk_st= ;; esac; whaled_pid_state "$whaled_lk_pid"; whaled_lks=$?; [ "$whaled_lks" -eq 1 ] && return 0; [ "$whaled_lks" -eq 0 ] && [ -n "$whaled_lk_st" ] && { whaled_lk_cs=$(whaled_pstart "$whaled_lk_pid" 2>/dev/null); [ -n "$whaled_lk_cs" ] && [ "$whaled_lk_cs" != "$whaled_lk_st" ]; }; };'
      }`,
    posixProcessAliveShellFunction(),
    // 0 live same-UID, 1 proven absent/zombie, 2 EPERM/unverifiable (foreign UID).
    `whaled_pid_state() { whaled_pe=$(LC_ALL=C kill -0 "$1" 2>&1) || { case "$whaled_pe" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 1;; *) return 2;; esac; }; ` +
      'whaled_st=$(ps -o stat= -p "$1" 2>/dev/null) && [ -n "$whaled_st" ] || whaled_st=$(cat "/proc/$1/stat" 2>/dev/null) && whaled_st=${whaled_st##*") "}; ' +
      'case "$whaled_st" in Z*) return 1;; esac; return 0; };',
    posixProcessArgsShellFunction(),
    `whaled_launcher=${args.launcher}; whaled_server=${args.server}; whaled_standalone=${args.standalone};${args.legacyNodePath !== undefined ? ` whaled_legacy_rt=${quotePosixShell(args.legacyNodePath)};` : ''}`,
    posixSlotServerArgsMatchShellFunction(),
    'whaled_matches_slot() { { [ "$1" = "$$" ] || [ "$1" = "$PPID" ]; } && return 1; ' +
      'whaled_ma=$(whaled_args "$1") || return 1; whaled_matches_args "$whaled_ma"; };',
    posixSlotLivePidShellFunction(),
    // Single universal POSIX mutex (mkdir + host/boot/PID-scoped owner file + start-time identity + rmdir; no unmatched globs for zsh NOMATCH).
    'whaled_lock_claim() { whaled_oc=$(ls -1 "$1" 2>/dev/null | grep -c "^owner\\."); [ "${whaled_oc:-0}" -eq 1 ] && [ -e "$1/$whaled_ofile" ]; }; ' +
      'whaled_pstart() { if whaled_ps=$(cat "/proc/$1/stat" 2>/dev/null); then printf "%s\\n" "${whaled_ps##*") "}" | { read -r _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ whaled_p20 _ && printf "%s" "$whaled_p20"; }; else TZ=UTC LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null; fi; }; ' +
      `whaled_guard_abort() { printf "%s\\n%s=%s\\n" ${WHALED_LAUNCH_BLOCKED_MARKER} ${WHALED_LAUNCH_BLOCKED_REASON_KEY} "$1"; exit 1; }; ${posixLaunchMutexOwnerGoneFunction(args.host, fileMtimeExpr)} whaled_owner_here() { [ -n "$whaled_lboot" ] && { [ "$1" = "$whaled_lboot" ] || { [ -n "$whaled_pns" ] && [ "\${1%:*}" = "\${whaled_lboot%:*}" ] && [ "\${1#*/}" = "$whaled_pns" ]; }; }; }; whaled_fin_boot() { [ -n "$whaled_lboot" ] && [ "$whaled_flk" = flock ] || return 0; whaled_pbt="$whaled_pid-boot.tmp.$$"; printf "%s\\n%s\\n" "$whaled_lboot" "$whaled_lmid" > "$whaled_pbt" 2>/dev/null && command mv -f "$whaled_pbt" "$whaled_pid-boot" 2>/dev/null || { rm -f "$whaled_pbt" 2>/dev/null; return 1; }; }; ` +
      'whaled_wstep() { sleep 0.05 2>/dev/null || sleep 1; }; ' +
      `${posixLaunchBootIdentityAssignment(args.host)} ${bootTimeAssignment} ${machineIdAssignment} ${localPathCheckFn} ` +
      'whaled_lnode=$(uname -n 2>/dev/null || :); whaled_lid=${whaled_lmid:-$whaled_lnode}; whaled_self_start=$(whaled_pstart "$$" 2>/dev/null || :); ' +
      'whaled_otag=$(printf "%s" "${whaled_lid:-local}_${whaled_lboot:-noboot}" | tr -c "A-Za-z0-9_-" "_"); whaled_ofile="owner.${whaled_otag}.$$"; ' +
      'whaled_ldir="$whaled_llock.d"; whaled_ltmp="$whaled_llock.tmp.${whaled_otag}.$$"; whaled_ticket=; whaled_spid=; whaled_dbt=; whaled_pbt=; whaled_dbb=; whaled_lheld=0; whaled_flk=; ' +
      'trap \'rm -f "$whaled_ltmp" ${whaled_dbt:+"$whaled_dbt"} ${whaled_pbt:+"$whaled_pbt"} ${whaled_dbb:+"$whaled_dbb"} ${whaled_ticket:+"$whaled_ticket"} ${whaled_spid:+"$whaled_spid" "$whaled_spid.tmp"} 2>/dev/null; if [ "$whaled_lheld" = 1 ]; then rm -f "$whaled_ldir/$whaled_ofile" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; fi; exec 9>&- 2>/dev/null\' EXIT; ' +
      "trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM; " +
      `whaled_lend=$(($(date +%s) + 11)); ${flockAcquire}` +
      'whaled_lempty=0; while :; do ' +
      'if mkdir "$whaled_ldir" 2>/dev/null; then ' +
      'if printf "%s\\n%s\\n%s\\n%s\\n" "$whaled_lboot" "$whaled_self_start" "$whaled_lid" "$whaled_flk" > "$whaled_ltmp" 2>/dev/null && { ln "$whaled_ltmp" "$whaled_ldir/$whaled_ofile" 2>/dev/null || { [ ! -e "$whaled_ldir/$whaled_ofile" ] && command mv "$whaled_ltmp" "$whaled_ldir/$whaled_ofile" 2>/dev/null; }; }; then ' +
      'rm -f "$whaled_ltmp" 2>/dev/null; ' +
      'if whaled_lock_claim "$whaled_ldir"; then whaled_lheld=1; break; fi; ' +
      'rm -f "$whaled_ldir/$whaled_ofile" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; ' +
      'else rm -f "$whaled_ltmp" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; fi; ' +
      'else whaled_seen=0; whaled_owners=$(ls -1 "$whaled_ldir" 2>/dev/null | grep "^owner\\."); ' +
      'if [ -n "$whaled_owners" ]; then whaled_seen=1; whaled_lempty=0; ' +
      'printf "%s\\n" "$whaled_owners" | while IFS= read -r whaled_on; do whaled_of="$whaled_ldir/$whaled_on"; [ -e "$whaled_of" ] || continue; ' +
      'whaled_lp=${whaled_on##*.}; ' +
      'whaled_oh=$(head -n 1 "$whaled_of" 2>/dev/null); whaled_os=$(sed -n "2p" "$whaled_of" 2>/dev/null); whaled_omid=$(sed -n "3p" "$whaled_of" 2>/dev/null); whaled_oflk=$(sed -n "4p" "$whaled_of" 2>/dev/null); ' +
      'case "$whaled_lp" in "" | 0* | *[!0-9]* | ??????????* ) ;; * ) ' +
      'whaled_reclaim=0; whaled_owner_gone && whaled_reclaim=1; ' +
      'if [ "$whaled_reclaim" = 1 ]; then rm -f "$whaled_of" 2>/dev/null; rmdir "$whaled_ldir" 2>/dev/null; fi;; esac; done; fi; ' +
      'if [ "$whaled_seen" = 0 ] && [ -d "$whaled_ldir" ]; then ' +
      'whaled_lempty=$((whaled_lempty + 1)); [ "$whaled_lempty" -ge 5 ] && { rmdir "$whaled_ldir" 2>/dev/null; whaled_lempty=0; }; fi; fi; ' +
      '[ "$(date +%s)" -ge "$whaled_lend" ] && whaled_guard_abort M2; ' +
      'whaled_wstep; done;',
    // Never replace markers from another host or isolated PID namespace; verify boot+PID-ns identity independently of hostname.
    `whaled_pm_file="$whaled_pid${WHALED_PID_MACHINE_FILENAME.slice(WHALED_PID_FILENAME.length)}";`,
    'whaled_pm_boot_file="$whaled_pid-boot";',
    'whaled_pb=$(head -n 1 "$whaled_pm_boot_file" 2>/dev/null); whaled_pb_mid=$(sed -n "2p" "$whaled_pm_boot_file" 2>/dev/null); whaled_pb_st=$(sed -n "3p" "$whaled_pm_boot_file" 2>/dev/null); whaled_pm=$(cat "$whaled_pm_file" 2>/dev/null); ' +
      'whaled_need_reboot_check=; ' +
      'if [ -n "$whaled_pb" ]; then ' +
      'whaled_same_boot=0; ' +
      'if [ -n "$whaled_lboot" ] && { [ "$whaled_pb" = "$whaled_lboot" ] || { [ -n "$whaled_pns" ] && case "$whaled_pb" in */*) [ "${whaled_pb%:*}" = "${whaled_lboot%:*}" ] && [ "${whaled_pb##*/}" = "$whaled_pns" ] ;; *) false ;; esac; }; }; then whaled_same_boot=1; fi; ' +
      'if [ "$whaled_same_boot" != 1 ] || { [ -n "$whaled_pb_mid" ] && [ -n "$whaled_lmid" ] && [ "$whaled_pb_mid" != "$whaled_lmid" ]; }; then whaled_need_reboot_check=$whaled_pm_boot_file; fi; ' +
      `elif [ -n "$whaled_pm" ]; then whaled_here=$(${WHALED_LAUNCH_MACHINE_COMMAND} 2>/dev/null); ` +
      '[ "$whaled_pm" != "$whaled_here" ] && whaled_need_reboot_check=$whaled_pm_file; fi; ' +
      'if [ -n "$whaled_need_reboot_check" ]; then ' +
      `whaled_local_reboot=0; ${localRebootCheck} ` +
      '[ "$whaled_local_reboot" = 1 ] || whaled_guard_abort "F:$whaled_ns_probe:$whaled_is_local_fs$whaled_data_root_owned"; fi;',
    `whaled_cur_pid=$(cat ${args.pidFile} 2>/dev/null);`,
    'case "$whaled_cur_pid" in "" | 0* | *[!0-9]* | ??????????* ) ;; ' +
      '* ) if [ "$whaled_cur_pid" != "$$" ] && [ "$whaled_cur_pid" != "$PPID" ]; then ' +
      'whaled_pid_state "$whaled_cur_pid"; whaled_cps=$?; ' +
      'if [ "$whaled_cps" -eq 0 ]; then ' +
      'if whaled_cur_ma=$(whaled_args "$whaled_cur_pid"); then ' +
      `if whaled_matches_args "$whaled_cur_ma"; then printf "%s\\n%s\\n" ${WHALED_LAUNCH_REUSED_MARKER} "$whaled_cur_pid"; exit 0; fi; ` +
      'elif whaled_alive "$whaled_cur_pid"; then whaled_guard_abort P1; fi; ' +
      'elif [ "$whaled_cps" -eq 2 ]; then ' +
      'if ! whaled_cur_ma=$(whaled_args "$whaled_cur_pid") || whaled_matches_args "$whaled_cur_ma"; then whaled_guard_abort P2; fi; fi; fi;; esac;',
    'whaled_slot_live_pid; whaled_scan_st=$?;',
    // Defer .whaled-pid repair until the caller validates runtime metadata ownership so stale readiness is never promoted to LIVE.
    `if [ "$whaled_scan_st" -eq 0 ] && [ -n "$whaled_live_pid" ]; then printf "%s\\n%s\\n" ${WHALED_LAUNCH_REUSED_MARKER} "$whaled_live_pid"; exit 0; fi;`,
    'case "$whaled_scan_st" in 2) whaled_guard_abort S1 ;; 3) whaled_guard_abort S2 ;; esac;',
    // Unmarked slots, legacy .whaled-pid-machine, or Linux hosts without PID-ns ID lack namespace identity; probe the data root before replacing markers.
    'if { [ -z "$whaled_pb" ] || { [ -r /proc/self/cmdline ] && [ -z "$whaled_pns" ]; }; } && [ -z "$whaled_need_reboot_check" ]; then ' +
      'whaled_leg_probe=$(whaled_ns_probe_fn); ' +
      'case "$whaled_leg_probe" in CLEAN | REFUSED | MISSING_SOCK) ' +
      'whaled_rfile_ready; case $? in 0) whaled_legacy_data_owned || whaled_guard_abort U1 ;; 2) whaled_guard_abort U2 ;; esac; ' +
      'if [ "$whaled_leg_probe" = REFUSED ]; then { whaled_path_is_local "$whaled_meta_file" && { [ ! -e "$whaled_inst_lock" ] || { whaled_path_is_local "$whaled_inst_lock" && whaled_inst_lock_dead; }; }; } || whaled_guard_abort U:REFUSED; fi; ' +
      'if [ "$whaled_leg_probe" = MISSING_SOCK ]; then { [ -e "$whaled_inst_lock" ] && whaled_path_is_local "$whaled_inst_lock" && whaled_inst_lock_dead; } || whaled_guard_abort U:MISSING_SOCK; fi ;; ' +
      'BAD_META) whaled_rfile_ready; case $? in 0) whaled_legacy_data_owned || whaled_guard_abort U1 ;; 2) whaled_guard_abort U2 ;; esac; whaled_leg_ok=0; whaled_leg_lk=; ' +
      `if [ -e "$whaled_inst_lock" ]; then if whaled_path_is_local "$whaled_inst_lock"; then whaled_leg_lk=1; whaled_lkm=$(${fileMtimeExpr('whaled_inst_lock')}); case "$whaled_lkm" in [0-9]*) [ "$(($(date +%s) - whaled_lkm))" -gt 30 ] && whaled_inst_lock_dead && whaled_leg_ok=1 ;; esac; fi; ` +
      `elif [ -e "$whaled_meta_file" ] && whaled_path_is_local "$whaled_meta_file"; then whaled_mm=$(${fileMtimeExpr('whaled_meta_file')}); case "$whaled_mm:$whaled_bt" in [0-9]*:[0-9]*) [ "$whaled_mm" -lt "$whaled_bt" ] && whaled_leg_ok=1 ;; esac; fi; [ "$whaled_leg_ok" = 1 ] || { [ -z "$whaled_leg_lk" ] || whaled_guard_abort U:BAD_META:LOCK; whaled_guard_abort U:BAD_META; } ;; ` +
      '*) whaled_guard_abort "U:$whaled_leg_probe" ;; esac; fi;'
  ]
}

/** Hold the launch lock until the launched PID has exec'd into the server (or exited); only abort proven hung wrappers. */
export function posixWaitForSlotExecCommand(pidExpr: string): string {
  return (
    'whaled_eend=$(($(date +%s) + 10)); ' +
    `while [ "$(date +%s)" -lt "$whaled_eend" ] && whaled_alive ${pidExpr} && ! whaled_matches_slot ${pidExpr}; do whaled_wstep; done; ` +
    `if whaled_matches_slot ${pidExpr}; then :; ` +
    `elif ! whaled_alive ${pidExpr}; then [ ! -e "$whaled_inst_lock" ] && [ ! -e "$whaled_meta_file" ] && [ ! -s "$whaled_rfile" ] && rm -f "$whaled_pid-boot" "$whaled_data_boot" 2>/dev/null || :; ` +
    `else whaled_ea=$(whaled_args ${pidExpr} 2>/dev/null); ` +
    'while :; do case "$whaled_ea" in " "* | "\t"*) whaled_ea=${whaled_ea#?} ;; *) break ;; esac; done; ' +
    'case "$whaled_ea" in sh\\ * | */sh\\ * | bash\\ * | */bash\\ * | dash\\ * | */dash\\ * | zsh\\ * | */zsh\\ * | ash\\ * | */ash\\ * | ksh\\ * | */ksh\\ *) ' +
    `case "$whaled_ea" in *"whaled_matches_slot()"* | *"whaled-launch"*) kill ${pidExpr} 2>/dev/null || :; rm -f "$whaled_pid" 2>/dev/null || :;; esac;; esac; ` +
    'exit 1; fi;'
  )
}
