// ── Master Overlay tab ───────────────────────────────────────────────────────
// A Master Overlay is one browser source that shows several tools at once.
// There can be several, each with its own tools and layout and its own URL, so
// each scene can have its own. This tab picks which tools are on the one being
// edited and lays out their boxes on a picture of the stream (1080p, 1440p or
// 4K). Drag a box to move it, drag its corner to resize it. Boxes snap to a
// 10 px grid; hold Shift to place them freely. Boxes may sit partly or fully
// past the edge of the stream; the ↺ button beside each tool brings its box
// back on screen.
//
// settings.masterOverlays = [{ id, name, res, tools: { tool: true }, layouts,
//                              order: [tool, …], pads: { tool: true } }]
// res is '1080', '1440' or '2160'. order lists the tools front to back.
// pads marks boxes that get extra room around them so drop shadows are not
// cut off at the box edge.
// The first one has the id "main" and the plain master URL, which is the
// address older setups already use; the others add ?id=<id>. Every change goes
// to the overlay server, which pushes it live to each open Master page.
// Until the first one has a layout, its page keeps the one it saved itself and
// offers it to SPARK (master-seed), so its boxes start where they already are.

import { store, MASTER_TOOL_DEFS, masterTools } from './store.js';
import { $, esc, flash } from './utils.js';
import { uiConfirm, uiPrompt } from './ui.js';

const { invoke } = window.__TAURI__.core;
const GRID = 10, MIN_W = 40, MIN_H = 40;
// Extra room, in stream pixels, on every side of a box that has room for
// shadows turned on. The Master page uses the same number.
const PAD = 60;
// Space around the stream picture, so boxes past the edge can still be seen.
const GUTTER = 36;

const RES = {
  '1080': { w:1920, h:1080, label:'1080p' },
  '1440': { w:2560, h:1440, label:'1440p' },
  '2160': { w:3840, h:2160, label:'4K' },
};
function resOf(o){ return RES[(o || cur()).res] || RES['1080']; }
function dims(o){ const r = resOf(o); return { W:r.w, H:r.h }; }

const GRIP_SVG = '<svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg>';

// Starting spots on a 1920 × 1080 stream, the same ones the Master page uses.
// Bigger streams scale them up.
const DEFAULTS = {
  wheel:      { x:0,    y:0,   w:600, h:600 },
  giveaway:   { x:0,    y:0,   w:600, h:600 },
  timers:     { x:1640, y:20,  w:260, h:300 },
  tasks:      { x:20,   y:20,  w:320, h:400 },
  pomodoro:   { x:1580, y:340, w:320, h:300 },
  goals:      { x:20,   y:960, w:440, h:80 },
  checkins:   { x:1500, y:860, w:400, h:200 },
  nowplaying: { x:20,   y:940, w:440, h:120 },
  chat:       { x:20,   y:440, w:460, h:600 },
  counters:   { x:1480, y:20,  w:420, h:420 },
  srqueue:    { x:1440, y:760, w:460, h:300 },
};
const DIY_DEFAULT = { x:750, y:330, w:420, h:420 };
function defaultFor(tool, o){
  const b = DEFAULTS[tool] || DIY_DEFAULT;
  const k = resOf(o).w / 1920;
  return { x:Math.round(b.x * k), y:Math.round(b.y * k), w:Math.round(b.w * k), h:Math.round(b.h * k) };
}

// The tools a Master Overlay can hold: the fixed list plus each D.I.Y widget,
// named "diy:<widget id>".
function toolDefs(){
  const widgets = (store.diy && Array.isArray(store.diy.widgets)) ? store.diy.widgets : [];
  return MASTER_TOOL_DEFS.concat(widgets.map(w => ({ id:'diy:' + w.id, label:'D.I.Y: ' + (w.name || 'Widget') })));
}
function withParam(u, k, v){ return u + (u.includes('?') ? '&' : '?') + k + '=' + encodeURIComponent(v); }
function toolUrl(tool){
  const urls = store.overlayUrls || {};
  if(tool.startsWith('diy:')){
    const base = String(urls.master || '').replace(/\/$/, '');
    return base ? base + '/diy?id=' + encodeURIComponent(tool.slice(4)) : '';
  }
  return urls[tool] || '';
}

const SEL_KEY = 'spark_master_sel';

let selected = '';
let scale = 1;
let visible = false;
let loadedKey = '';

// ── The list of Master Overlays ──────────────────────────────────────────────

function overlays(){
  if(!Array.isArray(store.settings.masterOverlays) || !store.settings.masterOverlays.length){
    // Settings from before there could be several: the one Master Overlay
    // becomes the first, with its tools and layout.
    const old = store.settings.masterLayouts;
    store.settings.masterOverlays = [{
      id: 'main',
      name: 'Master Overlay 1',
      tools: { ...masterTools() },
      layouts: old && typeof old === 'object' && Object.keys(old).length ? old : undefined,
    }];
  }
  return store.settings.masterOverlays;
}
function cur(){
  const list = overlays();
  let id = '';
  try{ id = localStorage.getItem(SEL_KEY) || ''; }catch(e){}
  return list.find(o => o.id === id) || list[0];
}
function pick(id){
  try{ localStorage.setItem(SEL_KEY, id); }catch(e){}
  selected = '';
  loadedKey = '';
  buildLeft(); paintStage();
}
function urlOf(o){
  const base = (store.overlayUrls || {}).master || '';
  if(!base || o.id === 'main') return base;
  return base + (base.includes('?') ? '&' : '?') + 'id=' + encodeURIComponent(o.id);
}
function toolsOf(o){ if(!o.tools || typeof o.tools !== 'object') o.tools = {}; return o.tools; }
function padsOf(o){ if(!o.pads || typeof o.pads !== 'object') o.pads = {}; return o.pads; }
function hasLayout(o){ return !!(o.layouts && typeof o.layouts === 'object' && Object.keys(o.layouts).length); }

// Every tool, front to back. Tools not yet placed in the saved order keep
// their usual place after the ones that are.
function orderedDefs(o){
  const defs = toolDefs();
  const ord = Array.isArray(o.order) ? o.order : [];
  const rank = t => { const i = ord.indexOf(t.id); return i < 0 ? ord.length + defs.indexOf(t) : i; };
  return defs.slice().sort((a, b) => rank(a) - rank(b));
}
function zOf(tool, o){
  const list = orderedDefs(o);
  const i = list.findIndex(t => t.id === tool);
  return i < 0 ? 1 : list.length - i;
}

function layouts(){
  const o = cur();
  if(!hasLayout(o)) o.layouts = {};
  return o.layouts;
}
function boxOf(tool, o){
  const src = (o || cur()).layouts || {};
  const b = src[tool] || defaultFor(tool, o);
  return { x:+b.x || 0, y:+b.y || 0, w:+b.w || 300, h:+b.h || 200 };
}
function shown(){ const mt = toolsOf(cur()); return orderedDefs(cur()).filter(t => mt[t.id] === true); }
function labelOf(tool){ return (toolDefs().find(t => t.id === tool) || {}).label || tool; }

// A box can sit past the edge of the stream, as far as one box-width or
// box-height out.
function clampBox(b, o){
  const { W, H } = dims(o);
  const w = Math.max(MIN_W, Math.min(W, Math.round(b.w)));
  const h = Math.max(MIN_H, Math.min(H, Math.round(b.h)));
  return { w, h, x: Math.max(-w, Math.min(W, Math.round(b.x))), y: Math.max(-h, Math.min(H, Math.round(b.y))) };
}
// The same box moved the least it takes to sit fully on the stream.
function onScreen(b, o){
  const { W, H } = dims(o);
  return { w:b.w, h:b.h, x: Math.max(0, Math.min(W - b.w, b.x)), y: Math.max(0, Math.min(H - b.h, b.y)) };
}
function isOff(b, o){
  const { W, H } = dims(o);
  return b.x < 0 || b.y < 0 || b.x + b.w > W || b.y + b.h > H;
}

// Every box is written out so a Master page never has to fall back to its
// own defaults for a tool switched on later.
function fullLayout(o){
  const all = {};
  toolDefs().forEach(t => { all[t.id] = boxOf(t.id, o); });
  return all;
}

// Sends every Master Overlay to the server. The first one goes without a
// layout until it has one, so its page keeps its own (see the top).
function push(){
  const sets = {};
  overlays().forEach(o => {
    sets[o.id] = {
      tools: { ...toolsOf(o) },
      layouts: hasLayout(o) ? fullLayout(o) : null,
      order: orderedDefs(o).map(t => t.id),
      pads: { ...padsOf(o) },
    };
  });
  invoke('set_master_sets', { sets }).catch(()=>{});
}

let saveTimer = null;
function save(){
  const o = cur();
  o.layouts = fullLayout(o);
  push();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => invoke('save_app_settings', { data: store.settings }).catch(()=>{}), 400);
}
function saveList(){
  push();
  invoke('save_app_settings', { data: store.settings }).catch(()=>{});
}

async function addOverlay(copyFrom){
  const list = overlays();
  let n = list.length + 1;
  while(list.some(o => o.name === 'Master Overlay ' + n)) n++;
  const name = await uiPrompt('Name for the new Master Overlay', copyFrom ? copyFrom.name + ' copy' : 'Master Overlay ' + n, { okText:'Create' });
  if(name == null) return;
  const o = {
    id: Math.random().toString(36).slice(2, 10),
    name: name.trim() || ('Master Overlay ' + n),
    res: copyFrom ? copyFrom.res : undefined,
    tools: copyFrom ? { ...toolsOf(copyFrom) } : {},
    layouts: copyFrom ? fullLayout(copyFrom) : undefined,
    order: copyFrom ? orderedDefs(copyFrom).map(t => t.id) : undefined,
    pads: copyFrom ? { ...padsOf(copyFrom) } : {},
  };
  list.push(o);
  saveList();
  pick(o.id);
}
async function renameOverlay(){
  const o = cur();
  const name = await uiPrompt('New name', o.name, { okText:'Rename' });
  if(name == null || !name.trim()) return;
  o.name = name.trim();
  saveList(); buildLeft();
}
async function deleteOverlay(){
  const list = overlays(), o = cur();
  if(o.id === 'main') return;   // the first one keeps the plain master URL
  const ok = await uiConfirm(`Delete "${o.name}"? Any browser source using its URL goes blank.`, { okText:'Delete', danger:true });
  if(!ok) return;
  store.settings.masterOverlays = list.filter(x => x !== o);
  saveList();
  pick(store.settings.masterOverlays[0].id);
}

// Changing the stream size scales every box with it, so the layout looks the
// same on the bigger or smaller stream.
function setRes(key){
  const o = cur();
  if(!RES[key] || (o.res || '1080') === key) return;
  const k = RES[key].w / resOf(o).w;
  const old = fullLayout(o);
  o.res = key;
  o.layouts = {};
  Object.keys(old).forEach(t => {
    const b = old[t];
    o.layouts[t] = { x:Math.round(b.x * k), y:Math.round(b.y * k), w:Math.round(b.w * k), h:Math.round(b.h * k) };
  });
  loadedKey = '';
  buildLeft(); paintStage(); save();
}

// ── Left column ──────────────────────────────────────────────────────────────

function buildLeft(){
  const el = $('masterLeft'); if(!el) return;
  const o = cur();
  const mt = toolsOf(o);
  const r = resOf(o);
  el.innerHTML = `
  <section class="card">
    <h2>Your Master Overlays</h2>
    <div class="hint" style="margin:0 0 8px">Each one has its own tools, layout and URL, so each scene can have its own.</div>
    <div class="ms-list">
      ${overlays().map(x => `<button type="button" class="ms-pick${x === o ? ' on' : ''}" data-ov="${esc(x.id)}" aria-pressed="${x === o}">${esc(x.name)}</button>`).join('')}
      <button type="button" class="ms-pick ms-add" id="msAdd">+ New</button>
    </div>
    <div class="row mt" style="gap:8px;flex-wrap:wrap">
      <button type="button" class="btn-sm btn-ghost" id="msRename">Rename</button>
      <button type="button" class="btn-sm btn-ghost" id="msDupe">Make a copy</button>
      ${o.id !== 'main' ? '<button type="button" class="btn-sm btn-ghost" id="msDelete" style="color:#ff5d73">Delete</button>' : ''}
    </div>
    <div class="mt">
      <label for="msRes">Stream size</label>
      <select id="msRes">
        ${Object.keys(RES).map(k => `<option value="${k}"${(o.res || '1080') === k ? ' selected' : ''}>${RES[k].label} (${RES[k].w} × ${RES[k].h})</option>`).join('')}
      </select>
      <div class="hint">Changing it scales every box to match.</div>
    </div>
  </section>
  <section class="card">
    <h2>Tools on ${esc(o.name)}</h2>
    <div class="hint" style="margin:0 0 8px">Tick a tool to put its box on the picture. Drag the grip to change which box sits in front: the top of the list is in front. Click a name to pick its box. ↺ brings a box back on screen if it is lost past the edge.</div>
    <div class="ms-tools" id="msTools">
      ${orderedDefs(o).map(t => {
        const on = mt[t.id] === true;
        return `<div class="ms-row${t.id === selected ? ' sel' : ''}" data-id="${esc(t.id)}">
          <span class="cmd-grip ms-grip" title="Drag to move in front or behind" aria-hidden="true">${GRIP_SVG}</span>
          <input type="checkbox" class="ms-en" data-id="${esc(t.id)}"${on ? ' checked' : ''} aria-label="Show ${esc(t.label)}">
          <button type="button" class="ms-name" data-id="${esc(t.id)}"${on ? '' : ' disabled'}>${esc(t.label)}</button>
          <button type="button" class="btn-sm btn-ghost ms-home" data-id="${esc(t.id)}" title="Bring this box back on screen"${on ? '' : ' disabled'}>↺</button>
        </div>`;
      }).join('')}
    </div>
    <div class="hint" style="margin-top:8px">Credits and the Commands popup have their own URLs only.</div>
  </section>
  <section class="card" id="msBoxCard"></section>
  <section class="card">
    <h2>Add it to your stream</h2>
    <div class="hint" style="margin:0 0 8px">Add one browser source in your streaming software with this URL, sized ${r.w} × ${r.h}. Boxes moved here move on stream straight away.</div>
    <div class="row" style="gap:6px;align-items:center">
      <input type="text" id="msUrl" readonly style="flex:1;font-size:.8rem" aria-label="Master Overlay URL">
      <button type="button" class="btn-sm" id="msCopy">Copy</button>
    </div>
  </section>`;

  el.querySelectorAll('[data-ov]').forEach(b => b.addEventListener('click', () => pick(b.dataset.ov)));
  $('msAdd').addEventListener('click', () => addOverlay(null));
  $('msDupe').addEventListener('click', () => addOverlay(cur()));
  $('msRename').addEventListener('click', renameOverlay);
  $('msDelete')?.addEventListener('click', deleteOverlay);
  $('msRes').addEventListener('change', e => setRes(e.target.value));

  el.querySelectorAll('input.ms-en').forEach(cb => cb.addEventListener('change', () => {
    toolsOf(cur())[cb.dataset.id] = cb.checked;
    saveList();
    if(cb.checked) selected = cb.dataset.id;
    else if(selected === cb.dataset.id) selected = '';
    buildLeft(); paintStage();
  }));
  el.querySelectorAll('.ms-name').forEach(b => b.addEventListener('click', () => {
    selected = b.dataset.id; markSelected(); paintBoxCard(); paintStage();
  }));
  el.querySelectorAll('.ms-home').forEach(b => b.addEventListener('click', () => {
    const t = b.dataset.id;
    layouts()[t] = onScreen(boxOf(t), cur());
    selected = t; markSelected(); paintBoxCard(); paintStage(); save();
  }));
  wireToolDrag();

  const url = urlOf(o);
  $('msUrl').value = url;
  $('msCopy').addEventListener('click', e => { if(url){ navigator.clipboard.writeText(url); flash(e.currentTarget, 'Copied ✓'); } });
  const sz = $('msSizeLabel'); if(sz) sz.textContent = '· ' + r.w + ' × ' + r.h + ' stream';
  paintBoxCard();
}

function markSelected(){
  document.querySelectorAll('#msTools .ms-row').forEach(row => row.classList.toggle('sel', row.dataset.id === selected));
}

// Rows are dragged by their grip, the same way as command actions. A line
// shows where the row will land; the new order sets which box is in front.
function wireToolDrag(){
  const box = $('msTools'); if(!box) return;
  box.querySelectorAll('.ms-grip').forEach(grip => grip.addEventListener('mousedown', e => {
    if(e.button !== 0) return;
    e.preventDefault();
    const row = grip.closest('.ms-row');
    const rows = Array.from(box.querySelectorAll(':scope > .ms-row'));
    const from = rows.indexOf(row);
    const rect = row.getBoundingClientRect();
    const offY = e.clientY - rect.top;
    const ghost = row.cloneNode(true);
    ghost.classList.add('cmd-ghost');
    ghost.style.cssText += `;position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;pointer-events:none;z-index:9999`;
    document.body.appendChild(ghost);
    row.classList.add('cmd-dragging');
    const line = document.createElement('div');
    line.className = 'cmd-drop ms-drop';
    let to = from;
    let scroller = box.parentElement;
    while(scroller && scroller !== document.body && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;

    const onMove = ev => {
      ghost.style.top = (ev.clientY - offY) + 'px';
      if(scroller && scroller !== document.body){
        const sr = scroller.getBoundingClientRect();
        if(ev.clientY < sr.top + 50) scroller.scrollTop -= 14;
        else if(ev.clientY > sr.bottom - 50) scroller.scrollTop += 14;
      }
      let idx = 0;
      rows.forEach((rw, k) => { const r = rw.getBoundingClientRect(); if(ev.clientY > r.top + r.height / 2) idx = k + 1; });
      to = idx;
      box.insertBefore(line, rows[idx] || null);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      ghost.remove(); line.remove();
      row.classList.remove('cmd-dragging');
      const dest = to > from ? to - 1 : to;
      if(dest !== from){
        const ids = rows.map(r => r.dataset.id);
        ids.splice(dest, 0, ids.splice(from, 1)[0]);
        cur().order = ids;
        saveList(); buildLeft(); paintStage();
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }));
}

function paintBoxCard(){
  const card = $('msBoxCard'); if(!card) return;
  const o = cur();
  const { W, H } = dims(o);
  if(!selected || toolsOf(o)[selected] !== true){
    card.innerHTML = `<h2>Box position</h2>
      <div class="hint" style="margin:0">Click a box on the picture, or its name in the list, to move it by the numbers here. Or drag it: the corner resizes it. Boxes snap to a 10 px grid; hold Shift to place them freely.</div>
      <button type="button" class="btn-sm btn-ghost mt" id="msResetAll">Put every box back where it started</button>`;
    $('msResetAll').addEventListener('click', resetAll);
    return;
  }
  const b = boxOf(selected);
  const lim = { x:[-b.w, W], y:[-b.h, H], w:[MIN_W, W], h:[MIN_H, H] };
  const field = (k, label) => `<div><label for="msBox_${k}">${label}</label><input type="number" id="msBox_${k}" data-k="${k}" value="${b[k]}" min="${lim[k][0]}" max="${lim[k][1]}"></div>`;
  card.innerHTML = `<h2>${esc(labelOf(selected))} box</h2>
    <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px">
      ${field('x', 'Left')}${field('y', 'Top')}${field('w', 'Width')}${field('h', 'Height')}
    </div>
    <div class="hint">In pixels on the ${W} × ${H} stream. Left and Top can go below 0 or past the edge to push the box partly off screen.</div>
    <label class="checkrow" style="margin:10px 0 0"><input type="checkbox" id="msPad"${padsOf(o)[selected] ? ' checked' : ''}> Leave room for shadows</label>
    <div class="hint">Gives the box ${PAD} px of extra room on every side, so a drop shadow is not cut off at the edge. If anything spills out that should not, turn it off.</div>
    <div class="row mt" style="gap:8px;flex-wrap:wrap">
      <button type="button" class="btn-sm btn-ghost" id="msResetOne">Put this box back where it started</button>
      <button type="button" class="btn-sm btn-ghost" id="msResetAll">Reset every box</button>
    </div>`;
  card.querySelectorAll('input[data-k]').forEach(inp => {
    const apply = () => {
      const now = boxOf(selected);
      const v = Number(inp.value);
      if(!Number.isFinite(v)) return;
      now[inp.dataset.k] = v;
      layouts()[selected] = clampBox(now);
      paintStage(); save();
    };
    inp.addEventListener('input', apply);
    inp.addEventListener('blur', () => { inp.value = boxOf(selected)[inp.dataset.k]; });
  });
  $('msPad').addEventListener('change', e => {
    padsOf(cur())[selected] = e.target.checked;
    saveList(); paintStage();
  });
  $('msResetOne').addEventListener('click', () => { layouts()[selected] = defaultFor(selected); paintBoxCard(); paintStage(); save(); });
  $('msResetAll').addEventListener('click', resetAll);
}

function resetAll(){
  const o = cur();
  o.layouts = {};
  toolDefs().forEach(t => { o.layouts[t.id] = defaultFor(t.id, o); });
  paintBoxCard(); paintStage(); save();
}

// ── Layout picture ───────────────────────────────────────────────────────────

function paintStage(){
  const area = $('msArea'), screen = $('msScreen'); if(!area || !screen) return;
  const o = cur();
  const { W, H } = dims(o);
  const pads = padsOf(o);

  // Live pages only while the tab is on screen; each one holds a connection.
  const tools = visible ? shown().map(t => t.id) : [];
  const key = o.id + ':' + o.res + ':' + tools.slice().sort().join(',');
  if(key !== loadedKey){
    loadedKey = key;
    screen.querySelectorAll('.ms-box').forEach(n => n.remove());
    tools.forEach(tool => {
      const box = document.createElement('div');
      box.className = 'ms-box';
      box.dataset.tool = tool;
      box.innerHTML = `<div class="ms-frame"><iframe tabindex="-1" title="${esc(labelOf(tool))} preview"></iframe></div>
        <span class="ms-tag">${esc(labelOf(tool))}</span>
        <span class="ms-size" data-size="1" title="Drag to resize"></span>`;
      screen.appendChild(box);
      box.addEventListener('mousedown', startDrag);
    });
  }
  const empty = $('msEmpty');
  if(empty) empty.style.display = shown().length ? 'none' : '';

  const aw = area.clientWidth - GUTTER * 2, ah = area.clientHeight - GUTTER * 2;
  if(aw <= 0 || ah <= 0) return;
  const sw = Math.max(1, Math.min(aw, ah * W / H));
  scale = sw / W;
  screen.style.width = sw + 'px';
  screen.style.height = (sw * H / W) + 'px';
  screen.style.margin = GUTTER + 'px';
  screen.querySelectorAll('.ms-box').forEach(box => {
    const tool = box.dataset.tool;
    const b = boxOf(tool);
    const p = pads[tool] ? PAD : 0;
    box.style.left = (b.x * scale) + 'px';
    box.style.top = (b.y * scale) + 'px';
    box.style.width = (b.w * scale) + 'px';
    box.style.height = (b.h * scale) + 'px';
    box.style.zIndex = String(zOf(tool, o));
    box.classList.toggle('on', tool === selected);
    box.classList.toggle('off', isOff(b, o));
    const fr = box.querySelector('.ms-frame');
    fr.style.left = (-p * scale) + 'px';
    fr.style.top = (-p * scale) + 'px';
    fr.style.width = (b.w + p * 2) + 'px';
    fr.style.height = (b.h + p * 2) + 'px';
    fr.style.transform = `scale(${scale})`;
    const f = fr.querySelector('iframe');
    const base = toolUrl(tool);
    const want = base ? (p ? withParam(base, 'pad', p) : base) : '';
    if(want && f.dataset.want !== want){ f.dataset.want = want; f.src = want; }
  });
}

function startDrag(e){
  if(e.button !== 0) return;
  e.preventDefault();
  const box = e.currentTarget;
  const tool = box.dataset.tool;
  const resizing = !!e.target.closest('[data-size]');
  if(selected !== tool){ selected = tool; markSelected(); paintBoxCard(); }
  const start = boxOf(tool);
  const sx = e.clientX, sy = e.clientY;
  document.body.classList.add('ms-dragging');
  box.classList.add('on');
  const onMove = ev => {
    const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
    const snap = v => ev.shiftKey ? v : Math.round(v / GRID) * GRID;
    const next = resizing
      ? { x:start.x, y:start.y, w:snap(start.w + dx), h:snap(start.h + dy) }
      : { x:snap(start.x + dx), y:snap(start.y + dy), w:start.w, h:start.h };
    layouts()[tool] = clampBox(next);
    paintStage();
    const b = layouts()[tool];
    ['x','y','w','h'].forEach(k => { const i = $('msBox_' + k); if(i) i.value = b[k]; });
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.classList.remove('ms-dragging');
    save();
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  paintStage();
}

// ── Boot ─────────────────────────────────────────────────────────────────────

// The first Master Overlay takes the layout its page offered, if it has none.
async function adoptSeed(seed){
  if(!seed || typeof seed !== 'object') return;
  const main = overlays().find(o => o.id === 'main');
  if(!main || hasLayout(main)) return;
  main.layouts = {};
  Object.keys(seed).forEach(t => { if(DEFAULTS[t]) main.layouts[t] = clampBox(seed[t], main); });
  saveList();
  paintBoxCard(); paintStage();
}

export async function initMaster(){
  overlays();
  // The server keeps the Master Overlays in memory only, so they go to it on
  // every launch. If the first one has no layout yet, its page may already
  // have offered one; take that.
  push();
  const main = overlays().find(o => o.id === 'main');
  if(main && !hasLayout(main)) invoke('get_master_layouts').then(adoptSeed).catch(()=>{});
  try{
    window.__TAURI__.event.listen('master-seed', ev => adoptSeed(ev.payload));
  }catch(e){}

  buildLeft();
  const area = $('msArea');
  if(area){
    new ResizeObserver(paintStage).observe(area);
    new IntersectionObserver(en => { visible = en.some(x => x.isIntersecting); paintStage(); }).observe(area);
    $('msScreen').addEventListener('mousedown', e => {
      if(e.target.closest('.ms-box')) return;
      selected = ''; markSelected(); paintBoxCard(); paintStage();
    });
  }
}
