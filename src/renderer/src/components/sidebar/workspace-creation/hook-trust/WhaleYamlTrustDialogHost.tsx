import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStoreKey } from '@/store/use-app-store-keys'

const WhaleYamlTrustDialog = lazy(() => import('./WhaleYamlTrustDialog'))

/** Mounted at the app root so trust prompts work from Settings and toasts when the sidebar is unmounted. */
export function WhaleYamlTrustDialogHost(): React.JSX.Element | null {
  const open = useAppStoreKey(
    'activeModal',
    (activeModal) => activeModal === 'confirm-whale-yaml-hooks'
  )
  return open ? (
    <ModalBoundary boundaryId="modal.whale-yaml-trust" resetKey>
      <WhaleYamlTrustDialog />
    </ModalBoundary>
  ) : null
}
