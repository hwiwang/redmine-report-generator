Rails.application.routes.draw do
  match 'engineering_report/modal', to: 'engineering_report#modal', via: [:get, :post], as: :engineering_report_modal
  post 'engineering_report/export', to: 'engineering_report#export', as: :engineering_report_export
  post 'engineering_report/test_connection', to: 'engineering_report#test_connection', as: :engineering_report_test_connection
  get 'engineering_report/status/:job_id', to: 'engineering_report#status', as: :engineering_report_status
  get 'engineering_report/download/:job_id/:filename', to: 'engineering_report#download', as: :engineering_report_download, constraints: { filename: /[^\/]+/ }

  resources :engineering_report_templates, except: [:index, :show] do
    member do
      get :preview
      get :export_json
    end
    collection do
      get :new_import
      post :import_json
    end
  end

  scope '/projects/:project_id' do
    resources :engineering_report_templates, except: [:index, :show], as: :project_engineering_report_templates do
      member do
        get :preview
        get :export_json
      end
      collection do
        get :new_import
        post :import_json
      end
    end
  end
end
