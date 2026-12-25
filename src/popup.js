(function () {
  'use strict';

  const DEFAULT_CONFIG = window.WechatEditorFilter.DEFAULT_CONFIG;
  let currentApplied = {};

  function sendBg(type, payload = {}) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, payload }, (resp) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!resp?.ok) return reject(new Error(resp?.error || '请求失败'));
        resolve(resp.data);
      });
    });
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderHistory(applied) {
    currentApplied = applied || {};
    const entries = Object.values(currentApplied).sort((a, b) => (b.appliedAt || 0) - (a.appliedAt || 0));
    document.getElementById('stat-total-applied').textContent = String(entries.length);
    document.getElementById('history-count').textContent = `共 ${entries.length} 条记录`;

    const listEl = document.getElementById('history-list');
    if (entries.length === 0) {
      listEl.innerHTML = '<li class="muted" style="text-align:center;padding:24px 0;">暂无已投递记录</li>';
      return;
    }

    listEl.innerHTML = entries
      .map(
        (item) => `
      <li class="history-item">
        <div class="history-top">
          <a class="history-link" href="${escapeHtml(item.link)}" target="_blank" rel="noopener">${escapeHtml(item.jobName)}</a>
          <span class="history-salary">${escapeHtml(item.salary)}</span>
        </div>
        <div class="history-meta">
          ${escapeHtml(item.brandName)} · ${escapeHtml(item.locationTag || '')}${item.domainTags?.length ? ` · ${escapeHtml(item.domainTags.join('/'))}` : item.isAI ? ' · AI方向' : ''} · ${formatTime(item.appliedAt)}
        </div>
      </li>
    `
      )
      .join('');
  }

  function fillForm(config) {
    const cfg = {
      ...DEFAULT_CONFIG,
      ...(config || {}),
      aiJudge: { ...DEFAULT_CONFIG.aiJudge, ...(config?.aiJudge || {}) }
    };

    document.getElementById('cfg-strictMode').checked = Boolean(cfg.strictMode);
    document.getElementById('cfg-allowPartTime').checked = Boolean(cfg.allowPartTime);
    document.getElementById('cfg-allowHaidianFullTime').checked = Boolean(cfg.allowHaidianFullTime);
    document.getElementById('cfg-restrictDomains').checked = Boolean(cfg.restrictDomains);
    document.getElementById('cfg-allowDomainAI').checked = Boolean(cfg.allowDomainAI);
    document.getElementById('cfg-allowDomainInternet').checked = Boolean(cfg.allowDomainInternet);
    document.getElementById('cfg-allowDomainEducation').checked = Boolean(cfg.allowDomainEducation);
    document.getElementById('cfg-excludeIntern').checked = Boolean(cfg.excludeIntern);
    document.getElementById('cfg-excludeHeadhunter').checked = Boolean(cfg.excludeHeadhunter);
    document.getElementById('cfg-excludeInactiveBoss').checked = Boolean(cfg.excludeInactiveBoss);
    document.getElementById('cfg-autoNextPage').checked = Boolean(cfg.autoNextPage);
    document.getElementById('cfg-dedupSameCompany').checked = Boolean(cfg.dedupSameCompany);
    document.getElementById('cfg-dailyAutoEnabled').checked = cfg.dailyAutoEnabled !== false;
    document.getElementById('cfg-dailyAutoTime').value = cfg.dailyAutoTime || '09:30';
    document.getElementById('cfg-minMonthlySalary').value = cfg.minMonthlySalary ?? 1000;
    document.getElementById('cfg-minPerArticlePrice').value = cfg.minPerArticlePrice ?? 50;
    document.getElementById('cfg-dailyLimit').value = cfg.dailyLimit;
    document.getElementById('cfg-maxScanJobs').value = cfg.maxScanJobs ?? 300;
    document.getElementById('cfg-maxJobsPerKeyword').value = cfg.maxJobsPerKeyword ?? 60;
    document.getElementById('cfg-searchKeywords').value = cfg.searchKeywords || DEFAULT_CONFIG.searchKeywords;
    document.getElementById('cfg-minDelaySec').value = cfg.minDelaySec;
    document.getElementById('cfg-maxDelaySec').value = cfg.maxDelaySec;
    document.getElementById('cfg-customExcludeKeywords').value = cfg.customExcludeKeywords || '';

    document.getElementById('cfg-aiEnabled').checked = Boolean(cfg.aiJudge.enabled);
    document.getElementById('cfg-aiBase').value = cfg.aiJudge.apiBase || 'https://api.openai.com/v1';
    document.getElementById('cfg-aiKey').value = cfg.aiJudge.apiKey || '';
    document.getElementById('cfg-aiModel').value = cfg.aiJudge.model || 'gpt-4o-mini';
  }

  async function loadAll() {
    const state = await sendBg('GET_STATE');
    document.getElementById('stat-today-applied').textContent = String(state.todayStats?.applied || 0);
    document.getElementById('stat-today-matched').textContent = String(state.todayStats?.matched || 0);
    fillForm(state.config);
    renderHistory(state.applied);
  }

  function showHint(elId, text) {
    const el = document.getElementById(elId);
    el.textContent = text;
    setTimeout(() => {
      if (el.textContent === text) el.textContent = '';
    }, 2200);
  }

  function exportCsv() {
    const entries = Object.values(currentApplied).sort((a, b) => (b.appliedAt || 0) - (a.appliedAt || 0));
    if (!entries.length) return;
    const header = ['投递时间', '岗位名称', '公司名称', '薪资', '类型/地域', '行业方向', '命中说明', '链接'];
    const rows = entries.map((e) => [
      new Date(e.appliedAt || 0).toLocaleString('zh-CN'),
      e.jobName,
      e.brandName,
      e.salary,
      e.locationTag,
      e.domainTags?.length ? e.domainTags.join('/') : e.isAI ? 'AI方向' : '',
      e.reason,
      e.link
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map((c) => `"${String(c || '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `公众号编辑投递记录_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // 切换标签页
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.getAttribute('data-tab');
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('is-active', p.id === `panel-${target}`));
    });
  });

  document.getElementById('btn-save-rules').addEventListener('click', async () => {
    const minDelaySec = Math.max(2, Number(document.getElementById('cfg-minDelaySec').value) || 4);
    const maxDelaySec = Math.max(minDelaySec, Number(document.getElementById('cfg-maxDelaySec').value) || 8);
    await sendBg('SAVE_CONFIG', {
      strictMode: document.getElementById('cfg-strictMode').checked,
      allowPartTime: document.getElementById('cfg-allowPartTime').checked,
      allowHaidianFullTime: document.getElementById('cfg-allowHaidianFullTime').checked,
      restrictDomains: document.getElementById('cfg-restrictDomains').checked,
      allowDomainAI: document.getElementById('cfg-allowDomainAI').checked,
      allowDomainInternet: document.getElementById('cfg-allowDomainInternet').checked,
      allowDomainEducation: document.getElementById('cfg-allowDomainEducation').checked,
      excludeIntern: document.getElementById('cfg-excludeIntern').checked,
      excludeHeadhunter: document.getElementById('cfg-excludeHeadhunter').checked,
      excludeInactiveBoss: document.getElementById('cfg-excludeInactiveBoss').checked,
      autoNextPage: document.getElementById('cfg-autoNextPage').checked,
      dedupSameCompany: document.getElementById('cfg-dedupSameCompany').checked,
      dailyAutoEnabled: document.getElementById('cfg-dailyAutoEnabled').checked,
      dailyAutoTime: document.getElementById('cfg-dailyAutoTime').value || '09:30',
      minMonthlySalary: Math.max(0, Number(document.getElementById('cfg-minMonthlySalary').value) || 0),
      minPerArticlePrice: Math.max(0, Number(document.getElementById('cfg-minPerArticlePrice').value) || 0),
      dailyLimit: Math.max(1, Number(document.getElementById('cfg-dailyLimit').value) || 30),
      maxScanJobs: Math.max(0, Number(document.getElementById('cfg-maxScanJobs').value) || 0),
      maxJobsPerKeyword: Math.max(15, Number(document.getElementById('cfg-maxJobsPerKeyword').value) || 60),
      searchKeywords: document.getElementById('cfg-searchKeywords').value.trim() || DEFAULT_CONFIG.searchKeywords,
      minDelaySec,
      maxDelaySec,
      customExcludeKeywords: document.getElementById('cfg-customExcludeKeywords').value.trim()
    });
    showHint('save-hint', '配置已保存并同步');
  });

  document.getElementById('btn-save-ai').addEventListener('click', async () => {
    await sendBg('SAVE_CONFIG', {
      aiJudge: {
        enabled: document.getElementById('cfg-aiEnabled').checked,
        apiBase: document.getElementById('cfg-aiBase').value.trim() || 'https://api.openai.com/v1',
        apiKey: document.getElementById('cfg-aiKey').value.trim(),
        model: document.getElementById('cfg-aiModel').value.trim() || 'gpt-4o-mini'
      }
    });
    showHint('save-ai-hint', 'AI 配置已保存');
  });

  document.getElementById('btn-run-daily-now').addEventListener('click', async () => {
    await sendBg('TRIGGER_DAILY_RUN', { force: true });
    showHint('save-hint', '已打开目标页面开始自动投递');
  });

  document.getElementById('btn-export-csv').addEventListener('click', exportCsv);
  document.getElementById('btn-clear-history').addEventListener('click', async () => {
    if (!confirm('确定清空所有已投递记录吗？')) return;
    const res = await sendBg('CLEAR_HISTORY');
    document.getElementById('stat-today-applied').textContent = '0';
    document.getElementById('stat-today-matched').textContent = '0';
    renderHistory(res.applied);
  });

  loadAll().catch(console.error);
})();
