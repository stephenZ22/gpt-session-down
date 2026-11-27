(() => {
  const runtime = globalThis.chrome?.runtime || globalThis.browser?.runtime;
  if (!runtime?.getURL || globalThis.__gptSessionDownBoot) return;
  globalThis.__gptSessionDownBoot = true;
  import(runtime.getURL("content/page-fetch.js")).catch(() => {});
})();
