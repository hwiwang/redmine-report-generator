class CreateEngineeringReportTemplates < ActiveRecord::Migration[5.2]
  def change
    return if table_exists?(:engineering_report_templates)

    text_limit = ActiveRecord::Base.connection.adapter_name.downcase.include?('mysql') ? 16_777_215 : nil

    create_table :engineering_report_templates do |t|
      t.string :name, null: false
      t.text :description
      t.string :template_kind, null: false, default: 'preset_json'
      t.string :target_scope, null: false, default: 'both'
      t.string :orientation, null: false, default: 'portrait'
      t.text :content, limit: text_limit
      t.text :custom_css, limit: text_limit
      t.integer :project_id
      t.integer :author_id, null: false
      t.boolean :is_default, null: false, default: false
      t.timestamps null: false
    end

    add_index :engineering_report_templates, :project_id
    add_index :engineering_report_templates, [:project_id, :template_kind], name: 'idx_eng_report_tpl_proj_kind'
  end
end
