module RedmineEngineeringReport
  class Hooks < Redmine::Hook::ViewListener
    def view_issues_index_bottom(context = {})
      return '' unless can_export?(context[:project])

      context[:controller].send(:render_to_string, {
        partial: 'hooks/redmine_engineering_report/issues_index_action',
        locals: context
      })
    end

    def view_issues_show_details_bottom(context = {})
      issue = context[:issue]
      return '' unless issue && can_export?(issue.project)

      context[:controller].send(:render_to_string, {
        partial: 'hooks/redmine_engineering_report/issue_show_action',
        locals: context
      })
    end

    def view_issues_context_menu_end(context = {})
      return '' unless User.current.logged?

      issues = Array(context[:issues])
      return '' if issues.empty?
      return '' unless issues.all? { |i| User.current.allowed_to?(:export_engineering_reports, i.project) }

      context[:controller].send(:render_to_string, {
        partial: 'hooks/redmine_engineering_report/context_menu_export',
        locals: context
      })
    end

    private

    def can_export?(project)
      return false unless User.current.logged?

      if project
        User.current.allowed_to?(:export_engineering_reports, project)
      else
        User.current.allowed_to?(:export_engineering_reports, nil, global: true)
      end
    end
  end
end
