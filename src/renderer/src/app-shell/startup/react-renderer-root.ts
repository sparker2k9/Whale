import { createRoot, type Root } from 'react-dom/client'

type RendererRootHotData = {
  whaleRendererRoot?: Root
}

export function getOrCreateRendererRoot(
  container: HTMLElement,
  hotData?: RendererRootHotData
): Root {
  const existingRoot = hotData?.whaleRendererRoot
  if (existingRoot) {
    return existingRoot
  }
  const root = createRoot(container)
  if (hotData) {
    hotData.whaleRendererRoot = root
  }
  return root
}
