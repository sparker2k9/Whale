import { basename, win32 as pathWin32 } from 'node:path'

export const POSIX_SHELL_STARTUP_COMMAND_ENV = 'WHALE_POSIX_SHELL_STARTUP_COMMAND'

export function supportsPosixShellStartupCommand(shellPath: string): boolean {
  const shellName = pathWin32.basename(basename(shellPath)).toLowerCase()
  return shellName === 'bash' || shellName === 'zsh' || shellName === 'fish'
}

export function getBashStartupCommandPromptBlock(): string {
  return `if [[ \${${POSIX_SHELL_STARTUP_COMMAND_ENV}+present} == present ]]; then
  __whale_remove_startup_command_prompt_hook() {
    local __whale_item
    local -a __whale_remaining=()
    if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
      for __whale_item in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
        [[ "$__whale_item" == "__whale_run_startup_command" ]] || __whale_remaining+=("$__whale_item")
      done
      PROMPT_COMMAND=("\${__whale_remaining[@]+"\${__whale_remaining[@]}"}")
    else
      for __whale_item in "\${__whale_prompt_command_suffix[@]+"\${__whale_prompt_command_suffix[@]}"}"; do
        [[ "$__whale_item" == "__whale_run_startup_command" ]] || __whale_remaining+=("$__whale_item")
      done
      __whale_prompt_command_suffix=("\${__whale_remaining[@]+"\${__whale_remaining[@]}"}")
    fi
  }
  __whale_run_startup_command() {
    __whale_in_startup_command=1
    local __whale_command="$${POSIX_SHELL_STARTUP_COMMAND_ENV}" __whale_status
    unset ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    __whale_remove_startup_command_prompt_hook
    unset -f __whale_remove_startup_command_prompt_hook
    builtin history -s "$__whale_command" 2>/dev/null || true
    builtin printf '%s\n' "$__whale_command"
    __whale_in_command=1
    builtin printf "\\033]133;C\\007"
    eval "$__whale_command"
    __whale_status=$?
    builtin printf "\\033]133;D;%s\\007" "$__whale_status"
    unset -f __whale_run_startup_command
    # Why last: functrace runs DEBUG before every statement here, and only the flag keeps it from emitting C.
    unset __whale_in_command __whale_in_startup_command
  }
  __whale_append_prompt_command "__whale_run_startup_command"
fi`
}
