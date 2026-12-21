export const WHALE_EDITOR_SAVE_DIRTY_FILES_EVENT = 'whale:editor-save-dirty-files'
export const WHALE_EDITOR_PREPARE_HOT_EXIT_EVENT = 'whale:editor-prepare-hot-exit'

export type EditorSaveDirtyFilesDetail = {
  claim: () => void
  resolve: () => void
  reject: (message: string) => void
}

export type EditorPrepareHotExitDetail = EditorSaveDirtyFilesDetail
