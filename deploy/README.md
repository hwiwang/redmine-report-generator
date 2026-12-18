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

健康检查接口：`GET http://127.0.0.1:3100/api/health`

> 低内存 VPS 建议：导出 100+ 条含海量现场照片的 PDF 时需要同时启动 Chromium，若宿主机物理内存 ≤ 2 GB，建议提前开启至少 2 GB Linux Swap（虚拟内存），避免与 `cloudflared` 等反代进程争抢内存导致 502/530。

## 3. 日常升级镜像与部署文件

```bash
git pull
docker compose pull
docker compose up -d
```

## 4. 模板持久化与自动补齐机制

`docker-compose.yml` 默认挂载了 `./templates:/app/templates`：
- 容器启动脚本 `docker-entrypoint.sh` 会在启动 Node 服务前执行 `cp -rn /app/templates-default/. /app/templates/`。
- **首次启动**：即使宿主机 `./templates` 为空目录，也会自动补齐全部内置模板（含 Excel 样式、三查四定布局、Word 模板与 PDF 模板）。
- **升级镜像**：若新版本镜像新增了默认模板文件，会自动补充到 `./templates`；您自行修改过的已有模板文件**不会被覆盖**。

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
