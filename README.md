# Redmine Engineering Report Studio & Plugin

> **通用 Redmine 工程报告平台与插件（支持公网安全托管 & PWA）**  
> 支持将 Redmine 中的问题记录、自定义属性、现场对比照片及历史处理日志，一键生成为高规格工程报表（“三查四定”17 列分组 Excel、通用双 Sheet Excel 台账、排版图文 Word 及矢量 PDF）。提供可安装 PWA / Web 工作台、低代码模板设计器、CLI 批处理命令行、Windows 单文件独立版（SEA）与 Redmine 服务端嵌入插件。

---

## 🌟 核心特性

1. **双认证接入 & 零服务端共享配置**
   - 支持 **账号密码（HTTP Basic Auth）** 与 **API Key** 两种登录方式，适配不同习惯与站点配置。
   - **纯客户端本地存储**：服务器地址、登录凭据与个人报告方案仅保存在您本机浏览器中（可选「公用电脑模式」仅本次会话有效），服务端不保存共享密钥；未登录访客仅可见登录门禁，无法查看任何业务数据或报告。
2. **跨站点 Manager 权限全链路门禁**
   - 基于 Redmine `GET /users/current.json?include=memberships` 按角色名称识别 `Manager`（不依赖不同站点各自不同的 role ID），默认放行 `admin` 账号，支持通过 `ALLOWED_MANAGER_ROLES` 自定义角色名。
   - **严格按项目粒度控制**：非管理员账号仅能看到、筛选、预览并导出其担任 `Manager` 角色的项目，服务端对元数据、Issue IDs、附件图片代理与导出任务归属全链路强校验。
3. **多源图片分类与本地隔离缓存**
   - 自动识别 `field_format === 'attachment'` 的文件型自定义属性（如整改前/整改后现场照片）与普通附件图。
   - 按实例 URL 哈希隔离缓存，原生 `sharp` 库自动修正 EXIF 旋转并按报告类型压缩，大幅缩减文档体积。
4. **声明式分组表头 Excel 引擎（“三查四定”汇总表）**
   - 预置工程“三查四定”17 列合并表头标准模板（[sancha-siding.json](templates/excel/layouts/sancha-siding.json)），单 Sheet 打印适配、单元工程名称去重提取、缺失照片内嵌、整改完成图片无图自动回退历史备注正文、结案状态自动标记。
5. **低代码模板设计器（Template Designer）与混合方案**
   - 内置 12 列响应式网格设计画布与 3 套起步版式，支持即时 HTML 排版预览并高保真输出原生 `.docx` 与 `.pdf`。
   - 支持只读加载服务端内置标准方案 + 读写本机浏览器个人方案（可导出/导入 JSON 与同事共享）。
6. **PWA 可安装体验 & 多端形态**
   - 提供 `manifest.webmanifest` 与不缓存 `/api/*` 的安全 Service Worker，可直接在 Chrome / Edge / Safari 安装为桌面或移动端应用。

---

## 📁 目录结构导览

```text
redmine-report-generator/
├── src/
│   ├── cli/             # CLI 命令行入口 (commander)
│   ├── config/          # SSRF 安全白名单、运行期路径与模板配置
│   ├── generators/      # Excel (exceljs)、Word (docx-templates)、PDF (puppeteer) 渲染流水线
│   ├── redmine/         # Redmine REST API 客户端、Manager 权限引擎、图片处理服务
│   ├── sea/             # Windows 单文件独立版启动入口
│   └── server/          # Express API 路由、HttpOnly 会话隔离与 Web 服务
├── public/              # Web/PWA 工作台前端、门禁页、样式、manifest 与 sw.js
├── templates/           # Excel / Word / PDF 模板
├── scripts/             # Word 模板生成与 Node SEA 单文件构建脚本
├── tests/               # Vitest 单元测试与安全/权限集成测试
├── docs/                # 二期 Redmine 插件演进指南
├── redmine-plugin/      # Redmine 服务端插件源码 (Ruby on Rails)
├── .github/workflows/   # GHCR 多架构 Docker 镜像自动发布工作流
└── deploy/              # VPS / Docker 独立部署目录（Dockerfile、docker-compose.yml、entrypoint 等）
```

---

## 🚀 本地快速上手

### 环境要求
- **Node.js** >= v20（推荐 Node.js v24）
- **npm** >= 10
- 可选：Google Chrome / Microsoft Edge（用于本地 PDF 渲染）

### 1. 安装依赖与启动 Web 工作台
```bash
npm ci
npm run dev
```
打开浏览器访问 [http://localhost:3100](http://localhost:3100)：
1. 在安全门禁页输入 Redmine 地址、选择 **账号密码** 或 **API Key** 登录（仅 `Manager` 或 `admin` 权限账号可通过校验）。
2. 服务器配置将自动记忆在您本机浏览器（勾选「公用电脑模式」可避免密码落盘）。
3. 进入工作台后即可筛选问题、切换项目/模板、预览并导出 Excel / Word / PDF。

### 2. 使用 CLI 命令行跑批
```bash
# 查看所有可用参数
npm run cli -- --help

# 使用用户名/密码直接跑批
npm run cli -- --url https://redmine.example.com --username engineer01 --password <PASS> --project demo-project --formats xlsx

# 使用 API Key 与“三查四定”17 列模板导出
npm run cli -- --url https://redmine.example.com/subpath --api-key <KEY> --project demo-project --excel-template sancha-siding --formats xlsx
```

### 3. 运行全量测试
```bash
npm run build   # TypeScript 类型校验
npm test        # Vitest 单元测试与权限安全测试
```

---

## 🌐 公网 Web / PWA 挂载部署指南（例如 `https://redmine-report.example.com`）

本项目已内置 **GitHub Actions 自动构建并推送 GHCR 多架构镜像**（`ghcr.io/hwiwang/redmine-report-generator:latest`），VPS 可直接拉取镜像部署：

### 1. VPS 仅拉取 `deploy/` 目录并启动容器
VPS 无需克隆源码，直接用 Git sparse-checkout 仅拉取 [deploy/](deploy/) 目录即可：

```bash
git clone --filter=blob:none --no-checkout https://github.com/hwiwang/redmine-report-generator.git
cd redmine-report-generator
git sparse-checkout set deploy
git checkout
cd deploy

cp .env.example .env
# 编辑 .env，填入 ALLOWED_REDMINE_HOSTS 等安全参数
docker compose pull
docker compose up -d
```

容器启动时会自动通过 `docker-entrypoint.sh`（`cp -rn`）将镜像内最新默认模板补齐到宿主机 `./templates`，同时保留您本地修改过的已有模板不被覆盖。

完整 VPS 部署与模板说明请参阅 [deploy/README.md](deploy/README.md)。

### 2. 反向代理配置（HTTPS + SSE 进度流）
将域名（如 `redmine-report.example.com`）反代至本机 `127.0.0.1:3100`。**注意**：`/api/reports/jobs/` 使用 SSE 实时推送导出进度，Nginx 必须关闭缓冲（`proxy_buffering off;`）：

```nginx
server {
    listen 443 ssl http2;
    server_name redmine-report.example.com;

    # ssl_certificate ...;
    # ssl_certificate_key ...;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 保障 SSE 进度条实时流式传输
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

### 3. 安全、性能与缓存环境变量说明

| 分类 | 变量 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| **安全加固** | `ALLOWED_REDMINE_HOSTS` | *(空)* | 允许接入的 Redmine 主机白名单（支持逗号分隔、`host:port`、`*.domain.com`、`*`）。**公网挂载务必显式配置**以防 SSRF。 |
| | `BLOCK_PRIVATE_NETWORKS` | `false` (`docker-compose` 默认 `true`) | 拦截未显式列入白名单的内网、回环及云元数据 IP（含 DNS 解析校验防 DNS Rebinding 与 3xx 重定向校验）。 |
| | `ALLOWED_MANAGER_ROLES` | `Manager` | 跨站点按角色名称匹配的允许角色列表（逗号分隔，不依赖各站点固定 role ID；Redmine `admin` 自动放行）。 |
| | `CORS_ALLOWED_ORIGINS` | *(空)* | 跨源白名单；留空表示仅允许同源访问。 |
| | `SESSION_TTL_HOURS` / `MAX_SESSIONS` | `8` / `1000` | 服务端内存会话空闲超时时间（小时）与最大活跃会话上限（超限自动 LRU 淘汰）。 |
| | `FORCE_SECURE_COOKIE` | `false` (`docker-compose` 默认 `true`) | 强制在 `rrs_session` Cookie 上添加 `Secure` 属性（HTTPS 反代下建议开启）。 |
| | `ALLOW_HEADER_AUTH` / `PLUGIN_SHARED_SECRET` | `true` (`docker-compose` 默认 `false`) / *(空)* | 控制是否允许 `X-Redmine-*` Header 透传鉴权；**可与公网 Web/PWA 并存**，联动插件时设为 `true` 并配置强随机共享密钥（校验 `X-Plugin-Secret`，失败受限流保护）。 |
| | `PLUGIN_ALLOWED_IPS` / `TRUST_PROXY_HOPS` | *(空)* / `1` | 可选：仅限制插件 Header 通道允许的来源 IP/CIDR（不影响公网 PWA 浏览器用户），`TRUST_PROXY_HOPS` 控制反代跳数。 |
| | `PLUGIN_TRUST_REDMINE_PERMISSIONS` | `true` | 当 `PLUGIN_SHARED_SECRET` 校验通过时，信任 Redmine 插件原生角色权限检查（数据仍由调用用户自己的 API Key 隔离）；未配置共享密钥时仍执行 `Manager` 校验。 |
| | `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MS` | `20` / `60000` | 单 IP 登录与连接测试接口的滑动窗口限流（`0` 表示禁用）。 |
| **缓存与网络** | `REDMINE_FETCH_TIMEOUT_MS` / `DOWNLOAD_TIMEOUT_MS` | `20000` / `60000` | Redmine JSON 接口与二进制附件下载超时（毫秒）。 |
| | `REDMINE_FETCH_MAX_RETRIES` | `2` | 瞬时网络错误与 429/5xx 指数退避最大重试次数。 |
| | `METADATA_CACHE_TTL_MS` | `300000` | 会话级元数据缓存 TTL（毫秒，`0` 表示禁用）。 |
| | `MEDIA_CACHE_TTL_DAYS` / `MAX_MB` / `CLEANUP_INTERVAL_MINUTES` | `14` / `1024` / `60` | 图片磁盘缓存按过期天数与最大容量（LRU）自动清理策略（`0` 禁用对应项）。 |
| **并发与 PDF** | `PDF_BROWSER_IDLE_MS` / `MAX_USES` / `MAX_CONCURRENT_PAGES` | `120000` / `50` / `2` | 共享 Chromium 空闲自动关闭、周期重启阈值与最大并发渲染页数。 |
| | `REPORT_MAX_CONCURRENCY` / `REPORT_MAX_QUEUE` | `2` / `20` | 报告导出最大并发执行数与最大排队数（队列满返回 `HTTP 429`）；监控指标位于需鉴权的 `GET /api/system/stats`。 |

---

## 🔌 Redmine 服务端插件集成（v2.0.0，兼容 Redmine 4.x ~ 7.x）

插件源码位于 `redmine-plugin/redmine_engineering_report`，提供三大原生入口、统一配置弹窗与数据库自定义模板体系：
- **三大原生入口**：Issues 列表右上角按钮（无损透传已保存查询 / 临时未保存筛选与排序 / 勾选问题）、单 Issue 详情页右上角按钮（PDF / Word 默认精简单条问题卡片，无封面与统计汇总页）、Issues 列表右键子菜单（快捷格式与自定义模板一键直出 +「自定义导出配置...」）。
- **自定义模板管理**：在 Redmine 数据库 `engineering_report_templates` 表按全局/项目隔离维护 `html_handlebars`（沙箱 PDF）、`excel_layout`（声明式分组表头）与 `preset_json`（兼容 Web 工作台导出方案），支持安全 JSON 导入导出与在线预览。

快速安装/升级步骤：
1. 将 `redmine-plugin/redmine_engineering_report` 复制到 Redmine 宿主机的 `plugins/` 目录。
2. 在 Redmine 目录执行数据库迁移并重启服务：
   ```bash
   bundle exec rake redmine:plugins:migrate RAILS_ENV=production
   ```
3. 在报告引擎 `.env` 中开启 `ALLOW_HEADER_AUTH=true`、配置强随机 `PLUGIN_SHARED_SECRET` 并保持 `PLUGIN_TRUST_REDMINE_PERMISSIONS=true`。
4. 在「管理 → 插件 → Redmine Engineering Report Exporter → 配置 → 基础配置」中填入报告引擎地址（例如 `http://report-engine:3100`）和相同的 `PLUGIN_SHARED_SECRET`。
5. 在「管理 → 角色和权限」的「问题跟踪」模块下按需勾选 **导出工程报告 (`export_engineering_reports`)** 与 **管理工程报告模板 (`manage_engineering_report_templates`)**（`admin` 自动拥有全部权限）。

详细说明请参阅 [redmine_engineering_report/README.md](redmine-plugin/redmine_engineering_report/README.md) 与 [docs/redmine-plugin-roadmap.md](docs/redmine-plugin-roadmap.md)。

---

## 📦 打包 Windows 单文件免安装独立版 (`.exe`)

若需打包为不依赖 Node 环境的双击独立运行版（`RedmineReportStudio.exe`）：
```bash
npm run build:exe
```
打包产物将输出在 `dist/RedmineReportStudio.exe`。
