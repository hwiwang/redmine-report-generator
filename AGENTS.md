# AGENTS.md — Redmine Engineering Report Studio 工程与组件协作规范

本文件定义了本项目的前端组件白名单、封装层边界与非 UI 核心契约。所有 AI Agent 与开发者在新增或修改前端功能时必须严格遵守。

---

## 1. 架构概览与构建边界

- **后端引擎**：`src/`（Node.js 24 + TypeScript + Express + ExcelJS + docx-templates + Puppeteer + Sharp）。
- **Web / PWA 工作台前端**：`web/`（React 19 + TypeScript + Vite 7 + Tailwind CSS v4）。
  - 静态构建产物输出至 `dist/public/`（已纳入 `.gitignore`，禁止提交压缩产物）。
  - 静态 PWA 资源（`icons/`, `manifest.webmanifest`, `sw.js`）位于 `web/public/`。
  - Express 静态托管（`src/server/index.ts`）、Docker 镜像（`deploy/Dockerfile`）与 Windows SEA 单文件打包（`scripts/build-sea.ts`）统一消费 `dist/public/`。
- **Redmine 服务端插件**：`redmine-plugin/redmine_engineering_report/`（Ruby on Rails），仅通过 `/api/*` 与后端通信，不依赖任何 Web 前端静态文件。

---

## 2. 标准 UI 原语白名单（锁版本与封装层铁律）

### 铁律
1. **禁止从零手写复杂交互原语**：严禁手写原生 HTML5 Drag & Drop、自定义日期选择器、自定义定位 Tooltip/Popover、阻塞式 `window.alert` / `window.confirm` / `window.prompt`。
2. **唯一封装出口**：`web/src/features/**` 业务模块**只能**从 `@/components/ui` 引入组件，**禁止**直接 `import` 下表中的第三方 UI 库，也**禁止**依赖或覆写第三方库内部未公开的 DOM 结构/类名。
3. **不引入无关组件**：本项目无短信/TOTP 验证码场景，禁止引入 `input-otp` 等无关依赖。

### 锁定的标准组件白名单

| 类别 | 锁定包与主版本 | 唯一封装层 (`web/src/components/ui/`) | 适用场景 |
|---|---|---|---|
| 消息弹窗 | `sonner` (`^2.0.8`, MIT) | `Toaster.tsx` (`AppToaster`, `notify`) | 所有非阻塞成功/报错/提示与后台导出完成通知 |
| 模态与确认弹窗 | 原生 HTML `<dialog>` (`showModal()`) | `Dialog.tsx` (`ModalDialog`, `ConfirmDialog`, `PromptDialog`) | 数据源管理、导出进度、删除确认、方案命名（禁止再套第三方 focus-trap 或 `role="dialog"`） |
| 拖拽排序 | `@dnd-kit/core` (`^6.3.1`) + `@dnd-kit/sortable` (`^10.0.0`) + `@dnd-kit/utilities` (`^3.2.2`) | `DndPrimitives.tsx` | 12 列模板设计器跨行/同行/整行拖拽、Excel 自定义导出列拖拽排序 |
| 数据表格 & 虚拟滚动 | `@tanstack/react-table` (`^9.3.8`) + `@tanstack/react-virtual` (`^3.15.4`) | `DataTable.tsx` | 台账预览表排序（`Intl.Collator` + `aria-sort`）、列显隐、行勾选、超 80 行自动虚拟滚动 |
| 日期区间 | `react-day-picker` (`^10.0.3`) + `date-fns` (`^4.4.0`) | `DateRangePicker.tsx` | 高级筛选「创建日期范围」与快捷区间 |
| 气泡与浮层定位 | `@floating-ui/react` (`^0.27.20`) | `Tooltip.tsx`, `Popover.tsx` | 操作提示气泡、日期选择器浮层、列显隐菜单、自定义属性溢出预览（统一通过 `FloatingPortal` 渲染） |
| JSON 拖放导入 | `react-dropzone` (`^20.2.3`) | `JsonDropzone.tsx` | 本地方案 JSON 与设计器模板 JSON 导入 |
| 数字滚动动效 | `@number-flow/react` (`^0.6.2`) | `AnimatedNumber.tsx` | 4 张 KPI 指标卡与导出进度百分比（自动尊重 `prefers-reduced-motion`） |

### 视觉与无障碍约束
- 保持工程深蓝（`#1b365d` / `--color-brand-900`）紧凑工作台风格，统一在 `web/src/styles/index.css` 维护设计 Token。
- 表格排序必须把 `<button type="button" aria-description="Sortable">` 放在 `<th scope="col">` 内，仅对当前排序列设置 `aria-sort="ascending" | "descending"`。
- 破坏性确认弹窗（`ConfirmDialog`）默认将 `autoFocus` 放在「取消」按钮上。

---

## 3. 非 UI 核心契约（禁止破坏向后兼容）

### 3.1 后端 API 契约（`src/server/routes.ts`）
- 认证与会话（HttpOnly `rrs_session` Cookie，`credentials: 'same-origin'`）：
  - `GET /api/auth/status`
  - `POST /api/auth/test`
  - `POST /api/auth/login`
  - `POST /api/auth/logout`
  - 任意接口返回 `HTTP 401` 必须立即清空前端内存会话并回退至 `AuthGate`。
- 元数据与目录：
  - `GET /api/metadata`
  - `GET /api/profiles`
  - `GET /api/excel-templates`
- 预览与导出：
  - `POST /api/preview/issues`（请求体 `{ filter, page, pageSize }`，支持 `pageSize: 50 | 100 | 'all'`）
  - `POST /api/preview/html`（返回 HTML 文本，响应头携带 `X-Preview-Total` 与 `X-Preview-Shown`）
  - `POST /api/reports/generate`（队列满返回 `HTTP 429` 及 `Retry-After` 秒数）
  - `GET /api/reports/jobs/:jobId`（轮询导出进度与下载链接）
  - `GET /api/reports/jobs/:jobId/download/:filename`
  - `GET /api/media/:attachmentId`

### 3.2 客户端本地存储契约（`web/src/lib/storage.ts`）
严禁更改以下键名或破坏既有 JSON 结构：
- `localStorage['rrs_connections_v2']`：本机保存的 Redmine 服务器列表；若 `sessionOnly === true`，**严禁**将 `password` 或 `apiKey` 写入 `localStorage`。
- `sessionStorage['rrs_session_secrets_v1']`：仅存放公用电脑模式下的当次会话凭据。
- `localStorage['rrs_presets_v1']`：按规范化 `redmineUrl` 隔离的个人报告方案。

### 3.3 模板与跨端互通契约（Web 工作台 ↔ Redmine 插件）
- 设计器布局 JSON 必须严格保持 `version: 1` 及 `page / cardHeader / cardRows` 结构（与 `src/server/routes.ts` 中 `templateLayoutSchema` 一致）。
- Web 工作台导出的方案 JSON 必须与 Redmine 插件 `EngineeringReportTemplate.import_from_json`（识别 `templateLayout` / `columns` / `options`）保持互通兼容。
- `DEFAULT_COVER_SIGNATURES = ['编制 / Prepared By', '审核 / Reviewed By', '批准 / Approved By']`。

### 3.4 行勾选导出行为约定
- 在预览表勾选问题后，仅通过显式上下文操作栏提供「仅导出所选」「填入指定编号」「清空选择」；顶部主按钮「生成并导出报告」默认始终导出全部筛选结果，避免用户误导出子集。

### 3.5 PWA 缓存安全红线
- `web/public/sw.js` **绝对禁止**缓存任何 `/api/*` 请求（含鉴权、问题数据、媒体代理和报告下载）。

---

## 4. 变更验收命令

每次修改前端或构建配置后，必须确保以下命令全部通过：

```bash
npm run build   # 后端 TS 检查 + 前端 TS 检查 + Vite 生产构建到 dist/public/
npm test        # 后端与前端全部 Vitest 单元测试
```
