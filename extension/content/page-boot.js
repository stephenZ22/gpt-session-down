(() => {
  const runtime = globalThis.chrome?.runtime || globalThis.browser?.runtime;
  const parent = document.documentElement || document.head;
  if (!runtime?.getURL || !parent || globalThis.__gptSessionDownBoot) return;
  globalThis.__gptSessionDownBoot = true;
  const script = document.createElement("script");
  script.type = "module";
  script.src = runtime.getURL("content/page-fetch.js");
  script.onerror = () => script.remove();
  parent.append(script);
})();
