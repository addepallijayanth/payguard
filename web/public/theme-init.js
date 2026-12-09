/*
 * Applies the persisted theme before React mounts so there is no light/dark flash.
 * Loaded as an external script so the production CSP does not need 'unsafe-inline' for scripts.
 */
(function () {
  try {
    var stored = window.localStorage.getItem('payguard.theme');
    var theme = stored === 'light' || stored === 'dark' ? stored : 'system';
    var dark =
      theme === 'dark' ||
      (theme === 'system' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.colorScheme = dark ? 'dark' : 'light';
  } catch {
    /* storage unavailable: fall back to the light theme */
  }
})();
