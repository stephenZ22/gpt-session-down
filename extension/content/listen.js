(() => {
  if (globalThis.browser?.runtime) globalThis.chrome = globalThis.browser;
  if (globalThis.__gptSessionDownListen) return;
  globalThis.__gptSessionDownListen = true;

  let loading = null;

  function loadBridge() {
    if (!loading) {
      loading = import(chrome.runtime.getURL("content/bridge.js")).catch((err) => {
        loading = null;
        throw err;
      });
    }
    return loading;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    loadBridge().then(
      (mod) => mod.handleMessage(msg),
      (err) => ({ ok: false, error: err?.message || "扩展脚本没有加载。" }),
    ).then(
      (body) => sendResponse(body || { ok: false, error: "扩展没有返回结果。" }),
      (err) => sendResponse({ ok: false, error: err?.message || String(err) }),
    );
    return true;
  });
})();
