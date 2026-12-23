/** 代码增删使用独立的语义色，不改变页面和导航的黑白主题。 */
export const CHANGE = {
  added: "systemGreen",
  removed: "systemRed",
  modified: "systemOrange",
} as const

export const COMMIT_DIFF = {
  addFg: { light: "#007955", dark: "#71e6b2" },
  delFg: { light: "#bf363b", dark: "#ff8984" },
  addBg: { light: "#dbf6e8", dark: "#174335" },
  delBg: { light: "#ffedeb", dark: "#3e2525" },
  lineNoFg: { light: "#66756f", dark: "#a0afa9" },
  codeFg: { light: "#15221e", dark: "#f3f8f6" },
} as const
