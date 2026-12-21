import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export type CopyWhaleIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copyWhaleId(
  resolveWhaleSessionId: () => Promise<string | null>,
  copy: CopyWhaleIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  try {
    const whaleSessionId = await resolveWhaleSessionId()
    if (whaleSessionId) {
      await window.api.ui.writeClipboardText(whaleSessionId)
      toast.success(copy.copied)
    } else {
      toast.error(copy.failed)
    }
  } catch {
    toast.error(copy.failed)
  } finally {
    onSettled?.()
  }
}

/** Copies an Whale id the host resolves at click, `whale_session_id:<id>`; null resolves as a failure. */
export function CopyWhaleIdMenuItem({
  resolveWhaleSessionId,
  copy,
  onSettled
}: {
  resolveWhaleSessionId: () => Promise<string | null>
  copy: CopyWhaleIdMenuItemCopy
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem onSelect={() => void copyWhaleId(resolveWhaleSessionId, copy, onSettled)}>
          <Copy />
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's Whale session ID from the host: `whale_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyWhaleSessionIdMenuItem({
  resolveWhaleSessionId
}: {
  resolveWhaleSessionId: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyWhaleIdMenuItem
      resolveWhaleSessionId={resolveWhaleSessionId}
      copy={{
        label: t('components.native-chat.contextMenu.copyWhaleSessionId', 'Copy Whale Session ID'),
        tooltip: t(
          'components.native-chat.contextMenu.whaleSessionIdTooltip',
          "Whale's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through Whale."
        ),
        copied: t(
          'components.native-chat.contextMenu.whaleSessionIdCopied',
          'Whale session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.whaleSessionIdCopyFailed',
          'Unable to copy Whale session ID'
        )
      }}
    />
  )
}
