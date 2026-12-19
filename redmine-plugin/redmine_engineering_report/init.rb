Redmine::Plugin.register :redmine_engineering_report do
  name 'Redmine Engineering Report Exporter'
  author 'Engineering Team'
  description 'Export filtered Redmine issues (with custom fields and photos) to Three-Check Four-Fix Excel, General Excel, Word, and PDF'
  version '1.0.0'

  settings default: {
    'engine_url' => 'http://127.0.0.1:3100',
    'public_redmine_url' => '',
    'plugin_shared_secret' => '',
    'default_excel_template' => 'sancha-siding'
  }, partial: 'settings/engineering_report_settings'
end

require_relative 'lib/redmine_engineering_report/hooks'

