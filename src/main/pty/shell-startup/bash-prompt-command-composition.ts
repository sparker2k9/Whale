export const BASH_PROMPT_COMMAND_COMPOSITION_BLOCK = `# Finish bash-preexec's deferred install now; composing PROMPT_COMMAND would strand its install string.
# Not under function tracing: there Whale's chained DEBUG trap fires preexec during prompt hooks, pairing the wrong command.
# Not for a multi-element PROMPT_COMMAND before bash 5.1: the install rewrites only element 0, so preexec reports the later elements.
if [[ -n "\${__bp_install_string:-}" && -z "\${__bp_enable_subshells:-}" && ! -o functrace && "\${PROMPT_COMMAND[*]:-}" == *"$__bp_install_string"* ]] &&
  ! shopt -q extdebug &&
  { [[ "\${!PROMPT_COMMAND[*]}" == 0 ]] || (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); }; then
  # Its recursion guards skip the install's precmd run (the first prompt runs it) and keep this rcfile out of preexec.
  __bp_inside_precmd=1 __bp_inside_preexec=1
  eval "$__bp_install_string"
  __bp_preexec_interactive_mode=""
  __bp_inside_precmd=0 __bp_inside_preexec=0
fi
__whale_normalize_prompt_command_part() {
  local __whale_value="$1" __whale_output_name="$2" __whale_character __whale_chunk
  local __whale_value_length=\${#1} __whale_suffix_length=0 __whale_backslash_length=0
  local __whale_output_length __whale_scan_start
  while (( __whale_value_length - __whale_suffix_length >= 1024 )); do
    __whale_scan_start=$(( __whale_value_length - __whale_suffix_length - 1024 ))
    __whale_chunk="\${__whale_value:__whale_scan_start:1024}"
    case "$__whale_chunk" in
      *[!$' \\t\\n;']*) break ;;
      *) __whale_suffix_length=$(( __whale_suffix_length + 1024 )) ;;
    esac
  done
  while (( __whale_suffix_length < __whale_value_length )); do
    __whale_character="\${__whale_value: -__whale_suffix_length - 1:1}"
    case "$__whale_character" in
      ' '|$'\\t'|$'\\n'|';') __whale_suffix_length=$(( __whale_suffix_length + 1 )) ;;
      *) break ;;
    esac
  done
  __whale_output_length=$(( \${#__whale_value} - __whale_suffix_length ))
  while (( __whale_output_length - __whale_backslash_length >= 1024 )); do
    __whale_scan_start=$(( __whale_output_length - __whale_backslash_length - 1024 ))
    __whale_chunk="\${__whale_value:__whale_scan_start:1024}"
    case "$__whale_chunk" in
      *[!\\\\]*) break ;;
      *) __whale_backslash_length=$(( __whale_backslash_length + 1024 )) ;;
    esac
  done
  while (( __whale_backslash_length < __whale_output_length )); do
    __whale_character="\${__whale_value:__whale_output_length - __whale_backslash_length - 1:1}"
    [[ "$__whale_character" == '\\' ]] || break
    __whale_backslash_length=$(( __whale_backslash_length + 1 ))
  done
  # Preserve the first separator when an odd backslash run escapes it.
  if (( __whale_suffix_length > 0 && __whale_backslash_length % 2 == 1 )); then
    __whale_suffix_length=$(( __whale_suffix_length - 1 ))
    __whale_backslash_length=0
  fi
  __whale_output_length=$(( \${#__whale_value} - __whale_suffix_length ))
  __whale_value="\${__whale_value:0:__whale_output_length}"
  # Bash 4.4-5.0 scalar prompt evaluation preserves an odd terminal backslash.
  if (( __whale_suffix_length == 0 && ((BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] == 0)) && __whale_backslash_length % 2 == 1 )); then
    __whale_value="$__whale_value\\\\"
  fi
  printf -v "$__whale_output_name" '%s' "$__whale_value"
}
__whale_restore_prompt_status() {
  return "$1"
}
__whale_update_user_debug_trap() {
  local __whale_debug_trap_spec="$1" __whale_unchanged_debug_trap_spec="$2"
  local __whale_debug_trap_command
  [[ "$__whale_debug_trap_spec" != "$__whale_unchanged_debug_trap_spec" ]] || return 0
  [[ "$__whale_debug_trap_spec" != "trap -- '__whale_osc133_preexec' DEBUG" ]] || return 0
  if [[ -z "$__whale_debug_trap_spec" ]]; then
    __whale_user_debug_trap=""
    unset __whale_chained_debug_trap
    return 0
  fi
  __whale_debug_trap_command="\${__whale_debug_trap_spec#trap -- }"
  __whale_debug_trap_command="\${__whale_debug_trap_command% DEBUG}"
  eval "__whale_user_debug_trap=$__whale_debug_trap_command"
  unset __whale_chained_debug_trap
}
__whale_run_user_debug_trap() {
  if [[ -n "\${__whale_user_debug_trap:-}" ]]; then
    eval "$__whale_user_debug_trap" || true
  fi
}
__whale_adopt_outer_debug_trap() {
  local __whale_debug_trap_spec="\${__whale_outer_debug_trap_spec:-}"
  unset __whale_outer_debug_trap_spec
  __whale_update_user_debug_trap "$__whale_debug_trap_spec" "trap -- '__whale_osc133_preexec' DEBUG"
}
__whale_run_prompt_command_array() {
  local __whale_exit_code="\${__whale_prompt_status:-$?}" __whale_prompt_part __whale_prompt_index __whale_user_count
  local __whale_suffix_part
  local __whale_final_prompt_command
  local __whale_in_prompt_dispatch=1 __whale_dispatching_user_prompt_command=""
  unset __whale_prompt_status
  __whale_adopt_outer_debug_trap
  trap '__whale_osc133_preexec' DEBUG
  for __whale_prompt_part in "\${__whale_prompt_command_prefix[@]+"\${__whale_prompt_command_prefix[@]}"}"; do
    if (( __whale_exit_code == 0 )); then
      eval "$__whale_prompt_part"
    else
      __whale_restore_prompt_status "$__whale_exit_code" || eval "$__whale_prompt_part"
    fi
  done
  __whale_user_count=0
  for __whale_prompt_part in "\${__whale_prompt_command_array[@]+"\${__whale_prompt_command_array[@]}"}"; do
    __whale_user_count=$(( __whale_user_count + 1 ))
  done
  for (( __whale_prompt_index = 0; __whale_prompt_index + 1 < __whale_user_count; __whale_prompt_index++ )); do
    __whale_prompt_part="\${__whale_prompt_command_array[__whale_prompt_index]}"
    __whale_dispatching_user_prompt_command=1
    if (( __whale_exit_code == 0 )); then
      eval "$__whale_prompt_part"
    else
      __whale_restore_prompt_status "$__whale_exit_code" || eval "$__whale_prompt_part"
    fi
    __whale_dispatching_user_prompt_command=""
  done
  if (( __whale_user_count > 0 )); then
    __whale_prompt_part="\${__whale_prompt_command_array[__whale_user_count - 1]}"
    # Why: keep the final user hook and Whale suffixes in one status-preserving eval.
    __whale_final_prompt_command='eval "$__whale_prompt_part"'
    for __whale_suffix_part in "\${__whale_prompt_command_suffix[@]+"\${__whale_prompt_command_suffix[@]}"}"; do
      __whale_final_prompt_command+=$'\\n'"$__whale_suffix_part"
    done
    __whale_dispatching_user_prompt_command=1
    if (( __whale_exit_code == 0 )); then
      eval "$__whale_final_prompt_command"
    else
      __whale_restore_prompt_status "$__whale_exit_code" || eval "$__whale_final_prompt_command"
    fi
    __whale_dispatching_user_prompt_command=""
  else
    for __whale_prompt_part in "\${__whale_prompt_command_suffix[@]+"\${__whale_prompt_command_suffix[@]}"}"; do
      if (( __whale_exit_code == 0 )); then
        eval "$__whale_prompt_part"
      else
        __whale_restore_prompt_status "$__whale_exit_code" || eval "$__whale_prompt_part"
      fi
    done
  fi
  return "$__whale_exit_code"
}
__whale_finish_legacy_prompt_dispatch() {
  local __whale_suffix_part
  if [[ -n "\${__whale_in_prompt_command:-}" ]]; then
    for __whale_suffix_part in "\${__whale_prompt_command_suffix[@]+"\${__whale_prompt_command_suffix[@]}"}"; do
      eval "$__whale_suffix_part"
    done
  fi
}
__whale_normalize_prompt_command() {
  [[ -z "\${__whale_prompt_command_normalized:-}" ]] || return 0
  local __whale_prompt_part
  local -a __whale_normalized=()
  for __whale_prompt_part in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
    __whale_normalize_prompt_command_part "$__whale_prompt_part" __whale_prompt_part
    [[ -n "$__whale_prompt_part" ]] && __whale_normalized+=("$__whale_prompt_part")
  done
  __whale_prompt_command_normalized=1
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("\${__whale_normalized[@]+"\${__whale_normalized[@]}"}")
  else
    __whale_prompt_command_array=("\${__whale_normalized[@]+"\${__whale_normalized[@]}"}")
    __whale_prompt_command_prefix=()
    __whale_prompt_command_suffix=()
    unset PROMPT_COMMAND
    # Why: PID scope distinguishes legacy prompt dispatch from ordinary user command text.
    __whale_prompt_status_variable="__whale_prompt_status_$$"
    __whale_prompt_status_capture_command="$__whale_prompt_status_variable=\\$?"
    __whale_prompt_status_value="\\\${$__whale_prompt_status_variable}"
    # Why: a changed DEBUG trap misses the capture command, and bash <= 4.3 reverts traps set in functions.
    PROMPT_COMMAND="$__whale_prompt_status_capture_command; __whale_in_legacy_prompt_wrapper=1; __whale_prompt_status=$__whale_prompt_status_value"'; __whale_prompt_had_functrace=""; if [[ -o functrace ]]; then __whale_prompt_had_functrace=1; set +T; fi; __whale_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__whale_prompt_had_functrace" ]] || set -T; unset __whale_prompt_had_functrace; __whale_run_prompt_command_array; __whale_finish_legacy_prompt_dispatch; trap __whale_osc133_preexec DEBUG; unset __whale_in_legacy_prompt_wrapper'
  fi
}
__whale_prepend_prompt_command() {
  local command="$1"
  __whale_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("$command" "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}")
  else
    __whale_prompt_command_prefix=("$command" "\${__whale_prompt_command_prefix[@]+"\${__whale_prompt_command_prefix[@]}"}")
  fi
}
__whale_append_prompt_command() {
  local command="$1"
  __whale_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND+=("$command")
  else
    __whale_prompt_command_suffix+=("$command")
  fi
}`
