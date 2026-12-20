require 'net/http'
require 'uri'
require 'json'

class EngineeringReportController < ApplicationController
  before_action :require_login

  USER_AGENT = 'RedmineEngineeringReportPlugin/1.0'.freeze
  OPEN_TIMEOUT = 15
  DOWNLOAD_READ_TIMEOUT = 300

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
    redmine_url = plugin_setting('public_redmine_url', '').presence || "#{request.base_url}#{Redmine::Utils.relative_url_root}"

    payload = {
      filter: build_filter_payload,
      options: build_options_payload
    }

    headers = {
      'X-Redmine-URL' => redmine_url,
      'X-Redmine-API-Key' => api_key
    }
    shared_secret = plugin_setting('plugin_shared_secret', '')
    headers['X-Plugin-Secret'] = shared_secret unless shared_secret.blank?

    res = post_json("#{engine_url}/api/reports/generate", payload, headers)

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

  def plugin_setting(key, fallback = '')
    settings = Setting.plugin_redmine_engineering_report || {}
    settings[key].presence || fallback
  end

  def build_filter_payload
    selected_ids = Array(params[:issue_ids]).map(&:to_i).select(&:positive?)
    filter = {
      projectId: params[:project_id].presence,
      queryId: params[:query_id].present? ? params[:query_id].to_i : nil,
      statusId: params[:status_id].presence || '*',
      issueIds: selected_ids.any? ? selected_ids : nil
    }.compact

    if params[:custom_field_filters].respond_to?(:to_unsafe_h)
      cf_hash = params[:custom_field_filters].to_unsafe_h.reject { |_k, v| v.blank? }
      filter[:customFieldFilters] = cf_hash if cf_hash.any?
    end

    filter
  end

  def build_options_payload
    format_mode = params[:report_mode].presence || 'sancha_xlsx'
    project_name = @project&.name || params[:project_name].presence || 'Redmine'
    title_zh = params[:title_zh].presence || "#{project_name} 工程问题汇总报告"

    formats = case format_mode
              when 'docx' then ['docx']
              when 'pdf' then ['pdf']
              when 'all' then ['xlsx', 'docx', 'pdf']
              else ['xlsx']
              end

    opts = {
      titleZh: title_zh,
      titleEn: "#{project_name} Engineering Report",
      subtitle: params[:subtitle].to_s,
      subtitleField: params[:subtitle_field].presence,
      groupBy: params[:group_by].presence || 'none',
      splitByGroup: false,
      includeJournals: true,
      formats: formats,
      excelTemplate: format_mode == 'sancha_xlsx' ? 'sancha-siding' : 'default',
      columns: [
        { key: 'id', labelZh: '编号', labelEn: 'ID', width: 10 },
        { key: 'tracker', labelZh: '类型', labelEn: 'Tracker', width: 15 },
        { key: 'status', labelZh: '状态', labelEn: 'Status', width: 14 },
        { key: 'priority', labelZh: '等级', labelEn: 'Priority', width: 10 },
        { key: 'subject', labelZh: '主题', labelEn: 'Subject', width: 34 },
        { key: 'description', labelZh: '说明', labelEn: 'Description', width: 30 },
        { key: 'assignedTo', labelZh: '责任人', labelEn: 'Assignee', width: 14 },
        { key: 'startDate', labelZh: '开始日期', labelEn: 'Start Date', width: 13 },
        { key: 'dueDate', labelZh: '到期日期', labelEn: 'Due Date', width: 13 }
      ]
    }
    opts.compact
  end

  def post_json(url, payload, extra_headers = {}, read_timeout: 60)
    uri = URI.parse(url)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == 'https'
    http.open_timeout = OPEN_TIMEOUT
    http.read_timeout = read_timeout

    headers = {
      'Content-Type' => 'application/json',
      'User-Agent' => USER_AGENT
    }.merge(extra_headers)
    req = Net::HTTP::Post.new(uri.request_uri, headers)
    req.body = JSON.generate(payload)
    http.request(req)
  end

  def get_http(url, extra_headers = {}, read_timeout: 120)
    uri = URI.parse(url)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == 'https'
    http.open_timeout = OPEN_TIMEOUT
    http.read_timeout = read_timeout

    headers = { 'User-Agent' => USER_AGENT }.merge(extra_headers)
    http.request(Net::HTTP::Get.new(uri.request_uri, headers))
  end
end

