import React, { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { LinkRoutingPreferenceDialogOptions } from './link-routing-preference-dialog-context'

export type LinkRoutingPreferenceDialogRequest = {
  id: number
  options: LinkRoutingPreferenceDialogOptions
  resolve: (openInWhale: boolean) => void
}

export function LinkRoutingPreferenceDialogSurface({
  activeRequest,
  onSettle
}: {
  activeRequest: LinkRoutingPreferenceDialogRequest | null
  onSettle: (request: LinkRoutingPreferenceDialogRequest, openInWhale: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [lastDisplayedRequest, setLastDisplayedRequest] =
    useState<LinkRoutingPreferenceDialogRequest | null>(activeRequest)
  if (activeRequest && activeRequest !== lastDisplayedRequest) {
    setLastDisplayedRequest(activeRequest)
  }
  // Why: Radix keeps dialog content mounted while closing; keep copy stable during exit animation.
  const displayedRequest = activeRequest ?? lastDisplayedRequest
  const openLinksInAppDefault = displayedRequest?.options.openLinksInAppDefault === true
  const isMac = navigator.userAgent.includes('Mac')
  const systemBrowserShortcut = isMac ? '⇧⌘' : '⇧+Ctrl'

  const settle = (openInWhale: boolean): void => {
    if (activeRequest) {
      onSettle(activeRequest, openInWhale)
    }
  }

  return (
    <Dialog open={activeRequest !== null} onOpenChange={(open) => !open && settle(false)}>
      <DialogContent size="confirm" overlayClassName="!z-[140]" className="!z-[150]">
        <DialogHeader>
          <DialogTitle>
            {openLinksInAppDefault
              ? t(
                  'components.link.routing.preference.dialog.keepInWhaleTitle',
                  'Keep terminal links in Whale?'
                )
              : t(
                  'components.link.routing.preference.dialog.openInWhaleTitle',
                  'Open terminal links in Whale?'
                )}
          </DialogTitle>
          <DialogDescription>
            {t(
              'components.link.routing.preference.dialog.shortcutSummary',
              '{{shortcut}}-click opens your system browser once. Change this in Settings.',
              { shortcut: systemBrowserShortcut }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => settle(false)}>
            {t(
              'auto.components.link.routing.preference.dialog.system.button',
              'Use system browser'
            )}
          </Button>
          <Button size="sm" autoFocus onClick={() => settle(true)}>
            {openLinksInAppDefault
              ? t('auto.components.link.routing.preference.dialog.keep.whale.button', 'Keep Whale')
              : t('auto.components.link.routing.preference.dialog.whale.button', 'Open in Whale')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
