import type {
  WhaleUninstallCommitPlanResult,
  WhaleUninstallFinishAction,
  WhaleUninstallPlan,
  WhaleUninstallRunStepArgs,
  WhaleUninstallStep
} from '../../../shared/uninstall/whale-uninstall-types'

export type WhaleUninstallApi = {
  /** Reopening Settings replays the result of a completed cleanup. */
  getPlan: () => Promise<WhaleUninstallPlan & { completed?: true }>
  /** Revalidate and run the entire confirmed plan, or ask to reconfirm. */
  commitPlan: (
    planId: string,
    onProgress: (plan: WhaleUninstallPlan, step: WhaleUninstallStep) => void
  ) => Promise<WhaleUninstallCommitPlanResult>
  /** Runs one step and returns the whole plan with that step's entries updated. */
  runStep: (
    args: WhaleUninstallRunStepArgs & { planId: string }
  ) => Promise<WhaleUninstallCommitPlanResult>
  finish: (action: WhaleUninstallFinishAction, planId: string) => Promise<WhaleUninstallPlan | null>
}
