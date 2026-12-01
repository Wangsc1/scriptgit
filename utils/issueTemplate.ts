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

/** 轻量解析 GitHub YAML Issue Form（.github/ISSUE_TEMPLATE/*.yml） */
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
  let curType = ""
  let curLabel = ""
  let curDesc = ""
  let curPlaceholder = ""
  let curOptions: string[] = []
  let inOptions = false
  let inBlockScalar = false
  let blockIndent = 0
  let blockTarget: "markdown" | "description" | "value" | "" = ""
  let blockBuf: string[] = []

  const flushBlock = () => {
    if (!inBlockScalar) return
    const text = blockBuf.join("\n").trim()
    if (text) {
      if (blockTarget === "markdown") guides.push(text)
      else if (blockTarget === "description") curDesc = text
    }
    inBlockScalar = false
    blockTarget = ""
    blockBuf = []
  }

  const flushField = () => {
    flushBlock()
    if (!curType || curType === "markdown") {
      curType = ""
      curLabel = ""
      curDesc = ""
      curPlaceholder = ""
      curOptions = []
      inOptions = false
      return
    }
    if (curLabel) {
      const parts: string[] = [`### ${curLabel}`]
      if (curOptions.length > 0) {
        parts.push(`<!-- 可选：${curOptions.join(" / ")} -->`)
      } else if (curPlaceholder) {
        parts.push(`<!-- 例如：${curPlaceholder} -->`)
      } else if (curDesc) {
        parts.push(`<!-- ${curDesc.replace(/\s+/g, " ").slice(0, 120)} -->`)
      }
      parts.push("")
      sections.push(parts.join("\n"))
    }
    curType = ""
    curLabel = ""
    curDesc = ""
    curPlaceholder = ""
    curOptions = []
    inOptions = false
  }

  for (const line of lines) {
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0
    const trimmed = line.trim()

    if (inBlockScalar) {
      if (trimmed === "" || indent >= blockIndent) {
        blockBuf.push(trimmed === "" ? "" : line.slice(Math.min(line.length, blockIndent)))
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

    // body 内部字段解析
    if (indent <= 2 && /^-\s+type\s*:/i.test(trimmed)) {
      flushField()
      curType = unquoteYaml(trimmed.replace(/^-\s+type\s*:/i, "")).toLowerCase()
      continue
    }
    if (/^type\s*:/i.test(trimmed) && indent <= 4) {
      curType = unquoteYaml(trimmed.replace(/^type\s*:/i, "")).toLowerCase()
      continue
    }
    if (/^options\s*:/i.test(trimmed)) {
      inOptions = true
      continue
    }
    if (inOptions) {
      if (trimmed.startsWith("- ")) {
        const opt = unquoteYaml(trimmed.slice(2))
        if (opt && !/^label\s*:/i.test(opt)) curOptions.push(opt)
        else if (/^label\s*:/i.test(opt)) curOptions.push(unquoteYaml(opt.replace(/^label\s*:/i, "")))
        continue
      } else if (indent <= 6) {
        inOptions = false
      }
    }
    if (/^label\s*:/i.test(trimmed)) {
      curLabel = unquoteYaml(trimmed.replace(/^label\s*:/i, ""))
      continue
    }
    if (/^placeholder\s*:/i.test(trimmed)) {
      curPlaceholder = unquoteYaml(trimmed.replace(/^placeholder\s*:/i, ""))
      continue
    }
    if (/^description\s*:/i.test(trimmed)) {
      const rest = trimmed.replace(/^description\s*:/i, "").trim()
      if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
        inBlockScalar = true
        blockIndent = indent + 2
        blockTarget = "description"
        blockBuf = []
      } else {
        curDesc = unquoteYaml(rest)
      }
      continue
    }
    if (/^value\s*:/i.test(trimmed) && curType === "markdown") {
      const rest = trimmed.replace(/^value\s*:/i, "").trim()
      if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
        inBlockScalar = true
        blockIndent = indent + 2
        blockTarget = "markdown"
        blockBuf = []
      } else {
        const v = unquoteYaml(rest)
        if (v) guides.push(v)
      }
      continue
    }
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

/** 解析 Markdown Frontmatter Issue 模板（.github/ISSUE_TEMPLATE/*.md） */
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
  for (const line of fm.split("\n")) {
    const trimmed = line.trim()
    if (/^name\s*:/i.test(trimmed)) name = unquoteYaml(trimmed.replace(/^name\s*:/i, ""))
    else if (/^about\s*:/i.test(trimmed)) description = unquoteYaml(trimmed.replace(/^about\s*:/i, ""))
    else if (/^title\s*:/i.test(trimmed)) title = unquoteYaml(trimmed.replace(/^title\s*:/i, ""))
    else if (/^labels\s*:/i.test(trimmed)) {
      const rest = trimmed.replace(/^labels\s*:/i, "").trim().replace(/^\[|\]$/g, "")
      rest.split(",").map((s) => unquoteYaml(s)).filter(Boolean).forEach((l) => labels.push(l))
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
