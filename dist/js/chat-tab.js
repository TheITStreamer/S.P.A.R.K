import { store, isIgnored, addIgnore, cachedFollower, setCachedFollower } from './store.js';
import { $, esc, renderOverlayBar } from './utils.js';
import {
  defaultCfg, deepMerge, applyPreset, PRESETS,
  ROLE_KEYS, ROLE_LABELS, SHAPES, SHAPE_LABELS, ANIMS, ANIM_LABELS, DIRS,
  BACKGROUNDS, BACKGROUND_LABELS, DIRECTIONAL_ANIMS, TAILS, TAIL_LABELS,
  FONT_WEIGHTS, TRANSFORMS, BADGE_MODES, AVATAR_SHAPES, AVATAR_SPOTS, FX_LIST, viewerStyleFrom,
} from './chat-defaults.js';
import { playSound as playAudioFile } from './audio.js';
import { fontChoices } from './fonts.js';
import { uiAlert, uiConfirm, uiPrompt, undoToast, toast } from './ui.js';
import { autoFold } from './kit.js';
import { setChatAssets } from './chat-text.js';
import { createStage } from './stage.js';

const { invoke } = window.__TAURI__.core;
const dialog = window.__TAURI__.dialog;

let cfg = defaultCfg();
cfg.ignoreList = [];
cfg.preset = 'Custom';
let activeRole = 'everyone';
let liveLog = []; // {username, display, message, ignored, held, ev}
let saveTimer = null;
let saveOnlyTimer = null;
let botLogin = '';
let botCheckedAt = 0;
// login -> pronoun text ('' = none set), or null while a lookup is running
const pronounCache = new Map();
let pronounError = '';
// user id -> profile picture address, '' while a lookup is running
const avatarCache = new Map();
let avatarError = '', avatarQueue = [], avatarTimer = null;
let assetStatus = null;
let chatStage = null;
// Settings a preset never touches: they decide which messages show, belong to
// one viewer, or list the other chat boxes.
const KEEP_ON_PRESET = ['ignoreList','customPresets','viewers','filters','trustSeen','boxes','mainBoxName'];

// ── Chat boxes ───────────────────────────────────────────────────────────────
// There can be several chat boxes, each with its own look and its own URL, so
// each scene can have a different one. The first, "main", is the plain chat
// URL and is stored at the top of the saved data. The others are stored in
// boxes: [{ id, name, look }] and add ?box=<id> to the URL. A look is the
// settings below; filters, the ignore list and saved presets are shared.
//
// cfg always holds the look of the box being edited. While that is not the
// main box, mainLook holds the main box's look.
const LOOK_KEYS = ['layout','roles','alerts','viewers','preset'];
let editingBox = 'main';
let mainLook = null;
function clone(o){ return JSON.parse(JSON.stringify(o)); }
function lookOf(o){
  const r = {};
  LOOK_KEYS.forEach(k=>{ if(o[k] !== undefined) r[k] = clone(o[k]); });
  return r;
}
function boxList(){ if(!Array.isArray(cfg.boxes)) cfg.boxes = []; return cfg.boxes; }
function mainBoxName(){ return (cfg.mainBoxName || '').trim() || 'Main chat'; }
function boxName(id){
  if(id === 'main') return mainBoxName();
  const b = boxList().find(x=>x.id===id);
  return (b && b.name) || 'Chat box';
}
// What gets saved: the main box at the top, every other box in boxes.
function storedData(){
  if(editingBox === 'main') return cfg;
  const d = { ...cfg, ...mainLook };
  d.boxes = boxList().map(b => b.id === editingBox ? { ...b, look: lookOf(cfg) } : b);
  return d;
}
// The looks of every chat box, the main one first. Read on every chat
// message, so nothing is copied.
function allLooks(){
  const others = boxList().filter(b => b && b.id !== editingBox).map(b => b.look || {});
  return editingBox === 'main' ? [cfg].concat(others) : [mainLook || {}, cfg].concat(others);
}
function boxUrl(id){
  const base = (store.overlayUrls || {}).chat || '';
  if(!base || id === 'main') return base;
  return base + (base.includes('?') ? '&' : '?') + 'box=' + encodeURIComponent(id);
}
// Fills in any settings missing from a saved look.
function normalise(c){
  const vs = {};
  Object.keys(c.viewers||{}).forEach(k=>{ vs[k] = deepMerge(defaultCfg().roles.everyone, c.viewers[k]||{}); });
  c.viewers = vs;
  if(!c.preset) c.preset = 'Custom';
  c.ignoreList = [];
  return c;
}
function switchBox(id){
  if(id === editingBox) return;
  const data = storedData();
  if(id === 'main'){
    cfg = normalise(deepMerge(defaultCfg(), data));
    mainLook = null;
  } else {
    const target = (data.boxes||[]).find(b=>b.id===id);
    if(!target) return;
    mainLook = lookOf(data);
    cfg = normalise(deepMerge(defaultCfg(), { ...data, ...clone(target.look || {}) }));
    cfg.boxes = data.boxes;
  }
  editingBox = id;
  activeRole = 'everyone';
  rsPart = ''; afPart = '';
  buildLeft();
  pushNow();
}
function newBoxId(){
  let id;
  do { id = Math.random().toString(36).slice(2, 10); } while(boxList().some(b=>b.id===id));
  return id;
}
async function addBox(){
  const n = boxList().length + 2;
  const name = await uiPrompt('Name for the new chat box', 'Chat box ' + n, { okText:'Create' });
  if(name == null) return;
  const id = newBoxId();
  // It starts as a copy of the box being edited, so it can be tweaked from there.
  boxList().push({ id, name: name.trim() || ('Chat box ' + n), look: lookOf(cfg) });
  pushNow();
  switchBox(id);
}
async function renameBox(){
  const name = await uiPrompt('New name', boxName(editingBox), { okText:'Rename' });
  if(name == null || !name.trim()) return;
  if(editingBox === 'main') cfg.mainBoxName = name.trim();
  else { const b = boxList().find(x=>x.id===editingBox); if(b) b.name = name.trim(); }
  pushNow(); buildLeft();
}
async function deleteBox(){
  if(editingBox === 'main') return;
  const id = editingBox;
  const ok = await uiConfirm(`Delete "${boxName(id)}"? Any browser source using its URL goes back to showing your main chat box.`, { okText:'Delete', danger:true });
  if(!ok) return;
  switchBox('main');
  cfg.boxes = boxList().filter(b=>b.id!==id);
  pushNow(); buildLeft();
}
function boxCardHtml(){
  const ids = ['main'].concat(boxList().map(b=>b.id));
  return `<div class="card">
    <h2>Chat boxes</h2>
    <div class="hint" style="margin:0 0 8px">Each chat box has its own look and its own URL, so each scene can have a different one. Filters, the ignore list and saved presets are shared by all of them.</div>
    <div class="ms-list">
      ${ids.map(id=>`<button type="button" class="ms-pick${id===editingBox?' on':''}" data-chbox="${esc(id)}" aria-pressed="${id===editingBox}">${esc(boxName(id))}</button>`).join('')}
      <button type="button" class="ms-pick ms-add" id="chBoxAdd">+ New</button>
    </div>
    <div class="row mt" style="gap:8px;flex-wrap:wrap">
      <button type="button" class="btn-sm btn-ghost" id="chBoxRename">Rename</button>
      ${editingBox!=='main' ? '<button type="button" class="btn-sm btn-ghost" id="chBoxDelete" style="color:#ff5d73">Delete</button>' : ''}
    </div>
    <div class="hint mt">Changes below are for <strong>${esc(boxName(editingBox))}</strong>. Its URL is under the preview. On a Master Overlay, pick which chat box shows in the Chat drop-down.</div>
  </div>`;
}
function wireBoxCard(){
  document.querySelectorAll('[data-chbox]').forEach(b=>b.addEventListener('click', ()=>switchBox(b.dataset.chbox)));
  on('chBoxAdd','click', addBox);
  on('chBoxRename','click', renameBox);
  on('chBoxDelete','click', deleteBox);
}
function withKept(next){
  KEEP_ON_PRESET.forEach(k=>{ if(cfg[k] !== undefined) next[k] = cfg[k]; });
  return next;
}

// Reads the in-memory mirror of Rust's follower cache (store.js), falling back
// to an API check on a miss. fromApi tells the mirror not to echo the result
// back to Rust — the check itself already cached it there.
async function checkFollower(userId){
  if(!userId) return false;
  const c = cachedFollower(userId);
  if(c !== undefined) return c;
  if(!store.twitch.userId) return false;
  try{
    const r = await invoke('twitch_check_follower', { userId, broadcasterId: store.twitch.userId });
    setCachedFollower(userId, !!r, { fromApi:true });
    return !!r;
  }catch(e){ return false; }
}

function lower(s){ return (s||'').trim().toLowerCase(); }

function persist(){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(pushNow, 200);
}
function pushNow(){
  syncLinked();
  if(chatStage) chatStage.refresh();
  const data = storedData();
  store.chat = data;
  invoke('save_chat', { data });
  // The first-message times are only used here, so the overlay is not sent
  // them. The other chat boxes go as _boxes: { id: look }; a page with
  // ?box=<id> lays that look over the main one.
  const { trustSeen, boxes, ...forOverlay } = data;
  const extra = {};
  (boxes||[]).forEach(b=>{ if(b && b.id && b.look) extra[b.id] = b.look; });
  forOverlay._boxes = extra;
  invoke('chat_overlay_settings', { cfg: forOverlay });
  window.dispatchEvent(new CustomEvent('spark-parts-changed', { detail:{ tool:'chat' } }));
}
// Saves without re-sending the style to the overlay.
function saveOnly(){
  clearTimeout(saveOnlyTimer);
  saveOnlyTimer = setTimeout(()=>invoke('save_chat', { data: storedData() }), 1000);
}

function markCustom(){
  // If a saved (★) custom preset is active, auto-write the change back into it
  // and keep it selected. With a built-in preset active, any tweak flips the
  // picker to "Custom".
  if(cfg.preset !== 'Custom' && cfg.customPresets && cfg.customPresets[cfg.preset]){
    cfg.customPresets[cfg.preset] = {
      layout: JSON.parse(JSON.stringify(cfg.layout)),
      roles:  JSON.parse(JSON.stringify(cfg.roles)),
      alerts: JSON.parse(JSON.stringify(cfg.alerts)),
    };
    return;
  }
  if(cfg.preset !== 'Custom'){
    cfg.preset = 'Custom';
    document.querySelectorAll('.chPresetBtn').forEach(b=>{
      b.classList.remove('on');
      b.setAttribute('aria-pressed', 'false');
    });
  }
}

// ── Small HTML builders ─────────────────────────────────────────────────────
function field(label, inputHtml){ return `<div><label>${label}</label>${inputHtml}</div>`; }
function colorInput(id,val){ return `<input type="color" id="${id}" value="${val||'#000000'}" style="width:50px;height:32px;border:none;background:none;cursor:pointer">`; }
function numInput(id,val,min,max,step){ return `<input type="number" id="${id}" value="${val}" min="${min}" max="${max}" ${step?`step="${step}"`:''} style="width:100%">`; }
function selectInput(id, options, cur){ return `<select id="${id}">`+options.map(o=>`<option value="${o.v}" ${String(o.v)===String(cur)?'selected':''}>${o.l}</option>`).join('')+`</select>`; }
function checkInput(id, checked, label){ return `<label class="checkrow"><input type="checkbox" id="${id}" ${checked?'checked':''}> ${label}</label>`; }
function flashBtn(btn,msg){ if(!btn) return; const o=btn.textContent; btn.textContent=msg; setTimeout(()=>btn.textContent=o,1200); }
function on(id,evt,fn){ const el=$(id); if(el) el.addEventListener(evt,fn); }

// ── Preset picker ────────────────────────────────────────────────────────────
// A tile's sample: two chat lines drawn with the preset's own colours, shape
// and font, for an everyone and a subscriber message.
function rgbaOf(hex, opacity){
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex||''));
  if(!m) return hex || 'transparent';
  const n = parseInt(m[1],16), a = Number(opacity);
  return `rgba(${n>>16},${(n>>8)&255},${n&255},${Number.isFinite(a) ? Math.max(0,Math.min(1,a)) : 1})`;
}
// A text outline drawn behind the letters, so it sits outside them.
function strokeCss(width, color){
  const w = Math.min(8, Math.max(0, Number(width)||0));
  if(!w) return '';
  const c = /^#[0-9a-f]{6}$/i.test(String(color||'')) ? color : '#000000';
  return `-webkit-text-stroke:${w*2}px ${c};paint-order:stroke fill`;
}
function sampleLine(role, name, text){
  const r = role || {};
  const none = r.shape === 'none';
  const radius = r.shape === 'pill' ? 10 : (r.shape === 'square' || none) ? 0 : 6;
  const border = !none && Number(r.borderWidth) ? `1px solid ${r.borderColor}` : '0';
  return `<span class="pick-sample" style="background:${none ? 'transparent' : rgbaOf(r.bgColor, r.bgOpacity)};border:${border};border-radius:${radius}px;font-family:'${esc(r.font||'Segoe UI')}',sans-serif;font-weight:${Number(r.fontWeight)||600};margin-top:3px"><b style="color:${r.usernameColor||'#fff'};${strokeCss(r.nameStroke, r.nameStrokeColor)}">${name}</b> <span style="color:${r.textColor||'#fff'};${strokeCss(r.msgStroke, r.msgStrokeColor)}">${text}</span></span>`;
}
function presetSample(name){
  const p = applyPreset(name);
  return sampleLine(p.roles.everyone, 'pixelpanda', 'hi chat!') + sampleLine(p.roles.subscriber, 'moss_witch', 'GG!');
}
function presetPickerHtml(){
  const names = Object.keys(PRESETS);
  const customNames = Object.keys(cfg.customPresets||{});
  return `<div class="card">
    <h2>Style</h2>
    <div class="hint" style="margin:0 0 10px">Pick a look. Everything in the sections below can still be changed.</div>
    <div class="pick-grid">
      ${names.map(n=>`<button type="button" class="pick-tile chPresetBtn${cfg.preset===n?' on':''}" data-preset="${esc(n)}" aria-pressed="${cfg.preset===n}"><span class="pick-stage">${presetSample(n)}</span><span class="pick-name">${esc(n)}</span></button>`).join('')}
    </div>
    ${cfg.preset==='Custom' ? '<div class="hint mt">You are using your own changes on top of a style.</div>' : ''}
    ${customNames.length?`<div class="hint mt">Your saved presets</div>
    <div class="row mt" style="flex-wrap:wrap;gap:6px">
      ${customNames.map(n=>`<span class="row" style="gap:2px">
        <button class="btn-sm chCustomPresetBtn ${cfg.preset===n?'btn-gold':'btn-ghost'}" data-custompreset="${esc(n)}">★ ${esc(n)}</button>
        <button class="btn-sm btn-ghost chCustomPresetDel" data-delpreset="${esc(n)}" title="Delete preset" style="padding:6px 8px">✕</button>
      </span>`).join('')}
    </div>`:''}
    <button class="btn-sm btn-ghost mt" id="chSaveCustomPreset">Save current style as preset…</button>
  </div>`;
}
function wirePresetPicker(){
  document.querySelectorAll('.chPresetBtn').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const name = btn.dataset.preset;
      if(name!=='Custom'){
        cfg = withKept(applyPreset(name));
        cfg.preset = name;
      } else {
        cfg.preset = 'Custom';
      }
      buildLeft();
      pushNow();
    });
  });
  document.querySelectorAll('.chCustomPresetBtn').forEach(btn=>{
    btn.addEventListener('click', ()=>applyCustomPreset(btn.dataset.custompreset));
  });
  document.querySelectorAll('.chCustomPresetDel').forEach(btn=>{
    btn.addEventListener('click', async e=>{
      e.stopPropagation();
      if(await uiConfirm(`Delete saved preset "${btn.dataset.delpreset}"?`, { okText:'Delete', danger:true })) deleteCustomPreset(btn.dataset.delpreset);
    });
  });
  on('chSaveCustomPreset','click', saveCustomPreset);
}

// ── User-defined presets (built from whatever's currently configured) ──────
async function saveCustomPreset(){
  const name = ((await uiPrompt('Name this preset:'))||'').trim();
  if(!name) return;
  if(name === 'Custom' || PRESETS[name]){ uiAlert(`"${name}" is a built-in preset name. Pick a different one.`); return; }
  if(!cfg.customPresets) cfg.customPresets = {};
  cfg.customPresets[name] = {
    layout: JSON.parse(JSON.stringify(cfg.layout)),
    roles:  JSON.parse(JSON.stringify(cfg.roles)),
    alerts: JSON.parse(JSON.stringify(cfg.alerts)),
  };
  cfg.preset = name;
  persist();
  buildLeft();
}
function applyCustomPreset(name){
  const patch = cfg.customPresets && cfg.customPresets[name];
  if(!patch) return;
  cfg = withKept(deepMerge(defaultCfg(), patch));
  cfg.preset = name;
  buildLeft();
  pushNow();
}
function deleteCustomPreset(name){
  if(!cfg.customPresets) return;
  delete cfg.customPresets[name];
  if(cfg.preset===name) cfg.preset = 'Custom';
  persist();
  buildLeft();
}

// The ignore list lives in Settings (global, shared by all tools). The quick-
// Ignore buttons in the Live Chat log below write to that global list.

// ── Field binding ─────────────────────────────────────────────────────────────
// Connects one input to one setting. Style settings flip the preset picker to
// Custom; filter settings (style:false) do not, since presets never set them.
function bind(id, obj, key, kind, opts){
  const o = opts || {};
  const evt = (kind==='check' || kind==='select' || kind==='font') ? 'change' : 'input';
  on(id, evt, e=>{
    const t = e.target;
    let v;
    if(kind==='check') v = t.checked;
    else if(kind==='int') v = parseInt(t.value, 10);
    else if(kind==='float') v = parseFloat(t.value);
    else if(kind==='font') v = t.value.trim();
    else v = t.value;
    if((kind==='int' || kind==='float') && !Number.isFinite(v)) return;
    obj[key] = v;
    if(o.style !== false) markCustom();
    persist();
    if(o.after) o.after(v);
  });
}
function subHead(text){ return `<div style="font-weight:700;margin:16px 0 6px">${text}</div>`; }
function grid(cols, inner){ return `<div style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:10px;align-items:end">${inner}</div>`; }
function fontInput(id, val, placeholder){
  return `<input type="text" id="${id}" list="chFontList" value="${esc(val||'')}" placeholder="${esc(placeholder||'')}" autocomplete="off" spellcheck="false">`;
}
const ALIGN3 = [{v:'left',l:'Left'},{v:'center',l:'Centre'},{v:'right',l:'Right'}];

// ── Look ─────────────────────────────────────────────────────────────────────
function lookSectionHtml(){
  const l = cfg.layout, rp = l.reply, fc = l.firstChat;
  return `
  ${grid(2, `
    ${field('Background style', selectInput('lfBg', BACKGROUNDS.map(b=>({v:b,l:BACKGROUND_LABELS[b]})), l.bg))}
    <div>${checkInput('lfBlur', l.panelBlur, 'Blur panel background')}</div>
    ${field('Background colour', colorInput('lfBgColor', l.bgColor))}
    ${field('Gradient 2nd colour', colorInput('lfBgColor2', l.bgColor2))}
    ${field('Background opacity', numInput('lfBgOpacity', l.bgOpacity, 0, 1, .05))}
    ${l.bg==='image' ? field('Background image URL', `<input type="text" id="lfBgImage" value="${esc(l.bgImage||'')}" placeholder="https://...">`) : ''}
  `)}
  ${l.bg==='image' ? `<div class="hint">Image URL must be a public web link. Local files can't be reached by an OBS browser source.</div>` : ''}
  ${subHead('Layout')}
  ${grid(3, `
    ${field('New messages come in', selectInput('lfDir', [
      {v:'up',l:'Bottom, grows up'},{v:'down',l:'Top, grows down'},
      {v:'left',l:'Sideways, newest right'},{v:'right',l:'Sideways, newest left'}], l.direction))}
    ${field('List position', selectInput('lfAlign', ALIGN3, l.align))}
    ${field('Text inside each box', selectInput('lfTextAlign', ALIGN3, l.textAlign))}
    ${field('Max messages shown', numInput('lfMax', l.maxMessages, 3, 60, 1))}
    ${field('List width (px)', numInput('lfWidth', l.width, 200, 1900, 10))}
    ${field('Spacing between (px)', numInput('lfGap', l.gap, 0, 40, 1))}
    ${field('Outer padding (px)', numInput('lfPad', l.padding, 0, 60, 1))}
    ${field('Box width', selectInput('lfBoxWidth', [{v:'fit',l:'Fit to the text'},{v:'full',l:'Full list width'}], l.boxWidth))}
    ${field('Max box width (px, 0 = none)', numInput('lfBoxMax', l.boxMaxWidth, 0, 1900, 10))}
  `)}
  ${grid(2, `
    ${field('Shorten messages longer than (letters, 0 = never)', numInput('lfMaxChars', l.maxChars, 0, 500, 1))}
    <div>${checkInput('lfTimestamp', l.showTimestamp, 'Show timestamps')}</div>
    ${field('Tilt (degrees, 0 = straight)', numInput('lfTilt', l.tilt||0, 0, 15, 1))}
    <div>${checkInput('lfTiltAlt', l.tiltAlt!==false, 'Alternate the tilt each message')}</div>
  `)}
  ${subHead('Replies')}
  ${checkInput('lfReply', rp.show, 'Show "Replying to" above a reply')}
  ${grid(2, `
    ${field('Letters of the original (0 = name only)', numInput('lfReplyChars', rp.maxChars, 0, 200, 1))}
    ${field('Text colour', colorInput('lfReplyColor', rp.color))}
    ${field('Background', colorInput('lfReplyBg', rp.bg))}
    ${field('Background opacity', numInput('lfReplyBgOp', rp.bgOpacity, 0, 1, .05))}
  `)}
  ${subHead('First-time chatters')}
  ${checkInput('lfFirst', fc.highlight, 'Highlight the first message someone ever sends in your channel')}
  ${grid(2, `
    ${field('Label (blank = no label)', `<input type="text" id="lfFirstLabel" value="${esc(fc.label||'')}">`)}
    ${field('Highlight colour', colorInput('lfFirstColor', fc.color))}
  `)}`;
}
function rebuildLookSection(){ const el = $('chLookSection'); if(!el) return; el.innerHTML = lookSectionHtml(); wireLookSection(); }
function wireLookSection(){
  const l = cfg.layout, rp = l.reply, fc = l.firstChat;
  bind('lfBg', l, 'bg', 'select', { after: rebuildLookSection });
  bind('lfBlur', l, 'panelBlur', 'check');
  bind('lfBgColor', l, 'bgColor', 'color');
  bind('lfBgColor2', l, 'bgColor2', 'color');
  bind('lfBgOpacity', l, 'bgOpacity', 'float');
  bind('lfBgImage', l, 'bgImage', 'text');
  bind('lfDir', l, 'direction', 'select');
  bind('lfAlign', l, 'align', 'select');
  bind('lfTextAlign', l, 'textAlign', 'select');
  bind('lfMax', l, 'maxMessages', 'int');
  bind('lfWidth', l, 'width', 'int');
  bind('lfGap', l, 'gap', 'int');
  bind('lfPad', l, 'padding', 'int');
  bind('lfBoxWidth', l, 'boxWidth', 'select');
  bind('lfBoxMax', l, 'boxMaxWidth', 'int');
  bind('lfMaxChars', l, 'maxChars', 'int');
  bind('lfTimestamp', l, 'showTimestamp', 'check');
  bind('lfTilt', l, 'tilt', 'int');
  bind('lfTiltAlt', l, 'tiltAlt', 'check');
  bind('lfReply', rp, 'show', 'check');
  bind('lfReplyChars', rp, 'maxChars', 'int');
  bind('lfReplyColor', rp, 'color', 'color');
  bind('lfReplyBg', rp, 'bg', 'color');
  bind('lfReplyBgOp', rp, 'bgOpacity', 'float');
  bind('lfFirst', fc, 'highlight', 'check');
  bind('lfFirstLabel', fc, 'label', 'text');
  bind('lfFirstColor', fc, 'color', 'color');
}

// ── Motion ───────────────────────────────────────────────────────────────────
function animDirOptions(anim){
  if(anim==='pop') return [{v:'bottom',l:'From the centre'},{v:'left',l:'From the left'},{v:'right',l:'From the right'}];
  if(anim==='flick') return [{v:'left',l:'From the left'},{v:'right',l:'From the right'}];
  return DIRS.map(x=>({v:x,l:'From the '+x}));
}
function motionSectionHtml(){
  const l = cfg.layout;
  return `
  ${grid(3, `
    ${field('Entry animation', selectInput('lfAnim', ANIMS.map(x=>({v:x,l:ANIM_LABELS[x]})), l.animIn))}
    ${DIRECTIONAL_ANIMS.includes(l.animIn) ? field('Direction', selectInput('lfAnimDir', animDirOptions(l.animIn), l.animInDir)) : '<div></div>'}
    ${field('Speed (seconds, 0.1 to 2)', numInput('lfAnimDur', l.animDur, .1, 2, .05))}
  `)}
  <div class="row mt" style="gap:14px;flex-wrap:wrap;align-items:end">
    ${checkInput('lfFade', l.autoFade, 'Fade old messages away')}
    ${field('Fade after (sec)', numInput('lfFadeSecs', l.fadeAfter, 3, 600, 1))}
  </div>
  ${subHead('Message effects')}
  <div class="row" style="gap:8px;align-items:center;margin-bottom:8px">
    <button class="btn-sm btn-ghost" id="lfFxAllOn">All on</button>
    <button class="btn-sm btn-ghost" id="lfFxAllOff">All off</button>
    <span class="hint" style="margin:0">If a message matches more than one, they all play together. ALL CAPS with !!! becomes one stronger shake.</span>
  </div>
  <div style="display:flex;flex-direction:column;gap:2px">${FX_LIST.map(x=>checkInput('lfFx_'+x.k, fxOn(x.k), esc(x.l))).join('')}</div>
  ${grid(2, field('Flash and sparkle colour', colorInput('lfFxColor', l.fx.flashColor)))}`;
}
// ALL CAPS has its own older setting; every other effect lives under layout.fx.
function fxOn(k){ return k==='caps' ? !!cfg.layout.capsShake : !!cfg.layout.fx[k]; }
function setFx(k, v){ if(k==='caps') cfg.layout.capsShake = v; else cfg.layout.fx[k] = v; }
function rebuildMotionSection(){ const el = $('chMotionSection'); if(!el) return; el.innerHTML = motionSectionHtml(); wireMotionSection(); }
function wireMotionSection(){
  const l = cfg.layout;
  bind('lfAnim', l, 'animIn', 'select', { after: v=>{
    const opts = animDirOptions(v).map(o=>o.v);
    if(DIRECTIONAL_ANIMS.includes(v) && !opts.includes(l.animInDir)) l.animInDir = opts[0];
    rebuildMotionSection();
  }});
  bind('lfAnimDir', l, 'animInDir', 'select');
  bind('lfAnimDur', l, 'animDur', 'float');
  bind('lfFade', l, 'autoFade', 'check');
  bind('lfFadeSecs', l, 'fadeAfter', 'int');
  FX_LIST.forEach(x=>{
    on('lfFx_'+x.k, 'change', e=>{ setFx(x.k, e.target.checked); markCustom(); persist(); });
  });
  const all = v=>{ FX_LIST.forEach(x=>setFx(x.k, v)); markCustom(); persist(); rebuildMotionSection(); };
  on('lfFxAllOn', 'click', ()=>all(true));
  on('lfFxAllOff', 'click', ()=>all(false));
  bind('lfFxColor', l.fx, 'flashColor', 'color');
}

// ── Emotes, badges, profile pictures and pronouns ──────────────────────────────────────────────
function emoteSectionHtml(){
  const l = cfg.layout, em = l.emotes, pr = l.pronouns, av = l.avatar;
  const mode = l.showBadgeIcons===false ? 'none' : (l.badgeMode||'spark');
  return `
  ${checkInput('lfEmotes', l.showEmotes, 'Show emotes as pictures')}
  <div class="row mt" style="gap:14px;flex-wrap:wrap">
    ${checkInput('lfE7tv', em.seventv, '7TV emotes')}
    ${checkInput('lfEbttv', em.bttv, 'BTTV emotes')}
    ${checkInput('lfEffz', em.ffz, 'FFZ emotes')}
  </div>
  <div class="row mt" style="gap:8px;align-items:center">
    <button class="btn-sm btn-ghost" id="lfAssetReload">Reload emotes</button>
    <span class="hint" id="chAssetStatus" style="margin:0"></span>
  </div>
  ${subHead('Big emotes')}
  ${grid(3, `
    <div>${checkInput('lfBig', em.big, 'A message that is just one emote shows big')}</div>
    ${field('Big emote size (px)', numInput('lfBigSize', em.bigSize, 24, 300, 2))}
    ${field('Gigantified emote size (px)', numInput('lfGiantSize', em.giantSize, 48, 400, 2))}
  `)}
  <div class="hint">Gigantified emotes are the ones viewers pay Bits to make huge in Twitch chat.</div>
  ${subHead('GIFs')}
  ${grid(2, `
    <div>${checkInput('lfGifs', em.gifs!==false, 'Show GIFs people post in chat')}</div>
    ${field('Max GIF height (px)', numInput('lfGifSize', em.gifSize||140, 40, 400, 10))}
  `)}
  <div class="hint">Switched off, a GIF shows as its description in brackets, the way Twitch sends it.</div>
  ${subHead('Badges')}
  ${grid(2, field('Badges next to names', selectInput('lfBadgeMode', BADGE_MODES, mode)))}
  <div class="hint">SPARK role icons are the ones set per role below. Real Twitch badges are the ones viewers see in Twitch chat.</div>
  ${subHead('Profile pictures')}
  ${checkInput('lfAv', av.show, "Show people's Twitch profile pictures")}
  ${grid(3, `
    ${field('Size (% of text size)', numInput('lfAvSize', av.scale, 80, 800, 10))}
    ${field('Shape', selectInput('lfAvShape', AVATAR_SHAPES, av.shape))}
    ${field('Where', selectInput('lfAvPos', AVATAR_SPOTS, av.pos))}
  `)}
  <div class="hint">Pictures grow and shrink with the text size of each role. Someone's first message shows right away and their picture follows a moment later. The preview uses letters, because its viewers are made up.</div>
  <div class="hint" id="chAvErr" style="color:var(--danger,#ff6b6b)">${avatarError?esc(avatarError):''}</div>
  ${subHead('Pronouns')}
  ${checkInput('lfPron', pr.show, 'Show pronouns next to names')}
  ${grid(4, `
    ${field('Text colour', colorInput('lfPronColor', pr.color))}
    ${field('Background', colorInput('lfPronBg', pr.bg))}
    ${field('Background opacity', numInput('lfPronBgOp', pr.bgOpacity, 0, 1, .05))}
    <div>${checkInput('lfPronUpper', pr.upper, 'UPPERCASE')}</div>
  `)}
  <div class="hint">Pronouns come from pronouns.alejo.io, where viewers set their own. Viewers who have not set any show none.</div>
  <div class="hint" id="chPronErr" style="color:var(--danger,#ff6b6b)">${pronounError?esc('Pronoun lookup failed: '+pronounError):''}</div>`;
}
function rebuildEmoteSection(){ const el = $('chEmoteSection'); if(!el) return; el.innerHTML = emoteSectionHtml(); wireEmoteSection(); renderAssetStatus(); }
function wireEmoteSection(){
  const l = cfg.layout, em = l.emotes, pr = l.pronouns, av = l.avatar;
  bind('lfEmotes', l, 'showEmotes', 'check');
  bind('lfE7tv', em, 'seventv', 'check');
  bind('lfEbttv', em, 'bttv', 'check');
  bind('lfEffz', em, 'ffz', 'check');
  on('lfAssetReload', 'click', ()=>fetchEmotes());
  bind('lfBig', em, 'big', 'check');
  bind('lfBigSize', em, 'bigSize', 'int');
  bind('lfGiantSize', em, 'giantSize', 'int');
  bind('lfGifs', em, 'gifs', 'check');
  bind('lfGifSize', em, 'gifSize', 'int');
  on('lfBadgeMode', 'change', e=>{
    l.badgeMode = e.target.value === 'none' ? (l.badgeMode||'spark') : e.target.value;
    l.showBadgeIcons = e.target.value !== 'none';
    markCustom(); persist();
  });
  bind('lfAv', av, 'show', 'check');
  bind('lfAvSize', av, 'scale', 'int');
  bind('lfAvShape', av, 'shape', 'select');
  bind('lfAvPos', av, 'pos', 'select');
  bind('lfPron', pr, 'show', 'check');
  bind('lfPronColor', pr, 'color', 'color');
  bind('lfPronBg', pr, 'bg', 'color');
  bind('lfPronBgOp', pr, 'bgOpacity', 'float');
  bind('lfPronUpper', pr, 'upper', 'check');
}

// ── Filters ──────────────────────────────────────────────────────────────────
const TRUST_OPTIONS = [
  {v:0,l:'Off'},{v:2,l:'2 hours'},{v:6,l:'6 hours'},{v:12,l:'12 hours'},
  {v:24,l:'1 day'},{v:48,l:'2 days'},{v:168,l:'1 week'},
];
function filterSectionHtml(){
  const f = cfg.filters;
  return `
  <div class="hint" style="margin-top:0">These only change what the overlay shows. Commands and everything else in SPARK still see every message.</div>
  ${checkInput('ffCmd', f.hideCommands, 'Hide commands (messages starting with !)')}
  ${checkInput('ffBot', f.hideBot, `Hide messages from my bot account${botLogin?` (@${esc(botLogin)})`:''}`)}
  ${field('Also hide these names (separate with commas)', `<input type="text" id="ffNames" value="${esc(f.hideNames||'')}" placeholder="nightbot, streamelements">`)}
  ${subHead('Trust buffer')}
  <div class="hint" style="margin-top:0">Holds back messages from people chatting in your channel for the very first time, until this much time has passed since their first message. You, mods and VIPs are never held. Held messages show in the Live Chat list below with a button to let them through.</div>
  ${grid(3, `
    ${field('Hold new chatters for', selectInput('ffTrust', TRUST_OPTIONS, f.trustHours||0))}
    <div>${checkInput('ffTrustSubs', f.trustSubs, 'Subscribers skip the wait')}</div>
    <div>${checkInput('ffTrustFol', f.trustFollowers, 'Followers skip the wait')}</div>
  `)}`;
}
function rebuildFilterSection(){ const el = $('chFilterSection'); if(!el) return; el.innerHTML = filterSectionHtml(); wireFilterSection(); }
function wireFilterSection(){
  const f = cfg.filters;
  bind('ffCmd', f, 'hideCommands', 'check', { style:false });
  bind('ffBot', f, 'hideBot', 'check', { style:false, after: v=>{ if(v) refreshBotLogin(true); } });
  bind('ffNames', f, 'hideNames', 'text', { style:false });
  bind('ffTrust', f, 'trustHours', 'int', { style:false });
  bind('ffTrustSubs', f, 'trustSubs', 'check', { style:false });
  bind('ffTrustFol', f, 'trustFollowers', 'check', { style:false });
}

// ── Role and viewer styles ──────────────────────────────────────────────────
const isViewerKey = k => String(k).startsWith('v:');
function activeStyle(){
  if(isViewerKey(activeRole)) return cfg.viewers[activeRole.slice(2)];
  return cfg.roles[activeRole];
}
// ── Role & Viewer Styles ─────────────────────────────────────────────────────
// One big sample message shows the style being edited at true size. Click the
// part to change (bubble, name, message or icon) and a small panel opens with
// only that part's settings. The sample redraws on every change, so there is
// no waiting for the preview to loop round to that role. "Show every setting
// as a list" swaps the panel for all the settings at once.
//
// A role other than Everyone can be set to "Same as Everyone": it then copies
// Everyone's style every time Everyone changes (syncLinked), so the overlay
// needs nothing new to show it.
const RS_CHIP = { everyone:'Everyone', follower:'Followers', subscriber:'Subs', vip:'VIPs', moderator:'Mods', broadcaster:'You' };
const RS_PART = { bubble:'Bubble', name:'Name', message:'Message', icon:'Icon' };
const RS_SAMPLE_TEXT = 'hype in the chat!';
const RS_AUTO_COLOR = '#ff8f4c';
const RS_LIST_KEY = 'spark_chat_rs_list';
const RS_SYSTEM_FONTS = new Set(['segoe ui','arial','verdana','tahoma','georgia','times new roman','courier new','consolas','impact','comic sans ms','trebuchet ms','calibri','cambria']);
let rsPart = '';
let rsCopyOpen = false;
let rsListMode = false;
try{ rsListMode = localStorage.getItem(RS_LIST_KEY) === '1'; }catch(e){}
const rsLoadedFonts = new Set();

function rsClone(o){ return JSON.parse(JSON.stringify(o || {})); }

// Roles set to "Same as Everyone" take Everyone's current style.
function syncLinked(){
  if(!cfg.roles || !cfg.roles.everyone) return;
  ROLE_KEYS.forEach(k=>{
    if(k === 'everyone') return;
    const r = cfg.roles[k];
    if(r && r.sameAsEveryone) cfg.roles[k] = { ...rsClone(cfg.roles.everyone), sameAsEveryone:true };
  });
}

// Google fonts typed by name are fetched the same way the overlay fetches them,
// so the sample shows them too. Built-in and imported fonts are already loaded.
function rsLoadFont(font, weight, italic){
  if(!font || RS_SYSTEM_FONTS.has(font.toLowerCase())) return;
  const w = Number(weight) || 400, i = italic ? 1 : 0;
  [[400,0],[w,i]].forEach(([ww,ii])=>{
    const key = font+'|'+ww+'|'+ii;
    if(rsLoadedFonts.has(key)) return;
    rsLoadedFonts.add(key);
    const fam = encodeURIComponent(font).replace(/%20/g,'+');
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = `https://fonts.googleapis.com/css2?family=${fam}:${ii?'ital,wght@1,':'wght@'}${ww}&display=swap`;
    document.head.appendChild(l);
  });
}
function rsSafeColor(c, fallback){ return /^#[0-9a-f]{3,8}$/i.test(String(c||'')) ? c : fallback; }
function rsFont(f){ return String(f||'').replace(/['"\\;<>{}]/g,''); }

const RS_SAMPLE_NAME = { everyone:'Viewer', follower:'Follower', subscriber:'Subscriber', vip:'VIP', moderator:'Moderator' };
function rsSampleName(){
  if(isViewerKey(activeRole)) return activeRole.slice(2);
  if(activeRole === 'broadcaster') return (store.twitch && (store.twitch.displayName || store.twitch.login)) || 'You';
  return RS_SAMPLE_NAME[activeRole] || 'Viewer';
}

// Draws one message the way the chat overlay does (chat.html renderMessage).
function sampleHtml(r){
  const shape = r.shape || 'rounded';
  const size = Number(r.fontSize) || 15;
  const nameFont = r.nameFont || r.font || 'Segoe UI';
  rsLoadFont(r.font, r.fontWeight, r.italic);
  rsLoadFont(nameFont, r.nameWeight || 800, r.nameItalic);
  const bg = rgbaOf(rsSafeColor(r.bgColor,'#1e1838'), r.bgOpacity == null ? .85 : r.bgOpacity);
  const css = [
    `background:${shape==='none' ? 'transparent' : bg}`,
    `padding:${shape==='none' ? '2px 4px' : shape==='hex' ? '6px 22px' : '6px 12px'}`,
    `font-family:'${rsFont(r.font||'Segoe UI')}',sans-serif`,
    `font-size:${size}px`,
    `font-weight:${Number(r.fontWeight)||600}`,
    `font-style:${r.italic?'italic':'normal'}`,
    `color:${rsSafeColor(r.textColor,'#ffffff')}`,
  ];
  if(shape !== 'none' && Number(r.borderWidth)) css.push(`border:${Number(r.borderWidth)}px solid ${rsSafeColor(r.borderColor,'#3a315e')}`);
  if(shape === 'none') css.push('text-shadow:0 1px 3px rgba(0,0,0,.85)');
  if(shape !== 'none' && r.glow) css.push(`box-shadow:0 0 ${Number(r.glowSize)||14}px ${rsSafeColor(r.glowColor, rsSafeColor(r.borderColor,'#ffc83d'))}`);
  if(r.radius >= 0 && ['rounded','speech','square'].includes(shape)) css.push(`border-radius:${r.radius}px`);
  if(shape === 'pill') css.push(`border-radius:${Math.round(size*1.7)}px`);
  if(shape === 'speech') css.push(`--tailclr:${bg}`);
  const cls = ['rs-sample', 'shape-'+shape];
  if(shape === 'speech') cls.push('tail-'+(r.tail||'bottom-left'));
  if(rsPart === 'bubble') cls.push('rs-on');

  const hit = (part, extra) => `rs-hit${rsPart===part?' rs-on':''}${extra?' '+extra:''}`;
  let icon;
  if(r.badge && r.badgeImage) icon = `<span class="${hit('icon')}" data-part="icon" title="Change the icon"><img class="rs-badge-img" src="${esc(r.badgeImage)}" alt=""></span>`;
  else if(r.badge && r.badgeIcon) icon = `<span class="${hit('icon')}" data-part="icon" title="Change the icon">${esc(r.badgeIcon)}</span>`;
  else icon = `<span class="${hit('icon','rs-ghost')}" data-part="icon" title="Add a role icon">+ icon</span>`;

  const uColor = r.usernameColor === 'auto' ? RS_AUTO_COLOR : rsSafeColor(r.usernameColor,'#ffffff');
  const nameCss = [
    `color:${uColor}`,
    `font-family:'${rsFont(nameFont)}',sans-serif`,
    `font-weight:${r.nameWeight||800}`,
    `font-style:${r.nameItalic?'italic':'normal'}`,
    r.nameSize > 0 ? `font-size:${r.nameSize}px` : '',
    r.nameTransform && r.nameTransform !== 'none' ? `text-transform:${r.nameTransform}` : '',
    strokeCss(r.nameStroke, r.nameStrokeColor),
  ].filter(Boolean).join(';');
  const msgCss = [
    r.msgTransform && r.msgTransform !== 'none' ? `text-transform:${r.msgTransform}` : '',
    strokeCss(r.msgStroke, r.msgStrokeColor),
  ].filter(Boolean).join(';');

  return `<div class="${cls.join(' ')}" data-part="bubble" title="Click the bubble, the name, the message or the icon" style="${css.join(';')}">`
    + icon
    + `<span class="${hit('name')}" data-part="name" title="Change the name" style="${nameCss}">${esc(rsSampleName())}</span>`
    + `<span class="rs-colon">:</span>`
    + `<span class="${hit('message')}" data-part="message" title="Change the message" style="${msgCss}">${RS_SAMPLE_TEXT}</span>`
    + `</div>`;
}
// Only redrawn when something changed. A field losing focus fires "change"
// with nothing new, and redrawing then would swap out the part being clicked.
function refreshSample(){
  const w = $('rsSampleWrap'); if(!w) return;
  const html = sampleHtml(activeStyle());
  if(w.dataset.html === html) return;
  w.dataset.html = html;
  w.innerHTML = html;
}

const FONT_HINT = '<div class="hint">Type to search the font list, or type the name of any font installed on this PC.</div>';
function opacityInput(r){
  const v = r.bgOpacity == null ? .85 : r.bgOpacity;
  return `<span class="row" style="gap:8px;align-items:center"><input type="range" id="rfBgOpacity" min="0" max="1" step="0.05" value="${v}" style="flex:1"><span id="rfBgOpacityVal" style="min-width:38px;text-align:right">${Math.round(v*100)}%</span></span>`;
}
function bubbleFieldsHtml(r){
  return grid(2, `
    ${field('Background', colorInput('rfBgColor', r.bgColor))}
    ${field('Background strength', opacityInput(r))}
    ${field('Border colour', colorInput('rfBorderColor', r.borderColor))}
    ${field('Border width (px)', numInput('rfBorderWidth', r.borderWidth||0, 0, 8, 1))}
    ${field('Shape', selectInput('rfShape', SHAPES.map(s=>({v:s,l:SHAPE_LABELS[s]})), r.shape))}
    ${r.shape==='speech' ? field('Tail position', selectInput('rfTail', TAILS.map(t=>({v:t,l:TAIL_LABELS[t]})), r.tail||'bottom-left')) : ''}
    ${['rounded','speech','square'].includes(r.shape) ? field('Corners (px, blank = default)', `<input type="number" id="rfRadius" value="${r.radius>=0?r.radius:''}" min="0" max="60" step="1" placeholder="default" style="width:100%">`) : ''}
  `) + `<div class="row mt" style="gap:14px;flex-wrap:wrap;align-items:end">
    ${checkInput('rfGlow', r.glow, 'Glow')}
    ${field('Glow colour', colorInput('rfGlowColor', r.glowColor))}
    ${field('Glow size', numInput('rfGlowSize', r.glowSize, 0, 40, 1))}
  </div>`;
}
function nameFieldsHtml(r){
  return grid(2, `
    <div>${checkInput('rfUserAuto', r.usernameColor==='auto', "Viewer's Twitch colour")}</div>
    ${field('Colour', colorInput('rfUserColor', r.usernameColor==='auto'?'#ffc83d':r.usernameColor))}
    ${field('Font', fontInput('rfNameFont', r.nameFont, 'Same as message'))}
    ${field('Size (px, 0 = same as message)', numInput('rfNameSize', r.nameSize||0, 0, 72, 1))}
    ${field('Weight', selectInput('rfNameWeight', FONT_WEIGHTS, r.nameWeight||800))}
    ${field('Letter case', selectInput('rfNameCase', TRANSFORMS, r.nameTransform||'none'))}
    ${field('Outline colour', colorInput('rfNameStrokeColor', r.nameStrokeColor||'#000000'))}
    ${field('Outline (px, 0 = off)', numInput('rfNameStroke', Number(r.nameStroke)||0, 0, 8, 1))}
    <div>${checkInput('rfNameItalic', r.nameItalic, 'Italic')}</div>
  `) + FONT_HINT;
}
function messageFieldsHtml(r){
  return grid(2, `
    ${field('Colour', colorInput('rfTextColor', r.textColor))}
    ${field('Font', fontInput('rfFont', r.font, 'Segoe UI'))}
    ${field('Size (px)', numInput('rfFontSize', r.fontSize, 8, 72, 1))}
    ${field('Weight', selectInput('rfFontWeight', FONT_WEIGHTS, r.fontWeight))}
    ${field('Letter case', selectInput('rfMsgCase', TRANSFORMS, r.msgTransform||'none'))}
    <div>${checkInput('rfItalic', r.italic, 'Italic')}</div>
    ${field('Outline colour', colorInput('rfMsgStrokeColor', r.msgStrokeColor||'#000000'))}
    ${field('Outline (px, 0 = off)', numInput('rfMsgStroke', Number(r.msgStroke)||0, 0, 8, 1))}
  `) + FONT_HINT;
}
function iconFieldsHtml(r){
  return `${checkInput('rfBadge', r.badge, 'Show a role icon')}
  <div class="row mt" style="gap:14px;flex-wrap:wrap;align-items:end">
    ${field('Icon (emoji or text)', `<input type="text" id="rfBadgeIcon" value="${esc(r.badgeIcon||'')}" style="width:80px">`)}
    ${field('Or an image', `<span class="row" style="gap:6px;align-items:center">
      ${r.badgeImage?`<img src="${esc(r.badgeImage)}" style="height:24px;width:24px;object-fit:contain;border-radius:4px;background:rgba(255,255,255,.08)">`:''}
      <button class="btn-sm btn-ghost" id="rfBadgeImgPick">${r.badgeImage?'Change…':'Pick image…'}</button>
      ${r.badgeImage?`<button class="btn-sm btn-ghost" id="rfBadgeImgClear" title="Remove the image">✕</button>`:''}
    </span>`)}
  </div>
  <div class="hint">An image wins over text. Best: square PNG with a see-through background, <b>64×64 to 128×128 px, under 100&nbsp;KB</b> (300&nbsp;KB max).</div>`;
}
const PART_FIELDS = { bubble:bubbleFieldsHtml, name:nameFieldsHtml, message:messageFieldsHtml, icon:iconFieldsHtml };

function roleSectionHtml(){
  if(isViewerKey(activeRole) && !cfg.viewers[activeRole.slice(2)]) activeRole = 'everyone';
  const r = activeStyle();
  const isV = isViewerKey(activeRole);
  const linked = !isV && activeRole !== 'everyone' && !!r.sameAsEveryone;
  const viewers = Object.keys(cfg.viewers||{}).sort();
  const chip = (key, label, extra) => `<button type="button" class="btn-sm chRoleBtn ${key===activeRole?'btn-gold':'btn-ghost'}" data-role="${esc(key)}" aria-pressed="${key===activeRole}"${extra||''}>${label}</button>`;

  let body;
  if(linked){
    body = `<div class="rs-stage transparency-grid rs-locked"><div id="rsSampleWrap" class="rs-sample-wrap">${sampleHtml(r)}</div></div>
      <div class="hint">This role looks the same as Everyone and changes with it. Untick <b>Same as Everyone</b> to style it on its own.</div>`;
  } else if(rsListMode){
    body = `<div class="rs-stage transparency-grid rs-locked"><div id="rsSampleWrap" class="rs-sample-wrap">${sampleHtml(r)}</div></div>
      ${subHead('Bubble')}${bubbleFieldsHtml(r)}
      ${subHead('Name')}${nameFieldsHtml(r)}
      ${subHead('Message')}${messageFieldsHtml(r)}
      ${subHead('Icon')}${iconFieldsHtml(r)}`;
  } else {
    body = `<div class="hint" style="margin:0 0 8px">Click the part of the message you want to change.</div>
      <div class="rs-parts" role="group" aria-label="Part to change">
        ${Object.keys(RS_PART).map(p=>`<button type="button" class="rs-part${rsPart===p?' on':''}" data-rspart="${p}" aria-pressed="${rsPart===p}">${RS_PART[p]}</button>`).join('')}
      </div>
      <div class="rs-stage transparency-grid">
        <div id="rsSampleWrap" class="rs-sample-wrap">${sampleHtml(r)}</div>
        ${rsPart ? `<div class="rs-pop" id="rsPop">
          <div class="rs-pop-head"><b>${RS_PART[rsPart]}</b><button type="button" class="rs-x" id="rsPopClose" aria-label="Close">✕</button></div>
          ${PART_FIELDS[rsPart](r)}
        </div>` : ''}
      </div>`;
  }

  const copyTargets = ROLE_KEYS.filter(k => k !== activeRole);
  return `
  <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:8px">
    ${ROLE_KEYS.map(k=>chip(k, RS_CHIP[k])).join('')}
    ${viewers.map(v=>chip('v:'+v, '@'+esc(v))).join('')}
    <button type="button" class="btn-sm btn-ghost rs-add" id="rfAddViewer">+ One viewer</button>
  </div>
  ${isV ? `<div class="row" style="gap:8px;align-items:center;margin-bottom:10px">
    <span class="hint" style="margin:0;flex:1">Every message from <b>@${esc(activeRole.slice(2))}</b> uses this style, whatever their role.</span>
    <button type="button" class="btn-sm btn-ghost" id="rfDelViewer">Remove</button>
  </div>` : ''}
  ${!isV && activeRole !== 'everyone' ? `<div style="margin-bottom:8px">${checkInput('rsSameAs', linked, 'Same as Everyone')}</div>` : ''}
  ${body}
  <div class="row mt" style="gap:8px;flex-wrap:wrap;align-items:center">
    <button type="button" class="btn-sm btn-ghost" id="rsCopyBtn"${linked?' disabled':''}>Copy to other roles…</button>
    <button type="button" class="btn-sm btn-ghost" id="rsSendTest" title="Shows a message from this role in the live preview only, never in OBS">Send to preview</button>
    <span style="flex:1"></span>
    ${linked ? '' : `<span class="link" id="rsModeToggle" role="button" tabindex="0">${rsListMode ? 'Click-to-edit instead' : 'Show every setting as a list'}</span>`}
  </div>
  ${rsCopyOpen && !linked ? `<div class="rs-copy" id="rsCopyPanel">
    <div class="hint" style="margin:0 0 6px">Copy this style to:</div>
    <div class="row" style="flex-wrap:wrap;gap:4px 14px">
      ${copyTargets.map(k=>`<label class="checkrow" style="margin:2px 0"><input type="checkbox" data-copyto="${k}"> ${RS_CHIP[k]}</label>`).join('')}
    </div>
    <div class="row mt" style="gap:8px">
      <button type="button" class="btn-sm" id="rsCopyGo">Copy</button>
      <button type="button" class="btn-sm btn-ghost" id="rsCopyCancel">Cancel</button>
    </div>
  </div>` : ''}`;
}
function rebuildRoleSection(){
  const el = $('chRoleSection'); if(!el) return;
  el.innerHTML = roleSectionHtml();
  wireRoleSection();
}

// Puts one message from the role being edited into the live preview. It goes
// to the preview page only (postMessage to its frame), so OBS never shows it.
function sendTestToPreview(){
  pushNow();
  const f = chatStage && chatStage.el && chatStage.el.querySelector('iframe');
  if(!f || !f.contentWindow){ toast('The live preview is not showing yet. Scroll it into view and try again.', 'warn'); return; }
  const k = activeRole;
  const isV = isViewerKey(k);
  const ev = {
    display: rsSampleName(),
    username: isV ? k.slice(2) : 'sparktest' + k,
    message: RS_SAMPLE_TEXT,
    color: RS_AUTO_COLOR,
    is_follower: k === 'follower', is_sub: k === 'subscriber', is_vip: k === 'vip',
    is_mod: k === 'moderator', is_broadcaster: k === 'broadcaster',
    msg_id: 'test-' + Date.now(),
  };
  // Long enough for the overlay to receive the style that was just saved.
  setTimeout(()=>{ try{ f.contentWindow.postMessage({ type:'spark-chat-test', ev }, '*'); }catch(e){} }, 450);
}

function wireRoleSection(){
  const r = activeStyle();
  const isV = isViewerKey(activeRole);
  // A viewer's own style is not part of any preset, so editing it leaves the preset picker alone.
  const st = { style: !isV };
  document.querySelectorAll('.chRoleBtn').forEach(btn=>{
    btn.addEventListener('click', ()=>{ activeRole = btn.dataset.role; rsCopyOpen = false; rebuildRoleSection(); });
  });
  on('rfAddViewer', 'click', async ()=>{
    const raw = ((await uiPrompt('Twitch username to give their own style:'))||'').trim().replace(/^@/,'').toLowerCase();
    if(!raw) return;
    if(!/^[a-z0-9_]{2,25}$/.test(raw)){ uiAlert('That does not look like a Twitch username. Use letters, numbers and underscores only.'); return; }
    if(!cfg.viewers) cfg.viewers = {};
    if(!cfg.viewers[raw]) cfg.viewers[raw] = viewerStyleFrom(cfg);
    delete cfg.viewers[raw].sameAsEveryone;
    activeRole = 'v:' + raw;
    persist(); rebuildRoleSection();
  });
  on('rfDelViewer', 'click', ()=>{
    const login = activeRole.slice(2);
    const saved = cfg.viewers[login];
    delete cfg.viewers[login];
    activeRole = 'everyone';
    persist(); rebuildRoleSection();
    undoToast(`Removed the style for @${login}.`, { onUndo: ()=>{ cfg.viewers[login] = saved; activeRole = 'v:'+login; persist(); rebuildRoleSection(); } });
  });

  on('rsSameAs', 'change', e=>{
    if(e.target.checked) cfg.roles[activeRole] = { ...rsClone(cfg.roles.everyone), sameAsEveryone:true };
    else delete cfg.roles[activeRole].sameAsEveryone;
    rsCopyOpen = false;
    markCustom(); persist(); rebuildRoleSection();
  });

  // Picking a part: the buttons above the sample, or the sample itself.
  const pickPart = p => { rsPart = (rsPart === p) ? '' : p; rebuildRoleSection(); };
  document.querySelectorAll('[data-rspart]').forEach(b => b.addEventListener('click', ()=>pickPart(b.dataset.rspart)));
  const wrap = $('rsSampleWrap');
  if(wrap && !rsListMode && !(r.sameAsEveryone && !isV && activeRole !== 'everyone')){
    wrap.addEventListener('click', e=>{
      const hitEl = e.target.closest('[data-part]');
      if(hitEl) pickPart(hitEl.dataset.part);
    });
  }
  on('rsPopClose', 'click', ()=>{ rsPart = ''; rebuildRoleSection(); });

  // Every edit redraws the sample straight away. These run after the field's
  // own handler (bind), so the sample shows the value just saved.
  // The section element itself is kept across rebuilds, so these are added once.
  const host = $('chRoleSection');
  if(host && !host.dataset.rsWired){
    host.dataset.rsWired = '1';
    const redraw = e => { if(e.target.closest('#rsPop') || (rsListMode && e.target.id && e.target.id.startsWith('rf'))) refreshSample(); };
    host.addEventListener('input', redraw);
    host.addEventListener('change', redraw);
  }
  on('rfBgOpacity', 'input', e=>{ const o = $('rfBgOpacityVal'); if(o) o.textContent = Math.round(parseFloat(e.target.value)*100) + '%'; });

  on('rsModeToggle', 'click', ()=>{
    rsListMode = !rsListMode;
    try{ localStorage.setItem(RS_LIST_KEY, rsListMode ? '1' : '0'); }catch(e){}
    rebuildRoleSection();
  });
  on('rsModeToggle', 'keydown', e=>{ if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); e.target.click(); } });

  on('rsCopyBtn', 'click', ()=>{ rsCopyOpen = !rsCopyOpen; rebuildRoleSection(); });
  on('rsCopyCancel', 'click', ()=>{ rsCopyOpen = false; rebuildRoleSection(); });
  on('rsCopyGo', 'click', ()=>{
    const targets = Array.from(document.querySelectorAll('[data-copyto]:checked')).map(c => c.dataset.copyto);
    if(!targets.length){ toast('Tick at least one role to copy to.', 'warn'); return; }
    const before = {};
    targets.forEach(k=>{ before[k] = rsClone(cfg.roles[k]); });
    const src = rsClone(activeStyle());
    delete src.sameAsEveryone;
    targets.forEach(k=>{ cfg.roles[k] = rsClone(src); });
    rsCopyOpen = false;
    markCustom(); persist(); rebuildRoleSection();
    undoToast(`Copied to ${targets.map(k=>RS_CHIP[k]).join(', ')}.`, { onUndo: ()=>{ targets.forEach(k=>{ cfg.roles[k] = before[k]; }); markCustom(); persist(); rebuildRoleSection(); } });
  });
  on('rsSendTest', 'click', sendTestToPreview);

  const userColorInput = $('rfUserColor');
  if(userColorInput) userColorInput.disabled = r.usernameColor==='auto';
  on('rfUserAuto','change', e=>{
    r.usernameColor = e.target.checked ? 'auto' : ($('rfUserColor')?.value||'#ffc83d');
    if(userColorInput) userColorInput.disabled = e.target.checked;
    if(!isV) markCustom();
    persist();
  });
  on('rfUserColor','input', e=>{ if(!$('rfUserAuto').checked){ r.usernameColor=e.target.value; if(!isV) markCustom(); persist(); } });
  bind('rfTextColor', r, 'textColor', 'color', st);
  bind('rfBgColor', r, 'bgColor', 'color', st);
  bind('rfBgOpacity', r, 'bgOpacity', 'float', st);
  bind('rfBorderColor', r, 'borderColor', 'color', st);
  bind('rfBorderWidth', r, 'borderWidth', 'int', st);
  bind('rfShape', r, 'shape', 'select', { ...st, after: rebuildRoleSection });
  bind('rfTail', r, 'tail', 'select', st);
  on('rfRadius', 'input', e=>{
    const v = e.target.value.trim();
    const n = parseInt(v, 10);
    r.radius = v==='' || !Number.isFinite(n) ? -1 : Math.max(0, n);
    if(!isV) markCustom();
    persist();
  });
  bind('rfNameFont', r, 'nameFont', 'font', st);
  bind('rfNameSize', r, 'nameSize', 'int', st);
  bind('rfNameWeight', r, 'nameWeight', 'int', st);
  bind('rfNameItalic', r, 'nameItalic', 'check', st);
  bind('rfNameCase', r, 'nameTransform', 'select', st);
  bind('rfNameStrokeColor', r, 'nameStrokeColor', 'color', st);
  bind('rfNameStroke', r, 'nameStroke', 'int', st);
  bind('rfFont', r, 'font', 'font', st);
  bind('rfFontSize', r, 'fontSize', 'int', st);
  bind('rfFontWeight', r, 'fontWeight', 'int', st);
  bind('rfItalic', r, 'italic', 'check', st);
  bind('rfMsgCase', r, 'msgTransform', 'select', st);
  bind('rfMsgStrokeColor', r, 'msgStrokeColor', 'color', st);
  bind('rfMsgStroke', r, 'msgStroke', 'int', st);
  bind('rfGlow', r, 'glow', 'check', st);
  bind('rfGlowColor', r, 'glowColor', 'color', st);
  bind('rfGlowSize', r, 'glowSize', 'int', st);
  bind('rfBadge', r, 'badge', 'check', st);
  bind('rfBadgeIcon', r, 'badgeIcon', 'text', st);
  on('rfBadgeImgPick','click', async()=>{
    try{
      const f = await dialog.open({ multiple:false, filters:[{name:'Images',extensions:['png','jpg','jpeg','gif','webp']}] });
      if(!f) return;
      const bytes = await window.__TAURI__.fs.readFile(f);
      if(bytes.length > 300*1024){
        uiAlert('That image is '+Math.round(bytes.length/1024)+' KB, which is too big for a chat badge.\n\nRecommended: square PNG, 64×64 to 128×128 px, under 100 KB (max 300 KB).');
        return;
      }
      let bin = '';
      for(let i=0;i<bytes.length;i+=32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i+32768));
      const ext  = (f.split('.').pop()||'png').toLowerCase();
      const mime = ext==='jpg'||ext==='jpeg' ? 'image/jpeg' : ext==='gif' ? 'image/gif' : ext==='webp' ? 'image/webp' : 'image/png';
      r.badgeImage = 'data:'+mime+';base64,'+btoa(bin);
      r.badge = true;
      if(!isV) markCustom();
      persist(); rebuildRoleSection();
    }catch(e){ uiAlert('Could not load image: '+(e&&e.message)); }
  });
  on('rfBadgeImgClear','click', ()=>{ r.badgeImage=''; if(!isV) markCustom(); persist(); rebuildRoleSection(); });
}

// ── Follow / Sub alerts ─────────────────────────────────────────────────────
// Edited the same way as Role & Viewer Styles: pick Follow or Sub, then click
// the part of the sample alert to change (bubble, text or icon). Timing and
// sound have their own button. The sample redraws on every change.
const AF_KINDS = { follow:'Follow', sub:'Sub' };
const AF_PART = { bubble:'Bubble', text:'Text', icon:'Icon', timing:'Timing & sound' };
// The look settings "Copy the look to…" copies; wording, icon and sound stay.
const AF_LOOK_KEYS = ['bgColor','textColor','glow','glowColor','glowSize','font','fontSize','fontWeight','shape','duration','animIn','animInDir'];
let afKind = 'follow';
let afPart = '';

function alertSampleHtml(a){
  const shape = a.shape || 'pill';
  const size = Number(a.fontSize) || 16;
  rsLoadFont(a.font, a.fontWeight, false);
  const bg = rsSafeColor(a.bgColor, '#2a1750');
  const css = [
    `background:${shape==='none' ? 'transparent' : bg}`,
    `padding:${shape==='none' ? '2px 4px' : shape==='hex' ? '8px 26px' : '8px 16px'}`,
    `font-family:'${rsFont(a.font||'Segoe UI')}',sans-serif`,
    `font-size:${size}px`,
    `font-weight:${Number(a.fontWeight)||800}`,
    `color:${rsSafeColor(a.textColor,'#ffffff')}`,
  ];
  if(shape !== 'none' && a.glow) css.push(`box-shadow:0 0 ${Number(a.glowSize)||18}px ${rsSafeColor(a.glowColor, bg)}`);
  if(shape === 'none') css.push('text-shadow:0 1px 3px rgba(0,0,0,.85)');
  if(shape === 'pill') css.push(`border-radius:${Math.round(size*1.7)}px`);
  if(shape === 'speech') css.push(`--tailclr:${bg}`);
  const cls = ['rs-sample', 'shape-'+shape];
  if(shape === 'speech') cls.push('tail-bottom-left');
  if(afPart === 'bubble') cls.push('rs-on');
  const hit = (part, extra) => `rs-hit${afPart===part?' rs-on':''}${extra?' '+extra:''}`;
  const icon = a.icon
    ? `<span class="${hit('icon')}" data-part="icon" title="Change the icon">${esc(a.icon)}</span>`
    : `<span class="${hit('icon','rs-ghost')}" data-part="icon" title="Add an icon">+ icon</span>`;
  const text = (a.text || '{name}').replace('{name}', 'TestViewer');
  return `<div class="${cls.join(' ')}" data-part="bubble" title="Click the bubble, the text or the icon" style="${css.join(';')}">`
    + icon + `<span class="${hit('text')}" data-part="text" title="Change the text">${esc(text)}</span></div>`;
}
function refreshAlertSample(){
  const w = $('afSampleWrap'); if(!w) return;
  const html = alertSampleHtml(cfg.alerts[afKind]);
  if(w.dataset.html === html) return;
  w.dataset.html = html;
  w.innerHTML = html;
}

function alertShapeOptions(a){
  return SHAPES.filter(s => s !== 'none' || a.shape === 'none').map(s=>({v:s,l:SHAPE_LABELS[s]}));
}
function alertPartHtml(part, a){
  const p = 'af';
  if(part === 'bubble') return grid(2, `
      ${field('Background', colorInput(p+'Bg', a.bgColor))}
      ${field('Shape', selectInput(p+'Shape', alertShapeOptions(a), a.shape))}
    `) + `<div class="row mt" style="gap:14px;flex-wrap:wrap;align-items:end">
      ${checkInput(p+'Glow', a.glow, 'Glow')}
      ${field('Glow colour', colorInput(p+'GlowColor', a.glowColor))}
      ${field('Glow size', numInput(p+'GlowSize', a.glowSize, 0, 40, 1))}
    </div>`;
  if(part === 'text') return `<label>Wording</label>
      <input type="text" id="${p}Text" value="${esc(a.text||'')}">
      <div class="hint">Use {name} for the viewer's name.</div>
      ${grid(2, `
        ${field('Colour', colorInput(p+'Txt', a.textColor))}
        ${field('Font', fontInput(p+'Font', a.font, 'Segoe UI'))}
        ${field('Size (px)', numInput(p+'Fs', a.fontSize, 10, 32, 1))}
        ${field('Weight', selectInput(p+'Fw', FONT_WEIGHTS, a.fontWeight))}
      `)}${FONT_HINT}`;
  if(part === 'icon') return `${field('Icon (emoji or text, blank = none)', `<input type="text" id="${p}Icon" value="${esc(a.icon||'')}" style="width:90px">`)}`;
  return grid(2, `
      ${field('Entry animation', selectInput(p+'Anim', ANIMS.map(x=>({v:x,l:ANIM_LABELS[x]})), a.animIn))}
      ${DIRECTIONAL_ANIMS.includes(a.animIn) ? field('Entry direction', selectInput(p+'Dir', animDirOptions(a.animIn), a.animInDir)) : '<div></div>'}
      ${field('Seconds on screen', numInput(p+'Dur', a.duration, 1, 60, 1))}
    `) + `<div class="row mt" style="gap:8px;align-items:center"><button type="button" class="btn-sm" id="${p}PickSfx">Sound…</button><span id="${p}SfxName" class="hint" style="margin:0">${a.sound?esc(a.sound.split(/[\\/]/).pop()):'No sound'}</span>${a.sound?`<button type="button" class="btn-sm btn-ghost" id="${p}ClearSfx">Clear</button>`:''}</div>`;
}

function alertSectionHtml(){
  const a = cfg.alerts[afKind];
  const other = afKind === 'follow' ? 'sub' : 'follow';
  return `
  <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:8px">
    ${Object.keys(AF_KINDS).map(k=>`<button type="button" class="btn-sm afKindBtn ${k===afKind?'btn-gold':'btn-ghost'}" data-afkind="${k}" aria-pressed="${k===afKind}">${AF_KINDS[k]}</button>`).join('')}
  </div>
  ${checkInput('afEn', a.enabled!==false, `Show ${afKind==='follow'?'follows':'subs'} in the chat feed`)}
  <div class="hint" style="margin:8px 0">Click the part of the alert you want to change.</div>
  <div class="rs-parts" role="group" aria-label="Part to change">
    ${Object.keys(AF_PART).map(p=>`<button type="button" class="rs-part${afPart===p?' on':''}" data-afpart="${p}" aria-pressed="${afPart===p}">${AF_PART[p]}</button>`).join('')}
  </div>
  <div class="rs-stage transparency-grid">
    <div id="afSampleWrap" class="rs-sample-wrap">${alertSampleHtml(a)}</div>
    ${afPart ? `<div class="rs-pop" id="afPop">
      <div class="rs-pop-head"><b>${AF_PART[afPart]}</b><button type="button" class="rs-x" id="afPopClose" aria-label="Close">✕</button></div>
      ${alertPartHtml(afPart, a)}
    </div>` : ''}
  </div>
  <div class="row mt" style="gap:8px;flex-wrap:wrap">
    <button type="button" class="btn-sm btn-ghost" id="afCopyLook" title="Colours, shape, glow, font, animation and time on screen. Wording, icon and sound stay as they are.">Copy the look to the ${AF_KINDS[other]} alert</button>
    <button type="button" class="btn-sm btn-ghost" id="afSendTest" title="Shows this alert in the live preview only, never in OBS">Send to preview</button>
  </div>`;
}
function rebuildAlertSection(){
  const el = $('afSection'); if(!el) return;
  el.innerHTML = alertSectionHtml();
  wireAlertSection();
}

function wireAlertSection(){
  const a = cfg.alerts[afKind];
  const save = () => { markCustom(); persist(); };
  document.querySelectorAll('.afKindBtn').forEach(b => b.addEventListener('click', ()=>{ afKind = b.dataset.afkind; rebuildAlertSection(); }));
  on('afEn','change', e=>{ a.enabled = e.target.checked; save(); });

  const pickPart = p => { afPart = (afPart === p) ? '' : p; rebuildAlertSection(); };
  document.querySelectorAll('[data-afpart]').forEach(b => b.addEventListener('click', ()=>pickPart(b.dataset.afpart)));
  $('afSampleWrap')?.addEventListener('click', e=>{
    const hitEl = e.target.closest('[data-part]');
    if(hitEl) pickPart(hitEl.dataset.part);
  });
  on('afPopClose','click', ()=>{ afPart = ''; rebuildAlertSection(); });

  // The section element is kept across rebuilds, so this is added once.
  const host = $('afSection');
  if(host && !host.dataset.afWired){
    host.dataset.afWired = '1';
    const redraw = e => { if(e.target.closest('#afPop')) refreshAlertSample(); };
    host.addEventListener('input', redraw);
    host.addEventListener('change', redraw);
  }

  on('afText','input', e=>{ a.text = e.target.value; save(); });
  on('afIcon','input', e=>{ a.icon = e.target.value; save(); });
  on('afBg','input', e=>{ a.bgColor = e.target.value; save(); });
  on('afTxt','input', e=>{ a.textColor = e.target.value; save(); });
  on('afShape','change', e=>{ a.shape = e.target.value; save(); });
  on('afFont','change', e=>{ a.font = e.target.value.trim(); save(); });
  on('afFs','input', e=>{ a.fontSize = parseInt(e.target.value)||16; save(); });
  on('afFw','change', e=>{ a.fontWeight = parseInt(e.target.value)||800; save(); });
  on('afDur','input', e=>{ a.duration = parseInt(e.target.value)||6; save(); });
  on('afGlow','change', e=>{ a.glow = e.target.checked; save(); });
  on('afGlowColor','input', e=>{ a.glowColor = e.target.value; save(); });
  on('afGlowSize','input', e=>{ a.glowSize = parseInt(e.target.value)||0; save(); });
  on('afAnim','change', e=>{
    a.animIn = e.target.value;
    const opts = animDirOptions(a.animIn).map(o=>o.v);
    if(DIRECTIONAL_ANIMS.includes(a.animIn) && !opts.includes(a.animInDir)) a.animInDir = opts[0];
    save(); rebuildAlertSection();
  });
  on('afDir','change', e=>{ a.animInDir = e.target.value; save(); });
  on('afPickSfx','click', async()=>{
    const f = await dialog.open({multiple:false,filters:[{name:'Audio',extensions:['mp3','wav','ogg','m4a']}]});
    if(f){ a.sound = f; save(); rebuildAlertSection(); }
  });
  on('afClearSfx','click', ()=>{ a.sound = null; save(); rebuildAlertSection(); });

  on('afCopyLook','click', ()=>{
    const other = afKind === 'follow' ? 'sub' : 'follow';
    const before = rsClone(cfg.alerts[other]);
    AF_LOOK_KEYS.forEach(k=>{ if(a[k] !== undefined) cfg.alerts[other][k] = rsClone({ v:a[k] }).v; });
    save();
    undoToast(`Copied the look to the ${AF_KINDS[other]} alert.`, { onUndo: ()=>{ cfg.alerts[other] = before; save(); rebuildAlertSection(); } });
  });
  on('afSendTest','click', ()=>{
    pushNow();
    const f = chatStage && chatStage.el && chatStage.el.querySelector('iframe');
    if(!f || !f.contentWindow){ toast('The live preview is not showing yet. Scroll it into view and try again.', 'warn'); return; }
    if(a.enabled === false){ toast('This alert is switched off, so it will not show. Tick the box above to turn it on.', 'warn'); return; }
    const kind = afKind;
    setTimeout(()=>{ try{ f.contentWindow.postMessage({ type:'spark-chat-test-alert', kind, name:'TestViewer' }, '*'); }catch(e){} }, 450);
  });
}

// ── Live chat log (in-app, verification + quick-ignore) ────────────────────
const HELD_LABELS = { command:'hidden: command', bot:'hidden: bot', hidden:'hidden', new:'held: new chatter' };
function renderLiveLog(){
  const el = $('chLiveLog'); if(!el) return;
  const count = $('chLiveCount'); if(count) count.textContent = liveLog.length;
  if(!liveLog.length){ el.innerHTML='<div class="hint">Waiting for chat…</div>'; return; }
  el.innerHTML = liveLog.map((m,i)=>({m,i})).reverse().map(({m,i})=>`
    <div style="display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--row-line);font-size:.82rem">
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${m.ignored||m.held?'opacity:.5':''}"><b>${esc(m.display)}</b>: ${esc(m.message)}</span>
      ${m.held?`<span class="tag">${esc(HELD_LABELS[m.held]||m.held)}</span>`:''}
      ${m.held==='new'?`<button class="btn-sm btn-ghost" data-letthrough="${i}" style="padding:2px 6px;font-size:.7rem">Let through</button>`:''}
      ${m.ignored?'<span class="tag">ignored</span>':`<button class="btn-sm btn-ghost" data-ignoreuser="${esc(m.username)}" style="padding:2px 6px;font-size:.7rem">Ignore</button>`}
    </div>`).join('');
  el.querySelectorAll('[data-ignoreuser]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      addIgnore(btn.dataset.ignoreuser); // global list — fires spark-ignorelist, which re-renders the log
    });
  });
  el.querySelectorAll('[data-letthrough]').forEach(btn=>{
    btn.addEventListener('click', ()=>letThrough(liveLog[Number(btn.dataset.letthrough)]));
  });
}

// Trusts this person from now on and sends every message of theirs that was held.
function letThrough(entry){
  if(!entry || !entry.ev) return;
  const uid = entry.ev.user_id;
  if(uid && cfg.trustSeen) delete cfg.trustSeen[uid];
  saveOnly();
  liveLog.forEach(m=>{
    if(m.held==='new' && m.ev && m.ev.user_id===uid){
      m.held = '';
      invoke('chat_overlay_message', { event: m.ev });
    }
  });
  renderLiveLog();
}

// ── Assemble left column ────────────────────────────────────────────────────
function buildLeft(){
  const el = $('chatLeft'); if(!el) return;
  el.innerHTML = `
    <datalist id="chFontList">${fontChoices().map(o=>`<option value="${esc(o.v)}"></option>`).join('')}</datalist>
    ${boxCardHtml()}
    ${presetPickerHtml()}
    <div class="card">
      <h2>Look</h2>
      <div id="chLookSection">${lookSectionHtml()}</div>
    </div>
    <div class="card">
      <h2>Motion</h2>
      <div id="chMotionSection">${motionSectionHtml()}</div>
    </div>
    <div class="card">
      <h2>Emotes &amp; Badges</h2>
      <div id="chEmoteSection">${emoteSectionHtml()}</div>
    </div>
    <div class="card">
      <h2>Role &amp; Viewer Styles</h2>
      <div id="chRoleSection">${roleSectionHtml()}</div>
    </div>
    <div class="card">
      <h2>Filters</h2>
      <div id="chFilterSection">${filterSectionHtml()}</div>
    </div>
    <div class="card">
      <h2>Follow &amp; Sub Alerts</h2>
      <div id="afSection">${alertSectionHtml()}</div>
    </div>
    <div class="card" style="margin-bottom:60px">
      <h2>Live Chat <span class="tag" id="chLiveCount">0</span></h2>
      <div class="hint">Recent messages from Twitch chat. Click Ignore to add a username to the global ignore list (Settings tab).</div>
      <div id="chLiveLog" style="max-height:220px;overflow-y:auto;margin-top:8px"></div>
    </div>
  `;
  wireBoxCard();
  wirePresetPicker();
  wireLookSection();
  wireMotionSection();
  wireEmoteSection();
  wireRoleSection();
  wireFilterSection();
  wireAlertSection();
  renderLiveLog();
  renderAssetStatus();
  renderOverlayBar('chOverlayMode','chOverlayUrl','chCopyUrl','chat',store.overlayUrls);
  const u = $('chOverlayUrl'); if(u) u.value = boxUrl(editingBox);
}

// ── Twitch wiring ────────────────────────────────────────────────────────────
function playSfx(path){
  playAudioFile(path);
}

function refreshBotLogin(force){
  if(!force && Date.now() - botCheckedAt < 60000) return;
  botCheckedAt = Date.now();
  invoke('twitch_bot_status').then(b=>{
    const next = b && b.connected ? lower(b.login) : '';
    if(next !== botLogin){ botLogin = next; rebuildFilterSection(); }
  }).catch(()=>{});
}

// Why a message stays off the overlay, or '' to show it.
function holdReason(d, uname, isFollower){
  const f = cfg.filters || {};
  const msg = String(d.message||'');
  if(f.hideCommands && /^\s*!\S/.test(msg)) return 'command';
  if(f.hideBot){
    if(!botLogin) refreshBotLogin();
    if(botLogin && uname === botLogin) return 'bot';
  }
  if(f.hideNames){
    const names = String(f.hideNames).split(/[\s,]+/).map(x=>x.replace(/^@/,'').toLowerCase()).filter(Boolean);
    if(names.includes(uname)) return 'hidden';
  }
  const uid = d.user_id;
  if(!uid || String(uid).startsWith('test-')) return '';
  if(!cfg.trustSeen) cfg.trustSeen = {};
  // Twitch marks the first message a person ever sends in the channel.
  if(d.first_msg && !(uid in cfg.trustSeen)){ cfg.trustSeen[uid] = Date.now(); saveOnly(); }
  const hours = Number(f.trustHours)||0;
  if(hours <= 0) return '';
  if(d.is_broadcaster || d.is_mod || d.is_vip) return '';
  if(f.trustSubs && d.is_sub) return '';
  if(f.trustFollowers && isFollower) return '';
  const at = cfg.trustSeen[uid];
  return at && Date.now() - at < hours*3600*1000 ? 'new' : '';
}

function lookupPronoun(login){
  if(pronounCache.size > 5000) pronounCache.clear();
  pronounCache.set(login, null);
  invoke('chat_pronoun', { login }).then(text=>{
    pronounCache.set(login, text || '');
    if(pronounError){ pronounError = ''; const el = $('chPronErr'); if(el) el.textContent = ''; }
    if(text) invoke('chat_overlay_message', { event:{ type:'chat-pronoun', login, text } });
  }).catch(err=>{
    pronounCache.set(login, '');
    pronounError = String((err && err.message) || err);
    const el = $('chPronErr'); if(el) el.textContent = 'Pronoun lookup failed: ' + pronounError;
  });
}

// Ids asked for within a moment of each other go to Twitch together. A failed
// lookup is tried again on that person's next message.
function lookupAvatar(id){
  if(avatarCache.size > 5000) avatarCache.clear();
  avatarCache.set(id, '');
  avatarQueue.push(id);
  if(!avatarTimer) avatarTimer = setTimeout(sendAvatarQueue, 200);
}
async function sendAvatarQueue(){
  const ids = avatarQueue; avatarQueue = []; avatarTimer = null;
  let problem = '';
  try{
    const got = await invoke('twitch_avatars', { userIds: ids }) || {};
    ids.forEach(id=>{ if(got[id]) avatarCache.set(id, got[id]); });
    if(Object.keys(got).length) invoke('chat_overlay_message', { event:{ type:'chat-avatars', avatars:got } });
  }catch(err){
    ids.forEach(id=>avatarCache.delete(id));
    problem = 'Profile pictures did not load: ' + String((err && err.message) || err);
  }
  if(problem === avatarError) return;
  avatarError = problem;
  const el = $('chAvErr'); if(el) el.textContent = problem;
}

async function chatHandler(e){
  const d = e.detail;
  const uname = lower(d.username);
  const ignored = isIgnored(uname);
  const entry = { username:d.username, display:d.display||d.username, message:d.message, ignored, held:'' };
  liveLog.push(entry);
  if(liveLog.length>30) liveLog = liveLog.slice(-30); // keep the log light — last 30 only
  if(ignored){ renderLiveLog(); return; }
  // Forward IMMEDIATELY — never await an API call here, or messages can reach
  // the overlay out of order. Follower status comes from the persistent cache;
  // on a miss we forward with the default style and warm the cache in the
  // background, so only a viewer's very first message ever is unstyled.
  const elevated = d.is_broadcaster || d.is_mod || d.is_vip || d.is_sub;
  let isFollower = false;
  if(!elevated){
    const c = cachedFollower(d.user_id);
    if(c !== undefined) isFollower = c;
    else checkFollower(d.user_id); // fire-and-forget — styles their next message
  }
  const ev = {
    type:'message', username:d.username, display:d.display, message:d.message,
    is_mod:d.is_mod, is_sub:d.is_sub, is_vip:d.is_vip, is_broadcaster:d.is_broadcaster,
    is_follower:isFollower, color:d.color, emotes:d.emotes||'',
    msg_id:d.msg_id||'', user_id:d.user_id||'', action:!!d.action,
    badges:d.badges||'', first_msg:!!d.first_msg, gigantified:!!d.gigantified, gifs:d.gifs||'',
    reply_name:d.reply_name||'', reply_login:d.reply_login||'', reply_body:d.reply_body||'',
  };
  entry.ev = ev;
  entry.held = holdReason(d, uname, isFollower);
  // Pronouns already known go with the message; unknown ones are looked up
  // and filled in on screen when the answer comes back.
  const wantAvatars = allLooks().some(l=>l.layout && l.layout.avatar && l.layout.avatar.show) || diyWants('avatars');
  if(wantAvatars && /^\d+$/.test(d.user_id||'') && (!entry.held || entry.held==='new')){
    const pic = avatarCache.get(d.user_id);
    if(pic) ev.avatar = pic;
    else if(pic === undefined) lookupAvatar(d.user_id);
  }
  const wantPronouns = allLooks().some(l=>l.layout && l.layout.pronouns && l.layout.pronouns.show) || diyWants('pronouns');
  if(wantPronouns && uname && (!entry.held || entry.held==='new')){
    const p = pronounCache.get(uname);
    if(p) ev.pronoun = p;
    else if(p === undefined) lookupPronoun(uname);
  }
  renderLiveLog();
  if(entry.held) return;
  invoke('chat_overlay_message', { event: ev });
}

function alertLook(kind){
  return allLooks().find(l=>l.alerts && l.alerts[kind] && l.alerts[kind].enabled!==false) || null;
}

function goalHandler(e){
  const d = e.detail;
  if(d.kind==='follow'){
    // New follower — flip the cache immediately so their chat
    // styling updates without waiting for a fresh API check
    if(d.user_id && !String(d.user_id).startsWith('test-')) setCachedFollower(d.user_id, true);
    // Each chat box decides for itself whether it shows the alert. The sound
    // plays once, from the first box that has the alert switched on.
    const look = alertLook('follow');
    if(!look) return;
    invoke('chat_overlay_alert', { event:{ type:'alert', kind:'follow', name:d.user_name } });
    playSfx(look.alerts.follow.sound);
  } else if(d.kind==='sub'){
    const look = alertLook('sub');
    if(!look) return;
    invoke('chat_overlay_alert', { event:{ type:'alert', kind:'sub', name:d.user_name } });
    playSfx(look.alerts.sub.sound);
  } else if(d.kind==='bits'){
    // Cheers → D.I.Y alert widgets (the Chat overlay ignores unknown kinds).
    invoke('chat_overlay_alert', { event:{ type:'alert', kind:'cheer', name:d.user_name, amount:d.amount } });
  } else if(d.kind==='raid'){
    invoke('chat_overlay_alert', { event:{ type:'alert', kind:'raid', name:d.user_name, amount:d.amount } });
  }
}

// True when any D.I.Y chat widget has this Chat extra switched on.
function diyWants(key){
  const list = (store.diy && Array.isArray(store.diy.widgets)) ? store.diy.widgets : [];
  return list.some(w=>w && w.type==='chat' && w.extras && w.extras[key]);
}

function renderAssetStatus(){
  const el = $('chAssetStatus'); if(!el) return;
  if(!assetStatus){ el.textContent = 'Loads once Twitch is connected.'; return; }
  if(assetStatus.loading){ el.textContent = 'Loading…'; return; }
  if(assetStatus.msg){ el.textContent = assetStatus.msg; return; }
  const errs = assetStatus.errors || [];
  el.innerHTML = `Loaded ${assetStatus.count} 7TV/BTTV/FFZ emotes and badges for ${assetStatus.badges} badge types.`
    + (errs.length ? `<br><span style="color:var(--danger,#ff6b6b)">Could not load: ${errs.map(esc).join('; ')}</span>` : '');
}

// Twitch, 7TV, BTTV and FFZ emotes plus Twitch's badge images, all handed to
// the overlay in one go. Each outside service loads on its own, so one being
// down only shows up as a line in the status, not a broken overlay.
async function fetchEmotes(){
  if(!store.twitch.userId){ assetStatus = { msg:'Connect Twitch first.' }; renderAssetStatus(); return; }
  assetStatus = { loading:true }; renderAssetStatus();
  const [ch, gl] = await Promise.all([
    invoke('twitch_get_channel_emotes', { broadcasterId: store.twitch.userId }).catch(()=>({emotes:[]})),
    invoke('twitch_get_global_emotes').catch(()=>({emotes:[]})),
  ]);
  const twitch = [...(gl.emotes||[]), ...(ch.emotes||[])].filter(e=>e.name && e.url);
  // All of them: each chat box and widget leaves out the ones it has switched
  // off, and the chats inside SPARK show every kind.
  const sources = { seventv:true, bttv:true, ffz:true, badges:true };
  let extra = { emotes:{}, badges:{}, errors:[] };
  try{
    extra = await invoke('twitch_chat_assets', { broadcasterId: store.twitch.userId, sources });
  }catch(err){ extra.errors = [String((err && err.message) || err)]; }
  const assets = { twitch, emotes: extra.emotes||{}, badges: extra.badges||{} };
  setChatAssets(assets);
  invoke('chat_overlay_assets', { assets }).catch(()=>{});
  assetStatus = {
    count: Object.keys(extra.emotes||{}).length,
    badges: Object.keys(extra.badges||{}).length,
    errors: extra.errors||[],
  };
  renderAssetStatus();
}

// ── Init ─────────────────────────────────────────────────────────────────────
export async function initChat(){
  const saved = store.chat || {};
  cfg = deepMerge(defaultCfg(), saved);
  // The real ignore list lives in Settings (store.settings.ignoreList). This
  // field is held empty so saves do not reintroduce a per-tab list.
  cfg.ignoreList = [];

  // Re-flag the live log when the global list changes (quick-ignore, Settings edit)
  window.addEventListener('spark-ignorelist', ()=>{
    liveLog.forEach(m=>{ m.ignored = isIgnored(m.username); });
    renderLiveLog();
  });
  if(!cfg.customPresets || typeof cfg.customPresets !== 'object') cfg.customPresets = saved.customPresets || {};
  // Viewer styles saved by an older version get any settings added since.
  normalise(cfg);
  if(!Array.isArray(cfg.boxes)) cfg.boxes = [];
  // First-message times older than the longest wait are no longer needed.
  const ts = {}, cutoff = Date.now() - 8*24*3600*1000;
  Object.entries(cfg.trustSeen||{}).forEach(([k,v])=>{ if(Number(v) > cutoff) ts[k] = Number(v); });
  cfg.trustSeen = ts;

  buildLeft();

  autoFold($('chatLeft'), { id:'chat', keep:['Chat boxes','Style'] });

  // Demo (looping showcase of every role + alerts) vs Live (real chat, exactly
  // what the OBS browser source shows). Demo is the default.
  let demo = true;
  chatStage = createStage($('chStage'), {
    title: 'Live preview',
    sizeKey: 'chat',
    toolsHtml: `<div class="stg-seg" role="group" aria-label="What to show">
      <button type="button" id="chPrevDemo" class="on">Demo</button>
      <button type="button" id="chPrevLive">Live chat</button></div>`,
    sources: ()=>{
      const l = cfg.layout || {};
      const up = l.direction !== 'down';
      const side = l.align === 'right' ? 'r' : l.align === 'center' ? 'c' : 'l';
      const u = boxUrl(editingBox);
      return [{ url: u ? u + (demo ? (u.includes('?') ? '&' : '?') + 'demo=1' : '') : '',
        w: (Number(l.width) || 460) + 2 * (Number(l.padding) || 0), h: 640, anchor: (up ? 'b' : 't') + side }];
    },
  });
  function setPreviewMode(on){
    demo = on;
    $('chPrevDemo')?.classList.toggle('on', demo);
    $('chPrevLive')?.classList.toggle('on', !demo);
    chatStage.refresh();
  }
  $('chPrevDemo')?.addEventListener('click', ()=>setPreviewMode(true));
  $('chPrevLive')?.addEventListener('click', ()=>setPreviewMode(false));

  pushNow(); // seed the overlay snapshot so a freshly opened browser source shows current styling immediately

  if(store.twitch.connected){ fetchEmotes(); refreshBotLogin(true); }
  window.addEventListener('spark-twitch-status', e=>{ if(e.detail?.connected){ fetchEmotes(); refreshBotLogin(true); } });
  window.addEventListener('spark-chat', chatHandler);
  window.addEventListener('spark-chat-shared', chatHandler);
  window.addEventListener('spark-goal', goalHandler);
}
