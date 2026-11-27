const MATCHES = [
  "https://chatgpt.com/*",
  "https://chat.openai.com/*",
  "https://gemini.google.com/*",
  "https://chat.deepseek.com/*",
];

function attachOpenTabs() {
  chrome.tabs.query({ url: MATCHES }).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content/listen.js"],
        injectImmediately: true,
      }).catch(() => {});
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        injectImmediately: true,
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
