module RedmineEngineeringReport
  module Patches
    module ProjectsHelperPatch
      def project_settings_tabs
        tabs = super
        if User.current.allowed_to?(:manage_engineering_report_templates, @project)
          tabs << {
            name: 'engineering_report_templates',
            action: :manage_engineering_report_templates,
            partial: 'engineering_report_templates/index',
            label: :label_engineering_report_templates
          }
        end
        tabs
      end
    end
  end
end

Rails.application.config.to_prepare do
  if defined?(ProjectsHelper) && !ProjectsHelper.ancestors.include?(RedmineEngineeringReport::Patches::ProjectsHelperPatch)
    ProjectsHelper.prepend(RedmineEngineeringReport::Patches::ProjectsHelperPatch)
  end
end
