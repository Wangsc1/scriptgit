/** GitHub Raw URL for a branch file; never includes authentication or local bytes. */
export function rawFileUrl(fullName: string | null, branch: string | null, path: string): string {
  if (!fullName || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || fullName.split("/").some(part => part === "." || part === "..")) {
    throw new Error("未关联 GitHub 仓库，无法复制 Raw 链接")
  }
  if (!branch || !branch.trim() || /[\\\x00-\x1f\x7f]/.test(branch)) throw new Error("当前没有可用分支，无法复制 Raw 链接")
  const branchParts = branch.trim().split("/")
  if (branchParts.some(part => !part || part === "." || part === "..")) throw new Error("当前没有可用分支，无法复制 Raw 链接")
  const parts = path.split("/")
  if (parts.some(part => !part || part === "." || part === ".." || /[\\\x00-\x1f\x7f]/.test(part))) throw new Error("文件路径无效，无法复制链接")
  // Explicit refs/heads avoids a same-named tag taking precedence over the branch; preserve '/' separators across branch segments.
  return `https://raw.githubusercontent.com/${fullName}/refs/heads/${branchParts.map(encodeURIComponent).join("/")}/${parts.map(encodeURIComponent).join("/")}`
}

/** GitHub web directory URL (/tree/<ref>/<dirPath>); safe for directories since raw.githubusercontent.com returns 404 for trees. */
export function repoTreeUrl(fullName: string | null, branch: string | null, dirPath: string): string {
  if (!fullName || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || fullName.split("/").some(part => part === "." || part === "..")) {
    throw new Error("未关联 GitHub 仓库，无法复制目录链接")
  }
  if (!branch || !branch.trim() || /[\\\x00-\x1f\x7f]/.test(branch)) throw new Error("当前没有可用分支，无法复制目录链接")
  const branchParts = branch.trim().split("/")
  if (branchParts.some(part => !part || part === "." || part === "..")) throw new Error("当前没有可用分支，无法复制目录链接")
  const cleanDir = String(dirPath || "").replace(/^\/+|\/+$/g, "")
  if (!cleanDir) {
    return `https://github.com/${fullName}/tree/${branchParts.map(encodeURIComponent).join("/")}`
  }
  const parts = cleanDir.split("/")
  if (parts.some(part => !part || part === "." || part === ".." || /[\\\x00-\x1f\x7f]/.test(part))) {
    throw new Error("目录路径无效，无法复制链接")
  }
  return `https://github.com/${fullName}/tree/${branchParts.map(encodeURIComponent).join("/")}/${parts.map(encodeURIComponent).join("/")}`
}

/** GitHub web file URL (/blob/<ref>/<filePath>); works for both branches and tags. */
export function repoBlobUrl(fullName: string | null, ref: string | null, filePath: string): string {
  if (!fullName || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || fullName.split("/").some(part => part === "." || part === "..")) {
    throw new Error("未关联 GitHub 仓库，无法复制文件链接")
  }
  if (!ref || !ref.trim() || /[\\\x00-\x1f\x7f]/.test(ref)) throw new Error("当前没有可用分支或标签，无法复制文件链接")
  const refParts = ref.trim().split("/")
  if (refParts.some(part => !part || part === "." || part === "..")) throw new Error("当前没有可用分支或标签，无法复制文件链接")
  const cleanFile = String(filePath || "").replace(/^\/+|\/+$/g, "")
  const parts = cleanFile.split("/")
  if (!cleanFile || parts.some(part => !part || part === "." || part === ".." || /[\\\x00-\x1f\x7f]/.test(part))) {
    throw new Error("文件路径无效，无法复制链接")
  }
  return `https://github.com/${fullName}/blob/${refParts.map(encodeURIComponent).join("/")}/${parts.map(encodeURIComponent).join("/")}`
}

/** 基于当前软链所在目录解析相对/绝对目标路径；若逃逸出仓库根目录则返回 null */
export function resolveSymlinkTarget(symlinkPath: string, target: string): string | null {
  const raw = String(target || "").trim()
  if (!raw || /[\\\x00-\x1f\x7f]/.test(raw)) return null
  const baseSegs = String(symlinkPath || "")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
  if (baseSegs.length > 0) baseSegs.pop()
  const stack = raw.startsWith("/") ? [] : [...baseSegs]
  for (const seg of raw.split("/")) {
    if (!seg || seg === ".") continue
    if (seg === "..") {
      if (stack.length === 0) return null
      stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack.length > 0 ? stack.join("/") : null
}
