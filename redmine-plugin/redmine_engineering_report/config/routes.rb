Rails.application.routes.draw do
  post 'engineering_report/export', to: 'engineering_report#export', as: :engineering_report_export
  get 'engineering_report/status/:job_id', to: 'engineering_report#status', as: :engineering_report_status
  get 'engineering_report/download/:job_id/:filename', to: 'engineering_report#download', as: :engineering_report_download, constraints: { filename: /[^\/]+/ }
end

