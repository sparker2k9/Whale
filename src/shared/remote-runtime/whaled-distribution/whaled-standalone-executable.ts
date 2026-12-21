/** Standalone compiled `whaled` executable names used by zero-Node distribution slots. */
export const WHALED_STANDALONE_POSIX_EXECUTABLE = 'whaled'
export const WHALED_STANDALONE_WINDOWS_EXECUTABLE = 'whaled.exe'

export function whaledStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? WHALED_STANDALONE_WINDOWS_EXECUTABLE
    : WHALED_STANDALONE_POSIX_EXECUTABLE
}
