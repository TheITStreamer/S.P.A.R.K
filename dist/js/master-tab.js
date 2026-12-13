// ── Master Overlay tab ───────────────────────────────────────────────────────
// A Master Overlay is one browser source that shows several tools at once.
// There can be several, each with its own tools and layout and its own URL, so
// each scene can have its own. This tab picks which tools are on the one being
// edited and lays out their boxes on a picture of the stream (1080p, 1440p or
// 4K). Drag a box to move it, drag its corner to resize it. Boxes snap to the
// centre and edges of the stream and to the other boxes; hold Alt to place
// them freely. With a box picked, the arrow keys move it 1 px and Shift +
// arrow 5 px. Boxes may sit partly or fully past the edge of the stream; the
// ↺ button beside each one brings it back on screen.
//
// Some tools come in parts that can each have a box of their own: each goal
// bar, each counter, each chat box, each D.I.Y widget, and First Claim apart
// from the check-in cards. Those tools are a group in the list, with a "Pick"
// drop-down of their parts. A part's box is named "<tool>:<part id>", such as
// "goals:<goal id>"; the plain tool name ("goals") is the box with every part
// in it. D.I.Y widgets are "diy:<widget id>".
//
// settings.masterOverlays = [{ id, name, res, tools: { box: true }, layouts,
//                              order: [row, …], pads: { box: true } }]
// res is '1080', '1440' or '2160'. order lists the rows of the tool list front
// to back: a tool's id, or a group's id for all of its boxes together. pads
// marks boxes that get extra room around them so drop shadows are not cut off
// at the box edge.
// The first one has the id "main" and the plain master URL, which is the
// address older setups already use; the others add ?id=<id>. Every change goes
// to the overlay server, which pushes it live to each open Master page.
// Until the first one has a layout, its page keeps the one it saved itself and
// offers it to SPARK (master-seed), so its boxes start where they already are.

import { store, MASTER_TOOL_DEFS, masterTools } from './store.js';
import { $, esc, flash } from './utils.js';
import { uiConfirm, uiPrompt } from './ui.js';
import { overlayHidden, setOverlayHidden } from './overlay-switch.js';

const { invoke } = window.__TAURI__.core;
const MIN_W = 40, MIN_H = 40;
// How close, in screen pixels, an edge has to come to a line to snap to it.
const SNAP_PX = 8;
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
// Bigger streams scale them up. A part starts where its tool does.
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
  credits:    { x:0,    y:0,   w:1920, h:1080 },
};
const DIY_DEFAULT = { x:750, y:330, w:420, h:420 };
function baseOf(tool){ return String(tool).split(':')[0]; }
function defaultFor(tool, o){
  const b = DEFAULTS[tool] || DEFAULTS[baseOf(tool)] || DIY_DEFAULT;
  const k = resOf(o).w / 1920;
  return { x:Math.round(b.x * k), y:Math.round(b.y * k), w:Math.round(b.w * k), h:Math.round(b.h * k) };
}

// ── What can go on a Master Overlay ──────────────────────────────────────────

function listOf(obj, key){ return (obj && Array.isArray(obj[key])) ? obj[key] : []; }
function mainChatName(){ return ((store.chat && store.chat.mainBoxName) || '').trim() || 'Main chat'; }

// Tools that come in parts. all is the box with every part in it, if the
// tool has one; parts() lists the boxes for one part each.
const GROUPS = [
  { id:'goals', label:'Goals',
    all:() => ({ key:'goals', label:'All goals in one box' }),
    parts:() => listOf(store.goals, 'bars').map(b => ({ key:'goals:' + b.id, label:b.name || 'Goal' })),
    empty:'No goals yet. Add them in the Goals tab.' },
  { id:'checkins', label:'Check-ins',
    all:() => ({ key:'checkins', label:'First Claim and check-ins together' }),
    parts:() => [{ key:'checkins:first', label:'First Claim' }, { key:'checkins:queue', label:'Check-in cards' }] },
  { id:'chat', label:'Chat',
    all:() => ({ key:'chat', label:mainChatName() }),
    parts:() => listOf(store.chat, 'boxes').map(b => ({ key:'chat:' + b.id, label:b.name || 'Chat box' })),
    note:'Make more chat boxes, each with its own look, in the Chat tab.' },
  { id:'counters', label:'Counters',
    all:() => ({ key:'counters', label:'All counters in one box' }),
    parts:() => listOf(store.counters, 'counters').map(c => ({ key:'counters:' + c.id, label:c.name || 'Counter' })),
    empty:'No counters yet. Add them in the Counters tab.' },
  { id:'diy', label:'D.I.Y widgets',
    all:() => null,
    parts:() => listOf(store.diy, 'widgets').map(w => ({ key:'diy:' + w.id, label:w.name || 'Widget' })),
    empty:'No widgets yet. Make one in the D.I.Y tab.' },
];
const GROUP_IDS = new Set(GROUPS.map(g => g.id));

// Tools with one box each.
function singles(){ return MASTER_TOOL_DEFS.filter(t => !GROUP_IDS.has(t.id)); }

// Every box in a group, the "all" one first.
function groupBoxes(g){
  const a = g.all();
  const list = a ? [a] : [];
  return list.concat(g.parts()).map(p => ({ id:p.key, label:p.label, tag:g.label + ': ' + p.label, group:g.id }));
}

// The rows of the tool list: single tools and groups.
function rowDefs(){
  return singles().map(t => ({ id:t.id, label:t.label, kind:'single' }))
    .concat(GROUPS.map(g => ({ id:g.id, label:g.label, kind:'group', g })));
}

// Rows front to back. A row not yet in the saved order keeps its usual place
// after the ones that are. An order can also name boxes ("diy:<id>",
// "goals"); a group then takes the place of the first of its boxes.
function orderedRows(o){
  const rows = rowDefs();
  const ord = Array.isArray(o.order) ? o.order : [];
  const rank = r => {
    let i = ord.indexOf(r.id);
    if(r.kind === 'group'){
      ord.forEach((k, j) => { if(baseOf(k) === r.id && (i < 0 || j < i)) i = j; });
    }
    return i < 0 ? ord.length + rows.indexOf(r) : i;
  };
  return rows.slice().sort((a, b) => rank(a) - rank(b));
}

// Every box, front to back.
function boxDefs(o){
  const out = [];
  orderedRows(o).forEach(r => {
    if(r.kind === 'single') out.push({ id:r.id, label:r.label, tag:r.label });
    else groupBoxes(r.g).forEach(b => out.push(b));
  });
  return out;
}
function toolDefs(){ return boxDefs(cur()); }

function withParam(u, k, v){ return u + (u.includes('?') ? '&' : '?') + k + '=' + encodeURIComponent(v); }
const PART_PARAM = { goals:'only', counters:'only', chat:'box', checkins:'part' };
function toolUrl(tool){
  const urls = store.overlayUrls || {};
  if(tool.startsWith('diy:')){
    const base = String(urls.master || '').replace(/\/$/, '');
    return base ? base + '/diy?id=' + encodeURIComponent(tool.slice(4)) : '';
  }
  const i = tool.indexOf(':');
  if(i > 0){
    const t = tool.slice(0, i), part = tool.slice(i + 1);
    const base = urls[t] || '';
    return base && PART_PARAM[t] ? withParam(base, PART_PARAM[t], part) : '';
  }
  return urls[tool] || '';
}

const SEL_KEY = 'spark_master_sel';
const GRID_KEY = 'spark_master_grid';

let selected = '';
let scale = 1;
let visible = false;
let loadedKey = '';
const openGroups = new Set();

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

function zOf(tool, o){
  const list = boxDefs(o);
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
function shown(){ const mt = toolsOf(cur()); return toolDefs().filter(t => mt[t.id] === true); }
function tagOf(tool){ return (toolDefs().find(t => t.id === tool) || {}).tag || tool; }
function isHidden(tool){ return overlayHidden(baseOf(tool)); }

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
  boxDefs(o).forEach(t => { all[t.id] = boxOf(t.id, o); });
  return all;
}

// Sends every Master Overlay to the server. The first one goes without a
// layout until it has one, so its page keeps its own (see the top). A box
// whose part is gone (a deleted goal, chat box or widget) is left out.
function push(){
  const sets = {};
  overlays().forEach(o => {
    const defs = boxDefs(o);
    const known = new Set(defs.map(t => t.id));
    const tools = {};
    Object.keys(toolsOf(o)).forEach(k => { if(o.tools[k] === true && known.has(k)) tools[k] = true; });
    sets[o.id] = {
      tools,
      layouts: hasLayout(o) ? fullLayout(o) : null,
      order: defs.map(t => t.id),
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
    order: copyFrom ? orderedRows(copyFrom).map(r => r.id) : undefined,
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

// A box ticked on for the first time can land exactly on top of another box
// of its tool. It is moved down a little so both can be seen and grabbed.
function nudgeIfStacked(tool){
  const o = cur();
  const b = boxOf(tool, o);
  const same = shown().some(t => {
    if(t.id === tool || baseOf(t.id) !== baseOf(tool)) return false;
    const c = boxOf(t.id, o);
    return c.x === b.x && c.y === b.y && c.w === b.w && c.h === b.h;
  });
  if(!same) return;
  const step = Math.round(40 * resOf(o).w / 1920);
  const { H } = dims(o);
  const y = b.y + b.h + step <= H ? b.y + step : b.y - step;
  layouts()[tool] = clampBox({ ...b, x:b.x + step, y }, o);
  save();
}

// ── Left column ──────────────────────────────────────────────────────────────

function offPill(base){
  if(!overlayHidden(base)) return '';
  return `<button type="button" class="ms-offpill" data-unhide="${esc(base)}" title="This overlay is switched off on stream. Click to switch it back on.">Off on stream</button>`;
}

function boxRowHtml(t, on, sub){
  return `<div class="ms-row${sub ? ' ms-sub' : ''}${t.id === selected ? ' sel' : ''}" data-id="${esc(t.id)}">
    <input type="checkbox" class="ms-en" data-id="${esc(t.id)}"${on ? ' checked' : ''} aria-label="Show ${esc(t.tag || t.label)}">
    <button type="button" class="ms-name" data-id="${esc(t.id)}"${on ? '' : ' disabled'}>${esc(t.label)}</button>
    <button type="button" class="btn-sm btn-ghost ms-home" data-id="${esc(t.id)}" title="Bring this box back on screen"${on ? '' : ' disabled'}>↺</button>
  </div>`;
}

function rowItemHtml(r, mt){
  if(r.kind === 'single'){
    const on = mt[r.id] === true;
    return `<div class="ms-item" data-row="${esc(r.id)}">
      <div class="ms-row${r.id === selected ? ' sel' : ''}" data-id="${esc(r.id)}">
        <span class="cmd-grip ms-grip" title="Drag to move in front or behind" aria-hidden="true">${GRIP_SVG}</span>
        <input type="checkbox" class="ms-en" data-id="${esc(r.id)}"${on ? ' checked' : ''} aria-label="Show ${esc(r.label)}">
        <button type="button" class="ms-name" data-id="${esc(r.id)}"${on ? '' : ' disabled'}>${esc(r.label)}</button>
        ${offPill(r.id)}
        <button type="button" class="btn-sm btn-ghost ms-home" data-id="${esc(r.id)}" title="Bring this box back on screen"${on ? '' : ' disabled'}>↺</button>
      </div>
    </div>`;
  }
  const g = r.g;
  const boxes = groupBoxes(g);
  const onCount = boxes.filter(b => mt[b.id] === true).length;
  const open = openGroups.has(g.id);
  const list = open ? boxes : boxes.filter(b => mt[b.id] === true);
  let kids = list.map(b => boxRowHtml(b, mt[b.id] === true, true)).join('');
  if(open && !g.parts().length && g.empty) kids += `<div class="hint ms-sub" style="margin:2px 0 4px">${esc(g.empty)}</div>`;
  if(open && g.note) kids += `<div class="hint ms-sub" style="margin:2px 0 4px">${esc(g.note)}</div>`;
  return `<div class="ms-item" data-row="${esc(g.id)}">
    <div class="ms-row ms-grp">
      <span class="cmd-grip ms-grip" title="Drag to move in front or behind" aria-hidden="true">${GRIP_SVG}</span>
      <button type="button" class="ms-gname" data-grp="${esc(g.id)}" aria-expanded="${open}">${esc(g.label)} <span class="ms-count">${onCount ? onCount + ' shown' : 'none shown'}</span></button>
      ${offPill(g.id)}
      <button type="button" class="btn-sm btn-ghost ms-pickbtn" data-grp="${esc(g.id)}" aria-expanded="${open}">${open ? 'Done ▴' : 'Pick ▾'}</button>
    </div>
    ${kids ? `<div class="ms-kids">${kids}</div>` : ''}
  </div>`;
}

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
    <div class="hint" style="margin:0 0 8px">Tick a tool to put its box on the picture. Goals, Check-ins, Chat, Counters and D.I.Y widgets come in parts: click <strong>Pick</strong> to choose which ones get a box, so each can sit in its own spot. Drag the grip to change which box sits in front: the top of the list is in front. Click a name to pick its box. ↺ brings a box back on screen if it is lost past the edge.</div>
    <div class="ms-tools" id="msTools">
      ${orderedRows(o).map(row => rowItemHtml(row, mt)).join('')}
    </div>
    <div class="hint" style="margin-top:8px">The Commands popup has its own URL only. "Off on stream" means the overlay is switched off in Settings or by chat; click it to switch it back on.</div>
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
    const id = cb.dataset.id;
    toolsOf(cur())[id] = cb.checked;
    saveList();
    if(cb.checked){ selected = id; nudgeIfStacked(id); }
    else if(selected === id) selected = '';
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
  el.querySelectorAll('[data-grp]').forEach(b => b.addEventListener('click', () => {
    const g = b.dataset.grp;
    if(openGroups.has(g)) openGroups.delete(g); else openGroups.add(g);
    buildLeft();
  }));
  el.querySelectorAll('[data-unhide]').forEach(b => b.addEventListener('click', () => setOverlayHidden(b.dataset.unhide, false)));
  wireToolDrag();

  const url = urlOf(o);
  $('msUrl').value = url;
  $('msCopy').addEventListener('click', e => { if(url){ navigator.clipboard.writeText(url); flash(e.currentTarget, 'Copied ✓'); } });
  const sz = $('msSizeLabel'); if(sz) sz.textContent = '· ' + r.w + ' × ' + r.h + ' stream';
  paintBoxCard();
}

function markSelected(){
  document.querySelectorAll('#msTools .ms-row[data-id]').forEach(row => row.classList.toggle('sel', row.dataset.id === selected));
}

// Rows are dragged by their grip, the same way as command actions. A line
// shows where the row will land; the new order sets which box is in front.
// A group moves with all of its boxes.
function wireToolDrag(){
  const box = $('msTools'); if(!box) return;
  box.querySelectorAll('.ms-grip').forEach(grip => grip.addEventListener('mousedown', e => {
    if(e.button !== 0) return;
    e.preventDefault();
    const item = grip.closest('.ms-item');
    const items = Array.from(box.querySelectorAll(':scope > .ms-item'));
    const from = items.indexOf(item);
    const rect = item.getBoundingClientRect();
    const offY = e.clientY - rect.top;
    const ghost = item.cloneNode(true);
    ghost.classList.add('cmd-ghost');
    ghost.style.cssText += `;position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;pointer-events:none;z-index:9999`;
    document.body.appendChild(ghost);
    item.classList.add('cmd-dragging');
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
      items.forEach((it, k) => { const r = it.getBoundingClientRect(); if(ev.clientY > r.top + r.height / 2) idx = k + 1; });
      to = idx;
      box.insertBefore(line, items[idx] || null);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      ghost.remove(); line.remove();
      item.classList.remove('cmd-dragging');
      const dest = to > from ? to - 1 : to;
      if(dest !== from){
        const ids = items.map(it => it.dataset.row);
        ids.splice(dest, 0, ids.splice(from, 1)[0]);
        cur().order = ids;
        saveList(); buildLeft(); paintStage();
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }));
}

const MOVE_HINT = 'Drag a box to move it; the corner resizes it. Boxes snap to the centre and edges of the stream and to other boxes: hold Alt to place them freely. With a box picked, the arrow keys move it 1 px, or 5 px with Shift held.';

function paintBoxCard(){
  const card = $('msBoxCard'); if(!card) return;
  const o = cur();
  const { W, H } = dims(o);
  if(!selected || toolsOf(o)[selected] !== true){
    card.innerHTML = `<h2>Box position</h2>
      <div class="hint" style="margin:0">Click a box on the picture, or its name in the list, to move it by the numbers here. ${MOVE_HINT}</div>
      <button type="button" class="btn-sm btn-ghost mt" id="msResetAll">Put every box back where it started</button>`;
    $('msResetAll').addEventListener('click', resetAll);
    return;
  }
  const b = boxOf(selected);
  const lim = { x:[-b.w, W], y:[-b.h, H], w:[MIN_W, W], h:[MIN_H, H] };
  const field = (k, label) => `<div><label for="msBox_${k}">${label}</label><input type="number" id="msBox_${k}" data-k="${k}" value="${b[k]}" min="${lim[k][0]}" max="${lim[k][1]}"></div>`;
  card.innerHTML = `<h2>${esc(tagOf(selected))} box</h2>
    <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px">
      ${field('x', 'Left')}${field('y', 'Top')}${field('w', 'Width')}${field('h', 'Height')}
    </div>
    <div class="hint">In pixels on the ${W} × ${H} stream. Left and Top can go below 0 or past the edge to push the box partly off screen. ${MOVE_HINT}</div>
    <div class="row mt" style="gap:8px;flex-wrap:wrap">
      <button type="button" class="btn-sm btn-ghost" id="msCentreH">Centre left to right</button>
      <button type="button" class="btn-sm btn-ghost" id="msCentreV">Centre top to bottom</button>
    </div>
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
  $('msCentreH').addEventListener('click', () => {
    const now = boxOf(selected);
    layouts()[selected] = clampBox({ ...now, x:(W - now.w) / 2 });
    paintStage(); syncBoxFields(); save();
  });
  $('msCentreV').addEventListener('click', () => {
    const now = boxOf(selected);
    layouts()[selected] = clampBox({ ...now, y:(H - now.h) / 2 });
    paintStage(); syncBoxFields(); save();
  });
  $('msPad').addEventListener('change', e => {
    padsOf(cur())[selected] = e.target.checked;
    saveList(); paintStage();
  });
  $('msResetOne').addEventListener('click', () => { layouts()[selected] = defaultFor(selected); paintBoxCard(); paintStage(); save(); });
  $('msResetAll').addEventListener('click', resetAll);
}

function syncBoxFields(){
  if(!selected) return;
  const b = boxOf(selected);
  ['x','y','w','h'].forEach(k => { const i = $('msBox_' + k); if(i) i.value = b[k]; });
}

function resetAll(){
  const o = cur();
  o.layouts = {};
  toolDefs().forEach(t => { o.layouts[t.id] = defaultFor(t.id, o); });
  paintBoxCard(); paintStage(); save();
}

// ── Layout picture ───────────────────────────────────────────────────────────

function gridOn(){
  try{ return localStorage.getItem(GRID_KEY) === '1'; }catch(e){ return false; }
}

// Centre lines across the stream, with fainter lines at the thirds.
function paintGrid(){
  const screen = $('msScreen'); if(!screen) return;
  let g = $('msGrid');
  if(!gridOn()){ if(g) g.remove(); return; }
  if(!g){
    g = document.createElement('div');
    g.id = 'msGrid';
    g.setAttribute('aria-hidden', 'true');
    g.innerHTML = '<i class="ms-gl v third" style="left:33.333%"></i><i class="ms-gl v third" style="left:66.667%"></i>'
      + '<i class="ms-gl h third" style="top:33.333%"></i><i class="ms-gl h third" style="top:66.667%"></i>'
      + '<i class="ms-gl v mid" style="left:50%"></i><i class="ms-gl h mid" style="top:50%"></i>';
    screen.appendChild(g);
  }
}

function wireStageBar(){
  const bar = document.querySelector('#pane-master .stg-bar');
  if(!bar || $('msGridToggle')) return;
  const lab = document.createElement('label');
  lab.className = 'checkrow ms-gridtoggle';
  lab.innerHTML = `<input type="checkbox" id="msGridToggle"${gridOn() ? ' checked' : ''}> Centre lines`;
  bar.appendChild(lab);
  $('msGridToggle').addEventListener('change', e => {
    try{ localStorage.setItem(GRID_KEY, e.target.checked ? '1' : '0'); }catch(err){}
    paintGrid();
  });
}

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
      box.innerHTML = `<div class="ms-frame"><iframe tabindex="-1" title="${esc(tagOf(tool))} preview"></iframe></div>
        <span class="ms-tag"></span>
        <span class="ms-size" data-size="1" title="Drag to resize"></span>`;
      screen.appendChild(box);
      box.addEventListener('mousedown', startDrag);
    });
  }
  const empty = $('msEmpty');
  if(empty) empty.style.display = shown().length ? 'none' : '';
  paintGrid();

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
    const hid = isHidden(tool);
    box.style.left = (b.x * scale) + 'px';
    box.style.top = (b.y * scale) + 'px';
    box.style.width = (b.w * scale) + 'px';
    box.style.height = (b.h * scale) + 'px';
    box.style.zIndex = String(zOf(tool, o));
    box.classList.toggle('on', tool === selected);
    box.classList.toggle('off', isOff(b, o));
    box.classList.toggle('hid', hid);
    const tag = box.querySelector('.ms-tag');
    const text = tagOf(tool) + (hid ? ' · off on stream' : '');
    if(tag.textContent !== text) tag.textContent = text;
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

// ── Snapping ─────────────────────────────────────────────────────────────────
// Lines a moving edge can snap to: the stream's edges and centre, and the
// edges and centre of every other box on the picture.
function snapLines(except){
  const { W, H } = dims(cur());
  const xs = [0, W / 2, W], ys = [0, H / 2, H];
  shown().forEach(t => {
    if(t.id === except) return;
    const b = boxOf(t.id);
    xs.push(b.x, b.x + b.w / 2, b.x + b.w);
    ys.push(b.y, b.y + b.h / 2, b.y + b.h);
  });
  return { xs, ys };
}
// The smallest move that puts one of the points on one of the lines, if any
// is within reach.
function nearest(points, lines, reach){
  let best = null;
  points.forEach(p => lines.forEach(l => {
    const d = l - p;
    if(Math.abs(d) <= reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, line:l };
  }));
  return best;
}
function showGuides(gx, gy){
  const screen = $('msScreen'); if(!screen) return;
  screen.querySelectorAll('.ms-guide').forEach(n => n.remove());
  if(gx != null){
    const v = document.createElement('i');
    v.className = 'ms-guide v';
    v.style.left = (gx * scale) + 'px';
    screen.appendChild(v);
  }
  if(gy != null){
    const h = document.createElement('i');
    h.className = 'ms-guide h';
    h.style.top = (gy * scale) + 'px';
    screen.appendChild(h);
  }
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
  const lines = snapLines(tool);
  document.body.classList.add('ms-dragging');
  box.classList.add('on');
  const onMove = ev => {
    const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale;
    const reach = SNAP_PX / scale;
    const free = ev.altKey;
    let gx = null, gy = null;
    let next;
    if(resizing){
      let r = start.x + start.w + dx, btm = start.y + start.h + dy;
      if(!free){
        const sxr = nearest([r], lines.xs, reach);
        if(sxr){ r += sxr.d; gx = sxr.line; }
        const syb = nearest([btm], lines.ys, reach);
        if(syb){ btm += syb.d; gy = syb.line; }
      }
      next = { x:start.x, y:start.y, w:r - start.x, h:btm - start.y };
    } else {
      let x = start.x + dx, y = start.y + dy;
      if(!free){
        const snx = nearest([x, x + start.w / 2, x + start.w], lines.xs, reach);
        if(snx){ x += snx.d; gx = snx.line; }
        const sny = nearest([y, y + start.h / 2, y + start.h], lines.ys, reach);
        if(sny){ y += sny.d; gy = sny.line; }
      }
      next = { x, y, w:start.w, h:start.h };
    }
    layouts()[tool] = clampBox(next);
    paintStage();
    showGuides(gx, gy);
    syncBoxFields();
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.classList.remove('ms-dragging');
    showGuides(null, null);
    save();
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  paintStage();
}

// ── Arrow keys ───────────────────────────────────────────────────────────────
// With a box picked and the tab showing, the arrow keys move it 1 px, or 5 px
// with Shift held. Typing in a box or list keeps its own arrow keys.
function onKey(e){
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
  if(e.ctrlKey || e.metaKey || e.altKey) return;
  const pane = $('pane-master');
  if(!pane || !pane.classList.contains('active')) return;
  if(!selected || toolsOf(cur())[selected] !== true) return;
  const t = e.target;
  if(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  e.preventDefault();
  const step = e.shiftKey ? 5 : 1;
  const b = boxOf(selected);
  if(e.key === 'ArrowLeft') b.x -= step;
  else if(e.key === 'ArrowRight') b.x += step;
  else if(e.key === 'ArrowUp') b.y -= step;
  else b.y += step;
  layouts()[selected] = clampBox(b);
  paintStage(); syncBoxFields(); save();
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

// A goal, counter, chat box or widget was added, renamed or removed. Those
// tabs also save for other reasons, like a goal moving, so nothing is redrawn
// unless the list of parts itself is different.
let partsTimer = null;
let partsKey = '';
function partsSig(){ return GROUPS.map(g => g.parts().map(p => p.key + '=' + p.label).join('|') + '#' + ((g.all() || {}).label || '')).join('/'); }
function partsChanged(){
  clearTimeout(partsTimer);
  partsTimer = setTimeout(() => {
    const sig = partsSig();
    if(sig === partsKey) return;
    partsKey = sig;
    push();
    if(selected && !toolDefs().some(t => t.id === selected)) selected = '';
    buildLeft(); paintStage();
  }, 150);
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

  partsKey = partsSig();
  buildLeft();
  wireStageBar();
  const area = $('msArea');
  if(area){
    new ResizeObserver(paintStage).observe(area);
    new IntersectionObserver(en => { visible = en.some(x => x.isIntersecting); paintStage(); }).observe(area);
    $('msScreen').addEventListener('mousedown', e => {
      if(e.target.closest('.ms-box')) return;
      selected = ''; markSelected(); paintBoxCard(); paintStage();
    });
  }
  document.addEventListener('keydown', onKey);
  window.addEventListener('spark-parts-changed', partsChanged);
  window.addEventListener('spark-overlays-hidden', () => { buildLeft(); paintStage(); });
}
