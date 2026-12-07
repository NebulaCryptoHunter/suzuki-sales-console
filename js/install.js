'use strict';
(() => {
  let installPrompt;
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const refresh = () => {
    const box = document.querySelector('#pwa-install');
    if (box) box.hidden = standalone();
  };
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = undefined;
    const panel = document.querySelector('#pwa-install');
    if (panel) panel.hidden = true;
  });
  document.addEventListener('click', async event => {
    const target = event.target.closest?.('#pwa-install-button');
    if (!target || standalone()) return;
    const help = document.querySelector('#pwa-install-help');
    if (!installPrompt) {
      if (help) help.hidden = !help.hidden;
      return;
    }
    const prompt = installPrompt;
    installPrompt = undefined;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice?.outcome === 'accepted') {
        const panel = document.querySelector('#pwa-install');
        if (panel) panel.hidden = true;
      }
    } catch {
      if (help) help.hidden = false;
    }
  });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(error=>console.warn('Sales Console offline page unavailable',error));
  }
})();
