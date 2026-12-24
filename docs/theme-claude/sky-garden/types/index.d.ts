// at = lúc cảnh hiện ra, out = lúc bắt đầu tan (mili giây), null khi chưa tan
export type Scene = { at: number; out: number | null } | null

// Cảnh đang có trên ô nhập: trời đêm hoặc màn ăn mừng,
// shrink = số dòng đã thu lại khi đóng hẳn
export type Stage = { sky: Scene; party: Scene; shrink: number }

declare module 'claude-code' {
  interface PluginState {
    'sky-garden': {
      stage: Stage
      // true khi người dùng tắt cảnh bằng /sky
      isHidden: boolean
    }
  }
}
