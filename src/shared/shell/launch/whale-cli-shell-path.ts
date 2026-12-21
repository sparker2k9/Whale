// Login profiles can rebuild PATH; re-add Whale's CLI first and Whale's own agent copies last.
export const WHALE_CLI_POSIX_PATH_RESTORE = `if [ -n "\${WHALE_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$WHALE_CLI_BIN_DIR"|"$WHALE_CLI_BIN_DIR":*) ;;
    *) export PATH="$WHALE_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${WHALE_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$WHALE_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$WHALE_MANAGED_AGENT_PATH" ;;
  esac
fi`

// Fish equivalent of WHALE_CLI_POSIX_PATH_RESTORE; never uses bare fish_add_path (which mutates universal $fish_user_paths).
export const WHALE_CLI_FISH_PATH_RESTORE = `if set -q WHALE_CLI_BIN_DIR; and test -n "$WHALE_CLI_BIN_DIR"
  if not set -q PATH[1]; or test "x$PATH[1]" != "x$WHALE_CLI_BIN_DIR"
    set -l _whale_path_rest
    for _whale_path_entry in $PATH
      if test "x$_whale_path_entry" != "x$WHALE_CLI_BIN_DIR"
        set -a _whale_path_rest "$_whale_path_entry"
      end
    end
    set -gx PATH "$WHALE_CLI_BIN_DIR" $_whale_path_rest
  end
end
if set -q WHALE_MANAGED_AGENT_PATH
  for _whale_agent_dir in $WHALE_MANAGED_AGENT_PATH
    if test -n "$_whale_agent_dir"; and not contains -- "$_whale_agent_dir" $PATH
      set -gx PATH $PATH "$_whale_agent_dir"
    end
  end
end`
