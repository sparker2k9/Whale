const WHALE_JOURNAL_SESSION_MARKER = '#whale-journal:'

export function buildWhaleJournalSessionPath(dbPath: string, whaleSessionId: string): string {
  return `${dbPath}${WHALE_JOURNAL_SESSION_MARKER}${whaleSessionId}`
}

export function splitWhaleJournalSessionPath(
  filePath: string
): { dbPath: string; whaleSessionId: string } | null {
  const index = filePath.lastIndexOf(WHALE_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const whaleSessionId = filePath.slice(index + WHALE_JOURNAL_SESSION_MARKER.length)
  if (
    !whaleSessionId ||
    whaleSessionId.includes('/') ||
    whaleSessionId.includes('\\') ||
    whaleSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, whaleSessionId }
}

export function isWhaleJournalSessionPath(filePath: string): boolean {
  return splitWhaleJournalSessionPath(filePath) !== null
}
