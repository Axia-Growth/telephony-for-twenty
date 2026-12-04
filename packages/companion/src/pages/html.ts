/**
 * Server-rendered shells for the browser dialer (/dialer) and standby
 * (/standby) pages. The interactive part is the esbuild bundle in
 * public/build/ (sources in src/browser/). The dialer session token is
 * handed to the bundle through a data attribute; it is already verified
 * server-side before the page renders.
 */

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const STYLE = `
:root { color-scheme: light dark; --bg:#fff; --fg:#222; --muted:#777; --accent:#1961ed; --danger:#d1372e; --ok:#1f9d55; --line:#e3e3e3; }
@media (prefers-color-scheme: dark) { :root { --bg:#171717; --fg:#ebebeb; --muted:#999; --line:#333; } }
* { box-sizing: border-box; }
body { margin:0; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--fg); }
main { max-width: 420px; margin: 0 auto; padding: 16px; display:flex; flex-direction:column; gap:12px; }
h1 { font-size: 16px; margin: 0; }
.muted { color: var(--muted); }
.status { min-height: 20px; }
.status.error { color: var(--danger); }
.status.ok { color: var(--ok); }
input[type=tel] { width:100%; font-size:18px; padding:8px 10px; border:1px solid var(--line); border-radius:8px; background:transparent; color:inherit; }
.row { display:flex; gap:8px; flex-wrap:wrap; }
button { font:inherit; padding:8px 14px; border-radius:8px; border:1px solid var(--line); background:transparent; color:inherit; cursor:pointer; }
button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
button.danger { background:var(--danger); border-color:var(--danger); color:#fff; }
button:disabled { opacity:.5; cursor:default; }
.pad { display:grid; grid-template-columns: repeat(3, 1fr); gap:6px; }
.pad button { font-size:18px; padding:10px; }
.incoming { border:2px solid var(--accent); border-radius:10px; padding:12px; }
ul.vm { list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:8px; }
ul.vm li { border:1px solid var(--line); border-radius:8px; padding:8px; }
ul.vm li.unheard { border-color: var(--accent); }
[hidden] { display:none !important; }
`;

function shell(opts: { title: string; script: string; session: string; body: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(opts.title)}</title>
<style>${STYLE}</style>
</head>
<body data-session="${escapeHtml(opts.session)}">
<main>
${opts.body}
</main>
<script src="/assets/${opts.script}" defer></script>
</body>
</html>`;
}

export function dialerPage(session: string): string {
  return shell({
    title: 'Dialer',
    script: 'dialer.js',
    session,
    body: `
<h1>Call</h1>
<div class="muted" id="line">Connecting…</div>
<div id="target" class="muted"></div>
<input type="tel" id="number" placeholder="+1 555 555 0100" autocomplete="off" aria-label="Number to call">
<div class="row">
  <button class="primary" id="call" disabled>Call</button>
  <button class="danger" id="hangup" hidden>Hang up</button>
  <button id="mute" hidden aria-pressed="false">Mute</button>
</div>
<div class="status" id="status" role="status" aria-live="polite"></div>
<div id="timer" class="muted"></div>
<div class="pad" id="pad" hidden>
  ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((d) => `<button data-digit="${d}">${d}</button>`).join('')}
</div>
<section class="incoming" id="incoming" hidden>
  <strong>Incoming call</strong>
  <div id="incoming-from"></div>
  <div class="row"><button class="primary" id="answer">Answer</button><button class="danger" id="decline">Decline</button></div>
</section>
<audio id="remote" autoplay></audio>
`,
  });
}

export function standbyPage(session: string): string {
  return shell({
    title: 'Standby',
    script: 'standby.js',
    session,
    body: `
<h1>Standby</h1>
<p class="muted">Keep this tab open to take calls on your line in the browser.</p>
<div class="status" id="status" role="status" aria-live="polite">Connecting…</div>
<section class="incoming" id="incoming" hidden>
  <strong>Incoming call</strong>
  <div id="incoming-from"></div>
  <div class="row"><button class="primary" id="answer">Answer</button><button class="danger" id="decline">Decline</button></div>
</section>
<div class="row" id="in-call" hidden>
  <button class="danger" id="hangup">Hang up</button>
  <button id="mute" aria-pressed="false">Mute</button>
</div>
<audio id="remote" autoplay></audio>
<h1>Voicemail</h1>
<ul class="vm" id="voicemails"><li class="muted">Loading…</li></ul>
<h1>Your greeting</h1>
<div id="greeting" class="muted">Loading…</div>
<div class="row">
  <button id="record">Record greeting</button>
  <button id="stop" hidden>Stop</button>
  <button id="revert" hidden>Use default greeting</button>
</div>
<div class="status" id="greeting-status"></div>
`,
  });
}

export function errorPage(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Session expired</title><style>${STYLE}</style></head><body><main><h1>${escapeHtml(
    message,
  )}</h1><p class="muted">Close this panel and open it again from Twenty.</p></main></body></html>`;
}
