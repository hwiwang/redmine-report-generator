# Redmine 服务端插件架构与接口契约（v2.0.0）

本项目已实现 **Node.js Report Engine Sidecar + Redmine Ruby 插件 (`redmine_engineering_report` v2.0.0)** 的完整联动，兼容 **Redmine 4.x ~ 7.x**（Rails 5.2 ~ 7.2+ / Zeitwerk 自动加载）。

## 1. 集成架构

1. **Report Engine Sidecar**：独立部署在 Redmine 同机或 VPS/Docker 内网（例如 `http://report-engine:3100`），负责：
   - 拉取 Redmine 元数据、Issues（含 `rawQueryParams` 白名单透传与超过 80 条 `issueIds` 自动分片）与历史备注；
   - 照片 EXIF 纠正、压缩与 LRU 磁盘缓存；
   - 渲染 Excel（默认双 Sheet / 声明式模板 / 内存态 `customExcelLayout`）、Word（含 `singleIssueMode` 精简单条卡片）与 PDF（默认模板 / `singleIssueMode` / 沙箱化 `customHtmlTemplate` + `customCss`）。
2. **Redmine 插件 (`redmine_engineering_report` v2.0.0)**：
   - **原生视图钩子**：
     - `view_issues_index_bottom` → 注入列表页右上角 `.contextual` / `.drdn-items` 按钮，无损序列化 `@query`（已保存 `query_id` 或临时未保存筛选与排序 `raw_query_params`）及页面勾选 `ids[]`；
     - `view_issues_show_details_bottom` → 注入单 Issue 详情页右上角按钮（默认 `single_issue=1`）；
     - `view_issues_context_menu_end` → 注入右键菜单 `<li class="folder">` 子菜单（常用格式 + 匹配的自定义模板一键直出 +「自定义导出配置...」）。
   - **统一导出弹窗**：动态拉取引擎 `GET /api/profiles` 与 `GET /api/excel-templates`，合并数据库自定义模板，内置进度条轮询与代理下载。
   - **原生双权限（归属 `issue_tracking` 模块）**：
     - `:export_engineering_reports`：控制所有导出入口显隐与执行；
     - `:manage_engineering_report_templates`：控制项目级模板 CRUD、预览与 JSON 导入导出（全局模板仅限 `admin`）。
   - **数据库自定义模板 (`engineering_report_templates`)**：
     - `preset_json`：兼容 Web 工作台设计器导出的 JSON 版式/方案；
     - `excel_layout`：声明式 Excel 分组表头布局 JSON（同 `sancha-siding.json`）；
     - `html_handlebars`：手写 HTML + Handlebars + 自定义 CSS（由引擎 Chromium 禁用 JS 并拦截外网请求后渲染为 PDF）。

## 2. 鉴权与安全边界

- 插件服务端调用报告引擎时透传：`X-Redmine-URL`、`X-Redmine-API-Key`（`User.current.api_key`）与 `X-Plugin-Secret`。
- 当报告引擎配置了 `PLUGIN_SHARED_SECRET`（授权码）时：
  - 插件接入**仅通过授权码校验**（校验失败计入滑动窗口限流并返回 `403`/`429`），无需额外配置 `ALLOW_HEADER_AUTH`、来源 IP 白名单或将插件 Redmine 域名加入 `ALLOWED_REDMINE_HOSTS`，天然可与公网 Web/PWA 并存；
  - 默认 `PLUGIN_TRUST_REDMINE_PERMISSIONS=true`，信任插件的 Redmine 角色权限检查，数据可见性仍严格受调用用户自己的 `User.current.api_key` 限制。
- 若未配置 `PLUGIN_SHARED_SECRET`：`ALLOW_HEADER_AUTH=false` 时拒绝无授权码的 Header 透传；公网 Web/PWA 浏览器登录（Cookie）始终受 `ALLOWED_REDMINE_HOSTS`、`BLOCK_PRIVATE_NETWORKS` 与 `Manager` 角色校验保护。

## 3. API 调用契约（插件 → 报告引擎）

- `GET /api/profiles`：动态获取内置报告方案列表。
- `GET /api/excel-templates`：动态获取内置 Excel 模板列表。
- `POST /api/preview/html`：预览模板渲染结果（支持 `customHtmlTemplate` / `customCss` / `templateLayout` / `singleIssueMode`）。
- `POST /api/reports/generate`：提交异步导出任务（返回 `202` 与 `jobId` / `jobToken`）。

```http
POST http://report-engine:3100/api/reports/generate
Content-Type: application/json
X-Redmine-URL: https://redmine.example.com/project
X-Redmine-API-Key: <User.current.api_key>
X-Plugin-Secret: <PLUGIN_SHARED_SECRET>

{
  "filter": {
    "projectId": "demo-project",
    "queryId": 11,
    "rawQueryParams": [
      ["set_filter", "1"],
      ["sort", "id:desc"],
      ["f[]", "cf_4"],
      ["op[cf_4]", "="],
      ["v[cf_4][]", "SYS-01"]
    ]
  },
  "options": {
    "profileId": "punch-list",
    "titleZh": "工程尾项检查报告",
    "titleEn": "Punch List Inspection Report",
    "groupBy": "cf_4",
    "splitByGroup": false,
    "includeJournals": true,
    "formats": ["xlsx", "docx", "pdf"],
    "excelTemplate": "sancha-siding",
    "orientation": "portrait",
    "singleIssueMode": false
  }
}
```

> **字段说明**：
> - `options.columns` 现已改为**可选**；省略时引擎自动根据 `options.profileId` 从 `config/report-profiles.json` 解析对应列（兜底使用 `general` 方案列）。
> - 选用自定义模板时，插件会按类型额外透传 `options.customExcelLayout`（`excel_layout`）、`options.customHtmlTemplate` + `options.customCss`（`html_handlebars`）或合并 `options.templateLayout` / `columns` / `mediaSlots` / `coverSignatures`（`preset_json`）。

## 4. 升级与部署注意事项

1. **升级顺序**：新版插件省略了硬编码的 `columns` 并依赖 `rawQueryParams`、`singleIssueMode` 与自定义模板参数，**请务必先更新并重启报告引擎，再升级 Redmine 插件**。
2. **模板目录同步**：Docker 部署挂载了 `./templates:/app/templates`，启动脚本 `cp -rn` 不会覆盖宿主机已有文件；升级后请从镜像同步最新的 `templates/pdf/report.hbs` 与 `templates/pdf/report.css`。
3. **Redmine 数据库迁移**：升级插件代码后执行 `bundle exec rake redmine:plugins:migrate RAILS_ENV=production` 并重启 Redmine，随后在「管理 → 角色和权限」勾选 **导出工程报告** 与 **管理工程报告模板**。
4. **Linux / Docker 基础依赖**：无头 PDF 渲染需安装 `chromium` 与 `fonts-noto-cjk` 并设置 `CHROME_PATH=/usr/bin/chromium`（GHCR 官方镜像已内置）。
