import { useEffect, useState } from 'react';
import { KeyRound, Plus, Trash2, User } from 'lucide-react';
import { Button, ConfirmDialog, ModalDialog, notify } from '@/components/ui';
import { testAuthPayload } from '@/lib/api';
import { cn } from '@/lib/cn';
import { buildConnectionDraft, getConnectionDedupKey, hasConnectionCredentials } from '@/lib/storage';
import type { AuthPayload, AuthType, RedmineConnection } from '@/lib/types';

export interface ConnectionManagerModalProps {
  open: boolean;
  connections: RedmineConnection[];
  initialConnection?: RedmineConnection | null;
  showOnboardingTip?: boolean;
  onClose: () => void;
  onSaveAndConnect: (draft: RedmineConnection) => Promise<void>;
  onDeleteConnection: (id: string) => void;
}

interface ConnFormState {
  id: string;
  name: string;
  url: string;
  authType: AuthType;
  username: string;
  password: string;
  apiKey: string;
  companyName: string;
  projectTitle: string;
  isDefault: boolean;
  sessionOnly: boolean;
}

function toConnForm(conn?: RedmineConnection | null): ConnFormState {
  return {
    id: conn?.id || '',
    name: conn?.name || '',
    url: conn?.url || '',
    authType: conn?.authType === 'apiKey' ? 'apiKey' : 'basic',
    username: conn?.username || '',
    password: '',
    apiKey: '',
    companyName: conn?.companyName || '',
    projectTitle: conn?.projectTitle || '',
    isDefault: Boolean(conn?.isDefault),
    sessionOnly: Boolean(conn?.sessionOnly),
  };
}

export function ConnectionManagerModal({
  open,
  connections,
  initialConnection,
  showOnboardingTip = false,
  onClose,
  onSaveAndConnect,
  onDeleteConnection,
}: ConnectionManagerModalProps) {
  const [form, setForm] = useState<ConnFormState>(() => toConnForm(initialConnection));
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<RedmineConnection | null>(null);

  useEffect(() => {
    if (open) {
      setForm(toConnForm(initialConnection));
      setFeedback(null);
    }
  }, [open, initialConnection]);

  const buildPayload = (): AuthPayload => {
    const url = form.url.trim().replace(/\/+$/, '');
    const dedupKey = getConnectionDedupKey({
      url,
      authType: form.authType,
      username: form.username,
    });
    const existing =
      (form.id ? connections.find((c) => c.id === form.id) : null) ||
      connections.find((c) => getConnectionDedupKey(c) === dedupKey) ||
      null;
    return {
      url,
      authType: form.authType,
      username: form.username.trim(),
      password: form.password || existing?.password || '',
      apiKey: form.apiKey.trim() || existing?.apiKey || '',
      companyName: form.companyName.trim() || 'Engineering Co.',
      projectTitle: form.projectTitle.trim(),
    };
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback({ text: '正在测试连接与 Manager 权限...', isError: false });
    try {
      const res = await testAuthPayload(buildPayload());
      const roleTag = res.isAdmin ? 'Admin (全站)' : `Manager (${res.projectsCount ?? 0} 个授权项目)`;
      setFeedback({
        text: `连接成功！账号: ${res.user?.login || 'OK'} · 角色: ${roleTag} · ${res.customFieldsCount ?? 0} 个自定义字段`,
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: `连接失败: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const draft = buildConnectionDraft(connections, form);
      await onSaveAndConnect(draft);
      notify.success(`已切换到「${draft.name}」`);
      onClose();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : String(err),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalDialog open={open} onClose={onClose} title="Redmine 数据源管理" size="lg">
        <div className="grid gap-5 md:grid-cols-[0.95fr_1.35fr]">
          <div className="space-y-2.5 border-b pb-4 md:border-b-0 md:border-r md:pb-0 md:pr-4 border-slate-200">
            <div className="flex items-center justify-between">
              <strong className="text-xs font-bold text-slate-700">已保存数据源</strong>
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setForm(toConnForm(null));
                  setFeedback(null);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新增数据源
              </Button>
            </div>
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-0.5">
              {connections.map((c) => {
                const ready = hasConnectionCredentials(c);
                return (
                  <div
                    key={c.id}
                    className={cn(
                      'rounded-lg border p-2.5 text-xs space-y-1.5',
                      form.id === c.id
                        ? 'border-brand-700 bg-brand-50/50'
                        : 'border-slate-200 bg-slate-50/60'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 truncate">
                        {c.name}{' '}
                        {c.isDefault ? (
                          <span className="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-[10px] text-emerald-700">
                            默认
                          </span>
                        ) : null}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            setForm(toConnForm(c));
                            setFeedback(null);
                          }}
                        >
                          编辑
                        </Button>
                        <Button
                          variant="danger-outline"
                          size="xs"
                          aria-label={`删除数据源 ${c.name}`}
                          onClick={() => setPendingDelete(c)}
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 break-all">
                      {c.url} · {c.authType === 'apiKey' ? 'API Key' : `账号: ${c.username || '-'}`}{' '}
                      <span
                        className={cn(
                          'ml-1 rounded px-1 py-0.5 text-[10px]',
                          ready ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'
                        )}
                      >
                        {ready ? '已就绪' : '待输入凭据'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {showOnboardingTip ? (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                <strong>请补全当前 Redmine 登录凭据</strong>
                <div className="mt-0.5 text-blue-800/90">
                  该服务器启用了公用电脑模式，请重新输入账号密码或 API Key 以继续连接。
                </div>
              </div>
            ) : null}

            <div>
              <label htmlFor="connNameInput" className="eng-label">
                显示名称
              </label>
              <input
                id="connNameInput"
                type="text"
                className="eng-input"
                placeholder="如：生产环境 Redmine"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              />
            </div>

            <div>
              <label htmlFor="connUrlInput" className="eng-label">
                Redmine 地址
              </label>
              <input
                id="connUrlInput"
                type="url"
                className="eng-input"
                placeholder="https://redmine.example.com"
                required
                value={form.url}
                onChange={(e) => setForm((p) => ({ ...p, url: e.target.value }))}
              />
            </div>

            <div>
              <span className="eng-label">登录认证方式</span>
              <div
                className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={form.authType === 'basic'}
                  onClick={() => setForm((p) => ({ ...p, authType: 'basic' }))}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold cursor-pointer',
                    form.authType === 'basic'
                      ? 'bg-white text-brand-900 shadow-xs'
                      : 'text-slate-600'
                  )}
                >
                  <User className="h-3.5 w-3.5" aria-hidden="true" />
                  账号密码
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={form.authType === 'apiKey'}
                  onClick={() => setForm((p) => ({ ...p, authType: 'apiKey' }))}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold cursor-pointer',
                    form.authType === 'apiKey'
                      ? 'bg-white text-brand-900 shadow-xs'
                      : 'text-slate-600'
                  )}
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  API Key
                </button>
              </div>
            </div>

            {form.authType === 'basic' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="connUsernameInput" className="eng-label">
                    用户名
                  </label>
                  <input
                    id="connUsernameInput"
                    type="text"
                    className="eng-input"
                    autoComplete="username"
                    value={form.username}
                    onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="connPasswordInput" className="eng-label">
                    密码
                  </label>
                  <input
                    id="connPasswordInput"
                    type="password"
                    className="eng-input"
                    autoComplete="current-password"
                    placeholder="编辑留空保留原密码"
                    value={form.password}
                    onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                  />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="connApiKeyInput" className="eng-label">
                  API Key (编辑已有连接留空则保留原密钥)
                </label>
                <input
                  id="connApiKeyInput"
                  type="password"
                  className="eng-input"
                  placeholder="输入 Redmine API Key"
                  value={form.apiKey}
                  onChange={(e) => setForm((p) => ({ ...p, apiKey: e.target.value }))}
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="connCompanyInput" className="eng-label">
                  公司抬头
                </label>
                <input
                  id="connCompanyInput"
                  type="text"
                  className="eng-input"
                  placeholder="Engineering Co."
                  value={form.companyName}
                  onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
                />
              </div>
              <div>
                <label htmlFor="connProjectTitleInput" className="eng-label">
                  默认项目标题
                </label>
                <input
                  id="connProjectTitleInput"
                  type="text"
                  className="eng-input"
                  placeholder="留空自动识别"
                  value={form.projectTitle}
                  onChange={(e) => setForm((p) => ({ ...p, projectTitle: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => setForm((p) => ({ ...p, isDefault: e.target.checked }))}
                />
                <span>设为默认服务器</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.sessionOnly}
                  onChange={(e) => setForm((p) => ({ ...p, sessionOnly: e.target.checked }))}
                />
                <span>公用电脑模式（仅本次会话记住密码/密钥，不保存到本机）</span>
              </label>
            </div>

            {feedback ? (
              <div
                role={feedback.isError ? 'alert' : 'status'}
                className={cn(
                  'rounded-lg border px-3 py-2 text-xs',
                  feedback.isError
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                )}
              >
                {feedback.text}
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" disabled={testing || saving} onClick={() => void handleTest()}>
                {testing ? '测试中...' : '测试连接'}
              </Button>
              <Button type="submit" variant="apply" disabled={saving}>
                {saving ? '连接中...' : '保存并连接'}
              </Button>
            </div>
          </form>
        </div>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除数据源"
        description={`确定删除服务器「${pendingDelete?.name || ''}」？`}
        confirmLabel="确认删除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteConnection(pendingDelete.id);
            notify.info(`已删除服务器「${pendingDelete.name}」`);
          }
          setPendingDelete(null);
        }}
      />
    </>
  );
}
