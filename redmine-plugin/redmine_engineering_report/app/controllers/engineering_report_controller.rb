require 'net/http'
require 'uri'
require 'json'

class EngineeringReportController < ApplicationController
  before_action :require_login
  before_action :authorize_export, except: [:test_connection]
  before_action :require_admin, only: [:test_connection]

  USER_AGENT = 'RedmineEngineeringReportPlugin/2.0'.freeze
  OPEN_TIMEOUT = 15
  DOWNLOAD_READ_TIMEOUT = 300
  META_TIMEOUT = 5

  FALLBACK_PROFILES = [
    { 'id' => 'general', 'name' => '通用全字段工程报告 / General Report', 'titleZh' => '工程项目问题汇总报告', 'titleEn' => 'Engineering Project Issue Summary Report' },
    { 'id' => 'punch-list', 'name' => 'Punch List 工程尾项报告', 'titleZh' => '工程尾项检查报告', 'titleEn' => 'Punch List Inspection Report' },
    { 'id' => 'hse-finding', 'name' => 'HSE Finding 安全隐患整改报告', 'titleZh' => 'HSE 隐患排查与整改报告', 'titleEn' => 'HSE Finding & Closure Report' }
  ].freeze

  FALLBACK_EXCEL_TEMPLATES = [
    { 'id' => 'sancha-siding', 'name' => '“三查四定”问题汇总表 (17列分组表头 · 单Sheet打印版)' },
    { 'id' => 'default', 'name' => '默认双 Sheet 台账 (汇总统计 + 明细台账)' }
  ].freeze

  def modal
    @project = find_project_safe(params[:project_id])
    @issue_ids = Array(params[:issue_ids]).map(&:to_i).select(&:positive?).uniq
    @single_issue = params[:single_issue].to_s == '1' || (@issue_ids.size == 1 && params[:from_show].to_s == '1')
    @query_id = params[:query_id].present? ? params[:query_id].to_i : nil
    @raw_query_params = extract_raw_query_params
    @quick_mode = params[:quick_mode].presence
    @quick_custom_template_id = params[:quick_custom_template_id].presence
    @project_name = @project&.name || params[:project_name].presence || Setting.app_title
    @default_excel = plugin_setting('default_excel_template', 'sancha-siding')
    @default_profile = plugin_setting('default_profile', 'general')

    @engine_profiles, @engine_excel_templates, @engine_warning = fetch_engine_catalog
    @custom_templates = load_available_custom_templates(@project, @single_issue)
    @custom_fields = load_project_custom_fields(@project)

    respond_to do |format|
      format.js
      format.html { render partial: 'engineering_report/modal', layout: !request.xhr? }
    end
  end

  def test_connection
    engine_url = params[:engine_url].to_s.strip.sub(%r{/+$}, '')
    engine_url = plugin_setting('engine_url', '').sub(%r{/+$}, '') if engine_url.blank?

    if engine_url.blank? || engine_url !~ %r{\Ahttps?://}i
      render json: { ok: false, error: '请输入合法的报告引擎地址（以 http:// 或 https:// 开头）。' }, status: :unprocessable_entity
      return
    end

    secret = params[:plugin_shared_secret].to_s.strip
    secret = plugin_setting('plugin_shared_secret', '') if secret.blank?
    redmine_url = resolve_redmine_url(params[:public_redmine_url], use_override: params.key?(:public_redmine_url))

    # Step 1: Reachability & health check
    begin
      health_res = get_http("#{engine_url}/api/health", {}, read_timeout: 8, open_timeout: 8)
      unless health_res.is_a?(Net::HTTPSuccess)
        render json: { ok: false, error: "报告引擎健康检查失败 (HTTP #{health_res.code})，请确认地址正确且服务正在运行。" }
        return
      end
    rescue => e
      render json: { ok: false, error: "无法连接到报告引擎 (#{engine_url}): #{e.message}" }
      return
    end

    # Step 2: Check Redmine REST API & current admin API key
    unless Setting.rest_api_enabled?
      render json: { ok: false, error: '报告引擎连通正常，但 Redmine 尚未开启 REST API（管理 → 配置 → API → 启用 REST web service）。' }
      return
    end

    api_key = User.current.api_key
    if api_key.blank?
      render json: { ok: false, error: '报告引擎连通正常，但无法获取当前管理员的 API Key。' }
      return
    end

    # Step 3: Verify auth code + engine-to-Redmine callback connectivity
    headers = {
      'X-Redmine-URL' => redmine_url,
      'X-Redmine-API-Key' => api_key
    }
    headers['X-Plugin-Secret'] = secret unless secret.blank?

    begin
      prof_res = get_http("#{engine_url}/api/profiles", headers, read_timeout: 10, open_timeout: 8)
      if prof_res.is_a?(Net::HTTPSuccess)
        parsed = JSON.parse(prof_res.body) rescue {}
        count = parsed['profiles'].is_a?(Array) ? parsed['profiles'].size : 0
        render json: {
          ok: true,
          profilesCount: count,
          redmineUrl: redmine_url,
          message: "连接成功！已识别 #{count} 套报告方案（回连地址：#{redmine_url}）。"
        }
      elsif prof_res.code.to_i == 403
        err_body = (JSON.parse(prof_res.body)['error'] rescue nil)
        render json: { ok: false, error: "授权码或权限校验失败 (HTTP 403，回连地址：#{redmine_url}): #{err_body.presence || '请检查插件授权码与报告引擎 PLUGIN_SHARED_SECRET 是否一致。'}" }
      else
        err_body = (JSON.parse(prof_res.body)['error'] rescue prof_res.body.to_s[0, 200])
        render json: { ok: false, error: "引擎回连 Redmine 失败 (HTTP #{prof_res.code}，回连地址：#{redmine_url}): #{err_body}" }
      end
    rescue => e
      render json: { ok: false, error: "校验授权码或回连 Redmine 异常（回连地址：#{redmine_url}）: #{e.message}" }
    end
  end

  def export
    unless Setting.rest_api_enabled?
      render json: { error: 'Redmine 管理后台尚未开启 REST API（管理 → 配置 → API → 启用 REST web service）。' }, status: :unprocessable_entity
      return
    end

    api_key = User.current.api_key
    if api_key.blank?
      render json: { error: '无法获取当前登录用户的 Redmine API Key。' }, status: :unprocessable_entity
      return
    end

    engine_url = plugin_setting('engine_url', 'http://127.0.0.1:3100').sub(%r{/+$}, '')
    redmine_url = resolve_redmine_url

    payload = {
      filter: build_filter_payload,
      options: build_options_payload
    }

    res = post_json("#{engine_url}/api/reports/generate", payload, engine_auth_headers(redmine_url, api_key))

    render json: JSON.parse(res.body), status: res.code.to_i
  rescue => e
    render json: { error: "连接报告引擎失败: #{e.message}" }, status: :bad_gateway
  end

  def status
    engine_url = plugin_setting('engine_url', 'http://127.0.0.1:3100').sub(%r{/+$}, '')
    headers = params[:job_token].present? ? { 'X-Job-Token' => params[:job_token].to_s } : {}
    res = get_http("#{engine_url}/api/reports/jobs/#{ERB::Util.url_encode(params[:job_id].to_s)}", headers)
    data = JSON.parse(res.body)

    if data['files'].is_a?(Array)
      data['files'].each do |f|
        f['downloadUrl'] = engineering_report_download_path(job_id: data['id'], filename: f['filename'], job_token: params[:job_token])
      end
    end
    if data['zipFile'].is_a?(Hash)
      data['zipFile']['downloadUrl'] = engineering_report_download_path(job_id: data['id'], filename: data['zipFile']['filename'], job_token: params[:job_token])
    end

    render json: data, status: res.code.to_i
  rescue => e
    render json: { error: "查询导出进度失败: #{e.message}" }, status: :bad_gateway
  end

  def download
    engine_url = plugin_setting('engine_url', 'http://127.0.0.1:3100').sub(%r{/+$}, '')
    job_id = File.basename(params[:job_id].to_s)
    filename = File.basename(params[:filename].to_s)
    headers = params[:job_token].present? ? { 'X-Job-Token' => params[:job_token].to_s } : {}
    res = get_http(
      "#{engine_url}/api/reports/jobs/#{ERB::Util.url_encode(job_id)}/download/#{ERB::Util.url_encode(filename)}",
      headers,
      read_timeout: DOWNLOAD_READ_TIMEOUT
    )

    unless res.is_a?(Net::HTTPSuccess)
      render plain: "下载失败 (#{res.code})", status: res.code.to_i
      return
    end

    send_data res.body,
              filename: filename,
              type: res['Content-Type'] || 'application/octet-stream',
              disposition: 'attachment'
  rescue => e
    render plain: "下载代理异常: #{e.message}", status: :bad_gateway
  end

  private

  def authorize_export
    @project = find_project_safe(params[:project_id])
    selected_ids = Array(params[:issue_ids]).map(&:to_i).select(&:positive?).uniq

    if action_name == 'status' || action_name == 'download'
      allowed = User.current.admin? ||
                User.current.allowed_to?(:export_engineering_reports, nil, global: true) ||
                User.current.projects.any? { |p| User.current.allowed_to?(:export_engineering_reports, p) }
      deny_export unless allowed
      return
    end

    if selected_ids.any?
      issues = Issue.visible.where(id: selected_ids).includes(:project)
      if issues.empty? || !issues.all? { |i| User.current.allowed_to?(:export_engineering_reports, i.project) }
        deny_export
        return
      end
      @project ||= issues.first.project if issues.map(&:project_id).uniq.size == 1
      return
    end

    if @project
      deny_export unless User.current.allowed_to?(:export_engineering_reports, @project)
    else
      deny_export unless User.current.allowed_to?(:export_engineering_reports, nil, global: true)
    end
  end

  def deny_export
    if request.format.json? || action_name == 'export'
      render json: { error: '无权执行工程报告导出：请联系管理员在「角色和权限」中授予「导出工程报告」权限。' }, status: :forbidden
    else
      render_403
    end
  end

  def find_project_safe(project_ref)
    return nil if project_ref.blank?

    Project.find(project_ref)
  rescue ActiveRecord::RecordNotFound
    nil
  end

  def plugin_setting(key, fallback = '')
    settings = Setting.plugin_redmine_engineering_report || {}
    settings[key].presence || fallback
  end

  def resolve_redmine_url(override = nil, use_override: false)
    explicit = use_override ? override.to_s.strip.presence : plugin_setting('public_redmine_url', '').presence
    return explicit.sub(%r{/+$}, '') if explicit

    if request.base_url.present?
      "#{request.base_url}#{Redmine::Utils.relative_url_root}".sub(%r{/+$}, '')
    else
      "#{Setting.protocol}://#{Setting.host_name}".sub(%r{/+$}, '')
    end
  end

  def engine_auth_headers(redmine_url, api_key)
    headers = {
      'X-Redmine-URL' => redmine_url,
      'X-Redmine-API-Key' => api_key
    }
    shared_secret = plugin_setting('plugin_shared_secret', '')
    headers['X-Plugin-Secret'] = shared_secret unless shared_secret.blank?
    headers
  end

  def fetch_engine_catalog
    return [FALLBACK_PROFILES, FALLBACK_EXCEL_TEMPLATES, nil] unless Setting.rest_api_enabled? && User.current.api_key.present?

    engine_url = plugin_setting('engine_url', 'http://127.0.0.1:3100').sub(%r{/+$}, '')
    redmine_url = resolve_redmine_url
    headers = engine_auth_headers(redmine_url, User.current.api_key)

    profiles = FALLBACK_PROFILES
    excel_templates = FALLBACK_EXCEL_TEMPLATES
    warnings = []

    begin
      prof_res = get_http("#{engine_url}/api/profiles", headers, read_timeout: META_TIMEOUT, open_timeout: META_TIMEOUT)
      if prof_res.is_a?(Net::HTTPSuccess)
        parsed = JSON.parse(prof_res.body)
        profiles = parsed['profiles'] if parsed['profiles'].is_a?(Array) && parsed['profiles'].any?
      else
        warnings << "拉取方案列表失败 (HTTP #{prof_res.code})"
      end
    rescue => e
      warnings << "报告引擎暂不可达（已使用默认方案列表）: #{e.message}"
    end

    begin
      tpl_res = get_http("#{engine_url}/api/excel-templates", headers, read_timeout: META_TIMEOUT, open_timeout: META_TIMEOUT)
      if tpl_res.is_a?(Net::HTTPSuccess)
        parsed = JSON.parse(tpl_res.body)
        excel_templates = parsed['templates'] if parsed['templates'].is_a?(Array) && parsed['templates'].any?
      end
    rescue StandardError
      # Ignore duplicate warning when engine is unreachable
    end

    [profiles, excel_templates, warnings.join('；').presence]
  end

  def load_available_custom_templates(project, single_issue)
    return [] unless defined?(EngineeringReportTemplate) && EngineeringReportTemplate.available_table?

    EngineeringReportTemplate.for_project_and_global(project).for_target(single_issue).sorted.to_a
  end

  def load_project_custom_fields(project)
    cfs = project ? project.all_issue_custom_fields : IssueCustomField.visible
    cfs.reject { |cf| cf.field_format == 'attachment' }.sort_by(&:position)
  rescue StandardError
    []
  end

  def extract_raw_query_params
    raw = params[:raw_query_params]
    return [] if raw.blank?

    parsed = raw.is_a?(String) ? (JSON.parse(raw) rescue []) : raw
    return [] unless parsed.is_a?(Array)

    parsed.filter_map do |pair|
      if pair.is_a?(Array) && pair.size >= 2
        [pair[0].to_s, pair[1].to_s]
      end
    end
  end

  def build_filter_payload
    use_scope = params[:export_scope].presence
    selected_ids = Array(params[:issue_ids]).map(&:to_i).select(&:positive?).uniq
    selected_ids = [] if use_scope == 'filtered_list'

    raw_params = selected_ids.any? ? [] : extract_raw_query_params
    query_id = selected_ids.any? ? nil : (params[:query_id].present? ? params[:query_id].to_i : nil)

    filter = {
      projectId: params[:project_id].presence,
      queryId: query_id,
      issueIds: selected_ids.any? ? selected_ids : nil
    }.compact

    if selected_ids.empty? && raw_params.any?
      filter[:rawQueryParams] = raw_params
    elsif selected_ids.empty? && query_id.nil?
      filter[:statusId] = params[:status_id].presence || '*'
    end

    if params[:custom_field_filters].respond_to?(:to_unsafe_h)
      cf_hash = params[:custom_field_filters].to_unsafe_h.reject { |_k, v| v.blank? }
      filter[:customFieldFilters] = cf_hash if cf_hash.any?
    end

    filter
  end

  def find_authorized_custom_template(template_id)
    return nil if template_id.blank?
    return nil unless defined?(EngineeringReportTemplate) && EngineeringReportTemplate.available_table?

    tpl = EngineeringReportTemplate.find_by(id: template_id.to_i)
    return nil unless tpl

    if tpl.project_id.nil?
      tpl
    elsif @project && tpl.project_id == @project.id
      tpl
    elsif User.current.allowed_to?(:export_engineering_reports, tpl.project)
      tpl
    else
      nil
    end
  end

  def build_options_payload
    format_mode = params[:report_mode].presence
    selected_formats = Array(params[:formats]).map(&:to_s).select { |f| %w[xlsx docx pdf].include?(f) }.uniq
    project_name = @project&.name || params[:project_name].presence || 'Redmine'
    single_issue = params[:single_issue].to_s == '1'
    custom_tpl = find_authorized_custom_template(params[:custom_template_id])

    if selected_formats.empty?
      selected_formats = case format_mode
                         when 'docx' then ['docx']
                         when 'pdf' then ['pdf']
                         when 'all' then ['xlsx', 'docx', 'pdf']
                         else ['xlsx']
                         end
    end

    excel_tpl_id = params[:excel_template].presence ||
                   (format_mode == 'sancha_xlsx' ? 'sancha-siding' : plugin_setting('default_excel_template', 'sancha-siding'))
    excel_tpl_id = 'default' if format_mode == 'default_xlsx'

    default_title = if single_issue && Array(params[:issue_ids]).size == 1
                      "#{project_name} 问题 ##{params[:issue_ids].first} 详情报告"
                    else
                      "#{project_name} 工程问题汇总报告"
                    end
    title_zh = params[:title_zh].presence || default_title

    opts = {
      profileId: params[:profile_id].presence || plugin_setting('default_profile', 'general'),
      companyName: plugin_setting('company_name', '').presence,
      projectTitle: plugin_setting('project_title', '').presence,
      titleZh: title_zh,
      titleEn: params[:title_en].presence || "#{project_name} Engineering Report",
      subtitle: params[:subtitle].to_s,
      subtitleField: single_issue ? nil : params[:subtitle_field].presence,
      groupBy: single_issue ? 'none' : (params[:group_by].presence || 'none'),
      splitByGroup: false,
      includeJournals: params[:include_journals].to_s != '0' && params[:include_journals].to_s != 'false',
      formats: selected_formats,
      excelTemplate: excel_tpl_id,
      orientation: %w[portrait landscape].include?(params[:orientation]) ? params[:orientation] : 'portrait',
      singleIssueMode: single_issue
    }

    if custom_tpl
      opts[:orientation] = params[:orientation].presence || custom_tpl.orientation || 'portrait'
      case custom_tpl.template_kind
      when EngineeringReportTemplate::KIND_PRESET_JSON
        parsed = custom_tpl.parsed_json || {}
        inner = parsed['options'].is_a?(Hash) ? parsed['options'] : parsed
        opts[:templateLayout] = inner['templateLayout'] if inner['templateLayout'].is_a?(Hash)
        opts[:columns] = inner['columns'] if inner['columns'].is_a?(Array) && inner['columns'].any?
        opts[:mediaSlots] = inner['mediaSlots'] if inner['mediaSlots'].is_a?(Array)
        opts[:statDimensions] = inner['statDimensions'] if inner['statDimensions'].is_a?(Array)
        opts[:coverSignatures] = inner['coverSignatures'] if inner['coverSignatures'].is_a?(Array)
        opts[:excelTemplate] = inner['excelTemplate'] if inner['excelTemplate'].present?
        opts[:groupBy] = inner['groupBy'] if !single_issue && inner['groupBy'].present? && params[:group_by].blank?
        opts[:titleZh] = params[:title_zh].presence || inner['titleZh'].presence || title_zh
        opts[:titleEn] = inner['titleEn'].presence || opts[:titleEn]
        opts[:subtitle] = inner['subtitle'] if params[:subtitle].blank? && inner['subtitle'].present?
        opts[:orientation] = params[:orientation].presence || inner['orientation'].presence || custom_tpl.orientation
      when EngineeringReportTemplate::KIND_EXCEL_LAYOUT
        parsed = custom_tpl.parsed_json
        if parsed.is_a?(Hash)
          opts[:customExcelLayout] = parsed
          opts[:formats] = ['xlsx'] if !opts[:formats].include?('xlsx') && selected_formats.size == 1 && format_mode.blank?
        end
      when EngineeringReportTemplate::KIND_HTML_HANDLEBARS
        opts[:customHtmlTemplate] = custom_tpl.content
        opts[:customCss] = custom_tpl.custom_css.to_s
      end
    end

    opts.compact
  end

  def post_json(url, payload, extra_headers = {}, read_timeout: 60, open_timeout: OPEN_TIMEOUT)
    uri = URI.parse(url)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == 'https'
    http.open_timeout = open_timeout
    http.read_timeout = read_timeout

    headers = {
      'Content-Type' => 'application/json',
      'User-Agent' => USER_AGENT
    }.merge(extra_headers)
    req = Net::HTTP::Post.new(uri.request_uri, headers)
    req.body = JSON.generate(payload)
    http.request(req)
  end

  def get_http(url, extra_headers = {}, read_timeout: 120, open_timeout: OPEN_TIMEOUT)
    uri = URI.parse(url)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == 'https'
    http.open_timeout = open_timeout
    http.read_timeout = read_timeout

    headers = { 'User-Agent' => USER_AGENT }.merge(extra_headers)
    http.request(Net::HTTP::Get.new(uri.request_uri, headers))
  end
end
