module RedmineEngineeringReport
  class Hooks < Redmine::Hook::ViewListener
    def view_issues_index_bottom(context = {})
      return '' unless User.current.logged?

      context[:controller].send(:render_to_string, {
        partial: 'hooks/redmine_engineering_report/export_bar',
        locals: context
      })
    end
  end
end

