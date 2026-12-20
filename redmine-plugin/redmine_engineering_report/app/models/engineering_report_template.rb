require 'json'

class EngineeringReportTemplate < ActiveRecord::Base
  include Redmine::SafeAttributes

  KIND_PRESET_JSON = 'preset_json'.freeze
  KIND_EXCEL_LAYOUT = 'excel_layout'.freeze
  KIND_HTML_HANDLEBARS = 'html_handlebars'.freeze
  KINDS = [KIND_PRESET_JSON, KIND_EXCEL_LAYOUT, KIND_HTML_HANDLEBARS].freeze

  SCOPE_BOTH = 'both'.freeze
  SCOPE_ISSUE_LIST = 'issue_list'.freeze
  SCOPE_SINGLE_ISSUE = 'single_issue'.freeze
  SCOPES = [SCOPE_BOTH, SCOPE_ISSUE_LIST, SCOPE_SINGLE_ISSUE].freeze

  ORIENTATIONS = %w[portrait landscape].freeze

  belongs_to :project, optional: true
  belongs_to :author, class_name: 'User', foreign_key: 'author_id'

  safe_attributes 'name', 'description', 'template_kind', 'target_scope',
                  'orientation', 'content', 'custom_css', 'is_default'

  validates :name, presence: true, length: { maximum: 255 }
  validates :content, presence: true
  validates :template_kind, inclusion: { in: KINDS }
  validates :target_scope, inclusion: { in: SCOPES }
  validates :orientation, inclusion: { in: ORIENTATIONS }
  validate :validate_json_content

  scope :global_only, -> { where(project_id: nil) }
  scope :for_project_and_global, lambda { |project|
    if project.present?
      where('project_id IS NULL OR project_id = ?', project.id)
    else
      where(project_id: nil)
    end
  }
  scope :for_target, lambda { |single_issue|
    where(target_scope: [SCOPE_BOTH, single_issue ? SCOPE_SINGLE_ISSUE : SCOPE_ISSUE_LIST])
  }
  scope :sorted, lambda {
    order(Arel.sql('CASE WHEN project_id IS NULL THEN 1 ELSE 0 END ASC, is_default DESC, id ASC'))
  }

  def self.available_table?
    table_exists?
  rescue StandardError
    false
  end

  def json_kind?
    [KIND_PRESET_JSON, KIND_EXCEL_LAYOUT].include?(template_kind)
  end

  def parsed_json
    return nil unless json_kind? && content.present?

    JSON.parse(content)
  rescue JSON::ParserError
    nil
  end

  def kind_label_key
    "label_engineering_report_kind_#{template_kind}"
  end

  def scope_label_key
    "label_engineering_report_scope_#{target_scope}"
  end

  def to_export_json
    JSON.pretty_generate({
      schemaVersion: 1,
      name: name,
      description: description.to_s,
      template_kind: template_kind,
      target_scope: target_scope,
      orientation: orientation,
      is_default: is_default,
      content: json_kind? ? (parsed_json || content) : content,
      custom_css: custom_css.to_s
    })
  end

  def self.import_from_json(raw_text, project:, author:, overwrite: false)
    data = JSON.parse(raw_text.to_s)
    unless data.is_a?(Hash)
      return [false, nil, 'JSON 根节点必须是对象 ({ ... })。']
    end

    kind = nil
    name = nil
    description = data['description'].to_s
    target_scope = SCOPES.include?(data['target_scope']) ? data['target_scope'] : SCOPE_BOTH
    orientation = ORIENTATIONS.include?(data['orientation']) ? data['orientation'] : 'portrait'
    is_default = data['is_default'] == true || data['is_default'].to_s == '1'
    custom_css = data['custom_css'].to_s
    content_str = nil

    if data['schemaVersion'].present? || KINDS.include?(data['template_kind'])
      kind = KINDS.include?(data['template_kind']) ? data['template_kind'] : KIND_PRESET_JSON
      name = data['name'].to_s.strip
      raw_content = data['content']
      content_str = raw_content.is_a?(String) ? raw_content : JSON.pretty_generate(raw_content)
    elsif data['groupHeaders'].is_a?(Array) && data['columns'].is_a?(Array)
      # Direct Excel grouped layout JSON (same schema as sancha-siding.json)
      kind = KIND_EXCEL_LAYOUT
      name = data['name'].presence || data['id'].presence || 'Imported Excel Layout'
      content_str = JSON.pretty_generate(data)
    elsif data['templateLayout'].is_a?(Hash) || data['columns'].is_a?(Array) || data['options'].is_a?(Hash)
      # Direct Web Studio preset JSON export
      kind = KIND_PRESET_JSON
      name = data['name'].presence || data.dig('options', 'titleZh').presence || 'Imported Report Preset'
      content_str = JSON.pretty_generate(data)
    else
      return [false, nil, '无法识别的 JSON 模板格式（支持插件导出 JSON、Web 工作台方案 JSON 或 Excel 布局 JSON）。']
    end

    return [false, nil, '模板名称不能为空。'] if name.blank?

    existing = where(project_id: project&.id, name: name).first
    if existing && !overwrite
      return [false, existing, "同名模板「#{name}」已存在；如需覆盖请勾选「覆盖同名模板」。"]
    end

    tpl = existing || new(project: project)
    tpl.author = author
    tpl.name = name
    tpl.description = description
    tpl.template_kind = kind
    tpl.target_scope = target_scope
    tpl.orientation = orientation
    tpl.content = content_str
    tpl.custom_css = custom_css
    tpl.is_default = is_default

    if tpl.save
      [true, tpl, nil]
    else
      [false, tpl, tpl.errors.full_messages.join('；')]
    end
  rescue JSON::ParserError => e
    [false, nil, "JSON 解析失败: #{e.message}"]
  end

  def self.starter_templates
    {
      KIND_HTML_HANDLEBARS => {
        content: <<~'HTML',
          <div class="custom-report">
            <h1 class="cr-title">{{titleZh}}</h1>
            <p class="cr-meta">项目：{{projectTitle}} | 日期：{{generatedDate}} | 编制：{{preparedBy}}</p>
            {{#if singleIssueMode}}
              {{#if issue}}
                <div class="cr-card">
                  <h2>#{{issue.id}} {{issue.subject}}</h2>
                  <table class="cr-table">
                    <tr><th>状态</th><td>{{issue.status}}</td><th>优先级</th><td>{{issue.priority}}</td></tr>
                    <tr><th>责任人</th><td>{{orDash issue.assignedTo}}</td><th>期限</th><td>{{orDash issue.dueDate}}</td></tr>
                    <tr><th>单元号</th><td>{{orDash (cf issue "Unit")}}</td><th>专业</th><td>{{orDash (cf issue "Discipline")}}</td></tr>
                  </table>
                  {{#if issue.description}}<div class="cr-desc">{{issue.description}}</div>{{/if}}
                  {{#if (slotImg issue "As-found")}}
                    <div class="cr-img-wrap"><div>整改前</div><img src="{{slotImg issue "As-found"}}" /></div>
                  {{/if}}
                </div>
              {{/if}}
            {{else}}
              <table class="cr-table">
                <thead>
                  <tr><th>#</th><th>编号</th><th>主题</th><th>状态</th><th>责任人</th><th>期限</th></tr>
                </thead>
                <tbody>
                  {{#each issues}}
                    <tr>
                      <td>{{inc @index}}</td>
                      <td>#{{id}}</td>
                      <td>{{subject}}</td>
                      <td>{{status}}</td>
                      <td>{{orDash assignedTo}}</td>
                      <td>{{orDash dueDate}}</td>
                    </tr>
                  {{/each}}
                </tbody>
              </table>
            {{/if}}
          </div>
        HTML
        css: <<~'CSS'
          .custom-report { font-family: "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; color: #0f172a; }
          .cr-title { font-size: 20px; color: #1b365d; border-bottom: 2px solid #1b365d; padding-bottom: 6px; margin: 0 0 8px; }
          .cr-meta { font-size: 11px; color: #475569; margin-bottom: 12px; }
          .cr-table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 12px; }
          .cr-table th, .cr-table td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
          .cr-table th { background: #f1f5f9; font-weight: 700; }
          .cr-desc { border: 1px solid #e2e8f0; background: #f8fafc; padding: 8px; white-space: pre-wrap; margin-bottom: 10px; }
          .cr-img-wrap img { max-width: 100%; max-height: 260px; border: 1px solid #cbd5e1; }
        CSS
      },
      KIND_EXCEL_LAYOUT => {
        content: JSON.pretty_generate({
          id: 'custom-excel-demo',
          name: '自定义工程问题汇总表',
          sheetName: '问题清单',
          defaultTitleZh: '工程问题整改清单',
          requiresJournals: false,
          fontFamily: '宋体',
          imageCell: { maxWidthPx: 170, maxHeightPx: 115, rowHeightPt: 98 },
          groupHeaders: [
            { startCol: 1, endCol: 4, kind: 'label', label: '基本信息', align: 'center' },
            { startCol: 5, endCol: 7, kind: 'label', label: '现场问题与闭环', align: 'center' }
          ],
          columns: [
            { header: '序号', width: 7, align: 'center', source: { kind: 'index' } },
            { header: '编号', width: 10, align: 'center', source: { kind: 'field', fieldKey: 'id' } },
            { header: '状态', width: 12, align: 'center', source: { kind: 'field', fieldKey: 'status' } },
            { header: '责任人', width: 14, align: 'center', source: { kind: 'field', fieldKey: 'assignedTo' } },
            { header: '问题描述', width: 34, align: 'left', source: { kind: 'field', fieldKey: 'subject' } },
            { header: '整改前照片', width: 26, align: 'center', source: { kind: 'image', matchSlotNames: ['As-found', '缺失照片', '整改前照片'], fallbackSlotIndex: 0 } },
            { header: '结案状态', width: 12, align: 'center', source: { kind: 'closureStatus', closedText: '已关闭', openText: '未关闭' } }
          ]
        }),
        css: ''
      },
      KIND_PRESET_JSON => {
        content: JSON.pretty_generate({
          titleZh: '定制工程检查报告',
          titleEn: 'Custom Engineering Inspection Report',
          groupBy: 'none',
          orientation: 'portrait',
          excelTemplate: 'default',
          includeJournals: true,
          columns: [
            { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10 },
            { key: 'status', labelZh: '状态', labelEn: 'Status', width: 14 },
            { key: 'priority', labelZh: '等级', labelEn: 'Priority', width: 10 },
            { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 38 },
            { key: 'assignedTo', labelZh: '责任人', labelEn: 'Assignee', width: 14 },
            { key: 'dueDate', labelZh: '到期日期', labelEn: 'Due Date', width: 13 }
          ]
        }),
        css: ''
      }
    }
  end

  private

  def validate_json_content
    return unless json_kind? && content.present?

    parsed = JSON.parse(content)
    unless parsed.is_a?(Hash)
      errors.add(:content, '必须是合法的 JSON 对象 ({ ... })')
      return
    end

    if template_kind == KIND_EXCEL_LAYOUT && (!parsed['columns'].is_a?(Array) || parsed['columns'].empty?)
      errors.add(:content, 'Excel 布局模板必须包含非空的 columns 数组')
    end
  rescue JSON::ParserError => e
    errors.add(:content, "JSON 语法错误: #{e.message}")
  end
end
