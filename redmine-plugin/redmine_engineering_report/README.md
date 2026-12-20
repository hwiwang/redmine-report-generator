# Redmine 工程报告导出插件 (`redmine_engineering_report` v2.0.0)

兼容 **Redmine 4.x ~ 7.x**（Rails 5.2 ~ 7.2+ / Zeitwerk 自动加载），将 `redmine-report-generator` 深度融入 Redmine 原生操作界面，并提供完整的**自定义模板管理体系**（全局/项目隔离、JSON 导入导出、在线预览）。

## 核心特性

1. **三大原生导出入口**
   - **Issues 列表页右上角**：融入 `.contextual` / `.drdn-items` 工具栏，自动透传已保存查询、**临时未保存筛选条件与排序规则**，或当前勾选的问题。
   - **单 Issue 详情页右上角**：导出 PDF / Word 时默认输出精简单条问题卡片（无封面与统计汇总页）。
   - **Issues 列表右键菜单**：支持常用格式（“三查四定” Excel / PDF / Word）及自定义模板一键直出，或打开「自定义导出配置...」统一弹窗。
2. **统一导出配置弹窗**
   - 动态拉取报告引擎的内置方案与 Excel 模板列表（引擎暂不可达时自动降级到默认选项并提示）。
   - 内置进度条与实时状态轮询，完成后直接点击下载。
3. **Redmine 原生双权限**（归属「问题跟踪」模块）
   - `导出工程报告 (export_engineering_reports)`：控制所有导出入口显隐与执行。
   - `管理工程报告模板 (manage_engineering_report_templates)`：控制项目级自定义模板的新建、编辑、删除、预览与导入导出。
4. **数据库持久化自定义模板**
   - 支持 **3 种模板类型**：
     - `html_handlebars`：手写 HTML + Handlebars + 自定义 CSS（无头 Chromium 渲染为高精度 PDF，沙箱禁用 JS 与外网请求）。
     - `excel_layout`：声明式 Excel 分组表头布局 JSON（同 `sancha-siding.json`）。
     - `preset_json`：兼容 Web 工作台导出的 JSON 版式/方案模板（Word / PDF / Excel）。
   - 全局模板在 **管理 → 插件 → 配置 → 全局模板管理** 维护；项目模板在 **项目设置 → 工程报告模板** 维护。

## 安装与升级步骤

### 1. 配置报告引擎 Sidecar

在报告引擎 `deploy/.env` 中设置：

```env
ALLOW_HEADER_AUTH=true
PLUGIN_SHARED_SECRET=<自定义高强度随机密钥>
PLUGIN_TRUST_REDMINE_PERMISSIONS=true
```

重启报告引擎容器，确保 `GET http://report-engine:3100/api/health` 返回 `{"status":"ok"}`。

### 2. 复制插件并执行数据库迁移

```bash
cp -r redmine-plugin/redmine_engineering_report /path/to/redmine/plugins/
cd /path/to/redmine
bundle exec rake redmine:plugins:migrate RAILS_ENV=production
```

重启 Redmine 服务。

### 3. Redmine 后台配置

1. **管理 → 配置 → API**：勾选 **启用 REST web service**。
2. **管理 → 插件 → Redmine Engineering Report Exporter → 配置 → 基础配置**：
   - 填写 **报告引擎地址**（如 `http://report-engine:3100` 或 `http://127.0.0.1:3100`）。
   - 填写与引擎一致的 **插件共享密钥**（`PLUGIN_SHARED_SECRET`）。
   - 选择默认报告方案与默认 Excel 模板。
3. **管理 → 角色和权限**：
   - 为需要导出的角色勾选 **导出工程报告**。
   - 为需要管理项目模板的角色勾选 **管理工程报告模板**（`admin` 自动拥有全部权限）。

> **安全说明**：当引擎与插件同时配置相同的 `PLUGIN_SHARED_SECRET` 且开启 `PLUGIN_TRUST_REDMINE_PERMISSIONS=true` 时，引擎将信任插件的角色权限检查，并继续使用当前用户自己的 `User.current.api_key` 确保 Redmine 原生数据可见性隔离。未配置共享密钥时，引擎将自动回退为原有 `Manager / admin` 角色校验。
