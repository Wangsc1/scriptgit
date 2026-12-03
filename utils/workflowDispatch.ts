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

function stripInlineYamlComment(raw: string): string {
  const s = String(raw || "").trim()
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle && s[i - 1] !== "\\") inDouble = !inDouble
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i).trim()
    }
  }
  return s
}

function unquote(raw: string): string {
  const s = stripInlineYamlComment(raw)
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1)
  }
  return s
}

/** 解析 workflow YAML 中的 workflow_dispatch.inputs 定义；若无 inputs 返回空数组 */
export function parseWorkflowDispatchInputs(yamlText: string): WorkflowDispatchInputSpec[] {
  const lines = String(yamlText || "").replace(/\r\n/g, "\n").split("\n")
  let dispatchIndent = -1
  let inputsIndent = -1
  let curInputIndent = -1
  let inOptions = false
  let optionsIndent = -1
  let current: WorkflowDispatchInputSpec | null = null
  const result: WorkflowDispatchInputSpec[] = []

  const flush = () => {
    if (current) {
      result.push(current)
      current = null
    }
    inOptions = false
    optionsIndent = -1
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const indent = rawLine.match(/^(\s*)/)?.[1].length ?? 0

    // 寻找 workflow_dispatch: 键
    if (dispatchIndent < 0) {
      if (/^workflow_dispatch\s*:/i.test(trimmed)) {
        dispatchIndent = indent
      }
      continue
    }

    // 离开 workflow_dispatch 块
    if (indent <= dispatchIndent) {
      flush()
      break
    }

    // 寻找 inputs: 键
    if (inputsIndent < 0) {
      if (/^inputs\s*:/i.test(trimmed)) {
        inputsIndent = indent
      }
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

    if (!current || indent <= curInputIndent) continue

    const kv = trimmed.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const val = kv[2].trim()

    if (key === "description") {
      current.description = unquote(val)
    } else if (key === "required") {
      current.required = unquote(val).toLowerCase() === "true"
    } else if (key === "default") {
      current.defaultValue = unquote(val)
    } else if (key === "type") {
      const t = unquote(val).toLowerCase()
      if (t === "boolean" || t === "choice" || t === "number" || t === "environment") {
        current.type = t
      } else {
        current.type = "string"
      }
    } else if (key === "options") {
      if (val.startsWith("[") && val.endsWith("]")) {
        val
          .slice(1, -1)
          .split(",")
          .map((x) => unquote(x))
          .filter(Boolean)
          .forEach((opt) => current!.options.push(opt))
      } else {
        inOptions = true
        optionsIndent = indent
      }
    }
  }

  flush()
  return result
}
