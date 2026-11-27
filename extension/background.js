const safari = !!globalThis.browser?.runtime;
if (safari) globalThis.chrome = globalThis.browser;

const MATCHES = [
  "https://chatgpt.com/*",
  "https://chat.openai.com/*",
  "https://gemini.google.com/*",
  "https://chat.deepseek.com/*",
];

function execute(details) {
  return chrome.scripting.executeScript({ ...details, injectImmediately: true }).catch(() => (
    chrome.scripting.executeScript(details)
  ));
}

function hookPage(tabId) {
  if (safari || tabId == null) return;
  execute({
    target: { tabId },
    world: "MAIN",
    func: async (url) => {
      if (globalThis.__gptSessionDownHook) return;
      try {
        await import(url);
      } catch {
        // The page hook is optional. Requests can still use the isolated session.
      }
    },
    args: [chrome.runtime.getURL("content/page-fetch.js")],
  }).catch(() => {});
}

function matchedUrl(url) {
  if (!url) return false;
  return MATCHES.some((pattern) => {
    const source = `^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`;
    return new RegExp(source).test(url);
  });
}

function attachOpenTabs() {
  chrome.tabs.query({ url: MATCHES }).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id == null) continue;
      execute({
        target: { tabId: tab.id },
        files: ["content/listen.js"],
      }).catch(() => {});
      hookPage(tab.id);
    }
  }).catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "loading" || !matchedUrl(tab.url)) return;
  hookPage(tabId);
});

chrome.runtime.onInstalled.addListener(attachOpenTabs);
chrome.runtime.onStartup.addListener(attachOpenTabs);
attachOpenTabs();
