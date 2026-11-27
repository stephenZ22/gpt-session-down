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

function attachOpenTabs() {
  chrome.tabs.query({ url: MATCHES }).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id == null) continue;
      execute({
        target: { tabId: tab.id },
        files: ["content/listen.js"],
      }).catch(() => {});
      if (safari) continue;
      execute({
        target: { tabId: tab.id },
        world: "MAIN",
        func: async (url) => {
          if (globalThis.__gptSessionDownHook) return;
          await import(url);
        },
        args: [chrome.runtime.getURL("content/page-fetch.js")],
      }).catch(() => {});
    }
  }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(attachOpenTabs);
chrome.runtime.onStartup.addListener(attachOpenTabs);
attachOpenTabs();
