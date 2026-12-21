import {
  WHALE_IMAGE_PROTOCOL_ENV,
  WHALE_IMAGE_PROTOCOL_VALUE
} from '../../../terminal/images/terminal-image-protocol'
import {
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  CLAUDE_MANAGED_HOOK_COMMAND_PATTERN
} from '../../../agent-hook-listener/providers/claude/claude-hook-plugin'

/**
 * Re-read account selection on every launch in Whale-routed panes with a real claude binary.
 * Missing/empty pointer restores the user's config; another pane override wins.
 * Create account homes without a login silently and unset CLAUDE_CODE_OAUTH_TOKEN on managed
 * profiles (via `env -u`, which clears readonly exports too) while preserving non-OAuth Anthropic
 * auth. Refuse nonabsolute pointers rather than run under the wrong account.
 *
 * Shell invariants kept out of the emitted script to preserve worker bundle budget:
 * - `typeset -f`: a user's own claude function wins; `command -v` prints bare names (`-x` checks cwd).
 * - Hook plugin: only attach when the config folder has no Whale hooks yet; Windows paths split on `;`.
 * - WSL pointers start with `~/`, resolved against guest `$HOME`.
 * - `exec` + `unset -f`: keeps Claude leading the foreground group in bash (where `exec` only runs external binaries, not `command`) and avoids zsh function recursion or hijacking (`claude` or a user `env` such as grc).
 * - MSYS/Cygwin: exec Claude directly since exec of MSYS `env` orphans it from the pane tree; `command` (zsh: `posix_builtins`) turns a readonly error into the `env` fallback.
 * - `mkdir -p -m 700`: matches Whale's private credentials folder mode.
 */
export function getPosixClaudeShellFunction(): string {
  return `__whale_claude_binary="$(unalias claude 2>/dev/null || :; command -v claude 2>/dev/null || :)"
if ! typeset -f claude >/dev/null 2>&1 && [[ -n "\${__whale_claude_binary:-}" && -x "\${__whale_claude_binary}" ]] &&
   [[ -n "\${WHALE_CLAUDE_PROFILE_POINTER:-}" || -n "\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" || "\${${WHALE_IMAGE_PROTOCOL_ENV}:-}" == '${WHALE_IMAGE_PROTOCOL_VALUE}' ]]; then
  function __whale_claude_hook_plugin {
    local __whale_plugin="\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" __whale_sep=':'
    __whale_claude_plugins=
    [ -n "$1" ] && [ "$1" != "\${WHALE_CLAUDE_INJECTED_CONFIG_DIR:-}" ] && [ -n "$__whale_plugin" ] || return 0
    case "$__whale_plugin" in [A-Za-z]:*) __whale_sep=';' ;; esac
    case "$__whale_sep\${CLAUDE_CODE_PLUGIN_DIRS:-}$__whale_sep" in *"$__whale_sep$__whale_plugin$__whale_sep"*) return 0 ;; esac
    [ -f "$__whale_plugin/hooks/hooks.json" ] || return 0
    ! grep -qsE '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' "$1/settings.json" || return 0
    __whale_claude_plugins="\${CLAUDE_CODE_PLUGIN_DIRS:+$CLAUDE_CODE_PLUGIN_DIRS$__whale_sep}$__whale_plugin"
  }
  function claude {
    local __whale_claude_home __whale_claude_pointer="\${WHALE_CLAUDE_PROFILE_POINTER:-}" __whale_claude_plugins
    if [[ "\${${WHALE_IMAGE_PROTOCOL_ENV}:-}" == '${WHALE_IMAGE_PROTOCOL_VALUE}' && -z "\${CLAUDE_CODE_FORCE_TERMINAL_IMAGES+x}" ]]; then
      local -x CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1
    fi
    if [ -z "$__whale_claude_pointer" ]; then
      __whale_claude_hook_plugin "\${CLAUDE_CONFIG_DIR:-}"
      if [ -n "$__whale_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__whale_claude_plugins"; fi
      command claude "$@"; return
    fi
    case "$__whale_claude_pointer" in '~/'*) __whale_claude_pointer="\${HOME:-}/\${__whale_claude_pointer#??}" ;; esac
    __whale_claude_home="$(cat "$__whale_claude_pointer" 2>/dev/null || :)"
    if [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ "$CLAUDE_CONFIG_DIR" != "\${WHALE_CLAUDE_INJECTED_CONFIG_DIR:-}" ] &&
      { [ -z "\${WHALE_CLAUDE_USER_CONFIG_DIR:-}" ] || [ "\${CLAUDE_CONFIG_DIR%/}" != "\${WHALE_CLAUDE_USER_CONFIG_DIR%/}" ]; }; then
      __whale_claude_hook_plugin "$CLAUDE_CONFIG_DIR"
      if [ -n "$__whale_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__whale_claude_plugins"; fi
      command claude "$@"; return
    fi
    if [ -z "$__whale_claude_home" ] && [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ -n "\${WHALE_CLAUDE_USER_CONFIG_DIR:-}" ]; then
      __whale_claude_hook_plugin "$WHALE_CLAUDE_USER_CONFIG_DIR"
      ( unset WHALE_CLAUDE_INJECTED_CONFIG_DIR; export CLAUDE_CONFIG_DIR="$WHALE_CLAUDE_USER_CONFIG_DIR"
        [ -z "$__whale_claude_plugins" ] || export CLAUDE_CODE_PLUGIN_DIRS="$__whale_claude_plugins"; unset -f claude; exec claude "$@" ); return
    fi
    if [ -z "$__whale_claude_home" ]; then
      ( unset CLAUDE_CONFIG_DIR WHALE_CLAUDE_INJECTED_CONFIG_DIR; unset -f claude; exec claude "$@" ); return
    fi
    case "$__whale_claude_home" in /*|[A-Za-z]:*) ;; *) return 1 ;; esac
    [ -d "$__whale_claude_home" ] || mkdir -p -m 700 -- "$__whale_claude_home" 2>/dev/null
    ( case "\${OSTYPE:-}" in msys*|cygwin*) [ -z "\${ZSH_VERSION:-}" ] || setopt posix_builtins
        command unset CLAUDE_CODE_OAUTH_TOKEN 2>/dev/null &&
          command export CLAUDE_CONFIG_DIR="$__whale_claude_home" WHALE_CLAUDE_INJECTED_CONFIG_DIR="$__whale_claude_home" 2>/dev/null &&
          { unset -f claude; exec claude "$@"; } ;; esac
      unset -f env 2>/dev/null || :; exec env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$__whale_claude_home" WHALE_CLAUDE_INJECTED_CONFIG_DIR="$__whale_claude_home" claude "$@" )
  }
fi
unset __whale_claude_binary
`
}

/**
 * Leading newline separates the preceding codex fragment, which has no trailing newline.
 * Uses `command env` because a user `env` function (e.g. grc's) pipes stdout and puts Claude in --print mode.
 */
export function getFishClaudeShellFunction(): string {
  return `
set -l __whale_claude_type (type -t claude 2>/dev/null)
if test "$__whale_claude_type" = file; and begin; test -n "$WHALE_CLAUDE_PROFILE_POINTER"; or test -n "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"; or test "$${WHALE_IMAGE_PROTOCOL_ENV}" = '${WHALE_IMAGE_PROTOCOL_VALUE}'; end
  function __whale_claude_hook_plugin
    set -l plugin "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"
    test -n "$argv[1]"; and test "$argv[1]" != "$WHALE_CLAUDE_INJECTED_CONFIG_DIR"; and test -n "$plugin"; or return 0
    set -l sep ':'
    string match -qr '^[A-Za-z]:' -- "$plugin"; and set sep ';'
    contains -- "$plugin" (string split -- $sep "$CLAUDE_CODE_PLUGIN_DIRS"); and return 0
    test -f "$plugin/hooks/hooks.json"; or return 0
    test -f "$argv[1]/settings.json"; and string match -qr -- '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' < "$argv[1]/settings.json"; and return 0
    if test -n "$CLAUDE_CODE_PLUGIN_DIRS"; echo "$CLAUDE_CODE_PLUGIN_DIRS$sep$plugin"; else; echo "$plugin"; end
  end
  function claude
    test "$${WHALE_IMAGE_PROTOCOL_ENV}" = '${WHALE_IMAGE_PROTOCOL_VALUE}'; and not set -q CLAUDE_CODE_FORCE_TERMINAL_IMAGES; and set -lx CLAUDE_CODE_FORCE_TERMINAL_IMAGES 1
    if test -z "$WHALE_CLAUDE_PROFILE_POINTER"
      set -l plugins (__whale_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    set -l pointer (string replace -r '^~/' "$HOME/" -- "$WHALE_CLAUDE_PROFILE_POINTER")
    set -l profile (cat "$pointer" 2>/dev/null)
    set -l own (string trim -r -c / -- "$WHALE_CLAUDE_USER_CONFIG_DIR")
    set -l current (string trim -r -c / -- "$CLAUDE_CONFIG_DIR")
    if test -n "$CLAUDE_CONFIG_DIR"; and test "$CLAUDE_CONFIG_DIR" != "$WHALE_CLAUDE_INJECTED_CONFIG_DIR"; and begin; test -z "$own"; or test "$current" != "$own"; end
      set -l plugins (__whale_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    if test -z "$profile"; and test -n "$CLAUDE_CONFIG_DIR"; and test -n "$WHALE_CLAUDE_USER_CONFIG_DIR"
      set -l plugins (__whale_claude_hook_plugin "$WHALE_CLAUDE_USER_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command env -u WHALE_CLAUDE_INJECTED_CONFIG_DIR CLAUDE_CONFIG_DIR="$WHALE_CLAUDE_USER_CONFIG_DIR" claude $argv
      return $status
    end
    if test -z "$profile"
      command env -u CLAUDE_CONFIG_DIR -u WHALE_CLAUDE_INJECTED_CONFIG_DIR claude $argv
      return $status
    end
    if not string match -qr '^(/|[A-Za-z]:)' -- "$profile"
      return 1
    end
    test -d "$profile"; or mkdir -p -m 700 -- "$profile" 2>/dev/null
    command env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$profile" WHALE_CLAUDE_INJECTED_CONFIG_DIR="$profile" claude $argv
  end
end
set -e __whale_claude_type
`
}

/**
 * PowerShell wrapper: normalizes Windows path separators when comparing user config dir,
 * preserves pane-local overrides, attaches Whale's hook plugin when absent, and restores env via
 * `Remove-Item` (on .NET 9+, setting `$null` writes `""` instead of deleting the env var).
 */
export function getPowerShellClaudeShellFunction(): string {
  return `$whaleClaudeCommand = Get-Command claude -ErrorAction SilentlyContinue | Select-Object -First 1
if (($env:WHALE_CLAUDE_PROFILE_POINTER -or $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV} -or $env:${WHALE_IMAGE_PROTOCOL_ENV} -ceq '${WHALE_IMAGE_PROTOCOL_VALUE}') -and $whaleClaudeCommand -and
    $whaleClaudeCommand.CommandType -in @("Application", "ExternalScript")) {
function Global:claude {
    $names = @('CLAUDE_CONFIG_DIR', 'WHALE_CLAUDE_INJECTED_CONFIG_DIR', 'CLAUDE_CODE_FORCE_TERMINAL_IMAGES', 'CLAUDE_CODE_PLUGIN_DIRS', 'CLAUDE_CODE_OAUTH_TOKEN')
    $saved = @{}
    foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
    try {
        if ($env:${WHALE_IMAGE_PROTOCOL_ENV} -ceq '${WHALE_IMAGE_PROTOCOL_VALUE}' -and -not (Test-Path Env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES)) {
            $env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES = '1'
        }
        $whaleClaudeHome = ''
        if ($env:WHALE_CLAUDE_PROFILE_POINTER -and (Test-Path -LiteralPath $env:WHALE_CLAUDE_PROFILE_POINTER -PathType Leaf)) {
            $whaleClaudeHome = [IO.File]::ReadAllText($env:WHALE_CLAUDE_PROFILE_POINTER).TrimEnd()
        }
        $own = ("$env:WHALE_CLAUDE_USER_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\')
        if (-not $env:WHALE_CLAUDE_PROFILE_POINTER -or (
            $env:CLAUDE_CONFIG_DIR -and $env:CLAUDE_CONFIG_DIR -ne $env:WHALE_CLAUDE_INJECTED_CONFIG_DIR -and
            (-not $own -or ("$env:CLAUDE_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\') -ne $own))) {
        } elseif (-not $whaleClaudeHome) {
            Remove-Item Env:WHALE_CLAUDE_INJECTED_CONFIG_DIR -ErrorAction SilentlyContinue
            if ($env:CLAUDE_CONFIG_DIR -and $env:WHALE_CLAUDE_USER_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR = $env:WHALE_CLAUDE_USER_CONFIG_DIR }
            else { Remove-Item Env:CLAUDE_CONFIG_DIR -ErrorAction SilentlyContinue }
        } elseif (-not [IO.Path]::IsPathRooted($whaleClaudeHome)) {
            $global:LASTEXITCODE = 1
            return
        } else {
            if (-not [IO.Directory]::Exists($whaleClaudeHome)) { $null = New-Item -ItemType Directory -Path $whaleClaudeHome -Force -ErrorAction SilentlyContinue }
            Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue
            $env:CLAUDE_CONFIG_DIR = $whaleClaudeHome
            $env:WHALE_CLAUDE_INJECTED_CONFIG_DIR = $whaleClaudeHome
        }
        $whalePlugin = $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV}
        $whaleConfig = $env:CLAUDE_CONFIG_DIR
        $sep = [IO.Path]::PathSeparator
        $plugins = @("$env:CLAUDE_CODE_PLUGIN_DIRS".Split($sep) | Where-Object { $_ })
        if ($whalePlugin -and $whaleConfig -and $whaleConfig -ne $env:WHALE_CLAUDE_INJECTED_CONFIG_DIR -and $plugins -notcontains $whalePlugin -and
            (Test-Path -LiteralPath (Join-Path $whalePlugin 'hooks/hooks.json') -PathType Leaf) -and
            -not (Select-String -Quiet -Pattern '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' -LiteralPath (Join-Path $whaleConfig 'settings.json') -ErrorAction SilentlyContinue)) {
            $env:CLAUDE_CODE_PLUGIN_DIRS = (@($plugins) + $whalePlugin) -join $sep
        }
        $binary = Get-Command claude -CommandType Application,ExternalScript -ErrorAction Stop | Select-Object -First 1
        $claudeArgs = @(__WhaleEscapeNativeArgs $binary.Source $args)
        if ($MyInvocation.ExpectingInput) { $input | & $binary.Source @claudeArgs } else { & $binary.Source @claudeArgs }
        $global:LASTEXITCODE = $LASTEXITCODE
    } catch { $global:LASTEXITCODE = 1; Write-Error $_ -ErrorAction Continue }
    finally {
        foreach ($name in $names) {
            if ($null -eq $saved[$name]) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
            else { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') }
        }
    }
}
}
Remove-Variable whaleClaudeCommand -ErrorAction SilentlyContinue
`
}
