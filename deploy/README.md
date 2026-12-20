# VPS / Docker 部署指南 (`deploy/`)

本目录收纳了在 VPS 或内网服务器运行 **Redmine Engineering Report Studio** 所需的全部 Docker 部署文件，可直接配合 GitHub Container Registry（GHCR）官方预构建镜像运行，无需在服务器拉取源码或构建环境。

---

## 1. 仅拉取 `deploy/` 目录（Git Sparse Checkout）

在 VPS 上只检出 `deploy/` 目录：

```bash
git clone --filter=blob:none --no-checkout https://github.com/hwiwang/redmine-report-generator.git
cd redmine-report-generator
git sparse-checkout set deploy
git checkout
cd deploy
```

## 2. 配置环境变量并启动

```bash
cp .env.example .env
# 编辑 .env，填入您的 ALLOWED_REDMINE_HOSTS、COMPANY_NAME 等参数
docker compose pull
docker compose up -d
```

- **端口收敛**：`docker-compose.yml` 默认仅绑定宿主机回环地址 `127.0.0.1:3100:3100`，公网流量须经由 Nginx 或 Cloudflared HTTPS 反向代理进入。
- **僵尸进程回收**：已启用 `init: true`，配合 Puppeteer 浏览器复用与周期重启机制自动回收 Chromium 子进程。
- **健康检查与运行指标**：
  - 公开健康检查：`GET http://127.0.0.1:3100/api/health`（仅返回 `{ "status": "ok" }`，不泄露内部状态）
  - 实时运行指标（需登录会话或授权插件密钥）：`GET /api/system/stats`（返回导出队列、PDF 浏览器池及活跃会话统计）

> 低内存 VPS 建议：导出 100+ 条含海量现场照片的 PDF 时需要同时启动 Chromium，若宿主机物理内存 ≤ 2 GB，建议提前开启至少 2 GB Linux Swap（虚拟内存），并将 `REPORT_MAX_CONCURRENCY` 与 `PDF_MAX_CONCURRENT_PAGES` 保持在 `1~2`，避免与 `cloudflared` 等反代进程争抢内存导致 502/530。

## 3. 关键环境变量速查

完整示例请见 [`.env.example`](.env.example)：

| 分类 | 变量 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| **安全加固** | `ALLOWED_REDMINE_HOSTS` | `redmine.example.com` | 允许接入的 Redmine 主机白名单（支持逗号分隔、`*.domain.com`、`host:port`） |
| | `BLOCK_PRIVATE_NETWORKS` | `true` | 拦截未显式列入白名单的内网/回环/云元数据 IP（含 DNS 解析校验防 DNS Rebinding） |
| | `ALLOW_HEADER_AUTH` | `false` | 可与公网 PWA 并存：联动 Redmine 插件时设为 `true`，并务必配置强随机 `PLUGIN_SHARED_SECRET` |
| | `PLUGIN_SHARED_SECRET` | *(空)* | 开启 Header 鉴权时建议配置，要求插件请求携带匹配的 `X-Plugin-Secret`（失败尝试受速率限制保护） |
| | `PLUGIN_ALLOWED_IPS` | *(空)* | 可选：仅限制插件 Header 通道允许的来源 IP/CIDR（逗号分隔，如 `203.0.113.10`）；完全不影响公网 PWA 浏览器用户 |
| | `TRUST_PROXY_HOPS` | `1` | Express `trust proxy` 跳数（单层 Nginx/Caddy/Cloudflared 填 `1`，双层 CDN+Nginx 填 `2`） |
| | `PLUGIN_TRUST_REDMINE_PERMISSIONS` | `true` | 当 `PLUGIN_SHARED_SECRET` 校验通过时，信任 Redmine 插件原生角色权限检查（数据仍受用户 API Key 隔离）；未配置共享密钥时仍执行 `Manager` 校验 |
| | `AUTH_RATE_LIMIT_MAX` / `WINDOW_MS` | `20` / `60000` | 单 IP 登录与连接测试接口的滑动窗口限流（`0` 表示禁用） |
| | `SESSION_TTL_HOURS` / `MAX_SESSIONS` | `8` / `1000` | 服务端内存会话空闲有效期与最大活跃会话上限 |
| **缓存与网络** | `REDMINE_FETCH_TIMEOUT_MS` / `DOWNLOAD_TIMEOUT_MS` | `20000` / `60000` | Redmine JSON 接口与二进制附件下载超时（毫秒） |
| | `REDMINE_FETCH_MAX_RETRIES` | `2` | 瞬时网络错误与 429/5xx 指数退避最大重试次数 |
| | `METADATA_CACHE_TTL_MS` | `300000` | 会话级元数据缓存 TTL（毫秒，`0` 表示禁用） |
| | `MEDIA_CACHE_TTL_DAYS` / `MAX_MB` / `CLEANUP_INTERVAL_MINUTES` | `14` / `1024` / `60` | 图片磁盘缓存按过期天数与最大容量（LRU）自动清理策略（`0` 禁用对应项） |
| **并发与 PDF** | `PDF_BROWSER_IDLE_MS` / `MAX_USES` / `MAX_CONCURRENT_PAGES` | `120000` / `50` / `2` | 共享 Chromium 空闲自动关闭、周期重启阈值与最大并发渲染页数 |
| | `REPORT_MAX_CONCURRENCY` / `REPORT_MAX_QUEUE` | `2` / `20` | 报告导出最大并发执行数与最大排队数（队列满返回 `HTTP 429`） |

## 4. 日常升级镜像与模板同步

```bash
git pull
docker compose pull
docker compose up -d
```

`docker-compose.yml` 默认挂载了 `./templates:/app/templates`：
- 容器启动脚本 `docker-entrypoint.sh` 会在启动 Node 服务前执行 `cp -rn /app/templates-default/. /app/templates/`。
- **首次启动**：即使宿主机 `./templates` 为空目录，也会自动补齐全部内置模板（含 Excel 样式、三查四定布局、Word 模板与 PDF 模板）。
- **升级镜像**：若新版本镜像新增了默认模板文件，会自动补充到 `./templates`；您自行修改过的已有模板文件**不会被覆盖**。

> **老版本升级特别提示**：由于 `cp -rn` 不会覆盖宿主机已存在的旧模板，若您此前未自定义过 PDF 模板或样式，升级后建议从容器内同步最新的 `report.css` 与 `report.hbs`（包含统一边距、超长卡片防留白分页优化、单条问题精简卡片模式及 `includeJournals` 作用域修复）：
> ```bash
> cp ./templates/pdf/report.css ./templates/pdf/report.css.bak
> cp ./templates/pdf/report.hbs ./templates/pdf/report.hbs.bak
> docker compose cp report-engine:/app/templates-default/pdf/report.css ./templates/pdf/report.css
> docker compose cp report-engine:/app/templates-default/pdf/report.hbs ./templates/pdf/report.hbs
> docker compose restart report-engine
> ```

## 5. Nginx 反向代理参考（HTTPS + SSE 进度流）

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

        # 保障导出进度 SSE 实时流式推送
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

> 若需在本地从源码手动构建镜像（在仓库根目录执行）：`docker build -f deploy/Dockerfile -t redmine-report-generator:local .`
