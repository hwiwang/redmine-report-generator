Redmine::Plugin.register :redmine_engineering_report do
  name 'Redmine Engineering Report Exporter'
  author 'hwi.wang@gmail.com'
  author_url 'mailto:hwi.wang@gmail.com'
  url 'https://github.com/hwiwang/redmine-report-generator'
  description 'Export filtered Redmine issues (with custom fields and photos) to Excel, Word, and PDF with custom template management'
  version '2.0.0'

  requires_redmine version_or_higher: '4.0.0'

  settings default: {
    'engine_url' => 'http://127.0.0.1:3100',
    'public_redmine_url' => '',
    'plugin_shared_secret' => '',
    'company_name' => '',
    'project_title' => '',
    'default_excel_template' => 'sancha-siding',
    'default_profile' => 'general'
  }, partial: 'settings/engineering_report_settings'

  project_module :issue_tracking do
    permission :export_engineering_reports, {
      engineering_report: [:modal, :export, :status, :download]
    }, read: true
    permission :manage_engineering_report_templates, {
      engineering_report_templates: [
        :index, :new, :create, :edit, :update, :destroy,
        :preview, :export_json, :new_import, :import_json
      ]
    }
  end
end

if Rails.configuration.respond_to?(:autoloader) && Rails.configuration.autoloader == :zeitwerk
  Rails.autoloaders.each { |loader| loader.ignore(File.expand_path('lib', __dir__)) }
end

require_relative 'lib/redmine_engineering_report/hooks'
require_relative 'lib/redmine_engineering_report/patches/projects_helper_patch'
