/**
 * Boss 直聘页面主逻辑（MAIN 世界）
 * 挂载在 zhipin.com 职位列表页，读取页面 Vue 实例数据、执行严格筛选、标注岗位卡片、按需调用沟通接口。
 */
(function () {
  'use strict';

  if (window.__WEH_LOADED__) return;
  window.__WEH_LOADED__ = true;

  const CHANNEL = 'WEH_BRIDGE_V1';
  const Filter = window.WechatEditorFilter;
  if (!Filter) {
    console.error('[公众号编辑筛选助手] filter-engine.js 未加载');
    return;
  }

  // ======================== 桥接通信 ========================
  let reqSeq = 0;
  const pendingReqs = new Map();

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL) return;

    if (msg.direction === 'from-bg' && pendingReqs.has(msg.reqId)) {
      const { resolve, reject } = pendingReqs.get(msg.reqId);
      pendingReqs.delete(msg.reqId);
      if (msg.ok) resolve(msg.data);
      else reject(new Error(msg.error || '后台请求失败'));
    } else if (msg.direction === 'storage-changed') {
      syncStateFromBackground();
    }
  });

  function callBg(type, payload = {}) {
    return new Promise((resolve, reject) => {
      const reqId = ++reqSeq;
      const timer = setTimeout(() => {
        pendingReqs.delete(reqId);
        reject(new Error('插件通信超时，请刷新页面'));
      }, 25000);

      pendingReqs.set(reqId, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });

      window.postMessage({ channel: CHANNEL, direction: 'to-bg', reqId, type, payload }, '*');
    });
  }

  // ======================== 工具函数 ========================
  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function randomMs(minSec, maxSec) {
    const lo = Math.max(1, Number(minSec) || 4);
    const hi = Math.max(lo, Number(maxSec) || 8);
    return Math.floor((lo + Math.random() * (hi - lo)) * 1000);
  }

  function getBstToken() {
    try {
      if (window.Cookie && typeof window.Cookie.get === 'function') {
        const t = window.Cookie.get('bst');
        if (t) return t;
      }
    } catch (_) {}
    const m = document.cookie.match(/(?:^|;\s*)bst=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function formatActiveTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    const day = 864e5;
    if (diff < day) return '今日活跃';
    if (diff < 2 * day) return '昨日活跃';
    if (diff < 7 * day) return '本周活跃';
    if (diff < 30 * day) return '本月活跃';
    return '较久未活跃';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isJobPageUrl(url) {
    return (
      url.includes('/web/geek/job') ||
      url.includes('/web/geek/jobs') ||
      url.includes('/web/geek/job-recommend')
    );
  }

  // ======================== Boss 直聘 Vue 适配 ========================
  function findJobContainerVue() {
    const selectors = [
      '#wrap .page-job-wrapper',
      '.job-recommend-main',
      '.page-jobs-main',
      '.job-search-wrapper'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.__vue__ && Array.isArray(el.__vue__.jobList)) {
        return el.__vue__;
      }
    }
    return null;
  }

  function normalizeJobItem(raw) {
    return {
      jobId: raw.encryptJobId,
      securityId: raw.securityId,
      lid: raw.lid,
      link: `https://www.zhipin.com/job_detail/${raw.encryptJobId}.html`,
      companyId: raw.encryptBrandId || '',
      hrId: raw.encryptBossId || '',
      jobName: raw.jobName || '',
      salary: raw.salaryDesc || '',
      cityName: raw.cityName || '',
      areaDistrict: raw.areaDistrict || '',
      businessDistrict: raw.businessDistrict || '',
      address: [raw.cityName, raw.areaDistrict, raw.businessDistrict].filter(Boolean).join('-'),
      experienceName: raw.jobExperience || raw.jobLabels?.[0] || '',
      degreeName: raw.jobDegree || '',
      jobLabels: Array.isArray(raw.jobLabels) ? raw.jobLabels : [],
      skills: Array.isArray(raw.skills) ? raw.skills : [],
      welfareList: Array.isArray(raw.welfareList) ? raw.welfareList : [],
      brandName: raw.brandName || '',
      brandIndustry: raw.brandIndustry || '',
      brandScale: raw.brandScaleName || '',
      bossName: raw.bossName || '',
      bossTitle: raw.bossTitle || '',
      isHeadhunter: raw.goldHunter === 1,
      activeTimeStr: raw.lastModifyTime ? formatActiveTime(raw.lastModifyTime) : '',
      jobDescription: '',
      _raw: raw
    };
  }

  async function fetchJobDetailViaVue(vue, job) {
    if (!vue || typeof vue.clickJobCardAction !== 'function') {
      throw new Error('页面未暴露岗位点击方法，请刷新后重试');
    }
    vue.clickJobCardAction(job._raw);

    const start = Date.now();
    while (Date.now() - start < 12000) {
      const detail = vue.jobDetail;
      if (detail && detail.lid && detail.lid === job.lid && detail.jobInfo) {
        return detail;
      }
      await sleep(150);
    }
    throw new Error('加载岗位 JD 超时');
  }

  function findScrollableContainer() {
    const candidates = [
      '.job-list-container',
      '.rec-job-list',
      '.job-list-box',
      '.search-job-result',
      '.page-jobs-main',
      '.job-recommend-main'
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el && el.scrollHeight > el.clientHeight + 30) {
        const style = window.getComputedStyle(el);
        if (/(auto|scroll)/.test(style.overflowY)) {
          return el;
        }
      }
    }
    // 向上回溯最后一个岗位卡片的最近可滚动祖先元素
    const cards = document.querySelectorAll('.job-card-wrapper, .job-card-box, .rec-job-list li, .job-list-box li');
    let node = cards.length ? cards[cards.length - 1].parentElement : null;
    while (node && node !== document.body && node !== document.documentElement) {
      if (node.scrollHeight > node.clientHeight + 30) {
        const style = window.getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowY)) {
          return node;
        }
      }
      node = node.parentElement;
    }
    return null;
  }

  function hasUnseenJobs(vue, seenJobIds) {
    const list = Array.isArray(vue?.jobList) ? vue.jobList : [];
    for (let i = 0; i < list.length; i++) {
      const id = list[i]?.encryptJobId;
      if (id && !seenJobIds.has(id)) return true;
    }
    return false;
  }

  function scrollPageToBottom(wiggle = false) {
    const container = findScrollableContainer();
    const cards = document.querySelectorAll('.job-card-wrapper, .job-card-box, .rec-job-list li, .job-list-box li');
    const lastCard = cards.length ? cards[cards.length - 1] : null;

    if (wiggle) {
      if (container) {
        container.scrollTop = Math.max(0, container.scrollTop - 220);
        container.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
      window.scrollBy({ top: -220, behavior: 'instant' });
    }

    setTimeout(() => {
      if (lastCard) {
        try {
          lastCard.scrollIntoView({ behavior: 'smooth', block: 'end' });
        } catch (_) {}
      }
      if (container) {
        container.scrollTop = container.scrollHeight;
        container.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
      const docHeight = Math.max(
        document.documentElement.scrollHeight,
        document.body.scrollHeight
      );
      window.scrollTo({ top: docHeight, behavior: 'smooth' });
      window.dispatchEvent(new Event('scroll'));
    }, wiggle ? 260 : 0);
  }

  function tryClickNextPageButton() {
    const nextBtn =
      document.querySelector('.options-pages a.next:not(.disabled)') ||
      document.querySelector('.options-pages .ui-icon-arrow-right')?.closest('a:not(.disabled)');
    if (nextBtn) {
      nextBtn.click();
      return true;
    }
    return false;
  }

  async function waitForNewJobs(vue, seenJobIds, prevLen, prevFirstId, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (state.stopRequested) return false;
      const curList = Array.isArray(vue.jobList) ? vue.jobList : [];
      const curFirstId = curList[0]?.encryptJobId || '';
      if (hasUnseenJobs(vue, seenJobIds) || curList.length > prevLen || (curFirstId && curFirstId !== prevFirstId)) {
        return true;
      }
      await sleep(280);
    }
    return false;
  }

  /**
   * 多策略自动向下翻页 / 触发 Ajax 无限滚动加载更多岗位
   */
  async function scrollAndLoadMoreJobs(vue, seenJobIds, batchNum) {
    if (!vue) return false;
    if (vue.hasMore === false) return false;

    const prevLen = Array.isArray(vue.jobList) ? vue.jobList.length : 0;
    const prevFirstId = vue.jobList?.[0]?.encryptJobId || '';

    // 策略 1：模拟真人滚动到底部触发 Boss 直聘 Ajax 无限加载（最多 3 次，含回拉重触发）
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (state.stopRequested) return false;
      state.statusText =
        attempt === 1
          ? `正在自动向下滚动加载第 ${batchNum} 批岗位…`
          : `等待 Ajax 返回新岗位（重试 ${attempt}/3）…`;
      renderPanel();

      scrollPageToBottom(attempt > 1);
      const loaded = await waitForNewJobs(vue, seenJobIds, prevLen, prevFirstId, 3800);
      if (loaded) return true;
      if (vue.hasMore === false) return false;
    }

    // 策略 2：若为传统分页搜索页，尝试点击「下一页」按钮
    if (tryClickNextPageButton()) {
      state.statusText = `正在切换下一页（第 ${batchNum} 页）…`;
      renderPanel();
      const loaded = await waitForNewJobs(vue, seenJobIds, prevLen, prevFirstId, 5000);
      if (loaded) return true;
    }

    // 策略 3：兜底调用页面 Vue 分页方法
    const nextPage = (vue.pageVo?.page || 1) + 1;
    const fn =
      location.href.includes('/web/geek/job-recommend') || location.href.includes('/web/geek/jobs')
        ? vue.loadMore || vue.searchJobAction || vue.onSearch
        : vue.pageChangeAction || vue.searchJobAction;

    if (typeof fn === 'function') {
      try {
        fn.call(vue, nextPage);
        const loaded = await waitForNewJobs(vue, seenJobIds, prevLen, prevFirstId, 5000);
        if (loaded) return true;
      } catch (_) {}
    }

    return false;
  }

  /**
   * 调用 Boss 直聘原生「立即沟通」接口（与 BOSS Helper 相同端点）
   */
  async function applyJobApi(job, retry = 2) {
    const token = getBstToken();
    if (!token) {
      throw new Error('未获取到登录凭证（bst），请先登录 Boss 直聘并刷新页面');
    }

    const url = new URL('https://www.zhipin.com/wapi/zpgeek/friend/add.json');
    url.searchParams.set('securityId', job.securityId);
    url.searchParams.set('jobId', job.jobId);

    const resp = await fetch(url.toString(), {
      method: 'POST',
      headers: { Zp_token: token },
      signal: AbortSignal.timeout(10000)
    });
    const data = await resp.json();

    if (data.code === 0) {
      return { ok: true, data };
    }

    const errMsg = String(data?.zpData?.bizData?.chatRemindDialog?.content || data.message || '投递失败');

    if (errMsg.includes('150位BOSS') || errMsg.includes('上限')) {
      const err = new Error(`已达平台每日沟通上限：${errMsg}`);
      err.fatalStop = true;
      throw err;
    }
    if (errMsg.includes('操作过于频繁') || errMsg.includes('频繁')) {
      const err = new Error(`触发频率限制，已自动停止：${errMsg}`);
      err.fatalStop = true;
      throw err;
    }
    if (errMsg.includes('已沟通') || errMsg.includes('已是好友')) {
      return { ok: true, alreadyApplied: true, message: errMsg };
    }

    if (retry > 0) {
      await sleep(1500);
      return applyJobApi(job, retry - 1);
    }
    throw new Error(errMsg);
  }

  // ======================== 运行状态 ========================
  const state = {
    config: { ...Filter.DEFAULT_CONFIG },
    applied: {},
    todayStats: { date: '', applied: 0, matched: 0, scanned: 0 },
    queueRun: null,
    running: false,
    stopRequested: false,
    collapsed: false,
    statusText: '就绪，等待开始筛选',
    sessionScanned: 0,
    sessionSkipped: 0,
    matchedJobs: [], // { job, evalResult, appliedStatus: 'matched' | 'applied' | 'error', errorMsg?, sourceKeyword? }
    logs: []
  };

  function addLog(text, level = 'info') {
    const now = new Date();
    const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    state.logs.unshift({ time: t, text, level });
    if (state.logs.length > 60) state.logs.pop();
    renderPanel();
  }

  async function syncStateFromBackground() {
    try {
      const res = await callBg('GET_STATE');
      if (res.config) {
        state.config = {
          ...Filter.DEFAULT_CONFIG,
          ...res.config,
          aiJudge: {
            ...Filter.DEFAULT_CONFIG.aiJudge,
            ...(res.config.aiJudge || {})
          }
        };
      }
      state.applied = res.applied || {};
      state.todayStats = res.todayStats || state.todayStats;
      state.queueRun = res.queueRun || null;
      if (state.queueRun && Array.isArray(state.queueRun.matchedItems) && !state.matchedJobs.length) {
        state.matchedJobs = state.queueRun.matchedItems;
      }
      renderPanel();
    } catch (err) {
      console.warn('[公众号编辑筛选助手] 读取配置失败:', err);
    }
  }

  function isCompanyAlreadyApplied(companyId) {
    if (!companyId || !state.config.dedupSameCompany) return false;
    return Object.values(state.applied).some((item) => item.companyId && item.companyId === companyId);
  }

  /**
   * 永久去重记忆检查：覆盖 jobId、公司+岗位指纹（防止重发换ID）、同HR同岗位、以及同公司去重
   */
  function getAppliedMemoryHit(job) {
    if (state.applied[job.jobId]) return '历史已投递（同岗位）';
    const fp = Filter.buildJobFingerprint(job);
    const records = Object.values(state.applied);
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (fp && r.fingerprint && r.fingerprint === fp) {
        return '历史已投递（同公司同岗位）';
      }
      if (job.hrId && r.hrId && r.hrId === job.hrId && r.jobName === job.jobName) {
        return '历史已投递（同Boss同岗位）';
      }
    }
    if (isCompanyAlreadyApplied(job.companyId)) {
      return '历史已投递（同公司去重）';
    }
    return '';
  }

  // ======================== 页面岗位卡片标注 ========================
  function findJobCardElement(jobId) {
    const cards = document.querySelectorAll('.job-card-wrapper, .job-card-box, .rec-job-list li, .job-list-box li');
    for (const card of cards) {
      if (card.__vue__?.job?.encryptJobId === jobId) return card;
      if (card.querySelector(`a[href*="${jobId}"]`)) return card;
    }
    return null;
  }

  function tagJobCardOnPage(jobId, kind, text) {
    const card = findJobCardElement(jobId);
    if (!card) return;

    card.classList.remove('weh-card-matched', 'weh-card-applied', 'weh-card-skipped');
    if (kind === 'matched') card.classList.add('weh-card-matched');
    else if (kind === 'applied') card.classList.add('weh-card-applied');
    else if (kind === 'skipped') card.classList.add('weh-card-skipped');

    let badge = card.querySelector('.weh-card-badge');
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'weh-card-badge';
      card.style.position = card.style.position || 'relative';
      card.insertBefore(badge, card.firstChild);
    }
    badge.className = `weh-card-badge weh-badge-${kind}`;
    badge.textContent = text;
  }

  function buildSearchUrl(task) {
    return `https://www.zhipin.com/web/geek/jobs?query=${encodeURIComponent(task.query)}&city=${encodeURIComponent(task.cityCode)}`;
  }

  function isOnTaskUrl(task) {
    try {
      const u = new URL(location.href);
      const q = (u.searchParams.get('query') || '').trim();
      const c = (u.searchParams.get('city') || '').trim();
      return u.pathname.includes('/web/geek/job') && q === task.query && (!c || c === task.cityCode);
    } catch (_) {
      return false;
    }
  }

  async function waitForJobListReady(timeoutMs = 14000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (state.stopRequested) return null;
      const vue = findJobContainerVue();
      if (vue && Array.isArray(vue.jobList) && vue.jobList.length > 0) {
        return vue;
      }
      // 如果页面明确显示无搜索结果，提前返回空
      const emptyEl = document.querySelector('.job-empty-wrapper, .empty-box, .no-data-box');
      if (emptyEl && emptyEl.offsetParent !== null && Date.now() - start > 3000) {
        return vue;
      }
      await sleep(400);
    }
    return findJobContainerVue();
  }

  function serializeMatchedItem(record) {
    const { _raw, ...cleanJob } = record.job;
    return {
      job: cleanJob,
      evalResult: record.evalResult,
      appliedStatus: record.appliedStatus,
      errorMsg: record.errorMsg || '',
      sourceKeyword: record.sourceKeyword || ''
    };
  }

  async function saveQueueState(nextQueue) {
    state.queueRun = nextQueue;
    await callBg('SET_QUEUE_RUN', nextQueue).catch(() => {});
  }

  async function startMultiKeywordQueue() {
    if (state.running) return;
    const tasks = Filter.parseSearchTasks(state.config.searchKeywords);
    if (!tasks.length) {
      state.statusText = '未配置轮巡关键词，请在插件弹窗中设置';
      addLog(state.statusText, 'warn');
      renderPanel();
      return;
    }

    state.matchedJobs = [];
    state.sessionScanned = 0;
    state.sessionSkipped = 0;

    const queue = {
      active: true,
      index: 0,
      tasks,
      totalScanned: 0,
      matchedItems: []
    };
    await saveQueueState(queue);
    addLog(`启动多关键词轮巡，共 ${tasks.length} 个词`, 'info');
    await continueMultiKeywordQueue();
  }

  async function continueMultiKeywordQueue() {
    const q = state.queueRun;
    if (!q || !q.active || !Array.isArray(q.tasks) || q.index >= q.tasks.length) {
      return;
    }
    const task = q.tasks[q.index];
    if (!isOnTaskUrl(task)) {
      state.statusText = `正在切换关键词 (${q.index + 1}/${q.tasks.length})：${task.label}`;
      renderPanel();
      location.href = buildSearchUrl(task);
      return;
    }

    state.running = true;
    state.stopRequested = false;
    state.statusText = `等待加载 (${q.index + 1}/${q.tasks.length})：${task.label}`;
    renderPanel();

    const vue = await waitForJobListReady(14000);
    state.running = false;
    if (state.stopRequested) {
      await saveQueueState({ ...q, active: false });
      renderPanel();
      return;
    }

    if (vue && Array.isArray(vue.jobList) && vue.jobList.length > 0) {
      await startScan({
        isQueueStep: true,
        sourceKeyword: task.label,
        forceAutoMode: Boolean(q.forceAutoMode),
        maxJobsOverride: Number(state.config.maxJobsPerKeyword) || 60
      });
    } else {
      addLog(`关键词「${task.label}」未搜到岗位，跳过`, 'info');
    }

    // 检查是否中途被手动停止或触发风控/上限
    if (state.stopRequested || !state.queueRun?.active) {
      await saveQueueState({ ...(state.queueRun || q), active: false });
      renderPanel();
      return;
    }

    const updatedQueue = {
      ...q,
      index: q.index + 1,
      totalScanned: (q.totalScanned || 0) + state.sessionScanned,
      matchedItems: state.matchedJobs.map(serializeMatchedItem)
    };

    if (updatedQueue.index >= updatedQueue.tasks.length) {
      updatedQueue.active = false;
      await saveQueueState(updatedQueue);
      state.statusText = `全部 ${updatedQueue.tasks.length} 个关键词轮巡完成，共命中 ${state.matchedJobs.length} 个公众号编辑岗位`;
      addLog(state.statusText, 'match');
      renderPanel();
      return;
    }

    await saveQueueState(updatedQueue);
    const nextTask = updatedQueue.tasks[updatedQueue.index];
    state.statusText = `即将切换下一关键词 (${updatedQueue.index + 1}/${updatedQueue.tasks.length})：${nextTask.label}`;
    addLog(`准备切换至「${nextTask.label}」`, 'info');
    renderPanel();
    await sleep(2200);
    if (!state.stopRequested && state.queueRun?.active) {
      location.href = buildSearchUrl(nextTask);
    }
  }

  // ======================== 核心扫描与投递流程 ========================
  async function startScan(options = {}) {
    if (state.running) return;
    const isQueueStep = Boolean(options.isQueueStep);
    const sourceKeyword = options.sourceKeyword || '';
    const effectiveMode = options.forceAutoMode ? 'auto' : state.config.mode;
    const vue = findJobContainerVue();
    if (!vue || !Array.isArray(vue.jobList) || vue.jobList.length === 0) {
      state.statusText = '未检测到岗位列表，请先进入 Boss 直聘推荐或搜索页';
      addLog('未检测到页面岗位数据，请确认当前在职位列表页', 'warn');
      renderPanel();
      return;
    }

    state.running = true;
    state.stopRequested = false;
    state.sessionScanned = 0;
    state.sessionSkipped = 0;
    const seenJobIds = new Set();
    let batchNum = 1;
    let emptyScrollStreak = 0;
    let fatalStopped = false;

    const maxScan =
      isQueueStep && options.maxJobsOverride
        ? options.maxJobsOverride
        : Number(state.config.maxScanJobs) || 0;

    const modeLabel = effectiveMode === 'auto' ? '自动筛选并投递' : '仅筛选预览';
    const prefix = sourceKeyword ? `[${sourceKeyword}] ` : '';
    state.statusText = `${prefix}正在运行：${modeLabel}`;
    addLog(
      `${prefix}开始筛选（${modeLabel}，自动向下翻页：${state.config.autoNextPage ? '开' : '关'}）`,
      'info'
    );
    renderPanel();

    try {
      while (!state.stopRequested) {
        const list = Array.isArray(vue.jobList) ? vue.jobList.slice() : [];
        let newInBatch = 0;

        for (const rawItem of list) {
          if (state.stopRequested) break;
          if (!rawItem || !rawItem.encryptJobId) continue;
          if (seenJobIds.has(rawItem.encryptJobId)) continue;
          seenJobIds.add(rawItem.encryptJobId);
          newInBatch++;

          if (maxScan > 0 && state.sessionScanned >= maxScan) {
            state.statusText = `${prefix}已扫描本轮上限 ${maxScan} 个岗位`;
            addLog(state.statusText, 'info');
            break;
          }

          const job = normalizeJobItem(rawItem);
          state.sessionScanned++;

          // 永久去重记忆检查（以前投过的以后绝不重复投）
          const memHit = getAppliedMemoryHit(job);
          if (memHit) {
            state.sessionSkipped++;
            tagJobCardOnPage(job.jobId, 'applied', memHit);
            continue;
          }

          // 阶段一：列表初筛
          const pre = Filter.preFilterJob(job, state.config);
          if (!pre.pass) {
            state.sessionSkipped++;
            tagJobCardOnPage(job.jobId, 'skipped', `跳过 · ${pre.reason}`);
            continue;
          }

          // 阶段二：滚动到候选卡片并点击加载完整 JD
          const cardEl = findJobCardElement(job.jobId);
          if (cardEl) {
            try {
              cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } catch (_) {}
          }
          state.statusText = `正在核实 JD：${job.jobName}`;
          renderPanel();
          try {
            const detail = await fetchJobDetailViaVue(vue, job);
            job.jobDescription = detail.jobInfo?.postDescription || '';
            if (detail.jobInfo?.locationName) job.cityName = detail.jobInfo.locationName;
            if (detail.jobInfo?.address) {
              job.address = `${job.address} ${detail.jobInfo.address}`.trim();
            }
            if (detail.bossInfo?.activeTimeDesc) {
              job.activeTimeStr = detail.bossInfo.activeTimeDesc;
            }
            // 若 Boss 直聘原生已显示「继续沟通/已沟通」，写入永久记忆并跳过
            const alreadyChattedOnBoss =
              Boolean(detail.jobInfo?.hasChatted) ||
              Boolean(detail.isFriend) ||
              Boolean(document.querySelector('.job-detail-box .op-btn-chat')?.textContent?.includes('继续沟通'));
            if (alreadyChattedOnBoss) {
              state.sessionSkipped++;
              tagJobCardOnPage(job.jobId, 'applied', 'Boss已沟通过（已记入去重）');
              await callBg('RECORD_APPLIED', {
                jobId: job.jobId,
                jobName: job.jobName,
                brandName: job.brandName,
                companyId: job.companyId,
                hrId: job.hrId,
                fingerprint: Filter.buildJobFingerprint(job),
                salary: job.salary,
                locationTag: '',
                domainTags: [],
                isAI: false,
                reason: '平台已有沟通记录，自动写入永久去重记忆',
                link: job.link,
                countTowardToday: false
              })
                .then((saved) => {
                  state.applied = saved.applied;
                })
                .catch(() => {});
              continue;
            }
          } catch (jdErr) {
            state.sessionSkipped++;
            tagJobCardOnPage(job.jobId, 'skipped', '跳过 · JD加载失败');
            addLog(`「${job.jobName}」JD 加载失败，已跳过`, 'warn');
            continue;
          }

          if (state.stopRequested) break;

          // 终审规则过滤
          const evalRes = Filter.evaluateJob(job, state.config);
          if (!evalRes.pass) {
            state.sessionSkipped++;
            tagJobCardOnPage(job.jobId, 'skipped', `跳过 · ${evalRes.reason}`);
            await sleep(900 + Math.random() * 700);
            continue;
          }

          // 可选：AI 二次语义复核
          if (state.config.aiJudge?.enabled && state.config.aiJudge?.apiKey) {
            state.statusText = `AI 复核中：${job.jobName}`;
            renderPanel();
            try {
              const aiRes = await callBg('AI_JUDGE', { job, aiConfig: state.config.aiJudge });
              if (!aiRes.pass) {
                state.sessionSkipped++;
                tagJobCardOnPage(job.jobId, 'skipped', `AI跳过 · ${aiRes.reason}`);
                addLog(`AI 拦截「${job.jobName}」：${aiRes.reason}`, 'warn');
                await sleep(800);
                continue;
              }
              evalRes.reason = `${evalRes.locationTag} · AI复核通过`;
            } catch (aiErr) {
              addLog(`AI 复核异常（${aiErr.message}），按本地严格规则保留`, 'warn');
            }
          }

          // 命中目标岗位！
          const domainLabel = (evalRes.domainTags || []).join('/');
          const matchBadge = `${evalRes.locationTag}${domainLabel ? ` · ${domainLabel}` : ''}`;
          let record = state.matchedJobs.find((m) => m.job.jobId === job.jobId);
          if (!record) {
            record = {
              job,
              evalResult: evalRes,
              appliedStatus: 'matched',
              errorMsg: '',
              sourceKeyword
            };
            state.matchedJobs.unshift(record);
            if (isQueueStep && state.queueRun) {
              saveQueueState({
                ...state.queueRun,
                matchedItems: state.matchedJobs.map(serializeMatchedItem)
              });
            }
          }

          await callBg('UPDATE_COUNTERS', { scanned: 1, matched: 1 }).then((s) => {
            state.todayStats = s;
          }).catch(() => {});

          if (effectiveMode === 'preview') {
            tagJobCardOnPage(job.jobId, 'matched', `符合 · ${matchBadge}`);
            addLog(`命中「${job.jobName}」（${job.brandName} · ${matchBadge}）`, 'match');
            await sleep(1000 + Math.random() * 800);
          } else {
            // 自动投递模式
            if ((state.todayStats.applied || 0) >= (state.config.dailyLimit || 30)) {
              state.statusText = `已达到今日投递上限（${state.config.dailyLimit} 个），停止自动投递`;
              addLog(state.statusText, 'warn');
              state.stopRequested = true;
              fatalStopped = true;
              tagJobCardOnPage(job.jobId, 'matched', `符合未投 · 达上限`);
              break;
            }

            state.statusText = `正在投递：${job.jobName}`;
            renderPanel();
            try {
              const apiRes = await applyJobApi(job);
              record.appliedStatus = 'applied';
              tagJobCardOnPage(job.jobId, 'applied', apiRes.alreadyApplied ? '已沟通过' : `已投递 · ${matchBadge}`);
              const saved = await callBg('RECORD_APPLIED', {
                jobId: job.jobId,
                jobName: job.jobName,
                brandName: job.brandName,
                companyId: job.companyId,
                hrId: job.hrId,
                fingerprint: Filter.buildJobFingerprint(job),
                salary: job.salary,
                locationTag: evalRes.locationTag,
                domainTags: evalRes.domainTags || [],
                isAI: evalRes.isAI,
                reason: evalRes.reason,
                link: job.link,
                countTowardToday: !apiRes.alreadyApplied
              });
              state.applied = saved.applied;
              state.todayStats = saved.todayStats;
              addLog(`已投递「${job.jobName}」· ${job.brandName}（${matchBadge}）`, 'success');
              await sleep(randomMs(state.config.minDelaySec, state.config.maxDelaySec));
            } catch (applyErr) {
              record.appliedStatus = 'error';
              record.errorMsg = applyErr.message;
              tagJobCardOnPage(job.jobId, 'matched', '投递失败，请手动检查');
              addLog(`投递「${job.jobName}」失败：${applyErr.message}`, 'error');
              if (applyErr.fatalStop) {
                state.stopRequested = true;
                fatalStopped = true;
                break;
              }
              await sleep(2500);
            }
          }
          renderPanel();
        }

        if (state.stopRequested) break;
        if (maxScan > 0 && state.sessionScanned >= maxScan) break;

        if (!state.config.autoNextPage) {
          break;
        }
        if (newInBatch === 0) {
          emptyScrollStreak++;
          if (emptyScrollStreak >= 2) {
            addLog('连续向下滚动未加载到新岗位，已到底部', 'info');
            break;
          }
        } else {
          emptyScrollStreak = 0;
        }

        batchNum++;
        const loaded = await scrollAndLoadMoreJobs(vue, seenJobIds, batchNum);
        if (!loaded) {
          addLog('已滚动到底部，没有更多岗位', 'info');
          break;
        }
        addLog(`已自动向下翻页加载第 ${batchNum} 批岗位`, 'info');
        await sleep(1000 + Math.random() * 600);
      }
    } finally {
      state.running = false;
      if (fatalStopped && state.queueRun?.active) {
        await saveQueueState({ ...state.queueRun, active: false });
      }
      if (!isQueueStep) {
        if (state.stopRequested) {
          state.statusText = `已手动停止（本次扫描 ${state.sessionScanned}，命中 ${state.matchedJobs.length}）`;
        } else {
          const hitCount = state.matchedJobs.length;
          state.statusText =
            hitCount === 0
              ? `本页扫描完毕，未发现符合条件的公众号编辑岗位（已安全跳过 ${state.sessionSkipped} 个）`
              : `扫描完毕：命中 ${hitCount} 个公众号编辑岗位，跳过 ${state.sessionSkipped} 个`;
        }
      }
      renderPanel();
    }
  }

  async function manualApplySingle(jobId) {
    const record = state.matchedJobs.find((m) => m.job.jobId === jobId);
    if (!record || record.appliedStatus === 'applied') return;

    state.statusText = `手动投递：${record.job.jobName}`;
    renderPanel();

    try {
      const apiRes = await applyJobApi(record.job);
      record.appliedStatus = 'applied';
      const domainLabel = (record.evalResult.domainTags || []).join('/');
      const matchBadge = `${record.evalResult.locationTag}${domainLabel ? ` · ${domainLabel}` : ''}`;
      tagJobCardOnPage(jobId, 'applied', apiRes.alreadyApplied ? '已沟通过' : `已投递 · ${matchBadge}`);
      const saved = await callBg('RECORD_APPLIED', {
        jobId: record.job.jobId,
        jobName: record.job.jobName,
        brandName: record.job.brandName,
        companyId: record.job.companyId,
        hrId: record.job.hrId,
        fingerprint: Filter.buildJobFingerprint(record.job),
        salary: record.job.salary,
        locationTag: record.evalResult.locationTag,
        domainTags: record.evalResult.domainTags || [],
        isAI: record.evalResult.isAI,
        reason: record.evalResult.reason,
        link: record.job.link,
        countTowardToday: !apiRes.alreadyApplied
      });
      state.applied = saved.applied;
      state.todayStats = saved.todayStats;
      state.statusText = `已投递「${record.job.jobName}」`;
      addLog(`手动投递成功「${record.job.jobName}」`, 'success');
    } catch (err) {
      record.appliedStatus = 'error';
      record.errorMsg = err.message;
      state.statusText = `投递失败：${err.message}`;
      addLog(`手动投递失败：${err.message}`, 'error');
    }
    renderPanel();
  }

  // ======================== 极简悬浮编辑台 UI（Unslop） ========================
  const SVG_ICONS = {
    play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
    stop: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    chevronRight: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    chevronLeft: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
    external: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>'
  };

  let panelRoot = null;

  function ensurePanelMounted() {
    if (!isJobPageUrl(location.href)) {
      if (panelRoot) {
        panelRoot.remove();
        panelRoot = null;
      }
      return;
    }
    if (panelRoot && document.body.contains(panelRoot)) return;

    panelRoot = document.createElement('aside');
    panelRoot.id = 'weh-panel-root';
    panelRoot.setAttribute('lang', 'zh-Hans');
    document.body.appendChild(panelRoot);
    renderPanel();
  }

  function renderPanel() {
    if (!panelRoot) return;

    if (state.collapsed) {
      panelRoot.className = 'weh-panel weh-collapsed';
      panelRoot.innerHTML = `
        <button type="button" class="weh-collapse-tab" id="weh-expand-btn" title="展开公众号编辑筛选助手">
          ${SVG_ICONS.chevronLeft}
          <span>公众号筛选</span>
          <span class="weh-num">${state.matchedJobs.length}</span>
        </button>
      `;
      panelRoot.querySelector('#weh-expand-btn')?.addEventListener('click', () => {
        state.collapsed = false;
        renderPanel();
      });
      return;
    }

    panelRoot.className = 'weh-panel';

    const matchedHtml = state.matchedJobs.length
      ? state.matchedJobs
          .map((item) => {
            const { job, evalResult, appliedStatus } = item;
            const actionBtn =
              appliedStatus === 'applied'
                ? '<span class="weh-state-done">已投递</span>'
                : `<button type="button" class="weh-btn-inline" data-apply-id="${escapeHtml(job.jobId)}">投递</button>`;
            return `
              <li class="weh-job-item">
                <div class="weh-job-head">
                  <a class="weh-job-title" href="${escapeHtml(job.link)}" target="_blank" rel="noopener">
                    ${escapeHtml(job.jobName)}
                  </a>
                  <span class="weh-job-salary">${escapeHtml(job.salary)}</span>
                </div>
                <div class="weh-job-meta">
                  <span>${escapeHtml(job.brandName)}</span>
                  <span class="weh-dot">·</span>
                  <span>${escapeHtml(evalResult.locationTag)}</span>
                  ${(evalResult.domainTags || []).map((t) => `<span class="weh-tag-ai">${escapeHtml(t)}</span>`).join('')}
                </div>
                <div class="weh-job-foot">
                  <span class="weh-job-reason">${escapeHtml(evalResult.reason)}</span>
                  ${actionBtn}
                </div>
              </li>
            `;
          })
          .join('')
      : '<div class="weh-empty">暂无命中岗位，点击下方按钮开始筛选当前页面。</div>';

    const logsHtml = state.logs
      .slice(0, 12)
      .map(
        (l) => `
        <li class="weh-log-item weh-log-${l.level}">
          <span class="weh-log-time">${l.time}</span>
          <span class="weh-log-text">${escapeHtml(l.text)}</span>
        </li>
      `
      )
      .join('');

    panelRoot.innerHTML = `
      <header class="weh-header">
        <div class="weh-title-group">
          <h2 class="weh-title">公众号编辑筛选台</h2>
          <p class="weh-subtitle">${
            state.config.allowPartTime && !state.config.allowHaidianFullTime
              ? '当前仅投兼职 · 限 AI / 互联网 / 教育方向'
              : '限 AI / 互联网 / 教育方向 · 兼职不限区 / 海淀全职'
          }</p>
        </div>
        <button type="button" class="weh-icon-btn" id="weh-collapse-btn" title="收起面板">
          ${SVG_ICONS.chevronRight}
        </button>
      </header>

      <section class="weh-stats">
        <div class="weh-stat-cell">
          <span class="weh-stat-label">本次扫描</span>
          <span class="weh-stat-val">${state.sessionScanned}</span>
        </div>
        <div class="weh-stat-cell">
          <span class="weh-stat-label">命中符合</span>
          <span class="weh-stat-val weh-accent">${state.matchedJobs.length}</span>
        </div>
        <div class="weh-stat-cell">
          <span class="weh-stat-label">今日已投</span>
          <span class="weh-stat-val">${state.todayStats.applied || 0}/${state.config.dailyLimit}</span>
        </div>
      </section>

      <section class="weh-controls">
        <div class="weh-segmented" role="group" aria-label="运行模式">
          <button type="button" class="weh-seg-btn ${state.config.mode === 'preview' ? 'is-active' : ''}" data-mode="preview" ${state.running ? 'disabled' : ''}>仅筛选预览</button>
          <button type="button" class="weh-seg-btn ${state.config.mode === 'auto' ? 'is-active' : ''}" data-mode="auto" ${state.running ? 'disabled' : ''}>筛选并自动投递</button>
        </div>

        <div class="weh-toggles">
          <label class="weh-check">
            <input type="checkbox" id="weh-chk-parttime" ${state.config.allowPartTime ? 'checked' : ''} ${state.running ? 'disabled' : ''}>
            <span>兼职（不限区）</span>
          </label>
          <label class="weh-check">
            <input type="checkbox" id="weh-chk-haidian" ${state.config.allowHaidianFullTime ? 'checked' : ''} ${state.running ? 'disabled' : ''}>
            <span>北京海淀全职</span>
          </label>
          <label class="weh-check">
            <input type="checkbox" id="weh-chk-nextpage" ${state.config.autoNextPage ? 'checked' : ''} ${state.running ? 'disabled' : ''}>
            <span>自动向下翻页</span>
          </label>
        </div>

        <div class="weh-toggles weh-domain-row">
          <label class="weh-check">
            <input type="checkbox" id="weh-chk-domain-ai" ${state.config.allowDomainAI ? 'checked' : ''} ${state.running ? 'disabled' : ''}>
            <span>AI方向</span>
          </label>
          <label class="weh-check">
            <input type="checkbox" id="weh-chk-domain-inet" ${state.config.allowDomainInternet ? 'checked' : ''} ${state.running ? 'disabled' : ''}>
            <span>互联网方向</span>
          </label>
          <label class="weh-check">
            <input type="checkbox" id="weh-chk-domain-edu" ${state.config.allowDomainEducation ? 'checked' : ''} ${state.running ? 'disabled' : ''}>
            <span>教育方向</span>
          </label>
        </div>

        <div class="weh-actions">
          ${
            state.running || state.queueRun?.active
              ? `<button type="button" class="weh-btn-stop" id="weh-stop-btn">${SVG_ICONS.stop}<span>停止扫描</span></button>`
              : `<button type="button" class="weh-btn-primary" id="weh-queue-btn">${SVG_ICONS.play}<span>多关键词自动轮巡（${Filter.parseSearchTasks(state.config.searchKeywords).length}词）</span></button>
                 <button type="button" class="weh-btn-secondary" id="weh-start-btn">仅筛当前页（自动翻页）</button>`
          }
        </div>
        ${
          state.queueRun?.active
            ? `<p class="weh-queue-bar">轮巡进度 ${Math.min(state.queueRun.index + 1, state.queueRun.tasks.length)}/${state.queueRun.tasks.length} · 当前：${escapeHtml(state.queueRun.tasks[state.queueRun.index]?.label || '')}</p>`
            : ''
        }
        <p class="weh-status-line">${escapeHtml(state.statusText)}</p>
      </section>

      <section class="weh-section">
        <div class="weh-section-head">
          <span>命中岗位</span>
          <span class="weh-muted">${state.matchedJobs.length} 条</span>
        </div>
        <ul class="weh-job-list">${matchedHtml}</ul>
      </section>

      <section class="weh-section weh-log-section">
        <div class="weh-section-head">
          <span>运行日志</span>
          <span class="weh-muted">宁缺毋滥</span>
        </div>
        <ul class="weh-log-list">${logsHtml || '<li class="weh-log-empty">等待操作</li>'}</ul>
      </section>
    `;

    // 绑定事件
    panelRoot.querySelector('#weh-collapse-btn')?.addEventListener('click', () => {
      state.collapsed = true;
      renderPanel();
    });

    panelRoot.querySelector('#weh-queue-btn')?.addEventListener('click', startMultiKeywordQueue);
    panelRoot.querySelector('#weh-start-btn')?.addEventListener('click', () => startScan());
    panelRoot.querySelector('#weh-stop-btn')?.addEventListener('click', async () => {
      state.stopRequested = true;
      state.statusText = '正在停止…';
      if (state.queueRun?.active) {
        await saveQueueState({ ...state.queueRun, active: false });
      }
      renderPanel();
    });

    panelRoot.querySelectorAll('.weh-seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mode = btn.getAttribute('data-mode');
        state.config.mode = mode;
        renderPanel();
        await callBg('SAVE_CONFIG', { mode }).catch(() => {});
      });
    });

    panelRoot.querySelector('#weh-chk-parttime')?.addEventListener('change', async (e) => {
      state.config.allowPartTime = e.target.checked;
      await callBg('SAVE_CONFIG', { allowPartTime: e.target.checked }).catch(() => {});
    });
    panelRoot.querySelector('#weh-chk-haidian')?.addEventListener('change', async (e) => {
      state.config.allowHaidianFullTime = e.target.checked;
      await callBg('SAVE_CONFIG', { allowHaidianFullTime: e.target.checked }).catch(() => {});
    });
    panelRoot.querySelector('#weh-chk-nextpage')?.addEventListener('change', async (e) => {
      state.config.autoNextPage = e.target.checked;
      await callBg('SAVE_CONFIG', { autoNextPage: e.target.checked }).catch(() => {});
    });
    panelRoot.querySelector('#weh-chk-domain-ai')?.addEventListener('change', async (e) => {
      state.config.allowDomainAI = e.target.checked;
      await callBg('SAVE_CONFIG', { allowDomainAI: e.target.checked }).catch(() => {});
    });
    panelRoot.querySelector('#weh-chk-domain-inet')?.addEventListener('change', async (e) => {
      state.config.allowDomainInternet = e.target.checked;
      await callBg('SAVE_CONFIG', { allowDomainInternet: e.target.checked }).catch(() => {});
    });
    panelRoot.querySelector('#weh-chk-domain-edu')?.addEventListener('change', async (e) => {
      state.config.allowDomainEducation = e.target.checked;
      await callBg('SAVE_CONFIG', { allowDomainEducation: e.target.checked }).catch(() => {});
    });

    panelRoot.querySelectorAll('[data-apply-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-apply-id');
        if (id) manualApplySingle(id);
      });
    });
  }

  // ======================== 启动与路由监听 ========================
  async function init() {
    await syncStateFromBackground();
    ensurePanelMounted();

    if (state.queueRun?.active && isJobPageUrl(location.href)) {
      setTimeout(() => {
        continueMultiKeywordQueue();
      }, 1200);
    }

    let lastHref = location.href;
    setInterval(() => {
      if (location.href !== lastHref) {
        lastHref = location.href;
        ensurePanelMounted();
      }
    }, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
