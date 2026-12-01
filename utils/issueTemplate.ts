/**
 * utils/issueTemplate.ts - 解析 GitHub Issue 模板（.yml YAML Issue Forms 与 .md Frontmatter）
 */

export interface ParsedIssueTemplate {
  name: string
  description?: string
  title: string
  body: string
  guideText?: string
  labels: string[]
}

function unquoteYaml(val: string): string {
  const s = val.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"')
  }
  return s
}

/** 轻量解析 GitHub YAML Issue Form（.github/ISSUE_TEMPLATE/*.yml，兼容 2/4 空格缩进与任意键顺序） */
export function parseYamlIssueTemplate(raw: string): ParsedIssueTemplate {
  const lines = String(raw || "").replace(/\r\n/g, "\n").split("\n")
  let name = ""
  let description = ""
  let title = ""
  const labels: string[] = []
  const guides: string[] = []
  const sections: string[] = []

  let inBody = false
  let inTopLabels = false
  let itemBaseIndent: number | null = null
  let inItem = false
  let curType = ""
  let curLabel = ""
  let curDesc = ""
  let curPlaceholder = ""
  let curValue = ""
  let curOptions: string[] = []
  let inOptions = false
  let optionsIndent = 0
  let inBlockScalar = false
  let blockIndent = 0
  let blockTarget: "description" | "value" | "" = ""
  let blockBuf: string[] = []

  const flushBlock = () => {
    if (!inBlockScalar) return
    const text = blockBuf.join("\n").trim()
    if (text) {
      if (blockTarget === "value") curValue = text
      else if (blockTarget === "description") curDesc = text
    }
    inBlockScalar = false
    blockTarget = ""
    blockBuf = []
  }

  const flushField = () => {
    flushBlock()
    if (!inItem) return
    if (curType === "markdown") {
      if (curValue) guides.push(curValue)
    } else if (curLabel) {
      const parts: string[] = [`### ${curLabel}`]
      if (curValue) {
        parts.push(curValue)
      } else if (curOptions.length > 0) {
        parts.push(`<!-- 可选：${curOptions.join(" / ")} -->`)
      } else if (curPlaceholder) {
        parts.push(`<!-- 例如：${curPlaceholder} -->`)
      } else if (curDesc) {
        parts.push(`<!-- ${curDesc.replace(/\s+/g, " ").slice(0, 120)} -->`)
      }
      parts.push("")
      sections.push(parts.join("\n"))
    }
    inItem = false
    curType = ""
    curLabel = ""
    curDesc = ""
    curPlaceholder = ""
    curValue = ""
    curOptions = []
    inOptions = false
  }

  const parseFieldKeyValue = (kvText: string, baseLineIndent: number) => {
    if (/^type\s*:/i.test(kvText)) {
      curType = unquoteYaml(kvText.replace(/^type\s*:/i, "")).toLowerCase()
    } else if (/^options\s*:/i.test(kvText)) {
      inOptions = true
      optionsIndent = baseLineIndent
    } else if (/^label\s*:/i.test(kvText)) {
      curLabel = unquoteYaml(kvText.replace(/^label\s*:/i, ""))
    } else if (/^placeholder\s*:/i.test(kvText)) {
      curPlaceholder = unquoteYaml(kvText.replace(/^placeholder\s*:/i, ""))
    } else if (/^description\s*:/i.test(kvText)) {
      const rest = kvText.replace(/^description\s*:/i, "").trim()
      if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
        inBlockScalar = true
        blockIndent = baseLineIndent + 2
        blockTarget = "description"
        blockBuf = []
      } else {
        curDesc = unquoteYaml(rest)
      }
    } else if (/^value\s*:/i.test(kvText)) {
      const rest = kvText.replace(/^value\s*:/i, "").trim()
      if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
        inBlockScalar = true
        blockIndent = baseLineIndent + 2
        blockTarget = "value"
        blockBuf = []
      } else {
        curValue = unquoteYaml(rest)
      }
    }
  }

  for (const line of lines) {
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0
    const trimmed = line.trim()

    if (inBlockScalar) {
      if (trimmed === "") {
        blockBuf.push("")
        continue
      }
      if (indent >= blockIndent) {
        blockBuf.push(line.slice(Math.min(line.length, blockIndent)))
        continue
      } else {
        flushBlock()
      }
    }

    if (!trimmed || trimmed.startsWith("#")) continue

    if (!inBody) {
      if (indent === 0) inTopLabels = false
      if (indent === 0 && /^body\s*:/i.test(trimmed)) {
        inBody = true
        continue
      }
      if (indent === 0 && /^name\s*:/i.test(trimmed)) {
        name = unquoteYaml(trimmed.replace(/^name\s*:/i, ""))
        continue
      }
      if (indent === 0 && /^description\s*:/i.test(trimmed)) {
        description = unquoteYaml(trimmed.replace(/^description\s*:/i, ""))
        continue
      }
      if (indent === 0 && /^title\s*:/i.test(trimmed)) {
        title = unquoteYaml(trimmed.replace(/^title\s*:/i, ""))
        continue
      }
      if (indent === 0 && /^labels\s*:/i.test(trimmed)) {
        const rest = trimmed.replace(/^labels\s*:/i, "").trim()
        if (rest.startsWith("[") && rest.endsWith("]")) {
          rest
            .slice(1, -1)
            .split(",")
            .map((s) => unquoteYaml(s))
            .filter(Boolean)
            .forEach((l) => labels.push(l))
        } else if (rest) {
          labels.push(unquoteYaml(rest))
        } else {
          inTopLabels = true
        }
        continue
      }
      if (inTopLabels && trimmed.startsWith("- ")) {
        const val = unquoteYaml(trimmed.slice(2))
        if (val) labels.push(val)
        continue
      }
      continue
    }

    // 若遇到顶层其他键（indent === 0 且非列表项），结束 body 解析
    if (indent === 0 && !trimmed.startsWith("-")) {
      flushField()
      inBody = false
      continue
    }

    // body 下的字段列表项边界（自适应 0/2/4 空格缩进，且不强制要求 type: 排在第一行）
    if (/^-\s+/.test(trimmed) && (itemBaseIndent === null || indent === itemBaseIndent)) {
      itemBaseIndent = indent
      flushField()
      inItem = true
      const afterDash = trimmed.replace(/^-\s+/, "")
      parseFieldKeyValue(afterDash, indent + 2)
      continue
    }

    if (inOptions) {
      if (indent > optionsIndent && trimmed.startsWith("- ")) {
        const opt = unquoteYaml(trimmed.slice(2))
        if (opt && !/^label\s*:/i.test(opt)) curOptions.push(opt)
        else if (/^label\s*:/i.test(opt)) curOptions.push(unquoteYaml(opt.replace(/^label\s*:/i, "")))
        continue
      } else if (indent <= optionsIndent) {
        inOptions = false
      }
    }

    parseFieldKeyValue(trimmed, indent)
  }

  flushField()

  return {
    name: name || "新建 Issue",
    description: description || undefined,
    title,
    body: sections.join("\n").trim(),
    guideText: guides.join("\n\n").trim() || undefined,
    labels,
  }
}

/** 解析 Markdown Frontmatter Issue 模板（.github/ISSUE_TEMPLATE/*.md，支持单行与多行 labels 列表） */
export function parseMarkdownIssueTemplate(raw: string): ParsedIssueTemplate {
  const text = String(raw || "").replace(/\r\n/g, "\n")
  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!fmMatch) {
    return { name: "新建 Issue", title: "", body: text.trim(), labels: [] }
  }
  const fm = fmMatch[1]
  const body = fmMatch[2].trim()
  let name = ""
  let description = ""
  let title = ""
  const labels: string[] = []
  let inLabelsList = false
  for (const line of fm.split("\n")) {
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    if (indent === 0) inLabelsList = false
    if (/^name\s*:/i.test(trimmed)) name = unquoteYaml(trimmed.replace(/^name\s*:/i, ""))
    else if (/^about\s*:/i.test(trimmed)) description = unquoteYaml(trimmed.replace(/^about\s*:/i, ""))
    else if (/^title\s*:/i.test(trimmed)) title = unquoteYaml(trimmed.replace(/^title\s*:/i, ""))
    else if (/^labels\s*:/i.test(trimmed)) {
      const rest = trimmed.replace(/^labels\s*:/i, "").trim()
      if (!rest) {
        inLabelsList = true
      } else {
        rest.replace(/^\[|\]$/g, "").split(",").map((s) => unquoteYaml(s)).filter(Boolean).forEach((l) => labels.push(l))
      }
    } else if (inLabelsList && trimmed.startsWith("- ")) {
      const lbl = unquoteYaml(trimmed.slice(2))
      if (lbl) labels.push(lbl)
    }
  }
  return {
    name: name || "新建 Issue",
    description: description || undefined,
    title,
    body,
    labels,
  }
}
