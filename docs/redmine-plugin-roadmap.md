# 二期演进指南：集成到 Redmine 插件

一期已将核心的 Redmine 数据抓取、自定义图片分类、模板渲染（Excel / Word / PDF）封装为独立且无状态的 HTTP 服务，二期只需编写一个轻量的 Ruby on Rails Redmine 插件即可将导出入口无缝嵌入 Redmine 界面中。

## 1. 集成架构

1. **Report Engine Sidecar**：将本项目部署在 Redmine 同机或内网容器中（例如 `http://127.0.0.1:3100`）。
2. **轻量 Redmine 插件 (`redmine_engineering_report`)**：
   - 使用 Redmine View Hook（`view_issues_index_bottom`）在 Issues 列表及自定义查询（Query）页面底部注入“导出工程报告 (Excel / Word / PDF)”操作条。
   - 插件 Controller 读取当前登录用户的 `User.current.api_key` 与当前页面的筛选参数（`project_id`、`query_id`、筛选字段），通过 HTTP `POST /api/reports/generate` 转发给本引擎（在请求头透传 `X-Redmine-API-Key`），随后跳转到引擎下载页或由后端代理流式下载。

## 2. 最小 Redmine 插件骨架示例

### `plugins/redmine_engineering_report/init.rb`
```ruby
Redmine::Plugin.register :redmine_engineering_report do
  name 'Redmine Engineering Report Exporter'
  author 'Engineering Team'
  description 'Export issues with custom fields and photos to Excel, Word, and PDF'
  version '0.1.0'
end

require_relative 'lib/report_hooks'
```

### `plugins/redmine_engineering_report/lib/report_hooks.rb`
```ruby
class ReportHooks < Redmine::Hook::ViewListener
  def view_issues_index_bottom(context = {})
    return '' unless User.current.logged?
    context[:controller].send(:render_to_string, {
      partial: 'engineering_report/export_bar',
      locals: context
    })
  end
end
```

### API 调用契约（插件服务端转发）
```http
POST http://127.0.0.1:3100/api/reports/generate
Content-Type: application/json
X-Redmine-URL: https://redmine.example.com/project
X-Redmine-API-Key: <User.current.api_key>

{
  "filter": {
    "projectId": "demo-project",
    "queryId": 11,
    "statusId": "open"
  },
  "options": {
    "profileId": "punch-list",
    "titleZh": "工程尾项检查报告",
    "titleEn": "Punch List Inspection Report",
    "groupBy": "cf_4",
    "splitByGroup": false,
    "includeJournals": true,
    "formats": ["xlsx", "docx", "pdf"],
    "columns": [
      { "key": "id", "labelZh": "编号", "labelEn": "ID" },
      { "key": "subject", "labelZh": "问题描述", "labelEn": "Subject" }
    ]
  }
}
```

## 3. Linux / Docker 部署注意事项

1. **无头浏览器与中文字体**（供 PDF 渲染使用）：
   ```bash
   apt-get update && apt-get install -y chromium fonts-noto-cjk
   ```
   并在 `.env` 中设置 `CHROME_PATH=/usr/bin/chromium`。
2. **持久化缓存卷**：挂载 `.cache/` 目录，保证大尺寸现场照片只需下载并压缩一次。
3. **模板热更新**：挂载 `templates/` 目录，管理员替换 `templates/word/report-template.docx` 或 `templates/pdf/report.hbs` 后无需重新编译镜像即可生效。
