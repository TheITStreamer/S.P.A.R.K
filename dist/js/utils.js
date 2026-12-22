import { selectTab } from './tab-chrome.js';
import { store } from './store.js';

export const $ = id => document.getElementById(id);
export const esc = s => (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

export function el(tag, cls, html=''){
  const e = document.createElement(tag);
  if(cls) e.className = cls;
  if(html) e.innerHTML = html;
  return e;
}

export function flash(btn, msg, ms=1400){
  const old = btn.textContent;
  btn.textContent = msg;
  btn.disabled = true;
  setTimeout(()=>{ btn.textContent = old; btn.disabled = false; }, ms);
}

export function fmtTime(secs){
  const s = Math.max(0, Math.floor(secs));
  const d  = Math.floor(s/86400);
  const h  = Math.floor((s%86400)/3600);
  const m  = Math.floor((s%3600)/60);
  const ss = s%60;
  if(d>0) return `${d}:${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
  if(h>0) return `${h}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
  return `${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
}

// When Twitch says the next ad is due, in milliseconds, or 0 when none is.
// Twitch sends Unix seconds (0 for "nothing scheduled"); a date string is read
// too. Anything not in the future counts as none.
export function adTimeMs(v){
  const n = Number(v);
  const t = Number.isFinite(n) ? n * 1000 : Date.parse(String(v || ''));
  return Number.isFinite(t) && t > Date.now() ? t : 0;
}

// Every tab shows its own unique URL. Which tools sit on the Master Overlay,
// and where, is set on the Master Overlay tab; the small link below leads there from
// each tab's URL bar.
export function renderOverlayBar(modeSelId, urlInputId, copyBtnId, tool, urls){
  const inp = $(urlInputId), btn = $(copyBtnId);
  if(!inp||!btn) return;
  inp.value = urls[tool]||'';
  btn.addEventListener('click', ()=>navigator.clipboard.writeText(inp.value));

  const bar = inp.closest('.overlay-bar');
  if(bar && !bar.querySelector('.ov-master-hint')){
    const hint = el('span', 'link ov-master-hint', 'Master Overlay');
    hint.title = 'Show several tools on one browser source: set it up on the Master Overlay tab';
    hint.addEventListener('click', ()=>selectTab('master'));
    bar.appendChild(hint);
  }
}

// A "Show" picker in a tab's URL bar, for tools whose parts can each have their
// own browser source: one goal bar, one counter, or one half of Check-ins.
// Picking a part adds ?<param>=<id> to the URL in the box, so Copy copies the
// address for that part. parts() returns [{ v, l }]; v '' means everything.
// Call the returned function again when the list of parts changes.
export function renderPartPicker(urlInputId, tool, param, parts){
  const inp = $(urlInputId);
  if(!inp) return ()=>{};
  let sel = inp.parentElement.querySelector('select.ov-part');
  if(!sel){
    sel = document.createElement('select');
    sel.className = 'ov-part';
    sel.title = 'Which part this URL shows';
    sel.setAttribute('aria-label', 'Which part this URL shows');
    sel.style.cssText = 'font-size:.75rem;max-width:170px';
    inp.parentElement.insertBefore(sel, inp);
    sel.addEventListener('change', () => { if(sel._apply) sel._apply(); });
  }
  const apply = () => {
    const root = (store.overlayUrls || {})[tool] || '';
    inp.value = sel.value ? root + (root.includes('?') ? '&' : '?') + param + '=' + encodeURIComponent(sel.value) : root;
  };
  const refresh = () => {
    const list = parts() || [];
    const was = sel.value;
    sel.innerHTML = list.map(p => `<option value="${esc(String(p.v))}">${esc(String(p.l))}</option>`).join("");
    sel.value = list.some(p => String(p.v) === was) ? was : "";
    apply();
  };
  sel._apply = apply;
  refresh();
  return refresh;
}

// ── Safe diagnostic logging ───────────────────────────────────────────────────
// In-memory ring buffer mirrored to localStorage. Every function is fully
// wrapped in try/catch and 100% synchronous — it can never throw, block, or
// break anything else. If localStorage is unavailable, logging silently
// degrades to memory-only.
const LOG_KEY = 'spark_sr_logs';
const LOG_MAX = 2000;
let _logBuf = [];
let _logDirty = false;
try {
  // Preserve the previous session's log so a crash/restart doesn't lose it
  const prev = localStorage.getItem(LOG_KEY);
  if (prev) localStorage.setItem(LOG_KEY + '_prev', prev);
  localStorage.removeItem(LOG_KEY);
} catch (e) {}
try {
  setInterval(() => {
    if (!_logDirty) return;
    _logDirty = false;
    try { localStorage.setItem(LOG_KEY, _logBuf.join('\n')); } catch (e) {}
  }, 3000);
} catch (e) {}
export function slog(tag, msg) {
  try {
    const t = new Date();
    const ts = t.toTimeString().slice(0, 8) + '.' + String(t.getMilliseconds()).padStart(3, '0');
    let m = msg;
    if (typeof m !== 'string') { try { m = JSON.stringify(m); } catch (e) { m = String(m); } }
    _logBuf.push(ts + ' [' + tag + '] ' + m);
    if (_logBuf.length > LOG_MAX) _logBuf.splice(0, _logBuf.length - LOG_MAX);
    _logDirty = true;
  } catch (e) {}
}
export function slogDump() {
  try {
    let prev = '';
    try { prev = localStorage.getItem(LOG_KEY + '_prev') || ''; } catch (e) {}
    return (prev ? '===== PREVIOUS SESSION =====\n' + prev + '\n\n' : '')
      + '===== CURRENT SESSION =====\n' + _logBuf.join('\n');
  } catch (e) { return 'log dump failed'; }
}
export function slogClear() {
  try {
    _logBuf = []; _logDirty = false;
    localStorage.removeItem(LOG_KEY);
    localStorage.removeItem(LOG_KEY + '_prev');
  } catch (e) {}
}
try { slog('log', 'session start ' + new Date().toString()); } catch (e) {}

// Drag-to-reorder (mouse-based, works in Tauri WebView)
let dragSrc = null, dragGhost = null, dragOffY = 0;
export function initDrag(container, onReorder){
  container.querySelectorAll('.drag-handle').forEach(handle=>{
    handle.addEventListener('mousedown', e=>{
      e.preventDefault();
      const row = handle.closest('[data-i]');
      dragSrc = +row.dataset.i;
      dragGhost = row.cloneNode(true);
      dragGhost.style.cssText = `position:fixed;pointer-events:none;z-index:9999;width:${row.offsetWidth}px;opacity:.85;background:var(--line);border-radius:8px;padding:4px 8px;left:${row.getBoundingClientRect().left}px;`;
      dragOffY = e.clientY - row.getBoundingClientRect().top;
      dragGhost.style.top = (e.clientY - dragOffY) + 'px';
      document.body.appendChild(dragGhost);
      row.style.opacity = '0.3';
      const onMove = ev=>{
        dragGhost.style.top = (ev.clientY - dragOffY)+'px';
        container.querySelectorAll('[data-i]').forEach(r=>{
          const rect = r.getBoundingClientRect();
          r.classList.toggle('drag-over', ev.clientY>=rect.top && ev.clientY<=rect.bottom);
        });
      };
      const onUp = ev=>{
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        if(dragGhost){ dragGhost.remove(); dragGhost=null; }
        container.querySelectorAll('[data-i]').forEach(r=>{ r.style.opacity=''; r.classList.remove('drag-over'); });
        let dest = null;
        container.querySelectorAll('[data-i]').forEach(r=>{
          const rect = r.getBoundingClientRect();
          if(ev.clientY>=rect.top && ev.clientY<=rect.bottom) dest = +r.dataset.i;
        });
        if(dest!==null && dest!==dragSrc) onReorder(dragSrc, dest);
        dragSrc = null;
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

// ── Blocked words ─────────────────────────────────────────────────────────────
// Text that came from a viewer (redeem input, song titles from YouTube) can be
// repeated by your own account or shown on an overlay. Twitch's AutoMod does
// not check what the broadcaster or a moderator says, so SPARK checks it here
// against the list in Settings. A term ending in * also matches longer words
// that start with it ("hate*" catches "haters").
//
// Returns the text with each match replaced by block characters, and whether
// anything matched.
export function maskBlocked(text){
  const s = String(text == null ? '' : text);
  const list = (store.settings && Array.isArray(store.settings.blockedWords)) ? store.settings.blockedWords : [];
  if(!s || !list.length) return { text: s, hit: false };
  let out = s, hit = false;
  for(const raw of list){
    const term = String(raw || '').trim();
    if(!term) continue;
    const wild = term.endsWith('*');
    const core = (wild ? term.slice(0, -1) : term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if(!core) continue;
    const re = new RegExp('(^|[^\\p{L}\\p{N}])(' + core + (wild ? '[\\p{L}\\p{N}]*' : '') + ')(?=$|[^\\p{L}\\p{N}])', 'giu');
    out = out.replace(re, (m, pre, word) => { hit = true; return pre + '\u2588'.repeat(Math.min(word.length, 8)); });
  }
  return { text: out, hit };
}
