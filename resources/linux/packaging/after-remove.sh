#!/bin/bash
# Remove only our install-owned symlink; preserve any unrelated /usr/bin/whale-ide.
set -e

# RPM passes an instance count; dpkg passes the package lifecycle action.
case "${1-}" in
  0 | remove | purge) ;;
  *) exit 0 ;;
esac

link="/usr/bin/whale-ide"

if [ -L "$link" ]; then
  target="$(readlink "$link" || true)"
  case "$target" in
    /opt/Whale/*|/opt/whale-ide/*|/opt/whale/*)
      rm -f "$link"
      ;;
  esac
fi

exit 0
