// Workspace documents share the renderer's saved appearance and its light managed default.
export const workspaceThemePath = '/auth/workspace-theme-v1.js';
export const workspaceThemeScript = `(() => {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let saved;
    try { saved = window.localStorage.getItem('dombot-theme'); } catch {}
    document.documentElement.dataset.workspaceTheme =
      saved === 'dark' || (saved === 'auto' && media.matches) ? 'dark' : 'light';
  };
  apply();
  media.addEventListener('change', apply);
  window.addEventListener('pageshow', apply);
  window.addEventListener('storage', event => {
    if (event.key === 'dombot-theme' || event.key === null) apply();
  });
})();`;

// The CSP and integrity attribute authorize these exact bytes on otherwise script-free routes.
export const workspaceThemeIntegrity =
  'sha256-SCZJXWILUX7b97vW1n4lzogVbkGqI/6MB7itbUtB+q0=';
