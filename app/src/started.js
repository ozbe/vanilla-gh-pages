// Says so when the page's own script didn't load (a content blocker, a connection that dropped).
// A file of its own, as the page's Content Security Policy runs no script written into the page.
window.addEventListener('error', (event) => {
    const script = event.target;
    if (!(script instanceof HTMLScriptElement) || !script.src.endsWith('/src/app.js')) return;
    document.getElementById('loading').textContent =
        'Vanilla couldn’t start: part of the page didn’t load. Reload, or check whether a content blocker is stopping it.';
}, true);
