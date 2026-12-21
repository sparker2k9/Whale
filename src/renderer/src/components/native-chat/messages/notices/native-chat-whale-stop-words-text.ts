import { translate } from '@/i18n/i18n'
import {
  NATIVE_CHAT_WHALE_STOP_COPY as COPY,
  type NativeChatWhaleStopCopyId,
  type NativeChatWhaleStopSay
} from '../../../../../../shared/native-chat/transcript/continuation/native-chat-whale-stop-words'

const PIECES: Record<NativeChatWhaleStopCopyId, (machine: string | undefined) => string> = {
  update: (machine) =>
    translate('components.native-chat.notices.whaleStopUpdate', COPY.update, { machine }),
  quit: (machine) =>
    translate('components.native-chat.notices.whaleStopQuit', COPY.quit, { machine }),
  crash: (machine) =>
    translate('components.native-chat.notices.whaleStopCrash', COPY.crash, { machine }),
  reboot: (machine) =>
    translate('components.native-chat.notices.whaleStopReboot', COPY.reboot, { machine }),
  rebootUnnamed: () =>
    translate('components.native-chat.notices.whaleStopRebootUnnamed', COPY.rebootUnnamed),
  remote: (machine) =>
    translate('components.native-chat.notices.whaleStopRemote', COPY.remote, { machine }),
  canContinue: () =>
    translate('components.native-chat.notices.whaleStopCanContinue', COPY.canContinue),
  unnamedServer: () =>
    translate('components.native-chat.notices.whaleStopUnnamedServer', COPY.unnamedServer)
}

export const sayNativeChatWhaleStopTranslated: NativeChatWhaleStopSay = (id, machine) =>
  PIECES[id](machine)
