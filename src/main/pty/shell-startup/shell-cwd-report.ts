// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__whale_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__whale_cwd_reported-}" ]]; then
    __whale_cwd_reported=$PWD
    local LC_ALL=C __whale_e= __whale_c __whale_i
    for (( __whale_i = 0; __whale_i < \${#PWD}; __whale_i++ )); do
      __whale_c=\${PWD:__whale_i:1}
      case $__whale_c in
        [A-Za-z0-9/._~-]) __whale_e+=$__whale_c ;;
        *) builtin printf -v __whale_c '%d' "'$__whale_c"; builtin printf -v __whale_c '%%%02X' $(( __whale_c & 255 )); __whale_e+=$__whale_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__whale_e" != //* ]]; then
      __whale_e="/\${__whale_e:1:1}:/\${__whale_e:3}"
    fi
    __whale_cwd_encoded=$__whale_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__whale_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__whale_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__whale_cwd_reported-} ]]; then
    builtin typeset -g __whale_cwd_reported=$PWD
    local __whale_e= __whale_c __whale_i
    for (( __whale_i = 1; __whale_i <= $#PWD; __whale_i++ )); do
      __whale_c=$PWD[__whale_i]
      case $__whale_c in
        ([A-Za-z0-9/._~-]) __whale_e+=$__whale_c ;;
        (*) builtin printf -v __whale_c '%d' "'$__whale_c"; builtin printf -v __whale_c '%%%02X' $(( __whale_c & 255 )); __whale_e+=$__whale_c ;;
      esac
    done
    builtin typeset -g __whale_cwd_encoded=$__whale_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__whale_cwd_encoded-}"
}`
