import type { ManagedWhaledPreloadApi } from '../../../../../preload/api/runtime/managed-whaled-api'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** Web fallback stubs cannot manage SSH hosts. */
export function getManagedWhaledApi(): ManagedWhaledPreloadApi | undefined {
  return isWebClientLocation() ? undefined : window.api.runtimeEnvironments.managedWhaled
}
