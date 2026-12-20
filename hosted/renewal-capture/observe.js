// Isolated world. No cookie reads, input access, clicks, navigation or remote scripts.
(() => {
  if (globalThis.renewalObserver) {
    globalThis.renewalObserver();
    return;
  }
  let timer,
    remaining = 40;
  const request = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (document.visibilityState !== 'visible' || remaining <= 0) return;
      remaining--;
      chrome.runtime.sendMessage({ action: 'visible' }).catch(() => {});
    }, 900);
  };
  globalThis.renewalObserver = request;
  new MutationObserver(request).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  document.addEventListener('visibilitychange', request);
  request();
})();
