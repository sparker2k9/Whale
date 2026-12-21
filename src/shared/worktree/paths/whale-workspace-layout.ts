export type WhaleWorkspaceLayout = {
  path: string
  nestWorkspaces: boolean
}

export function normalizeWorkspaceDirHistory(value: unknown): WhaleWorkspaceLayout[] {
  return Array.isArray(value) ? value.filter(isWhaleWorkspaceLayout) : []
}

function isWhaleWorkspaceLayout(value: unknown): value is WhaleWorkspaceLayout {
  return (
    typeof value === 'object' &&
    value !== null &&
    'path' in value &&
    typeof value.path === 'string' &&
    'nestWorkspaces' in value &&
    typeof value.nestWorkspaces === 'boolean'
  )
}
