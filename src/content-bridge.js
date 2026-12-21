/**
 * ISOLATED 世界桥接脚本
 * 负责在 Boss 直聘页面（MAIN 世界）与 chrome.runtime（Background）之间安全转发存储与 AI 请求。
 */
(function () {
  'use strict';

  const CHANNEL = 'WEH_BRIDGE_V1';

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.channel !== CHANNEL || data.direction !== 'to-bg') return;

    const { reqId, type, payload } = data;
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      const lastErr = chrome.runtime.lastError;
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'from-bg',
          reqId,
          ok: lastErr ? false : Boolean(response?.ok),
          data: response?.data ?? null,
          error: lastErr ? lastErr.message : response?.error ?? null
        },
        '*'
      );
    });
  });

  // 监听来自 popup 的实时配置更新，同步通知 MAIN 世界刷新面板
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    window.postMessage(
      {
        channel: CHANNEL,
        direction: 'storage-changed',
        changes: Object.keys(changes)
      },
      '*'
    );
  });
})();
