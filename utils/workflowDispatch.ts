/**
 * utils/workflowDispatch.ts - GitHub Actions workflow_dispatch 动态参数 YAML 解析器
 *
 * 从 .github/workflows/*.yml 解析 on.workflow_dispatch.inputs 字段定义，
 * 供手动触发工作流时自动渲染 choice 下拉、boolean 开关、string/number 输入框与默认值。
 */

export interface WorkflowDispatchInputSpec {
  name: string
  description: string
  required: boolean
  defaultValue: string
  type: "string" | "boolean" | "choice" | "number" | "environment"
  options: string[]
}

function invalid(): never {
  throw new Error("无法可靠解析 workflow_dispatch 参数，请在 GitHub 网页核对后运行")
}

// 仅在引号和嵌套集合之外切分。不能完整理解的写法不得静默产生默认值。
function splitFlow(raw: string, separator: string): string[] {
  const parts: string[] = []
  const stack: string[] = []
  let quote = "", start = 0
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (quote) {
      if (quote === '"' && c === "\\") i++
      else if (quote === "'" && c === "'" && raw[i + 1] === "'") i++
      else if (c === quote) quote = ""
    } else if ((c === '"' || c === "'") && (!i || /[\s\[\{,:]/.test(raw[i - 1]))) quote = c
    else if (c === "[") stack.push("]")
    else if (c === "{") stack.push("}")
    else if (c === "]" || c === "}") { if (stack.pop() !== c) invalid() }
    else if (c === "#" && (!i || /\s/.test(raw[i - 1]))) {
      raw = raw.slice(0, i)
      break
    } else if (c === separator && !stack.length) {
      parts.push(raw.slice(start, i).trim())
      start = i + 1
    }
  }
  if (quote || stack.length) invalid()
  const last = raw.slice(start).trim()
  if (last || !parts.length) parts.push(last)
  return parts
}

function unquote(s: string): string {
  if (s.startsWith('"')) {
    try { return JSON.parse(s) } catch { invalid() }
  }
  if (s.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(s)) invalid()
    return s.slice(1, -1).replace(/''/g, "'")
  }
  if (/^[*&!|>\[{]/.test(s)) invalid()
  return s
}

function expandInput(line: string, indent: number, nesting = 0): string[] {
  const match = line.match(/^(?:["']?)([\w-]+)["']?\s*:\s*(.*)$/)
  if (!match) invalid()
  const [, key, value] = match
  const prefix = " ".repeat(indent) + key + ":"
  if (!value.startsWith("{")) return [prefix + value]
  if (!value.endsWith("}") || nesting > 6) invalid()
  const entries = value.slice(1, -1).trim()
  return entries ? [prefix, ...splitFlow(entries, ",").flatMap(x => expandInput(x, indent + 2, nesting + 1))] : [prefix]
}

/** 解析 workflow YAML 中的 workflow_dispatch.inputs 定义；若无 inputs 返回空数组 */
export function parseWorkflowDispatchInputs(yamlText: string): WorkflowDispatchInputSpec[] {
  const lines = String(yamlText || "").replace(/\r\n/g, "\n").split("\n")
  let dispatchIndent = -1
  let onIndent = -1
  let inputsIndent = -1
  let curInputIndent = -1
  let inOptions = false
  let optionsIndent = -1
  let current: WorkflowDispatchInputSpec | null = null
  const result: WorkflowDispatchInputSpec[] = []

  const flush = () => {
    if (current) {
      if (result.some(r => r.name === current?.name)) invalid()
      if (current.type === "choice" && (!current.options.length ||
          (current.defaultValue && !current.options.includes(current.defaultValue)))) invalid()
      if (current.type === "boolean" && current.defaultValue && !/^(true|false)$/i.test(current.defaultValue)) invalid()
      result.push(current)
      current = null
    }
    inOptions = false
    optionsIndent = -1
  }

  const block: string[] = []
  for (const rawLine of lines) {
    const text = rawLine.trim()
    if (!text || text.startsWith("#")) continue
    const depth = rawLine.length - rawLine.trimStart().length
    if (!depth) {
      onIndent = /^["']?on["']?\s*:/.test(text) ? 0 : -1
      if (onIndent === 0 && /:\s*\{/.test(text) && text.includes("workflow_dispatch")) {
        const parts = expandInput(splitFlow(text, "")[0], 0)
        const start = parts.findIndex(x => x === "  workflow_dispatch:")
        if (start < 0) invalid()
        block.push(...parts.slice(start))
      }
      continue
    }
    if (onIndent < 0) continue
    if (onIndent === 0) onIndent = depth
    if (depth === onIndent && !/^["']?workflow_dispatch["']?\s*:/.test(text)) {
      if (block.length) break
      continue
    }
    if (!block.length && depth !== onIndent) continue
    const clean = splitFlow(text, "")[0]
    if (clean.startsWith("- ")) block.push(" ".repeat(depth - onIndent + 2) + clean)
    else block.push(...expandInput(clean, depth - onIndent + 2))
  }
  for (const rawLine of block) {
    const trimmed = rawLine.trim()
    const indent = rawLine.length - trimmed.length
    if (dispatchIndent < 0) {
      if (/^workflow_dispatch\s*:$/.test(trimmed)) dispatchIndent = indent
      else if (trimmed.startsWith("workflow_dispatch:")) invalid()
      continue
    }

    // 离开 workflow_dispatch 块
    if (indent <= dispatchIndent) {
      flush()
      break
    }

    // 寻找 inputs: 键
    if (inputsIndent < 0) {
      if (/^inputs\s*:$/.test(trimmed)) {
        inputsIndent = indent
      } else invalid()
      continue
    }

    // 离开 inputs 块
    if (indent <= inputsIndent) {
      flush()
      break
    }

    // 选项数组项（- value，兼容与 options: 同缩进或更深缩进的 YAML 序列项）
    if (inOptions && current) {
      if (indent >= optionsIndent && trimmed.startsWith("- ")) {
        const val = unquote(trimmed.slice(2))
        if (val) current.options.push(val)
        continue
      }
      if (indent <= optionsIndent) {
        inOptions = false
      }
    }

    // 每个具体输入参数名（例如 version: / deploy_env:）
    if (curInputIndent < 0 || indent === curInputIndent) {
      const m = trimmed.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/)
      if (m) {
        if (m[2].trim()) invalid()
        flush()
        curInputIndent = indent
        current = {
          name: m[1],
          description: "",
          required: false,
          defaultValue: "",
          type: "string",
          options: [],
        }
        continue
      }
    }

    if (!current || indent <= curInputIndent) invalid()

    const kv = trimmed.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/)
    if (!kv) invalid()
    const key = kv[1].toLowerCase()
    const val = kv[2].trim()

    if (key === "description") {
      current.description = unquote(val)
    } else if (key === "required") {
      if (!/^(true|false)$/i.test(unquote(val))) invalid()
      current.required = unquote(val).toLowerCase() === "true"
    } else if (key === "default") {
      current.defaultValue = unquote(val)
    } else if (key === "type") {
      const t = unquote(val).toLowerCase()
      if (t === "boolean" || t === "choice" || t === "number" || t === "environment") {
        current.type = t
      } else if (t !== "string") invalid()
    } else if (key === "options") {
      if (val.startsWith("[") && val.endsWith("]")) {
        splitFlow(val.slice(1, -1), ",")
          .map((x) => unquote(x))
          .filter(Boolean)
          .forEach((opt) => current!.options.push(opt))
      } else {
        if (val) invalid()
        inOptions = true
        optionsIndent = indent
      }
    }
  }

  flush()
  return result
}
