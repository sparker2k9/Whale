import { ipcRenderer } from 'electron'
import type {
  WhaleUninstallCommitPlanResult,
  WhaleUninstallFinishAction,
  WhaleUninstallPlan,
  WhaleUninstallRunStepArgs,
  WhaleUninstallStep
} from '../../../shared/uninstall/whale-uninstall-types'
import type { PreloadApi } from '../../api-types'

export const whaleUninstallApi = {
  getPlan: (): Promise<WhaleUninstallPlan> => ipcRenderer.invoke('whaleUninstall:getPlan'),
  commitPlan: async (planId, onProgress): Promise<WhaleUninstallCommitPlanResult> => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      plan: WhaleUninstallPlan,
      step: WhaleUninstallStep
    ): void => {
      if (plan.planId === planId) {
        onProgress(plan, step)
      }
    }
    ipcRenderer.on('whaleUninstall:progress', listener)
    try {
      return await ipcRenderer.invoke('whaleUninstall:commitPlan', planId)
    } finally {
      ipcRenderer.removeListener('whaleUninstall:progress', listener)
    }
  },
  runStep: (
    args: WhaleUninstallRunStepArgs & { planId: string }
  ): Promise<WhaleUninstallCommitPlanResult> => ipcRenderer.invoke('whaleUninstall:runStep', args),
  finish: (
    action: WhaleUninstallFinishAction,
    planId: string
  ): Promise<WhaleUninstallPlan | null> =>
    ipcRenderer.invoke('whaleUninstall:finish', action, planId)
} satisfies PreloadApi['whaleUninstall']
