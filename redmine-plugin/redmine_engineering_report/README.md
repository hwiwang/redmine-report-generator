# Redmine 工程报告导出插件 (`redmine_engineering_report`)

本插件会在 Redmine **问题列表（Issues）页面底部** 注入「一键导出工程报告」操作条，支持一键导出“三查四定”17 列 Excel、通用双 Sheet Excel、Word 与 PDF 图文报告，并自动使用当前登录用户的 Redmine API Key 与当前筛选/勾选条件，同事无需手动配置任何密钥。

## 架构说明

- **插件（Ruby）**：挂载 `view_issues_index_bottom` 视图钩子，并在服务端代理请求到 Report Engine，透传 `User.current.api_key` 后将文件流式返回浏览器下载。
- **报告引擎（Node.js Sidecar）**：负责照片 EXIF 纠正压缩、Excel 嵌图、Word 渲染及无头 Chromium PDF 生成。

## 安装步骤

### 1. 启动报告引擎 Sidecar（与 Redmine 同机或 Docker 同网段）

在项目 `deploy/` 目录执行：

```bash
cd deploy
cp .env.example .env
docker compose pull && docker compose up -d
```

默认监听 `3100` 端口（健康检查 `GET http://127.0.0.1:3100/api/health`）。

> **安全配置提示（重要）**：Docker 镜像公网默认关闭 Header 透传鉴权（`ALLOW_HEADER_AUTH=false`）。启用本插件与报告引擎联动时，请在 `deploy/.env` 中显式设置：
> - `ALLOW_HEADER_AUTH=true`
> - `PLUGIN_SHARED_SECRET=<自定义高强度随机密钥>`（强烈建议配置，并在下方 Redmine 插件设置中填入相同密钥）

### 2. 安装本插件到 Redmine

1. 将整个 `redmine_engineering_report` 文件夹复制到 Redmine 的 `plugins/` 目录：
   ```bash
   cp -r redmine-plugin/redmine_engineering_report /path/to/redmine/plugins/
   ```
2. 重启 Redmine 服务（容器化部署可直接重启 Redmine 容器）。
3. 使用管理员登录 Redmine：
   - **管理 → 配置 → API**：勾选 **启用 REST web service**（必需）。
   - **管理 → 插件 → Redmine Engineering Report Exporter → 配置**：填写 **报告引擎地址**（同机填 `http://127.0.0.1:3100`，Docker Compose 同网络填 `http://report-engine:3100`）。

### 3. 日常使用

任意已登录同事打开 Redmine 任意项目的 **问题（Issues）** 列表，可选使用预设查询或勾选多条问题记录，滚动到页面底部点击 **「一键导出报告」** 即可直接下载 Excel / Word / PDF。

