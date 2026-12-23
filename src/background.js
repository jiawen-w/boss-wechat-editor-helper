/**
 * Background Service Worker
 * 负责持久化配置、已投递记录去重、今日计数、以及可选的 AI 二次复核请求（避免页面 CORS 限制）。
 */

const STORAGE_KEYS = {
  CONFIG: 'weh_config_v3',
  APPLIED: 'weh_applied_v1',
  TODAY_STATS: 'weh_today_stats_v1',
  QUEUE_RUN: 'weh_queue_run_v1',
  LAST_AUTO_RUN: 'weh_last_auto_run_v1'
};

const ALARM_NAME = 'weh_daily_auto_run';
const DEFAULT_TARGET_URL =
  'https://www.zhipin.com/web/geek/jobs?query=%E5%85%BC%E8%81%8C%E5%85%AC%E4%BC%97%E5%8F%B7%E7%BC%96%E8%BE%91&city=100010000';
const DEFAULT_KEYWORDS = [
  '全国:兼职公众号编辑',
  '全国:兼职公众号运营',
  '全国:兼职AI编辑',
  '全国:兼职公众号写手',
  '全国:兼职AI撰稿',
  '全国:远程公众号编辑',
  '全国:公众号约稿',
  '全国:公众号运营',
  '全国:公众号编辑',
  '全国:AI编辑'
].join('\n');

function parseTasksInBg(raw) {
  const lines = String(raw || DEFAULT_KEYWORDS)
    .split(/[\n;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const tasks = [];
  for (const line of lines) {
    let cityLabel = '北京';
    let query = line;
    const m = line.match(/^(北京|全国)\s*[:：]\s*(.+)$/);
    if (m) {
      cityLabel = m[1];
      query = m[2].trim();
    } else if (/兼职|远程|约稿|居家|自由撰稿/.test(line)) {
      cityLabel = '全国';
    }
    if (!query) continue;
    tasks.push({
      cityLabel,
      cityCode: cityLabel === '全国' ? '100010000' : '101010100',
      query,
      label: `${cityLabel}·${query}`
    });
  }
  return tasks;
}

function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function getState() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.CONFIG,
    STORAGE_KEYS.APPLIED,
    STORAGE_KEYS.TODAY_STATS,
    STORAGE_KEYS.QUEUE_RUN
  ]);
  const today = getTodayStr();
  let todayStats = data[STORAGE_KEYS.TODAY_STATS];
  if (!todayStats || todayStats.date !== today) {
    todayStats = { date: today, applied: 0, matched: 0, scanned: 0 };
    await chrome.storage.local.set({ [STORAGE_KEYS.TODAY_STATS]: todayStats });
  }
  return {
    config: data[STORAGE_KEYS.CONFIG] || null,
    applied: data[STORAGE_KEYS.APPLIED] || {},
    todayStats,
    queueRun: data[STORAGE_KEYS.QUEUE_RUN] || null
  };
}

async function setQueueRun(queueRun) {
  await chrome.storage.local.set({ [STORAGE_KEYS.QUEUE_RUN]: queueRun });
  return queueRun;
}

async function saveConfig(partialConfig) {
  const current = (await chrome.storage.local.get(STORAGE_KEYS.CONFIG))[STORAGE_KEYS.CONFIG] || {};
  const next = {
    ...current,
    ...partialConfig,
    aiJudge: {
      ...(current.aiJudge || {}),
      ...(partialConfig.aiJudge || {})
    }
  };
  await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: next });
  await syncDailyAlarm(next);
  return next;
}

async function syncDailyAlarm(cfg) {
  const enabled = cfg?.dailyAutoEnabled !== false;
  await chrome.alarms.clear(ALARM_NAME);
  if (!enabled) return;

  const timeStr = String(cfg?.dailyAutoTime || '09:30');
  const [hh, mm] = timeStr.split(':').map((n) => parseInt(n, 10));
  const hour = Number.isFinite(hh) ? Math.min(23, Math.max(0, hh)) : 9;
  const minute = Number.isFinite(mm) ? Math.min(59, Math.max(0, mm)) : 30;

  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }

  chrome.alarms.create(ALARM_NAME, {
    when: next.getTime(),
    periodInMinutes: 24 * 60
  });
}

async function triggerDailyAutoRun(force = false) {
  const state = await getState();
  const cfg = state.config || {};
  const today = getTodayStr();
  const dailyLimit = Number(cfg.dailyLimit) || 30;

  if (!force) {
    if (cfg.dailyAutoEnabled === false) return { skipped: true, reason: '已关闭每日自动投递' };
    const lastRun = (await chrome.storage.local.get(STORAGE_KEYS.LAST_AUTO_RUN))[STORAGE_KEYS.LAST_AUTO_RUN];
    if (lastRun === today) return { skipped: true, reason: '今日已执行过每日自动投递' };
    if ((state.todayStats?.applied || 0) >= dailyLimit) {
      return { skipped: true, reason: '今日已达到投递上限' };
    }
  }

  const targetUrl = cfg.dailyAutoTargetUrl || DEFAULT_TARGET_URL;
  const tasks = parseTasksInBg(cfg.searchKeywords);

  // 确保首条任务与目标 URL 一致
  try {
    const u = new URL(targetUrl);
    const q = (u.searchParams.get('query') || '').trim();
    const c = (u.searchParams.get('city') || '100010000').trim();
    if (q) {
      const firstTask = {
        cityLabel: c === '101010100' ? '北京' : '全国',
        cityCode: c,
        query: q,
        label: `${c === '101010100' ? '北京' : '全国'}·${q}`
      };
      const filtered = tasks.filter((t) => !(t.query === firstTask.query && t.cityCode === firstTask.cityCode));
      tasks.splice(0, tasks.length, firstTask, ...filtered);
    }
  } catch (_) {}

  const queueRun = {
    active: true,
    isDailyAuto: true,
    forceAutoMode: true,
    index: 0,
    tasks,
    totalScanned: 0,
    matchedItems: []
  };

  await chrome.storage.local.set({
    [STORAGE_KEYS.QUEUE_RUN]: queueRun,
    [STORAGE_KEYS.LAST_AUTO_RUN]: today
  });

  await chrome.tabs.create({ url: targetUrl, active: true });
  return { triggered: true, url: targetUrl };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    triggerDailyAutoRun(false).catch(console.error);
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  const state = await getState();
  await syncDailyAlarm(state.config || { dailyAutoEnabled: true, dailyAutoTime: '09:30' });
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  const cfg = state.config || { dailyAutoEnabled: true, dailyAutoTime: '09:30' };
  await syncDailyAlarm(cfg);

  // 若开机时已过今日预定时间且今日尚未自动执行，则自动补跑一次
  if (cfg.dailyAutoEnabled !== false) {
    const [hh, mm] = String(cfg.dailyAutoTime || '09:30').split(':').map((n) => parseInt(n, 10));
    const now = new Date();
    const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh || 9, mm || 30, 0, 0);
    if (now.getTime() >= scheduled.getTime()) {
      await triggerDailyAutoRun(false).catch(() => {});
    }
  }
});

async function recordApplied(entry) {
  const state = await getState();
  const applied = { ...state.applied };
  const isNewRecord = !applied[entry.jobId];
  applied[entry.jobId] = {
    jobId: entry.jobId,
    jobName: entry.jobName,
    brandName: entry.brandName,
    companyId: entry.companyId || '',
    hrId: entry.hrId || '',
    fingerprint: entry.fingerprint || '',
    salary: entry.salary || '',
    locationTag: entry.locationTag || '',
    domainTags: Array.isArray(entry.domainTags) ? entry.domainTags : [],
    isAI: Boolean(entry.isAI),
    reason: entry.reason || '',
    link: entry.link || '',
    appliedAt: Date.now()
  };

  const todayStats = {
    ...state.todayStats,
    applied:
      entry.countTowardToday === false || !isNewRecord
        ? state.todayStats.applied || 0
        : (state.todayStats.applied || 0) + 1
  };

  await chrome.storage.local.set({
    [STORAGE_KEYS.APPLIED]: applied,
    [STORAGE_KEYS.TODAY_STATS]: todayStats
  });

  return { applied, todayStats };
}

async function updateTodayCounters(delta) {
  const state = await getState();
  const todayStats = {
    ...state.todayStats,
    scanned: (state.todayStats.scanned || 0) + (delta.scanned || 0),
    matched: (state.todayStats.matched || 0) + (delta.matched || 0)
  };
  await chrome.storage.local.set({ [STORAGE_KEYS.TODAY_STATS]: todayStats });
  return todayStats;
}

async function clearAppliedHistory() {
  const today = getTodayStr();
  const todayStats = { date: today, applied: 0, matched: 0, scanned: 0 };
  await chrome.storage.local.set({
    [STORAGE_KEYS.APPLIED]: {},
    [STORAGE_KEYS.TODAY_STATS]: todayStats
  });
  return { applied: {}, todayStats };
}

/**
 * 可选：调用 OpenAI 兼容接口对模糊岗位做二次语义复核
 */
async function runAIJudge(job, aiConfig) {
  if (!aiConfig || !aiConfig.enabled || !aiConfig.apiKey) {
    return { pass: true, reason: '未启用 AI 复核' };
  }
  const baseUrl = String(aiConfig.apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const endpoint = `${baseUrl}/chat/completions`;

  const systemPrompt = [
    '你是一个极度严格的中文求职岗位审核员，只输出合法 JSON，不要输出任何额外文字。',
    '求职者要求：',
    '1. 只接受「微信公众号运营/公众号编辑/公众号撰稿/推文排版」为主的岗位，任何以抖音/小红书/视频号/剪辑/直播/投放/销售/客服为主的岗位一律拒绝。',
    '2. 行业方向仅限 AI/科技、互联网、教育方向，医院/医疗/医美/房产/餐饮/传统制造等偏门垂直行业一律拒绝。',
    '3. 薪资/稿费要求：月综合收入至少 2000 元以上；单条/单篇 5元、10元、20元等廉价低价单直接拒绝。',
    '4. 如果是兼职/远程/约稿：不限地域，可以通过。',
    '5. 如果是全职：必须在北京市海淀区，否则一律拒绝。',
    '输出格式：{"pass": true或false, "reason": "不超过20字的简短中文理由"}'
  ].join('\n');

  const userPrompt = [
    `岗位名称：${job.jobName || ''}`,
    `薪资：${job.salary || ''}`,
    `城市与地点：${job.cityName || ''} ${job.areaDistrict || ''} ${job.businessDistrict || ''} ${job.address || ''}`,
    `公司：${job.brandName || ''}（${job.brandIndustry || ''}）`,
    `标签：${(job.jobLabels || []).join('、')}`,
    `岗位描述：\n${String(job.jobDescription || '').slice(0, 1500)}`
  ].join('\n');

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${aiConfig.apiKey}`
    },
    body: JSON.stringify({
      model: aiConfig.model || 'gpt-4o-mini',
      temperature: 0,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    })
  });

  if (!resp.ok) {
    throw new Error(`AI 接口返回 ${resp.status}`);
  }
  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content || '';
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('AI 返回格式非 JSON');
  }
  const parsed = JSON.parse(jsonMatch[0]);
  return {
    pass: Boolean(parsed.pass),
    reason: String(parsed.reason || (parsed.pass ? 'AI复核通过' : 'AI复核不匹配'))
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg.type) {
        case 'GET_STATE':
          sendResponse({ ok: true, data: await getState() });
          break;
        case 'SAVE_CONFIG':
          sendResponse({ ok: true, data: await saveConfig(msg.payload || {}) });
          break;
        case 'RECORD_APPLIED':
          sendResponse({ ok: true, data: await recordApplied(msg.payload) });
          break;
        case 'UPDATE_COUNTERS':
          sendResponse({ ok: true, data: await updateTodayCounters(msg.payload || {}) });
          break;
        case 'CLEAR_HISTORY':
          sendResponse({ ok: true, data: await clearAppliedHistory() });
          break;
        case 'SET_QUEUE_RUN':
          sendResponse({ ok: true, data: await setQueueRun(msg.payload) });
          break;
        case 'TRIGGER_DAILY_RUN':
          sendResponse({ ok: true, data: await triggerDailyAutoRun(Boolean(msg.payload?.force)) });
          break;
        case 'AI_JUDGE':
          sendResponse({ ok: true, data: await runAIJudge(msg.payload.job, msg.payload.aiConfig) });
          break;
        default:
          sendResponse({ ok: false, error: '未知消息类型' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();
  return true;
});
