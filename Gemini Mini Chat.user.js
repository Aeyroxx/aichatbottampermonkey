// ==UserScript==
// @name         Gemini Mini Chat
// @namespace    https://aistudio.google.com/
// @version      1.4.0
// @description  Floating mini chatbot powered by your own Google AI Studio (Gemini) API key. Model picker, screen capture, math rendering. Enable it per site.
// @require      https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.js
// @match        *://*/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      generativelanguage.googleapis.com
// ==/UserScript==

(function () {
  'use strict';

  const HOST = location.hostname;
  const API = 'https://generativelanguage.googleapis.com/v1beta/';
  const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
  const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash'];
  const RETIRED = /^gemini-(1|2)(\.|-)/i;   // 1.x / 2.x models are retired
  const MAX_IMG = 1920;      // longest side of images sent to Gemini
  const JPEG_Q = 0.88;

  // ---------- settings ----------
  const cfg = {
    get key() { return GM_getValue('apiKey', ''); },
    set key(v) { GM_setValue('apiKey', v); },
    get model() { const m = GM_getValue('model', DEFAULT_MODEL); return RETIRED.test(m) ? DEFAULT_MODEL : m; },
    set model(v) { GM_setValue('model', v); },
    get models() { return GM_getValue('modelList', []).filter(m => !RETIRED.test(m.id)); },
    set models(v) { GM_setValue('modelList', v); },
    get system() { return GM_getValue('system', 'You are a concise, helpful assistant embedded in a web page.'); },
    set system(v) { GM_setValue('system', v); },
    get usePage() { return GM_getValue('usePage', true); },
    set usePage(v) { GM_setValue('usePage', v); },
    get quickTab() { return GM_getValue('quickTab', false); },
    set quickTab(v) { GM_setValue('quickTab', v); },
    get iconMode() { return GM_getValue('iconMode', 'visible'); },   // visible | hover | invisible
    set iconMode(v) { GM_setValue('iconMode', v); },
    get lastHidden() { return GM_getValue('lastHidden', 'hover'); },
    set lastHidden(v) { GM_setValue('lastHidden', v); },
    get allSites() { return GM_getValue('allSites', false); },
    set allSites(v) { GM_setValue('allSites', v); },
    get sites() { return GM_getValue('sites', []); },
    set sites(v) { GM_setValue('sites', v); },
  };

  const siteEnabled = () => cfg.allSites || cfg.sites.includes(HOST);

  function toggleSite() {
    const s = cfg.sites.slice();
    const i = s.indexOf(HOST);
    if (i >= 0) s.splice(i, 1); else s.push(HOST);
    cfg.sites = s;
    location.reload();
  }

  GM_registerMenuCommand((cfg.sites.includes(HOST) ? 'Disable' : 'Enable') + ' chatbot on ' + HOST, toggleSite);
  GM_registerMenuCommand((cfg.allSites ? 'Turn OFF' : 'Turn ON') + ' chatbot on ALL sites', () => {
    cfg.allSites = !cfg.allSites;
    location.reload();
  });

  if (!siteEnabled()) return;

  // ---------- UI (Shadow DOM, built with DOM APIs so strict CSP / Trusted Types sites still work) ----------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    .fab { position: fixed; right: 20px; bottom: 20px; width: 52px; height: 52px; border-radius: 50%;
      background: #4f46e5; color: #fff; border: 0; cursor: pointer; font-size: 24px; z-index: 2147483647;
      box-shadow: 0 4px 14px rgba(0,0,0,.35); transition: opacity .2s; }
    .fab.ghost { opacity: 0; box-shadow: none; }
    .fab.ghost.peek:hover { opacity: .35; }
    .fab.ghost:focus-visible { opacity: .6; outline: 2px solid #8b8bff; }
    .settings select { background: #2a2a33; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 6px; font-size: 13px; }
    .panel { position: fixed; right: 20px; bottom: 84px; width: 400px; height: 580px; max-width: calc(100vw - 24px);
      max-height: calc(100vh - 110px); background: #1e1e24; color: #eee; border-radius: 14px; display: none;
      flex-direction: column; overflow: hidden; z-index: 2147483647; box-shadow: 0 8px 30px rgba(0,0,0,.5);
      border: 1px solid #333; font-size: 14px; }
    .panel.open { display: flex; }
    header { display: flex; align-items: center; gap: 6px; padding: 10px 12px; background: #2a2a33; }
    header .title { flex: 1; font-weight: 600; }
    button.icon { background: none; border: 0; color: #bbb; cursor: pointer; font-size: 16px; padding: 2px 6px; border-radius: 6px; }
    button.icon:hover { color: #fff; background: #3a3a46; }
    button.icon:disabled { opacity: .4; cursor: default; }
    .toolbar { display: flex; align-items: center; gap: 6px; padding: 6px 12px; background: #25252d; border-bottom: 1px solid #333; }
    .toolbar span { font-size: 12px; color: #999; }
    select.model { flex: 1; min-width: 0; background: #2a2a33; color: #eee; border: 1px solid #444; border-radius: 6px;
      padding: 4px 6px; font-size: 13px; outline: none; }
    .msgs { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
    .m { max-width: 92%; padding: 8px 11px; border-radius: 10px; line-height: 1.45; white-space: pre-wrap;
      word-wrap: break-word; user-select: text; }
    .m.user { align-self: flex-end; background: #4f46e5; color: #fff; }
    .m.bot { align-self: flex-start; background: #2e2e38; white-space: normal; }
    .m.bot p { margin: 0 0 8px; }
    .m.bot > :last-child { margin-bottom: 0; }
    .m.bot h1, .m.bot h2, .m.bot h3, .m.bot h4, .m.bot h5, .m.bot h6 { margin: 10px 0 6px; line-height: 1.3; }
    .m.bot h1 { font-size: 18px; } .m.bot h2 { font-size: 16.5px; } .m.bot h3 { font-size: 15.5px; }
    .m.bot h4, .m.bot h5, .m.bot h6 { font-size: 14.5px; }
    .m.bot ul, .m.bot ol { margin: 0 0 8px; padding-left: 22px; }
    .m.bot li { margin: 3px 0; }
    .m.bot hr { border: 0; border-top: 1px solid #444; margin: 10px 0; }
    .m.bot blockquote { margin: 0 0 8px; padding-left: 10px; border-left: 3px solid #555; color: #ccc; }
    .m.bot table { border-collapse: collapse; margin: 0 0 8px; font-size: 13px; display: block; overflow-x: auto; }
    .m.bot th, .m.bot td { border: 1px solid #444; padding: 4px 8px; text-align: left; }
    .m.bot th { background: #26262e; }
    .math-block { margin: 8px 0; padding: 6px 0; overflow-x: auto; overflow-y: hidden; text-align: center; }
    .math-block math, .math math { font-size: 1.12em; }
    .math-block math { display: block; }
    .math-fallback { font-family: ui-monospace, Menlo, Consolas, monospace; color: #f3c27a; }
    .m.err { align-self: flex-start; background: #5b2222; }
    .m.info { align-self: center; background: none; color: #888; font-size: 12px; padding: 0; }
    .m img { display: block; max-width: 100%; max-height: 160px; border-radius: 6px; margin-bottom: 6px; }
    .m pre { background: #111; padding: 8px; border-radius: 6px; overflow-x: auto; margin: 6px 0; white-space: pre; }
    .m code { background: #111; padding: 1px 4px; border-radius: 4px; font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; }
    .m pre code { background: none; padding: 0; }
    .attach { display: none; gap: 6px; padding: 8px 10px 0; flex-wrap: wrap; }
    .attach.has { display: flex; }
    .thumb { position: relative; width: 64px; height: 48px; border-radius: 6px; overflow: hidden; border: 1px solid #444; }
    .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .thumb button { position: absolute; top: 1px; right: 1px; width: 18px; height: 18px; border-radius: 50%; border: 0;
      background: rgba(0,0,0,.75); color: #fff; font-size: 11px; line-height: 18px; padding: 0; cursor: pointer; }
    .row { display: flex; gap: 4px; padding: 10px; align-items: flex-end; }
    .composer { border-top: 1px solid #333; }
    textarea.in { flex: 1; resize: none; height: 40px; background: #2a2a33; color: #eee; border: 1px solid #444;
      border-radius: 8px; padding: 8px; font-size: 14px; outline: none; }
    .row button.icon { height: 40px; font-size: 18px; }
    .send { background: #4f46e5; color: #fff; border: 0; border-radius: 8px; padding: 0 14px; height: 40px; cursor: pointer; }
    .send:disabled { opacity: .5; cursor: default; }
    .settings { display: none; flex-direction: column; gap: 8px; padding: 12px; overflow-y: auto; flex: 1; }
    .settings.open { display: flex; }
    .settings label { font-size: 12px; color: #aaa; display: flex; flex-direction: column; gap: 4px; }
    .settings input[type=text], .settings input[type=password], .settings textarea {
      background: #2a2a33; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 7px; font-size: 13px; }
    .settings .chk { flex-direction: row; align-items: center; gap: 8px; color: #ddd; font-size: 13px; }
    .settings .save { background: #4f46e5; color: #fff; border: 0; border-radius: 8px; padding: 8px; cursor: pointer; }
    .hint { font-size: 11px; color: #888; }
    .hint a { color: #8b8bff; }
  `;

  const host = document.createElement('div');
  host.id = 'gemini-mini-chat-host';
  const root = host.attachShadow({ mode: 'open' });

  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch (e) {
    const st = document.createElement('style');
    st.textContent = CSS;
    root.appendChild(st);
  }

  function el(tag, props, children) {
    const n = document.createElement(tag);
    if (props) Object.assign(n, props);
    (children || []).forEach(c => n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return n;
  }
  const iconBtn = (txt, title) => el('button', { className: 'icon', textContent: txt, title });

  const fab = el('button', { className: 'fab', title: 'Gemini Mini Chat (Alt+Shift+G) — right-click to hide/show icon', textContent: '✦' });

  // header
  const btnClear = iconBtn('🗑', 'Clear chat');
  const btnSet = iconBtn('⚙', 'Settings');
  const btnClose = iconBtn('✕', 'Close');
  const header = el('header', null, [el('span', { className: 'title', textContent: 'Gemini Mini Chat' }), btnClear, btnSet, btnClose]);

  // model toolbar
  const modelSel = el('select', { className: 'model', title: 'Model' });
  const btnRefresh = iconBtn('↻', 'Refresh model list from your API key');
  const toolbar = el('div', { className: 'toolbar' }, [el('span', { textContent: 'Model' }), modelSel, btnRefresh]);

  // messages
  const msgs = el('div', { className: 'msgs' });

  // composer
  const attachBar = el('div', { className: 'attach' });
  const btnCapture = iconBtn('📷', 'Capture screen / tab / window');
  const btnFile = iconBtn('📎', 'Attach image file');
  const fileIn = el('input', { type: 'file', accept: 'image/*', multiple: true });
  fileIn.style.display = 'none';
  const input = el('textarea', { className: 'in', placeholder: 'Ask anything… (Enter = send, Shift+Enter = newline, paste images)' });
  const sendBtn = el('button', { className: 'send', textContent: 'Send' });
  const row = el('div', { className: 'row' }, [btnCapture, btnFile, fileIn, input, sendBtn]);
  const composer = el('div', { className: 'composer' }, [attachBar, row]);

  // settings pane
  const sKey = el('input', { type: 'password', placeholder: 'AIza…' });
  const sModel = el('input', { type: 'text', placeholder: 'e.g. gemini-3.5-flash-lite' });
  const sSys = el('textarea', { rows: 3 });
  const sPage = el('input', { type: 'checkbox' });
  const sQuick = el('input', { type: 'checkbox' });
  const sAll = el('input', { type: 'checkbox' });
  const sIcon = el('select');
  [['visible', 'Visible'], ['hover', 'Hidden — faintly shows when you hover'], ['invisible', 'Hidden — completely invisible']]
    .forEach(([v, t]) => sIcon.appendChild(el('option', { value: v, textContent: t })));
  const sSave = el('button', { className: 'save', textContent: 'Save' });
  const keyLink = el('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener', textContent: 'aistudio.google.com/apikey' });
  const settings = el('div', { className: 'settings' }, [
    el('label', null, ['Google AI Studio API key', sKey]),
    el('div', { className: 'hint' }, ['Get one at ', keyLink, '. Stored locally in Tampermonkey.']),
    el('label', null, ['Custom model name (optional — the dropdown is easier)', sModel]),
    el('label', null, ['System prompt', sSys]),
    el('label', { className: 'chk' }, [sPage, 'Send page text as context']),
    el('label', { className: 'chk' }, [sQuick, '📷 captures this tab directly (skip screen/window choice)']),
    el('label', { className: 'chk' }, [sAll, 'Show on ALL sites']),
    el('label', null, ['✦ icon (hidden icons stay clickable in the same corner; right-click it to toggle)', sIcon]),
    sSave,
  ]);

  const panel = el('div', { className: 'panel' }, [header, toolbar, msgs, settings, composer]);
  root.append(fab, panel);
  document.documentElement.appendChild(host);

  // ---------- helpers ----------
  const history = [];   // Gemini "contents": {role, parts:[{text}|{inlineData}]}
  let pending = [];     // images waiting to be sent: {mime, data(base64), url}
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  // ---------- rendering: Markdown + LaTeX math (KaTeX -> native MathML, no innerHTML, CSP-safe) ----------
  function mathNode(tex, display) {
    const box = el(display ? 'div' : 'span', { className: display ? 'math-block' : 'math' });
    tex = tex.trim();
    if (typeof katex !== 'undefined') {
      try {
        katex.render(tex, box, { displayMode: display, output: 'mathml', throwOnError: false, strict: 'ignore', trust: false });
        return box;
      } catch (e) { /* fall through */ }
    }
    box.appendChild(el('span', { className: 'math-fallback', textContent: display ? tex : '$' + tex + '$' }));
    return box;
  }

  // inline: `code`, \( math \), $math$, **bold**, *italic*
  const INLINE_RE = /(`[^`\n]+`)|\\\(([\s\S]+?)\\\)|\$(?!\s)([^$\n]+?)(?<![\s\\])\$(?!\d)|\*\*(?!\s)([\s\S]+?)\*\*|(?<![*\w])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?!\*)/g;
  function inline(parent, text) {
    let last = 0, m;
    INLINE_RE.lastIndex = 0;
    const re = new RegExp(INLINE_RE.source, 'g');
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      if (m[1]) parent.appendChild(el('code', { textContent: m[1].slice(1, -1) }));
      else if (m[2] !== undefined) parent.appendChild(mathNode(m[2], false));
      else if (m[3] !== undefined) parent.appendChild(mathNode(m[3], false));
      else if (m[4] !== undefined) { const b = el('strong'); inline(b, m[4]); parent.appendChild(b); }
      else if (m[5] !== undefined) { const i = el('em'); inline(i, m[5]); parent.appendChild(i); }
      last = m.index + m[0].length;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  // block-level markdown for one stretch of text (no code fences / display math inside)
  function renderBlocks(node, text) {
    const lines = text.split('\n');
    let para = null;          // current <p>
    let lists = [];           // stack of {indent, type, el}
    let table = null;

    const endPara = () => { para = null; };
    const endLists = () => { lists = []; };
    const endTable = () => { table = null; };
    const endAll = () => { endPara(); endLists(); endTable(); };

    function listItem(indent, type, start) {
      while (lists.length) {
        const top = lists[lists.length - 1];
        if (indent < top.indent || (indent === top.indent && top.type !== type)) lists.pop();
        else break;
      }
      let top = lists[lists.length - 1];
      if (!top || indent > top.indent) {
        const L = el(type);
        if (type === 'ol' && start > 1) L.start = start;
        const parentLi = top && top.el.lastElementChild;
        (parentLi || node).appendChild(L);
        top = { indent, type, el: L };
        lists.push(top);
      }
      const li = el('li');
      top.el.appendChild(li);
      return li;
    }

    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      let m;
      if (!line.trim()) { endPara(); endTable(); continue; }

      if ((m = line.match(/^\s*(#{1,6})\s+(.*)$/))) {
        endAll();
        const h = el('h' + m[1].length); inline(h, m[2]); node.appendChild(h);
        continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { endAll(); node.appendChild(el('hr')); continue; }

      if (/^\s*\|.*\|\s*$/.test(line)) {
        endPara(); endLists();
        const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
        if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue; // separator row
        if (!table) { table = el('table'); node.appendChild(table); table._head = true; }
        const tr = el('tr');
        cells.forEach(c => { const td = el(table._head ? 'th' : 'td'); inline(td, c); tr.appendChild(td); });
        table.appendChild(tr);
        table._head = false;
        continue;
      }
      endTable();

      if ((m = line.match(/^(\s*)([-*+])\s+(.*)$/))) {
        endPara(); inline(listItem(m[1].length, 'ul'), m[3]); continue;
      }
      if ((m = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/))) {
        endPara(); inline(listItem(m[1].length, 'ol', parseInt(m[2], 10)), m[3]); continue;
      }
      if ((m = line.match(/^\s*>\s?(.*)$/))) {
        endAll(); const q = el('blockquote'); inline(q, m[1]); node.appendChild(q); continue;
      }

      // continuation of a list item (indented text under it)
      if (lists.length && /^\s+/.test(raw)) {
        const li = lists[lists.length - 1].el.lastElementChild;
        if (li) { li.appendChild(el('br')); inline(li, line.trim()); continue; }
      }

      endLists();
      if (!para) { para = el('p'); node.appendChild(para); }
      else para.appendChild(el('br'));
      inline(para, line.trim());
    }
  }

  // display math: $$...$$, \[...\], and bare \begin{env}...\end{env}
  const DISPLAY_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|(\\begin\{(equation|align|gather|multline|aligned|cases|array|matrix|pmatrix|bmatrix)\*?\}[\s\S]+?\\end\{\4\*?\})/g;

  function render(node, text) {
    node.textContent = '';
    text.split(/```/).forEach((p, i) => {
      if (i % 2 === 1) {
        const code = p.replace(/^[^\n]*\n/, '');
        node.appendChild(el('pre', null, [el('code', { textContent: code.replace(/\n$/, '') })]));
        return;
      }
      const re = new RegExp(DISPLAY_RE.source, 'g');
      let last = 0, m;
      while ((m = re.exec(p))) {
        if (m.index > last) renderBlocks(node, p.slice(last, m.index));
        node.appendChild(mathNode(m[1] || m[2] || m[3], true));
        last = m.index + m[0].length;
      }
      if (last < p.length) renderBlocks(node, p.slice(last));
    });
  }

  function addMsg(kind, text, images) {
    const d = el('div', { className: 'm ' + kind });
    (images || []).forEach(im => d.appendChild(el('img', { src: im.url, alt: 'attached image' })));
    if (kind === 'bot') render(d, text);
    else if (text) d.appendChild(document.createTextNode(text));
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
    return d;
  }

  function pageContext() {
    const sel = String(window.getSelection() || '').trim();
    let body = sel || (document.body ? document.body.innerText : '');
    body = body.replace(/\n{3,}/g, '\n\n').slice(0, 20000);
    return `Page title: ${document.title}\nURL: ${location.href}\n${sel ? 'Selected text' : 'Page text'}:\n${body}`;
  }

  // ---------- images ----------
  function canvasToImage(canvas) {
    const url = canvas.toDataURL('image/jpeg', JPEG_Q);
    return { mime: 'image/jpeg', data: url.split(',')[1], url };
  }

  function scaledCanvas(src, w, h) {
    const s = Math.min(1, MAX_IMG / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s);
    c.height = Math.round(h * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  function fileToImage(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(new Error('Could not read file'));
      fr.onload = () => {
        const img = new Image();
        img.onload = () => resolve(canvasToImage(scaledCanvas(img, img.naturalWidth, img.naturalHeight)));
        img.onerror = () => reject(new Error('Not a readable image'));
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  function addPending(img) {
    pending.push(img);
    drawAttachBar();
  }

  function drawAttachBar() {
    attachBar.textContent = '';
    pending.forEach((im, i) => {
      const x = el('button', { textContent: '✕', title: 'Remove' });
      x.addEventListener('click', () => { pending.splice(i, 1); drawAttachBar(); });
      attachBar.appendChild(el('div', { className: 'thumb' }, [el('img', { src: im.url }), x]));
    });
    attachBar.classList.toggle('has', pending.length > 0);
  }

  // Must be called directly from a click (browsers require a user gesture).
  function captureScreen() {
    const md = navigator.mediaDevices;
    if (!md || !md.getDisplayMedia) {
      return Promise.reject(new Error('Screen capture is not available on this page (it needs HTTPS).'));
    }
    const opts = {
      video: { displaySurface: cfg.quickTab ? 'browser' : 'monitor' },
      audio: false,
      selfBrowserSurface: 'include',   // allow picking this very tab
      surfaceSwitching: 'exclude',
      systemAudio: 'exclude',
    };
    if (cfg.quickTab) opts.preferCurrentTab = true;
    const streamP = md.getDisplayMedia(opts);   // called synchronously inside the click

    return streamP.then(async (stream) => {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      try {
        await video.play();
        // hide the chat so it isn't in the shot, then wait for fresh frames
        host.style.visibility = 'hidden';
        await sleep(400);
        if (video.requestVideoFrameCallback) {
          await new Promise(r => { video.requestVideoFrameCallback(() => r()); setTimeout(r, 500); });
        }
        const w = video.videoWidth, h = video.videoHeight;
        if (!w || !h) throw new Error('Capture produced an empty frame');
        return canvasToImage(scaledCanvas(video, w, h));
      } finally {
        stream.getTracks().forEach(t => t.stop());
        video.srcObject = null;
        host.style.visibility = '';
      }
    });
  }

  // ---------- API ----------
  function gmRequest(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest(Object.assign({
        timeout: 120000,
        onload: (r) => {
          let j;
          try { j = JSON.parse(r.responseText); } catch (e) { return reject(new Error('Bad response: ' + String(r.responseText).slice(0, 200))); }
          if (r.status >= 400) return reject(new Error((j.error && j.error.message) || ('HTTP ' + r.status)));
          resolve(j);
        },
        onerror: () => reject(new Error('Network error')),
        ontimeout: () => reject(new Error('Request timed out')),
      }, opts));
    });
  }

  async function callGemini(contents, system) {
    const j = await gmRequest({
      method: 'POST',
      url: API + 'models/' + encodeURIComponent(cfg.model) + ':generateContent',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
      data: JSON.stringify({ contents, systemInstruction: { parts: [{ text: system }] } }),
    });
    const c = j.candidates && j.candidates[0];
    const txt = c && c.content && c.content.parts
      ? c.content.parts.filter(p => !p.thought).map(p => p.text || '').join('')
      : '';
    if (!txt) {
      if (j.promptFeedback && j.promptFeedback.blockReason) throw new Error('Blocked: ' + j.promptFeedback.blockReason);
      throw new Error('Empty response' + (c && c.finishReason ? ' (' + c.finishReason + ')' : ''));
    }
    return txt;
  }

  const SKIP = /(embedding|aqa|tts|imagen|veo|native-audio|live|image-generation|learnlm)/i;
  async function fetchModels() {
    if (!cfg.key) return;
    btnRefresh.disabled = true;
    try {
      const list = [];
      let token = '';
      do {
        const j = await gmRequest({
          method: 'GET',
          url: API + 'models?pageSize=1000' + (token ? '&pageToken=' + encodeURIComponent(token) : ''),
          headers: { 'x-goog-api-key': cfg.key },
        });
        (j.models || []).forEach(m => {
          const id = m.name.replace(/^models\//, '');
          if ((m.supportedGenerationMethods || []).includes('generateContent') && /gemini|gemma/i.test(id) && !SKIP.test(id) && !RETIRED.test(id)) {
            list.push({ id, label: m.displayName || id });
          }
        });
        token = j.nextPageToken || '';
      } while (token);
      list.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
      cfg.models = list;
      fillModelSelect();
      addMsg('info', `Loaded ${list.length} models for your key.`);
    } catch (e) {
      addMsg('err', 'Could not load model list: ' + e.message);
    } finally {
      btnRefresh.disabled = false;
    }
  }

  function fillModelSelect() {
    let list = cfg.models;
    if (!list.length) list = FALLBACK_MODELS.map(id => ({ id, label: id }));
    const cur = cfg.model;
    if (!list.some(m => m.id === cur)) list = [{ id: cur, label: cur + ' (custom)' }].concat(list);
    modelSel.textContent = '';
    list.forEach(m => {
      const o = el('option', { value: m.id, textContent: m.label === m.id ? m.id : `${m.label}  —  ${m.id}` });
      if (m.id === cur) o.selected = true;
      modelSel.appendChild(o);
    });
  }

  // ---------- send ----------
  let busy = false;
  function setBusy(b) {
    busy = b;
    sendBtn.disabled = b;
    btnCapture.disabled = b;
  }

  async function send() {
    const text = input.value.trim();
    if ((!text && !pending.length) || busy) return;
    if (!cfg.key) { openSettings(); addMsg('err', 'Add your API key in settings first.'); return; }

    const imgs = pending;
    pending = [];
    drawAttachBar();
    input.value = '';
    addMsg('user', text, imgs);

    const parts = imgs.map(im => ({ inlineData: { mimeType: im.mime, data: im.data } }));
    parts.push({ text: text || 'Describe this image.' });
    history.push({ role: 'user', parts });

    setBusy(true);
    const bubble = addMsg('bot', '…');
    try {
      let system = cfg.system +
        '\n\nFormatting: use Markdown. Write ALL math in LaTeX — inline as $...$ and standalone equations as $$...$$ on their own lines. ' +
        'Never use Unicode or plain-text substitutes for math (no x^2 or sqrt() outside LaTeX). Show step-by-step solutions as numbered steps.';
      if (cfg.usePage) system += '\n\nThe user is viewing this web page. Use it as context when relevant.\n\n' + pageContext();
      const reply = await callGemini(history, system);
      history.push({ role: 'model', parts: [{ text: reply }] });
      render(bubble, reply);
    } catch (e) {
      history.pop();
      bubble.className = 'm err';
      bubble.textContent = 'Error: ' + e.message;
    } finally {
      setBusy(false);
      msgs.scrollTop = msgs.scrollHeight;
      input.focus();
    }
  }

  // ---------- events ----------
  function openSettings() {
    sKey.value = cfg.key; sModel.value = ''; sSys.value = cfg.system;
    sPage.checked = cfg.usePage; sQuick.checked = cfg.quickTab; sAll.checked = cfg.allSites; sIcon.value = cfg.iconMode;
    settings.classList.add('open');
    msgs.style.display = 'none'; composer.style.display = 'none'; toolbar.style.display = 'none';
  }
  function closeSettings() {
    settings.classList.remove('open');
    msgs.style.display = ''; composer.style.display = ''; toolbar.style.display = '';
  }
  function toggle(force) {
    const open = force !== undefined ? force : !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    if (open) {
      if (!cfg.key) openSettings();
      else { input.focus(); if (!cfg.models.length) fetchModels(); }
    }
  }

  function applyIcon() {
    const mode = cfg.iconMode;
    fab.classList.toggle('ghost', mode !== 'visible');
    fab.classList.toggle('peek', mode === 'hover');
  }
  function setIconMode(mode) {
    if (mode !== 'visible') cfg.lastHidden = mode;
    cfg.iconMode = mode;
    applyIcon();
  }
  function toggleIconHidden() {
    setIconMode(cfg.iconMode === 'visible' ? cfg.lastHidden : 'visible');
  }
  fab.addEventListener('click', () => toggle());
  fab.addEventListener('contextmenu', (e) => { e.preventDefault(); toggleIconHidden(); });
  GM_registerMenuCommand('Hide / show the ✦ icon', toggleIconHidden);
  btnClose.addEventListener('click', () => toggle(false));
  btnSet.addEventListener('click', () => settings.classList.contains('open') ? closeSettings() : openSettings());
  btnClear.addEventListener('click', () => { history.length = 0; msgs.textContent = ''; pending = []; drawAttachBar(); });
  btnRefresh.addEventListener('click', fetchModels);
  modelSel.addEventListener('change', () => {
    cfg.model = modelSel.value;
    addMsg('info', 'Model: ' + cfg.model);
  });

  btnCapture.addEventListener('click', () => {
    captureScreen()
      .then(img => { addPending(img); input.focus(); })
      .catch(e => { if (e && e.name !== 'NotAllowedError') addMsg('err', 'Capture failed: ' + e.message); });
  });

  btnFile.addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', async () => {
    for (const f of Array.from(fileIn.files || [])) {
      try { addPending(await fileToImage(f)); } catch (e) { addMsg('err', e.message); }
    }
    fileIn.value = '';
  });

  input.addEventListener('paste', async (e) => {
    e.stopPropagation();
    const items = Array.from((e.clipboardData && e.clipboardData.items) || []).filter(i => i.type.startsWith('image/'));
    if (!items.length) return;
    e.preventDefault();
    for (const it of items) {
      const f = it.getAsFile();
      if (f) { try { addPending(await fileToImage(f)); } catch (err) { addMsg('err', err.message); } }
    }
  });

  sendBtn.addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // keep host-page shortcuts from stealing keys
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  ['keyup', 'keypress'].forEach(t => input.addEventListener(t, e => e.stopPropagation()));

  sSave.addEventListener('click', () => {
    const keyChanged = cfg.key !== sKey.value.trim();
    cfg.key = sKey.value.trim();
    if (sModel.value.trim()) cfg.model = sModel.value.trim();
    cfg.system = sSys.value;
    cfg.usePage = sPage.checked;
    cfg.quickTab = sQuick.checked;
    setIconMode(sIcon.value);
    const allChanged = cfg.allSites !== sAll.checked;
    cfg.allSites = sAll.checked;
    closeSettings();
    fillModelSelect();
    if (allChanged) { location.reload(); return; }
    if (cfg.key && (keyChanged || !cfg.models.length)) fetchModels();
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyG') { e.preventDefault(); toggle(); }
  });

  applyIcon();
  fillModelSelect();
})();
