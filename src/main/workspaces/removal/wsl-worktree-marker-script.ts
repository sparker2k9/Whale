import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoveLocalWorktreeMarkerOptions } from './local-worktree-filesystem'

const PARSE_WHALE_GITDIR_LINE = [
  'whale_line=$(LC_ALL=C head -n 1 ./.git)',
  'whale_line="${whale_line%"${whale_line##*[![:space:]]}"}"',
  'case "$whale_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) whale_gitdir=${whale_line#*:}; whale_gitdir="${whale_gitdir#"${whale_gitdir%%[![:space:]]*}"}" ;; *) whale_gitdir="" ;; esac'
].join(' && ')

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'whale_t=$1; whale_rm=$2; whale_mid=$3; whale_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_t" 2>/dev/null)" = "$whale_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$whale_rm" ] || exit 4;',
    "if whale_m=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$whale_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    '[ "${whale_m#*#}" = "$whale_mid" ] || exit 4;',
    'whale_line=$(LC_ALL=C head -n 1 ./.git) || exit 4;',
    'whale_line="${whale_line%"${whale_line##*[![:space:]]}"}";',
    'case "$whale_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) whale_gd=${whale_line#*:}; whale_gd="${whale_gd#"${whale_gd%%[![:space:]]*}"}" ;; *) whale_gd="" ;; esac;',
    '[ "$whale_gd" = "$whale_sgd" ] || exit 4;',
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$whale_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$whale_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'whale_t=$1; whale_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_t" 2>/dev/null)" = "$whale_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$whale_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against whale_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$whale_gitdir#$whale_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${whale_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `whale_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$whale_target" "$whale_root_meta" {} + || whale_find_status=$?;`,
        'whale_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_target") || exit $? &&',
        'case "$whale_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$whale_cur_root" != "$whale_root_meta" ]; then exit 4; fi &&',
        "if whale_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$whale_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$whale_find_status" -ne 0 ]; then exit "$whale_find_status"; fi ;; *) printf \'%s\\n\' "$whale_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `whale_target=${target};`,
    'whale_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_target") || exit $?;',
    'case "$whale_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$whale_target" || exit $?;',
    "whale_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$whale_pwd_meta" != "$whale_root_meta" ]; then exit 4; fi;',
    "if whale_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i' -- ./.git 2>&1); then whale_has_git=1;",
    "else case \"$whale_meta\" in *': No such file or directory'|*': Not a directory') whale_has_git=0 ;; *) printf '%s\\n' \"$whale_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$whale_has_git" = 1 ]; then',
    "case \"$whale_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'whale_rest=${whale_meta#*#} && whale_marker_id=${whale_rest%#*} && whale_marker_ino=${whale_rest#*#} &&',
    `${PARSE_WHALE_GITDIR_LINE} &&`,
    `if [ -z "$whale_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'whale_saved_gitdir=$whale_gitdir &&',
    `whale_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$whale_target" "$whale_root_meta" "$whale_marker_id" "$whale_saved_gitdir" {} + || whale_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$whale_target" "$whale_root_meta" "$whale_marker_id" "$whale_saved_gitdir" {} + || whale_find_status=$?; fi;`,
    'whale_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_target") || exit $? &&',
    'case "$whale_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$whale_cur_root" != "$whale_root_meta" ]; then exit 4; fi &&',
    "if whale_after=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$whale_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'if [ "${whale_after#*#}" != "$whale_marker_id" ]; then exit 4; fi &&',
    `${PARSE_WHALE_GITDIR_LINE} &&`,
    'if [ "$whale_gitdir" != "$whale_saved_gitdir" ]; then exit 4; fi &&',
    'if [ "$whale_find_status" -ne 0 ]; then exit "$whale_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$whale_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$whale_find_status" -ne 0 ]; then exit "$whale_find_status"; fi ;; *) printf \'%s\\n\' "$whale_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'whale_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_target") || exit $?;',
    'case "$whale_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$whale_cur_root" != "$whale_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$whale_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$whale_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    'whale_after_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$whale_target" 2>/dev/null || true);',
    'if [ -n "$whale_after_root" ] && [ "$whale_after_root" != "$whale_root_meta" ]; then exit 4; fi;',
    'if [ -n "$(LC_ALL=C ls -A -- "$whale_target" 2>/dev/null)" ]; then exit 5; fi;',
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}
