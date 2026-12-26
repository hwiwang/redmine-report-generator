import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Plus, Server, ShieldCheck, Trash2, User } from 'lucide-react';
import { Button, ConfirmDialog, notify } from '@/components/ui';
import { testAuthPayload } from '@/lib/api';
import { cn } from '@/lib/cn';
import { buildConnectionDraft, getConnectionDedupKey, hasConnectionCredentials } from '@/lib/storage';
import type { AuthPayload, AuthType, RedmineConnection } from '@/lib/types';

export interface AuthGateProps {
  connections: RedmineConnection[];
  initialConnection?: RedmineConnection | null;
  notice?: { text: string; isError: boolean } | null;
  onLogin: (draft: RedmineConnection, saveToLocal: boolean) => Promise<void>;
  onDeleteConnection: (id: string) => void;
}

interface FormState {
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

function toFormState(conn?: RedmineConnection | null, defaultIsDefault = false): FormState {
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
    isDefault: conn?.isDefault !== undefined ? Boolean(conn.isDefault) : defaultIsDefault,
    sessionOnly: Boolean(conn?.sessionOnly),
  };
}

export function AuthGate({
  connections,
  initialConnection,
  notice,
  onLogin,
  onDeleteConnection,
}: AuthGateProps) {
  const [form, setForm] = useState<FormState>(() =>
    toFormState(initialConnection, connections.length === 0)
  );
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);
  const [testing, setTesting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<RedmineConnection | null>(null);

  useEffect(() => {
    if (initialConnection) {
      setForm(toFormState(initialConnection, connections.length === 0));
    }
  }, [initialConnection, connections.length]);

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
    setFeedback({ text: '正在测试连接并校验 Manager 权限...', isError: false });
    try {
      const res = await testAuthPayload(buildPayload());
      const roleTag = res.isAdmin ? 'Admin (全站)' : `Manager (${res.projectsCount ?? 0} 个授权项目)`;
      const okMsg = `验证通过！账号: ${res.user?.login || 'OK'} · 角色: ${roleTag} · ${res.customFieldsCount ?? 0} 个自定义字段`;
      setFeedback({ text: okMsg, isError: false });
      notify.success('连接与权限校验通过');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ text: `连接或权限校验失败: ${msg}`, isError: true });
      notify.error('连接测试失败', msg);
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setSubmitting(true);
    setFeedback({ text: '正在登录并校验 Manager 权限...', isError: false });
    try {
      const draft = buildConnectionDraft(connections, form);
      await onLogin(draft, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ text: msg, isError: true });
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickConnect = async (conn: RedmineConnection) => {
    if (!hasConnectionCredentials(conn)) {
      setForm(toFormState(conn, false));
      setFeedback({
        text: '当前服务器启用了公用电脑模式，请重新输入密码或 API Key 后连接。',
        isError: true,
      });
      return;
    }
    setSubmitting(true);
    setFeedback({ text: `正在连接「${conn.name}」并校验权限...`, isError: false });
    try {
      await onLogin(conn, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ text: msg, isError: true });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-100 via-brand-50/50 to-slate-200/70 px-4 py-8 flex items-center justify-center">
      <div className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex items-center justify-between gap-4 bg-brand-900 px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="m-0 text-lg font-bold tracking-tight">通用 Redmine 工程报告平台</h1>
              <p className="m-0 text-xs text-white/80">
                仅限 Redmine Manager / Admin 账号接入 · 凭据保存在本机浏览器
              </p>
            </div>
          </div>
          <a
            href="https://github.com/hwiwang/redmine-report-generator"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub: hwiwang/redmine-report-generator"
            className="rounded-lg p-2 text-white/85 hover:bg-white/15 hover:text-white transition-colors"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
              <path d="M12 0.5C5.37 0.5 0 5.87 0 12.5c0 5.3 3.44 9.8 8.21 11.39.6.11.82-.26.82-.58 0-.29-.01-1.05-.02-2.06-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.33-1.76-1.33-1.76-1.09-.75.08-.73.08-.73 1.2.08 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.49 1 .11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.62-5.48 5.92.43.37.81 1.1.81 2.22 0 1.61-.01 2.9-.01 3.29 0 .32.22.7.82.58A12.01 12.01 0 0 0 24 12.5C24 5.87 18.63 0.5 12 0.5Z" />
            </svg>
          </a>
        </div>

        {notice?.text ? (
          <div
            role={notice.isError ? 'alert' : 'status'}
            className={cn(
              'mx-6 mt-4 rounded-lg border px-3.5 py-2.5 text-xs font-medium',
              notice.isError
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            )}
          >
            {notice.text}
          </div>
        ) : null}

        <div
          className={cn(
            'grid gap-6 p-6',
            connections.length > 0 ? 'md:grid-cols-[1fr_1.35fr]' : 'grid-cols-1 max-w-xl mx-auto'
          )}
        >
          {connections.length > 0 ? (
            <section className="flex flex-col gap-3 border-b pb-5 md:border-b-0 md:border-r md:pb-0 md:pr-6 border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 flex items-center gap-1.5 text-sm font-bold text-slate-800">
                  <Server className="h-4 w-4 text-brand-900" aria-hidden="true" />
                  本机已保存服务器
                </h2>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setForm(toFormState(null, connections.length === 0));
                    setFeedback(null);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  新增服务器
                </Button>
              </div>
              <div className="flex flex-col gap-2.5 max-h-[420px] overflow-y-auto pr-0.5">
                {connections.map((conn) => {
                  const ready = hasConnectionCredentials(conn);
                  return (
                    <div
                      key={conn.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2 hover:border-brand-700/40 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-800 truncate">
                            <span className="truncate">{conn.name}</span>
                            {conn.isDefault ? (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                                默认
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-[11.5px] text-slate-500 break-all">
                            {conn.url} ·{' '}
                            {conn.authType === 'apiKey'
                              ? 'API Key'
                              : `账号: ${conn.username || '-'}`}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10.5px] font-medium',
                              ready
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-amber-100 text-amber-800'
                            )}
                          >
                            {ready ? '已就绪' : '待输入密码/密钥'}
                          </span>
                          {conn.sessionOnly ? (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700">
                              公用模式
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="apply"
                            size="xs"
                            disabled={submitting}
                            onClick={() => void handleQuickConnect(conn)}
                          >
                            连接
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => {
                              setForm(toFormState(conn, false));
                              setFeedback(null);
                            }}
                          >
                            编辑
                          </Button>
                          <Button
                            variant="danger-outline"
                            size="xs"
                            aria-label={`删除服务器 ${conn.name}`}
                            onClick={() => setPendingDelete(conn)}
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="gateNameInput" className="eng-label">
                  显示名称 (可选)
                </label>
                <input
                  id="gateNameInput"
                  type="text"
                  className="eng-input"
                  placeholder="如：生产环境 Redmine"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                />
              </div>
              <div>
                <label htmlFor="gateUrlInput" className="eng-label">
                  Redmine 地址 *
                </label>
                <input
                  id="gateUrlInput"
                  type="url"
                  className="eng-input"
                  placeholder="https://redmine.example.com"
                  required
                  value={form.url}
                  onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <span className="eng-label">登录认证方式</span>
              <div
                className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                role="tablist"
                aria-label="登录认证方式"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={form.authType === 'basic'}
                  onClick={() => setForm((prev) => ({ ...prev, authType: 'basic' }))}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors',
                    form.authType === 'basic'
                      ? 'bg-white text-brand-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  <User className="h-3.5 w-3.5" aria-hidden="true" />
                  账号密码
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={form.authType === 'apiKey'}
                  onClick={() => setForm((prev) => ({ ...prev, authType: 'apiKey' }))}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors',
                    form.authType === 'apiKey'
                      ? 'bg-white text-brand-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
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
                  <label htmlFor="gateUsernameInput" className="eng-label">
                    用户名 *
                  </label>
                  <input
                    id="gateUsernameInput"
                    type="text"
                    className="eng-input"
                    autoComplete="username"
                    placeholder="输入 Redmine 登录名"
                    value={form.username}
                    onChange={(e) => setForm((prev) => ({ ...prev, username: e.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="gatePasswordInput" className="eng-label">
                    密码 *
                  </label>
                  <input
                    id="gatePasswordInput"
                    type="password"
                    className="eng-input"
                    autoComplete="current-password"
                    placeholder="编辑留空可保留本机已存密码"
                    value={form.password}
                    onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                  />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="gateApiKeyInput" className="eng-label">
                  API Key *
                </label>
                <input
                  id="gateApiKeyInput"
                  type="password"
                  className="eng-input"
                  autoComplete="off"
                  placeholder="输入 Redmine 个人 API 访问密钥（编辑留空可保留）"
                  value={form.apiKey}
                  onChange={(e) => setForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="gateCompanyInput" className="eng-label">
                  公司抬头
                </label>
                <input
                  id="gateCompanyInput"
                  type="text"
                  className="eng-input"
                  placeholder="Engineering Co."
                  value={form.companyName}
                  onChange={(e) => setForm((prev) => ({ ...prev, companyName: e.target.value }))}
                />
              </div>
              <div>
                <label htmlFor="gateProjectTitleInput" className="eng-label">
                  默认项目标题
                </label>
                <input
                  id="gateProjectTitleInput"
                  type="text"
                  className="eng-input"
                  placeholder="留空自动识别"
                  value={form.projectTitle}
                  onChange={(e) => setForm((prev) => ({ ...prev, projectTitle: e.target.value }))}
                />
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isDefault}
                  onChange={(e) => setForm((prev) => ({ ...prev, isDefault: e.target.checked }))}
                />
                <span>设为默认服务器（下次打开自动快速连接）</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.sessionOnly}
                  onChange={(e) => setForm((prev) => ({ ...prev, sessionOnly: e.target.checked }))}
                />
                <span>公用电脑模式（仅本次会话记住密码/密钥，关闭浏览器即清除）</span>
              </label>
            </div>

            {feedback ? (
              <div
                role={feedback.isError ? 'alert' : 'status'}
                className={cn(
                  'rounded-lg border px-3 py-2 text-xs leading-relaxed',
                  feedback.isError
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                )}
              >
                {feedback.text}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <Button variant="outline" disabled={testing || submitting} onClick={() => void handleTest()}>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {testing ? '校验中...' : '测试连接 & 校验权限'}
              </Button>
              <Button type="submit" variant="apply" disabled={submitting}>
                {submitting ? '连接中...' : '连接并进入工作台'}
              </Button>
            </div>
          </form>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="移除已保存服务器"
        description={`确定从本机浏览器移除服务器「${pendingDelete?.name || pendingDelete?.id || ''}」？此操作不会影响 Redmine 服务端数据。`}
        confirmLabel="确认移除"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteConnection(pendingDelete.id);
            if (form.id === pendingDelete.id) {
              setForm(toFormState(null, connections.length <= 1));
            }
            notify.info(`已移除服务器「${pendingDelete.name}」`);
          }
          setPendingDelete(null);
        }}
      />
    </main>
  );
}
