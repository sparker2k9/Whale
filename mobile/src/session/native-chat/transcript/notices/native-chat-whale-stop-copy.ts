import type { NativeChatWhaleStopSay } from '../../../../../../src/shared/native-chat/transcript/continuation/native-chat-whale-stop-words'
import type { Translate } from '../../../../i18n/mobile-i18n'

export function nativeChatWhaleStopSay(t: Translate): NativeChatWhaleStopSay {
  return (id, machine) => {
    const copy = {
      update: () =>
        t(
          'chat.whaleStop.update',
          'Whale on {{machine}} restarted for an update while this response was in progress.',
          { machine }
        ),
      quit: () =>
        t(
          'chat.whaleStop.quit',
          'Whale on {{machine}} was closed while this response was in progress.',
          { machine }
        ),
      crash: () =>
        t(
          'chat.whaleStop.crash',
          'Whale on {{machine}} stopped unexpectedly while this response was in progress.',
          { machine }
        ),
      reboot: () =>
        t('chat.whaleStop.reboot', '{{machine}} restarted while this response was in progress.', {
          machine
        }),
      rebootUnnamed: () =>
        t(
          'chat.whaleStop.rebootUnnamed',
          'The remote server restarted while this response was in progress.'
        ),
      remote: () =>
        t(
          'chat.whaleStop.remote',
          'Whale on {{machine}} stopped while this response was in progress.',
          { machine }
        ),
      canContinue: () => t('chat.whaleStop.canContinue', 'You can continue in this conversation.'),
      unnamedServer: () => t('chat.whaleStop.unnamedServer', 'the remote server')
    }
    return copy[id]()
  }
}
