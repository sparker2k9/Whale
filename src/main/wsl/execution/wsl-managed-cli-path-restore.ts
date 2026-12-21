/** Leads PATH with the managed WSL CLI after startup files ran; an unusable CLI only warns. */
export const WSL_MANAGED_CLI_PATH_RESTORE = `if [ -n "\${WHALE_WSL_CLI_DIR:-}" ]; then
  if [ -x "$WHALE_WSL_CLI_DIR/\${WHALE_CLI_COMMAND:-}" ]; then
    export PATH="$WHALE_WSL_CLI_DIR\${PATH:+:$PATH}"
  else
    printf 'Whale CLI unavailable: cannot run %s. Check WSL Windows-drive mount options.\\n' "$WHALE_WSL_CLI_DIR/\${WHALE_CLI_COMMAND:-}" >&2
  fi
fi`
