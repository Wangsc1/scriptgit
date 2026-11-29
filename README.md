# scriptgit v2.0

专为 iPhone **Scripting** 打造的纯远端 GitHub 管理客户端（类 GitHub 官方 App 体验），零本地克隆、零目录扫描、原生 iOS 26 Liquid Glass 交互。

## 核心功能

### 1. 仓库管理（底部「仓库」Tab）
- **直连 GitHub 账号**：自动拉取你的全部公开 / 私有 / 协作仓库，并缓存快照实现秒开；支持按 `owner/repo` 添加并浏览任意公开仓库。
- **置顶与筛选**：顶部四格概览卡（全部 / 置顶 / 公开 / 私有），搭配 iOS 26 原生分段筛选与实时搜索。
- **常用管理**：新建 GitHub 仓库（可选初始化 README）、修改简介、公开 / 私有切换、左滑置顶与删仓确认。

### 2. 类 GitHub 官方 App 仓库首页
- 顶部仓库信息卡（头像、公开/私有状态、简介、Star / Fork / 主语言 / 最近更新时间）与当前分支切换。
- 7 大远端入口：
  - **代码与文件**：多级目录钻取、分支切换、图片全屏预览、CodeMirror 6 语法高亮在线编辑并直接提交到远端分支、新建文件、从本机上传文件/照片、重命名/删除与复制 Raw 链接。
  - **提交历史与 Commit Diff**：按分支分页浏览远端提交、关键词/作者/SHA 筛选、CI 状态徽标；点进单次提交用原生液态玻璃分段栏切换「更改 / 文件」并查看逐文件词级高亮 Diff。
  - **分支与对比**：列出全部分支与保护标识、新建远端分支、切换默认分支、删除非默认分支，支持调用 GitHub Compare API 对比任意两分支提交与文件差异。
  - **Issues & Pull Requests**：筛选开放/关闭/全部、新建 Issue、Markdown 正文与评论查看、发表评论、关闭/重开；PR 详情支持切换「讨论 / 文件改动」及 Merge / Squash / Rebase 一键合并。
  - **GitHub Actions**：工作流筛选、手动触发 Dispatch、查看 Jobs/Steps 与完整日志、重跑与删除运行记录。
  - **Releases**：查看版本标签、Latest / Pre-release 标识、Markdown 更新日志与资产下载链接。
- 仓库首页下方直接渲染 `README.md` 预览。

### 3. Gist 管理（底部「Gist」Tab）
- 查看你的全部公开与私密 Gist，支持分段筛选、关键词搜索与分页加载。
- 支持新建 Gist、修改描述、使用 CodeMirror 在线编辑保存 Gist 文件、新增/重命名/删除文件、复制 Raw / 网页链接与删除 Gist。

### 4. 设置与桌面小组件（底部「设置」Tab & Widget）
- GitHub PAT 保存在系统 Keychain，支持账号实时验证与一键清理远端缓存。
- 桌面与锁屏小组件直接读取缓存展示仓库统计与最近更新列表。

## 导入与使用

1. 在 iPhone 的 **Scripting** 中导入本仓库：`https://github.com/Wangsc1/scriptgit`。
2. 打开「设置」Tab，填入 GitHub Personal Access Token（建议授予 `repo`、`gist`、`workflow` 及按需的 `delete_repo` 权限）并验证保存。
3. 返回「仓库」或「Gist」Tab 下拉刷新即可使用。
