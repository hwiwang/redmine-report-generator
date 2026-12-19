import { state, $, formatKb, escapeHtml } from './state.js';
import { apiJson } from './api.js';
import { collectPayload } from './metadata.js';

export function setGenerateButtonsDisabled(disabled) {
  if ($('btnGenerateTop')) $('btnGenerateTop').disabled = disabled;
}

export function syncExportFloatingPill() {
  const modal = $('exportModal');
  const pill = $('exportFloatingPill');
  const pillText = $('exportFloatingText');
  if (!modal || !pill || !pillText) return;

  const isModalHidden = modal.classList.contains('hidden');
  const isMinimized = modal.dataset.minimized === 'true';
  const mode = modal.dataset.mode || '';

  if (!isModalHidden || !isMinimized || !mode) {
    pill.classList.add('hidden');
    return;
  }

  pill.classList.remove('is-queued', 'is-done', 'is-error');
  const pctText = $('progressPct')?.textContent?.trim() || '';

  if (mode === 'queued') {
    pill.classList.add('is-queued');
    pillText.textContent = pctText ? `导出${pctText}` : '导出排队中...';
  } else if (mode === 'done') {
    pill.classList.add('is-done');
    pillText.textContent = '报告已就绪 · 点击下载';
  } else if (mode === 'error' || mode === 'busy') {
    pill.classList.add('is-error');
    pillText.textContent = mode === 'busy' ? '导出队列已满 · 点击查看' : '导出失败 · 点击查看';
  } else {
    pillText.textContent = pctText ? `正在生成报告 ${pctText}` : '正在生成报告...';
  }

  pill.classList.remove('hidden');
}

export function openExportModal() {
  const modal = $('exportModal');
  if (!modal) return;
  modal.dataset.minimized = 'false';
  modal.classList.remove('hidden');
  syncExportFloatingPill();
}

export function closeExportModal(force = false) {
  const modal = $('exportModal');
  if (!modal || modal.classList.contains('hidden')) return;
  const isBusy = modal.dataset.busy === 'true';
  if (!force && isBusy) return;

  if (isBusy) {
    modal.dataset.minimized = 'true';
  } else {
    modal.dataset.minimized = 'false';
    if (state.exportRetryTimer) {
      clearInterval(state.exportRetryTimer);
      state.exportRetryTimer = null;
    }
  }
  modal.classList.add('hidden');
  syncExportFloatingPill();
}

export async function generateReport() {
  if (state.exportRetryTimer) {
    clearInterval(state.exportRetryTimer);
    state.exportRetryTimer = null;
  }

  setGenerateButtonsDisabled(true);
  const modal = $('exportModal');
  const bar = $('exportStatusBar');
  const titleEl = $('exportModalTitle');
  const hintEl = $('exportModalHint');

  const setBarState = (mode) => {
    bar.classList.remove('is-queued', 'is-done', 'is-busy', 'is-error');
    if (mode && mode !== 'running') {
      bar.classList.add(`is-${mode}`);
    }
    if (modal) {
      modal.dataset.mode = mode || 'running';
      modal.dataset.busy = mode === 'running' || mode === 'queued' ? 'true' : 'false';
    }
    if (titleEl) {
      const titles = {
        running: '正在生成报告...',
        queued: '排队等待生成...',
        done: '报告生成完成',
        busy: '导出服务繁忙',
        error: '报告生成失败',
      };
      titleEl.textContent = titles[mode] || '报告生成与导出';
    }
    if (hintEl) {
      const hints = {
        running: '可点击「关闭」转入后台生成，右下角会保留进度提示',
        queued: '任务正在队列中等待，可点击「关闭」转入后台等待',
        done: '点击上方按钮即可下载文件；按 Esc 或点击遮罩可关闭窗口',
        busy: '等待冷却倒计时结束后可一键重新导出',
        error: '请检查筛选条件或稍后重试',
      };
      hintEl.textContent = hints[mode] || '';
    }
    syncExportFloatingPill();
  };

  if (modal) {
    modal.dataset.minimized = 'false';
    modal.classList.remove('hidden');
  }
  bar.classList.remove('hidden');
  setBarState('running');
  $('downloadLinks').innerHTML = '';
  $('progressFill').style.width = '5%';
  $('progressPct').textContent = '5%';

  const startedAt = Date.now();
  let lastMessage = '正在创建导出任务...';
  let settled = false;
  let pollTimer = null;
  let elapsedTimer = null;
  let consecutivePollErrors = 0;

  const formatElapsed = () => `${Math.max(0, Math.floor((Date.now() - startedAt) / 1000))}s`;

  const updateProgressText = () => {
    $('progressText').textContent = settled
      ? lastMessage
      : `${lastMessage}（已用时 ${formatElapsed()}）`;
  };
  updateProgressText();

  const renderQueuedState = (queuePosition, message) => {
    $('progressFill').style.width = '100%';
    $('progressPct').textContent =
      typeof queuePosition === 'number' && queuePosition > 0 ? `排队第 ${queuePosition} 位` : '排队中';
    setBarState('queued');
    if (message) {
      lastMessage = message;
    } else if (typeof queuePosition === 'number' && queuePosition > 0) {
      lastMessage = `导出任务已进入队列（第 ${queuePosition} 位），等待前序任务完成...`;
    }
    updateProgressText();
  };

  const renderProgress = (ev, job) => {
    if (job?.status === 'queued' || ev?.stage === 'queued') {
      renderQueuedState(job?.queuePosition, ev?.message);
      return;
    }
    if (!ev) return;
    if (typeof ev.percent === 'number') {
      const pct = Math.max(0, Math.min(100, ev.percent));
      $('progressFill').style.width = `${pct}%`;
      $('progressPct').textContent = `${pct}%`;
    }
    setBarState(ev.stage === 'error' ? 'error' : 'running');
    if (ev.message) {
      lastMessage = ev.message;
      updateProgressText();
    }
  };

  const renderRateLimitedActions = (retryAfterSec) => {
    let remaining = Math.max(1, Math.min(60, Number(retryAfterSec) || 5));
    const container = $('downloadLinks');
    container.innerHTML = '';

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn-retry-export';
    retryBtn.disabled = true;
    retryBtn.textContent = `请稍候重试 (${remaining}s)`;

    const hintSpan = document.createElement('span');
    hintSpan.className = 'retry-hint-text';
    hintSpan.textContent = '倒计时结束后可重新提交导出请求';

    retryBtn.addEventListener('click', () => {
      void generateReport();
    });

    container.appendChild(retryBtn);
    container.appendChild(hintSpan);

    state.exportRetryTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(state.exportRetryTimer);
        state.exportRetryTimer = null;
        retryBtn.disabled = false;
        retryBtn.textContent = '立即重新导出';
        hintSpan.textContent = '服务已可重试，点击按钮重新发起导出';
        setGenerateButtonsDisabled(false);
      } else {
        retryBtn.textContent = `请稍候重试 (${remaining}s)`;
      }
    }, 1000);
  };

  const renderDownloadLinks = (job) => {
    const parts = [];
    const files = job.files || [];
    if (job.zipFile) {
      parts.push(
        `<a class="dl-pill dl-pill-primary" href="${job.zipFile.downloadUrl}" title="${escapeHtml(job.zipFile.filename)}">打包下载 ZIP · ${formatKb(job.zipFile.sizeBytes)}</a>`
      );
    }
    for (const f of files) {
      const primaryClass = !job.zipFile && files.length === 1 ? ' dl-pill-primary' : '';
      parts.push(
        `<a class="dl-pill${primaryClass}" href="${f.downloadUrl}" title="${escapeHtml(f.filename)}">${f.format.toUpperCase()} · ${formatKb(f.sizeBytes)}</a>`
      );
    }
    if (Array.isArray(job.warnings) && job.warnings.length > 0) {
      const warnLines = job.warnings
        .map((w) => `<li><strong>${escapeHtml((w.format || '').toUpperCase())}</strong> (${escapeHtml(w.filename || '')}): ${escapeHtml(w.error || '未知错误')}</li>`)
        .join('');
      parts.push(
        `<div class="export-warning-box"><strong>部分格式渲染失败（已保留其余文件下载）：</strong><ul>${warnLines}</ul></div>`
      );
    }
    $('downloadLinks').innerHTML = parts.join('');
  };

  const stopTimers = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  };

  const finishJob = (job) => {
    if (settled) return;
    settled = true;
    stopTimers();
    setGenerateButtonsDisabled(false);

    if (job.status === 'done') {
      setBarState('done');
      const lastDone = Array.isArray(job.events)
        ? [...job.events].reverse().find((ev) => ev.stage === 'done')
        : null;
      lastMessage = `${lastDone?.message || `报告生成完成！共输出 ${(job.files || []).length} 个文件。`}（总耗时 ${formatElapsed()}）`;
      $('progressFill').style.width = '100%';
      $('progressPct').textContent = '100%';
      updateProgressText();
      renderDownloadLinks(job);
    } else if (job.status === 'error') {
      setBarState('error');
      $('progressPct').textContent = '失败';
      lastMessage = `错误: ${job.error || '报告生成失败'}（耗时 ${formatElapsed()}）`;
      updateProgressText();
    }
  };

  const pollOnce = async (jobId) => {
    if (settled) return;
    pollTimer = null;
    try {
      const job = await apiJson(`/api/reports/jobs/${jobId}`);
      consecutivePollErrors = 0;
      const lastEv =
        Array.isArray(job.events) && job.events.length > 0 ? job.events[job.events.length - 1] : null;
      if (lastEv || job.status === 'queued') {
        renderProgress(lastEv, job);
      }
      if (job.status === 'done' || job.status === 'error') {
        finishJob(job);
        return;
      }
      if (!settled) {
        const nextDelay = job.status === 'queued' ? 1800 : 1200;
        pollTimer = setTimeout(() => void pollOnce(jobId), nextDelay);
      }
    } catch (err) {
      consecutivePollErrors += 1;
      const isFatalStatus = err?.status === 404 || err?.status === 403 || err?.status === 401;
      if (isFatalStatus || consecutivePollErrors >= 10) {
        settled = true;
        stopTimers();
        setGenerateButtonsDisabled(false);
        setBarState('error');
        $('progressPct').textContent = '中断';
        lastMessage = isFatalStatus
          ? `任务状态获取失败: ${err.message}`
          : `连接已中断，无法获取任务状态: ${err.message}`;
        updateProgressText();
        return;
      }
      if (!settled) {
        pollTimer = setTimeout(() => void pollOnce(jobId), 2000);
      }
    }
  };

  try {
    const payload = collectPayload();
    const created = await apiJson('/api/reports/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (created.status === 'queued') {
      renderQueuedState(created.queuePosition);
    }

    elapsedTimer = setInterval(() => {
      if (!settled) updateProgressText();
    }, 1000);
    await pollOnce(created.jobId);
  } catch (err) {
    settled = true;
    stopTimers();
    if (err?.status === 429) {
      setBarState('busy');
      $('progressFill').style.width = '100%';
      $('progressPct').textContent = '队列已满';
      lastMessage = err.message || '导出服务当前繁忙，请稍后再试。';
      updateProgressText();
      renderRateLimitedActions(err.retryAfterSec);
      return;
    }
    setBarState('error');
    $('progressPct').textContent = '失败';
    lastMessage = `错误: ${err.message}`;
    updateProgressText();
    setGenerateButtonsDisabled(false);
  }
}

