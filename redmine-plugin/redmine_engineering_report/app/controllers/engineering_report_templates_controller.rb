require 'net/http'
require 'uri'
require 'json'

class EngineeringReportTemplatesController < ApplicationController
  before_action :require_login
  before_action :find_optional_project
  before_action :ensure_table_ready
  before_action :find_template, only: [:edit, :update, :destroy, :preview, :export_json]
  before_action :authorize_template_management

  USER_AGENT = 'RedmineEngineeringReportPlugin/2.0'.freeze

  def new
    @template = EngineeringReportTemplate.new(
      project: @project,
      author: User.current,
      template_kind: EngineeringReportTemplate::KIND_HTML_HANDLEBARS,
      target_scope: EngineeringReportTemplate::SCOPE_BOTH,
      orientation: 'portrait'
    )
    @starters = EngineeringReportTemplate.starter_templates
  end

  def create
    @template = EngineeringReportTemplate.new(project: @project, author: User.current)
    @template.safe_attributes = params[:engineering_report_template]
    @starters = EngineeringReportTemplate.starter_templates

    if @template.save
      flash[:notice] = l(:notice_engineering_report_template_created)
      redirect_to_templates_tab
    else
      render :new
    end
  end

  def edit
    @starters = EngineeringReportTemplate.starter_templates
  end

  def update
    @template.safe_attributes = params[:engineering_report_template]
    @starters = EngineeringReportTemplate.starter_templates

    if @template.save
      flash[:notice] = l(:notice_engineering_report_template_updated)
      redirect_to_templates_tab
    else
      render :edit
    end
  end

  def destroy
    @template.destroy
    flash[:notice] = l(:notice_engineering_report_template_deleted)
    redirect_to_templates_tab
  end

  def export_json
    safe_name = @template.name.gsub(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/, '_').presence || "template-#{@template.id}"
    send_data @template.to_export_json,
              type: 'application/json; charset=utf-8',
              filename: "#{safe_name}.json",
              disposition: 'attachment'
  end

  def new_import
  end

  def import_json
    raw_text = if params[:file].respond_to?(:read)
                 params[:file].read.force_encoding('UTF-8')
               else
                 params[:json_content].to_s
               end

    if raw_text.blank?
      flash.now[:error] = l(:error_engineering_report_template_import_failed, message: '请选择 JSON 文件或粘贴内容。')
      render :new_import
      return
    end

    ok, _tpl, err = EngineeringReportTemplate.import_from_json(
      raw_text,
      project: @project,
      author: User.current,
      overwrite: params[:overwrite].to_s == '1'
    )

    if ok
      flash[:notice] = l(:notice_engineering_report_template_imported)
      redirect_to_templates_tab
    else
      flash.now[:error] = l(:error_engineering_report_template_import_failed, message: err)
      render :new_import
    end
  end

  def preview
    unless Setting.rest_api_enabled? && User.current.api_key.present?
      render plain: '需要开启 Redmine REST API 且当前用户具备有效 API Key 才能预览。', status: :unprocessable_entity
      return
    end

    limit = @template.target_scope == EngineeringReportTemplate::SCOPE_SINGLE_ISSUE ? 1 : 3
    issues = (@project ? @project.issues.visible : Issue.visible).order(updated_on: :desc).limit(limit).to_a
    if issues.empty?
      render plain: '当前范围下没有可见的 Issue 用于预览。', status: :unprocessable_entity
      return
    end

    engine_url = plugin_setting('engine_url', 'http://127.0.0.1:3100').sub(%r{/+$}, '')
    redmine_url = plugin_setting('public_redmine_url', '').presence ||
                  (Setting.host_name.present? ? "#{Setting.protocol}://#{Setting.host_name}" : "#{request.base_url}#{Redmine::Utils.relative_url_root}")
    redmine_url = redmine_url.sub(%r{/+$}, '')
    headers = {
      'X-Redmine-URL' => redmine_url,
      'X-Redmine-API-Key' => User.current.api_key
    }
    secret = plugin_setting('plugin_shared_secret', '')
    headers['X-Plugin-Secret'] = secret unless secret.blank?

    project_name = @project&.name || Setting.app_title
    single_mode = @template.target_scope == EngineeringReportTemplate::SCOPE_SINGLE_ISSUE
    opts = {
      companyName: plugin_setting('company_name', '').presence,
      projectTitle: plugin_setting('project_title', '').presence,
      titleZh: "#{project_name} 模板预览 - #{@template.name}",
      titleEn: "#{project_name} Template Preview",
      groupBy: 'none',
      splitByGroup: false,
      includeJournals: true,
      formats: [@template.template_kind == EngineeringReportTemplate::KIND_EXCEL_LAYOUT ? 'xlsx' : 'pdf'],
      orientation: @template.orientation,
      singleIssueMode: single_mode
    }.compact

    if @template.template_kind == EngineeringReportTemplate::KIND_EXCEL_LAYOUT
      opts[:customExcelLayout] = @template.parsed_json
      gen_res = post_json("#{engine_url}/api/reports/generate", {
        filter: { projectId: @project&.identifier, issueIds: issues.map(&:id) }.compact,
        options: opts
      }, headers)
      unless gen_res.is_a?(Net::HTTPSuccess)
        render plain: "预览生成失败 (HTTP #{gen_res.code}): #{gen_res.body}", status: :bad_gateway
        return
      end
      gen_data = JSON.parse(gen_res.body)
      job_id = gen_data['jobId']
      job_token = gen_data['jobToken']
      status_headers = job_token.present? ? { 'X-Job-Token' => job_token } : {}
      # Brief poll for tiny sample workbook
      20.times do
        sleep 0.5
        st_res = get_http("#{engine_url}/api/reports/jobs/#{ERB::Util.url_encode(job_id)}", status_headers)
        st = JSON.parse(st_res.body)
        if st['status'] == 'done' && st['files'].is_a?(Array) && st['files'].first
          fname = st['files'].first['filename']
          dl = get_http("#{engine_url}/api/reports/jobs/#{ERB::Util.url_encode(job_id)}/download/#{ERB::Util.url_encode(fname)}", status_headers)
          send_data dl.body, filename: fname, type: dl['Content-Type'] || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: 'attachment'
          return
        elsif st['status'] == 'error'
          render plain: "Excel 预览生成失败: #{st['error']}", status: :bad_gateway
          return
        end
      end
      render plain: 'Excel 预览超时，请稍后重试。', status: :gateway_timeout
      return
    end

    if @template.template_kind == EngineeringReportTemplate::KIND_HTML_HANDLEBARS
      opts[:customHtmlTemplate] = @template.content
      opts[:customCss] = @template.custom_css.to_s
    elsif @template.template_kind == EngineeringReportTemplate::KIND_PRESET_JSON
      parsed = @template.parsed_json || {}
      inner = parsed['options'].is_a?(Hash) ? parsed['options'] : parsed
      opts[:templateLayout] = inner['templateLayout'] if inner['templateLayout'].is_a?(Hash)
      opts[:columns] = inner['columns'] if inner['columns'].is_a?(Array) && inner['columns'].any?
      opts[:mediaSlots] = inner['mediaSlots'] if inner['mediaSlots'].is_a?(Array)
      opts[:titleZh] = inner['titleZh'] if inner['titleZh'].present?
      opts[:titleEn] = inner['titleEn'] if inner['titleEn'].present?
    end

    res = post_json("#{engine_url}/api/preview/html", {
      filter: { projectId: @project&.identifier, issueIds: issues.map(&:id) }.compact,
      options: opts,
      previewLimit: limit
    }, headers)

    unless res.is_a?(Net::HTTPSuccess)
      render plain: "模板预览失败 (HTTP #{res.code}): #{res.body}", status: :bad_gateway
      return
    end

    render html: res.body.html_safe, layout: false
  rescue => e
    render plain: "模板预览异常: #{e.message}", status: :bad_gateway
  end

  private

  def ensure_table_ready
    return if EngineeringReportTemplate.available_table?

    flash[:error] = l(:error_engineering_report_migration_required)
    redirect_to_templates_tab
  end

  def find_optional_project
    @project = Project.find(params[:project_id]) if params[:project_id].present?
  rescue ActiveRecord::RecordNotFound
    render_404
  end

  def find_template
    @template = EngineeringReportTemplate.find(params[:id])
    @project ||= @template.project
  rescue ActiveRecord::RecordNotFound
    render_404
  end

  def authorize_template_management
    if @project
      render_403 unless User.current.allowed_to?(:manage_engineering_report_templates, @project)
    else
      render_403 unless User.current.admin?
    end
  end

  def redirect_to_templates_tab
    if @project
      redirect_to settings_project_path(@project, tab: 'engineering_report_templates')
    else
      redirect_to plugin_settings_path(:redmine_engineering_report, tab: 'templates')
    end
  end

  def plugin_setting(key, fallback = '')
    settings = Setting.plugin_redmine_engineering_report || {}
    settings[key].presence || fallback
  end

  def post_json(url, payload, extra_headers = {})
    uri = URI.parse(url)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == 'https'
    http.open_timeout = 15
    http.read_timeout = 60
    req = Net::HTTP::Post.new(uri.request_uri, { 'Content-Type' => 'application/json', 'User-Agent' => USER_AGENT }.merge(extra_headers))
    req.body = JSON.generate(payload)
    http.request(req)
  end

  def get_http(url, extra_headers = {})
    uri = URI.parse(url)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == 'https'
    http.open_timeout = 15
    http.read_timeout = 60
    http.request(Net::HTTP::Get.new(uri.request_uri, { 'User-Agent' => USER_AGENT }.merge(extra_headers)))
  end
end
