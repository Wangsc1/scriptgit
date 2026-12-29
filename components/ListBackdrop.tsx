import { Rectangle } from "scripting"
import { BRANCH } from "../constants/theme"

/** 只延伸底色，不让末行或键盘跟着忽略安全区。 */
export function ListBackdrop({ behindKeyboard = false }: { behindKeyboard?: boolean } = {}) {
  return (
    <Rectangle
      fill={BRANCH.paper}
      ignoresSafeArea={{ regions: behindKeyboard ? "all" : "container", edges: "vertical" }}
    />
  )
}
