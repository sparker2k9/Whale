import { POSIX_WSL_SHELL_EXIT_FUNCTION } from '../../../shared/shell/wsl/wsl-shell-exit-marker'
/**
 * A WSL bridge sh/dash/ash pane's ENV file (read once, by interactive shells only, after the login
 * profile). It first hands ENV back to the user's own value, so children see theirs, and sources it.
 * Then, inside WSL, it prefixes PS1 with the folder report; dash has no prompt hook, so the report
 * runs in a command substitution and re-encodes $PWD byte by byte every prompt. bash and busybox
 * ash (fancy prompt, on in Alpine's and Debian's builds) get it inside \\[ \\] so the invisible bytes
 * do not count toward the prompt's width; dash has no line editor to miscount, and would print \\[.
 */
export const SH_WSL_ENV_FILE = `# Whale WSL bridge sh ENV: restore the user's ENV, then report the folder (OSC 7) at each prompt.
if [ -n "\${WHALE_WSL_USER_ENV:-}" ]; then
  ENV=$WHALE_WSL_USER_ENV
  unset WHALE_WSL_USER_ENV
  # The shell expands ENV's value before reading it; a here-document does the same without
  # parsing the user's quotes as shell syntax.
  eval "IFS= read -r __whale_user_env <<__WHALE_USER_ENV_EOF
$ENV
__WHALE_USER_ENV_EOF
"
  if [ -r "$__whale_user_env" ]; then
    . "$__whale_user_env"
  fi
  unset __whale_user_env
else
  unset ENV WHALE_WSL_USER_ENV
fi
if [ -n "\${WSL_DISTRO_NAME:-}" ]; then
  __whale_wsl_cwd_report() {
    LC_ALL=C
    __whale_p=$PWD
    __whale_e=
    while [ -n "$__whale_p" ]; do
      __whale_r=\${__whale_p#?}
      __whale_c=\${__whale_p%"$__whale_r"}
      __whale_p=$__whale_r
      case $__whale_c in
        [A-Za-z0-9/._~-]) __whale_e=$__whale_e$__whale_c ;;
        *) __whale_e=$__whale_e$(printf '%%%02X' $(( $(printf '%d' "'$__whale_c") & 255 ))) ;;
      esac
    done
    printf '\\033]7;file://%s\\007' "$__whale_e"
  }
  case $PS1 in
    *__whale_wsl_cwd_report*) ;;
    *)
      if [ -n "\${BASH_VERSION:-}" ] || [ -n "\${BB_ASH_VERSION:-}" ]; then
        PS1='\\[$(__whale_wsl_cwd_report)\\]'"$PS1"
      else
        PS1='$(__whale_wsl_cwd_report)'"$PS1"
      fi
      ;;
  esac
  # \`exit\` reports its status (see the bash rcfile). Only bash has $BASHPID to skip a subshell's
  # exit; as sh it is in POSIX mode, where \`exit\` can't be a function, so an alias calls it.
  if [ -n "\${BASH_VERSION:-}" ] && ! alias exit >/dev/null 2>&1; then
${POSIX_WSL_SHELL_EXIT_FUNCTION.replace(/^/gm, '  ')}
    alias exit=__whale_wsl_exit
  fi
fi
`
