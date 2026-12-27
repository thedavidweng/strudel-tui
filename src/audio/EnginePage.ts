import { VENDOR_CDN_URL, VENDOR_SERVE_PATH, VENDOR_SRI_SHA384 } from './VendorAssetCache.js';

function engineScriptTag(scriptSrc: string): string {
  return `<script src="${scriptSrc}" integrity="sha384-${VENDOR_SRI_SHA384}" crossorigin="anonymous"></script>`;
}

export function localEngineScriptTag(): string {
  return engineScriptTag(VENDOR_SERVE_PATH);
}

export function cdnEngineScriptTag(): string {
  return engineScriptTag(VENDOR_CDN_URL);
}

const PATTERN_EVALUATOR_SNIPPET = `
  async function evaluateStrudelPattern(code) {
    const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
    await new AsyncFunction(code)();
  }
`;

export function webviewEnginePage(scriptTag: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>strudel-tui engine</title></head>
<body>
${scriptTag}
<script>
  (async function() {
    try {
      await initStrudel();
${PATTERN_EVALUATOR_SNIPPET}
      window.evaluatePattern = async function(code) {
        try {
          await evaluateStrudelPattern(code);
          return { ok: true };
        } catch (err) {
          return { ok: false, error: String(err.message || err) };
        }
      };
      window.stopPlayback = async function() {
        try {
          if (typeof hush === 'function') {
            hush();
          }
          return { ok: true };
        } catch (err) {
          return { ok: false, error: String(err.message || err) };
        }
      };
      window.__strudelReady = true;
    } catch (err) {
      window.__strudelReady = false;
      window.__strudelError = String(err.message || err);
    }
  })();
</script>
</body>
</html>`;
}

export function bridgePage(token: string, scriptTag: string): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>strudel-tui audio</title>
<style>
  body { margin: 0; background: #14141b; color: #e8e8ef; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; }
  #enable { font-size: 1.4rem; padding: 1rem 2.5rem; border-radius: 8px; border: 1px solid #7c6df2; background: #221f33; color: #e8e8ef; cursor: pointer; }
  #enable:hover { background: #2d2947; }
  #status { margin-top: 1.5rem; color: #8a8a98; }
  #code { margin-top: 1rem; max-width: 80ch; white-space: pre-wrap; color: #a8e6a1; }
  .hidden { display: none; }
</style>
</head>
<body>
<button id="enable">&#9654; Enable audio</button>
<div id="status">strudel-tui is connected to this tab. Keep it open while you play.</div>
<pre id="code"></pre>
${scriptTag}
<script>
  const statusEl = document.getElementById('status');
  const codeEl = document.getElementById('code');
  const enableBtn = document.getElementById('enable');
  const ws = new WebSocket('ws://' + location.host + '/ws?token=${token}');
  let ready = false;
  let pending = null;

${PATTERN_EVALUATOR_SNIPPET}

  function send(msg) { try { ws.send(JSON.stringify(msg)); } catch (e) {} }

  async function run(code) {
    try {
      await evaluateStrudelPattern(code);
      codeEl.textContent = code;
      statusEl.textContent = 'playing';
      send({ type: 'playing' });
    } catch (err) {
      statusEl.textContent = 'pattern error: ' + (err && err.message || err);
      send({ type: 'error', error: String(err && err.message || err) });
    }
  }

  enableBtn.addEventListener('click', async () => {
    enableBtn.disabled = true;
    enableBtn.textContent = 'starting…';
    try {
      await initStrudel();
      ready = true;
      enableBtn.classList.add('hidden');
      statusEl.textContent = 'audio ready';
      send({ type: 'ready' });
      if (pending) { const c = pending; pending = null; run(c); }
    } catch (err) {
      enableBtn.disabled = false;
      enableBtn.textContent = '▶ Enable audio';
      statusEl.textContent = 'failed to start audio engine: ' + (err && err.message || err);
      send({ type: 'error', error: 'init failed: ' + String(err && err.message || err) });
    }
  });

  ws.addEventListener('message', (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'play') {
      if (!ready) { pending = msg.code; return; }
      run(msg.code);
    } else if (msg.type === 'stop') {
      if (ready && typeof hush === 'function') hush();
      statusEl.textContent = 'stopped';
      send({ type: 'stopped' });
    } else if (msg.type === 'shutdown') {
      statusEl.textContent = 'strudel-tui session ended — you can close this tab';
      if (ready && typeof hush === 'function') hush();
    }
  });

  ws.addEventListener('close', () => {
    if (ready && typeof hush === 'function') hush();
    statusEl.textContent = 'strudel-tui session ended — you can close this tab';
  });
</script>
</body>
</html>`;
}
