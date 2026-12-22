// ── Goal designer ─────────────────────────────────────────────────────────────
// The window behind Edit on a goal: what it counts, its milestones, how it
// looks, and (when switched on) the streamer's own CSS. Everything is done on
// a copy with a live preview beside it, and lands on the goal only on Save.

import { $, esc } from './utils.js';
import { fontOptionsHtml } from './fonts.js';
import { foldHtml, wireFolds, pickTilesHtml } from './kit.js';
import { uiConfirm, uiPrompt, undoToast, toast } from './ui.js';
import { playSound } from './audio.js';
import {
  renderGoal, goalHit, rainOn, goalSize, goalState, lookOf, applyLook, styleMatches, designCss,
  STYLES, SAMPLE_CSS, CSS_PARTS, DEFAULT_RAIN,
} from './bar-renderer.js';

const dialog = window.__TAURI__.dialog;
const clone = v => JSON.parse(JSON.stringify(v));

export const SOURCES = [
  ['follower', 'Followers (total)'], ['sub', 'Subs'], ['bits', 'Bits'], ['custom', 'Custom (!command)'],
];
export const cmdOf = name => '!' + String(name || '').toLowerCase().replace(/\s/g, '');

// ── Settings shown under "Customise every setting" ────────────────────────────
// [key, type, label, options]. Types: num (min, max), color, check, select,
// text, font. `if` hides a row until it applies. v / h rows show only for that
// direction. Folds marked look are the ones custom CSS takes over.
const POS_H = [['tl', 'Above, left'], ['tc', 'Above, middle'], ['tr', 'Above, right'], ['il', 'Inside the bar, left'], ['ic', 'Inside the bar, middle'], ['ir', 'Inside the bar, right'], ['bl', 'Below, left'], ['bc', 'Below, middle'], ['br', 'Below, right']];
const POS_V = [['top', 'Above'], ['bottom', 'Below'], ['left', 'Left of the bar'], ['right', 'Right of the bar'], ['in', 'Inside the bar']];
const WEIGHTS = [['400', 'Normal'], ['600', 'Semi-bold'], ['700', 'Bold'], ['800', 'Extra bold']];
const textRows = (k, on) => [
  [k + 'Size', 'num', 'Size (px)', { min:6, max:90, if:on }],
  [k + 'Color', 'color', 'Colour', { if:on }],
  [k + 'Op', 'num', 'Strength (%)', { min:5, max:100, if:on }],
  [k + 'Weight', 'select', 'Thickness', { list:WEIGHTS, if:on }],
];

const GROUPS = [
  { id:'words', title:'Words and numbers', hint:'what it says and where', rows:[
    ['font', 'font', 'Font'],
    ['numbers', 'select', 'Big numbers', { list:[['short', '1.2K'], ['comma', '1,234'], ['plain', '1234']] }],
    { head:'Name' },
    ['nameShow', 'check', 'Show the name'],
    ['namePos', 'select', 'Where', { list:POS_H, h:1, if:'nameShow' }], ['namePosV', 'select', 'Where', { list:POS_V, v:1, if:'nameShow' }],
    { head:'Numbers' },
    ['valueShow', 'check', 'Show the numbers'],
    ['valuePos', 'select', 'Where', { list:POS_H, h:1, if:'valueShow' }], ['valuePosV', 'select', 'Where', { list:POS_V, v:1, if:'valueShow' }],
    ['valueText', 'text', 'Wording', { wide:1, if:'valueShow', chips:[['{current}', 'current'], ['{target}', 'target'], ['{percent}', 'percent'], ['{left}', 'left to go'], ['{step}', 'milestone number'], ['{steps}', 'how many milestones']] }],
    { head:'Milestone label' },
    ['msShow', 'check', "Show the current milestone's label"],
    ['msPos', 'select', 'Where', { list:POS_H, h:1, if:'msShow' }], ['msPosV', 'select', 'Where', { list:POS_V, v:1, if:'msShow' }],
  ] },
  { id:'text', title:'Text look', hint:'sizes, colours, outline', look:1, rows:[
    ['textFx', 'select', 'Behind the text', { list:[['none', 'Nothing'], ['shadow', 'Shadow'], ['outline', 'Outline']] }],
    ['textFxColor', 'color', 'Its colour', { if:L => L.textFx !== 'none' }],
    { head:'Name', if:'nameShow' }, ...textRows('name', 'nameShow'), ['nameUpper', 'check', 'ALL CAPITALS', { if:'nameShow' }],
    { head:'Numbers', if:'valueShow' }, ...textRows('value', 'valueShow'),
    { head:'Milestone label', if:'msShow' }, ...textRows('ms', 'msShow'),
  ] },
  { id:'box', title:'Box', hint:'background, border, shadow', look:1, rows:[
    ['boxOn', 'check', 'Show a box behind the goal'],
    ['boxBg', 'color', 'Background', { if:'boxOn' }], ['boxBgOp', 'num', 'Background strength (%)', { min:0, max:100, if:'boxOn' }],
    ['boxBorder', 'color', 'Border', { if:'boxOn' }], ['boxBorderW', 'num', 'Border thickness (px)', { min:0, max:20, if:'boxOn' }],
    ['boxRadius', 'num', 'Round corners (px)', { min:0, max:200, if:'boxOn' }],
    ['boxShadow', 'num', 'Shadow (px)', { min:0, max:60, if:'boxOn' }],
    ['boxGlow', 'num', 'Glow (px)', { min:0, max:60, if:'boxOn' }], ['boxGlowColor', 'color', 'Glow colour', { if:L => L.boxOn && L.boxGlow > 0 }],
    { head:'Space inside (px)' },
    ['padT', 'num', 'Top', { min:0, max:200 }], ['padB', 'num', 'Bottom', { min:0, max:200 }],
    ['padX', 'num', 'Sides', { min:0, max:200 }], ['gap', 'num', 'Between text and bar', { min:0, max:100 }],
  ] },
  { id:'bar', title:'Bar', hint:'fill, thickness, blocks, shine', look:1, rows:[
    ['fillType', 'select', 'Fill', { list:[['solid', 'One colour'], ['gradient', 'Two colours, blended'], ['stripes', 'Stripes']] }],
    ['fill1', 'color', 'Fill colour'], ['fill2', 'color', 'Second colour', { if:L => L.fillType !== 'solid' }],
    ['fillMove', 'check', 'Stripes move', { if:L => L.fillType === 'stripes' }],
    ['fillShine', 'check', 'A shine sweeps across'],
    ['fillGlow', 'num', 'Glow (px)', { min:0, max:60 }],
    ['fillDir', 'select', 'Fills', { list:[['normal', 'From the start'], ['reverse', 'From the other end'], ['center', 'From the middle out']] }],
    { head:'Empty bar' },
    ['barSize', 'num', 'Bar thickness (px)', { min:0, max:400, hint:'0 = automatic' }],
    ['barRadius', 'num', 'Round corners (px)', { min:0, max:200 }],
    ['trackBg', 'color', 'Colour'], ['trackBgOp', 'num', 'Strength (%)', { min:0, max:100 }],
    ['trackBorderW', 'num', 'Outline (px)', { min:0, max:20 }], ['trackBorder', 'color', 'Outline colour', { if:L => L.trackBorderW > 0 }],
    ['trackPad', 'num', 'Space around the fill (px)', { min:0, max:40 }],
    { head:'Blocks' },
    ['segments', 'num', 'Split into blocks', { min:0, max:60, hint:'0 = one piece' }], ['segGap', 'num', 'Space between (px)', { min:1, max:40, if:L => L.segments >= 2 }],
  ] },
  { id:'extras', title:'Icon and markers', hint:'emoji or picture, milestone lines', rows:[
    ['iconKind', 'select', 'Icon', { list:[['none', 'No icon'], ['emoji', 'Emoji'], ['file', 'Picture from this PC'], ['url', 'Picture from a web address']] }],
    ['iconPos', 'select', 'Where', { list:[['start', 'Before the bar'], ['end', 'After the bar']], if:L => L.iconKind !== 'none' }],
    ['iconText', 'text', 'Emoji', { if:L => L.iconKind === 'emoji' }],
    ['iconUrl', 'text', 'Address, starting with https://', { wide:1, if:L => L.iconKind === 'url' }],
    ['iconFile', 'file', 'Picture', { wide:1, if:L => L.iconKind === 'file' }],
    ['iconSize', 'num', 'Size (px)', { min:8, max:400, look:1, if:L => L.iconKind !== 'none' }],
    { head:'Milestones on the bar' },
    ['measure', 'select', 'The bar runs', { wide:1, list:[['target', 'from zero to the next target'], ['step', 'from the last target to the next one'], ['all', 'from zero to the final target']] }],
    ['ticks', 'check', 'Mark the targets on the bar'],
    ['tickColor', 'color', 'Marker colour', { look:1, if:'ticks' }],
  ] },
  { id:'moves', title:'Movement', hint:'how it fills, what a target does', look:1, rows:[
    ['fillMs', 'num', 'Fill speed (ms)', { min:0, max:5000, hint:'0 = jumps' }],
    ['hitFx', 'select', 'When a target is reached', { list:[['none', 'Nothing'], ['pulse', 'Pulse'], ['flash', 'Flash'], ['shake', 'Shake'], ['bounce', 'Bounce']] }],
  ] },
];

// ── Emoji ─────────────────────────────────────────────────────────────────────
// Offered in the picker. Any other can be typed or pasted in.
const PALETTE = '🎉 🎊 ✨ 🥳 ⭐ 🌟 💫 🎈 🎆 🎇 🎁 🏆 🥇 👑 💎 💰 🔥 ⚡ 💥 🚀 🌈 ☀️ 🌙 ❄️ 🍀 🌸 🌻 🍁 🎃 👻 🎄 ❤️ 🧡 💛 💚 💙 💜 🖤 💖 💯 👏 🙌 🤘 💪 😂 🤣 😍 😎 🤩 😱 🤯 😭 🥰 😈 💀 👀 🐱 🐶 🦊 🐸 🐝 🦄 🐉 🍕 🍔 🍩 🍪 ☕ 🍺 🎮 🎯 🎲 🎵 📈'.split(' ');

// The emoji in a piece of text, one by one. Letters and numbers are left out.
function emojiIn(text){
  const parts = typeof Intl !== 'undefined' && Intl.Segmenter
    ? [...new Intl.Segmenter(undefined, { granularity:'grapheme' }).segment(String(text || ''))].map(x => x.segment)
    : Array.from(String(text || ''));
  return parts.filter(p => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3|\p{So}/u.test(p));
}

const shown = (cond, L) => cond === undefined || (typeof cond === 'function' ? !!cond(L) : !!L[cond]);

function rowHtml(r, L, vertical, own){
  if(r.head !== undefined) return shown(r.if, L) ? `<div class="gd-head">${esc(r.head)}</div>` : '';
  const [k, type, label, o = {}] = r;
  if((o.h && vertical) || (o.v && !vertical) || (o.look && own) || !shown(o.if, L)) return '';
  const id = 'gd_' + k, val = L[k];
  if(type === 'check') return `<label class="checkrow gd-wide" style="margin:0"><input type="checkbox" data-k="${k}" ${val ? 'checked' : ''}> ${esc(label)}</label>`;
  let input = '';
  if(type === 'num') input = `<input type="number" id="${id}" data-k="${k}" value="${esc(String(val))}" min="${o.min}" max="${o.max}">`;
  else if(type === 'color') input = `<input type="color" id="${id}" data-k="${k}" value="${esc(val)}">`;
  else if(type === 'select') input = `<select id="${id}" data-k="${k}">${o.list.map(([v, l]) => `<option value="${v}" ${String(val) === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else if(type === 'font') input = `<select id="${id}" data-k="${k}">${fontOptionsHtml(val)}</select>`;
  else if(type === 'file') input = `<div class="row"><button type="button" class="btn-sm" id="gdIconPick">Choose picture…</button><span class="hint" style="margin:0">${val ? esc(val.split(/[\\/]/).pop()) : 'None chosen'}</span></div>`;
  else input = `<input type="text" id="${id}" data-k="${k}" value="${esc(val)}">`;
  const chips = o.chips ? `<div class="gd-chips">${o.chips.map(([v, l]) => `<button type="button" data-chip="${esc(v)}" data-for="${k}" title="Adds ${esc(v)}">${esc(l)}</button>`).join('')}</div>` : '';
  return `<div class="${o.wide ? 'gd-wide' : ''}"><label for="${id}">${esc(label)}${o.hint ? ` <span class="gd-note">${esc(o.hint)}</span>` : ''}</label>${input}${chips}</div>`;
}

// ── The window ────────────────────────────────────────────────────────────────

let closeOpen = null;

// bar     the goal to edit
// others  every other goal, for "Use this look on"
// server  address of the overlay server
// loadEmotes(fresh)  the channel's emotes, or an error saying why not
// onSave(draft, copyTo)  copyTo is the ids picked to share the look
export function openGoalDesigner(bar, { others = [], server = '', loadEmotes, onSave }){
  if(closeOpen) closeOpen(true);
  const d = clone(bar);
  d.look = lookOf(d);
  if(!Array.isArray(d.milestones) || !d.milestones.length) d.milestones = [{ target:100, label:'' }];
  d.rainEmoji = d.rainEmoji || [...DEFAULT_RAIN]; d.rainPics = d.rainPics || []; d.emotesOff = d.emotesOff || [];
  const before = JSON.stringify(d);
  let iconSrc = '';          // the picked picture, before Save has stored it
  let more = false;          // "Customise every setting" open
  let pct = 0;               // how full the preview is
  let moved = false;         // false while the preview shows the real count
  const picSrc = {};         // rain pictures picked but not saved yet, by id
  let em = { list:null, error:'', loading:false };   // the channel's emotes
  let palette = false;       // the emoji picker is open
  try{ more = localStorage.getItem('spark_goal_more') === '1'; }catch(e){}

  const modal = document.createElement('div');
  modal.id = 'gdModal';
  modal.innerHTML = `
    <div class="gd-win" role="dialog" aria-modal="true" aria-label="Goal designer">
      <div class="gd-top"><span>Goal designer</span><button type="button" class="gd-x" id="gdX" title="Close">&#x2715;</button></div>
      <div class="gd-body">
        <div class="gd-left" id="gdLeft"></div>
        <div class="gd-right">
          <div class="stg-bar">
            <span class="stg-title">Preview <span class="stg-size" id="gdSize"></span></span>
            <div class="stg-seg" role="group" aria-label="Preview background">
              <button type="button" data-gdbg="grid">Checker</button><button type="button" data-gdbg="dark">Dark</button><button type="button" data-gdbg="light">Light</button>
            </div>
          </div>
          <div class="gd-stage" id="gdStage"><div class="gd-fit" id="gdFit"><div id="gdPrev"></div></div><div class="gd-rain" id="gdRain"></div></div>
          <div class="gd-try">
            <label for="gdPct" style="margin:0">Try it at <b id="gdPctText"></b></label>
            <input type="range" id="gdPct" min="0" max="100" value="0">
            <button type="button" class="btn-sm" id="gdHit">Reach the target</button>
          </div>
          <div class="hint" style="margin:0">Only the preview moves. Your real count stays at <b id="gdReal"></b>.</div>
        </div>
      </div>
      <div class="gd-foot">
        <div id="gdShare" class="gd-share"></div>
        <button type="button" class="btn-sm btn-ghost" id="gdCancel">Cancel</button>
        <button type="button" class="btn-gold" id="gdSave">Save</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  const left = $('gdLeft');

  // ── Preview ──
  function preview(){
    const own = Object.assign({}, d, { id:'gd-' + d.id, currentMilestone:clampMs() });
    const s = goalState(own, d.look);
    if(moved) own.current = s.from + (s.to - s.from) * pct / 100;
    else { pct = Math.floor(s.part * 100); $('gdPct').value = pct; }
    renderGoal($('gdPrev'), own, { server, iconSrc:iconSrc || (d.look.iconKind === 'file' && d.look.iconFile ? `${server}/goals/icon?id=${encodeURIComponent(d.id)}&v=${d.look.iconVer}` : ''), still:true });
    const size = goalSize(d), st = $('gdStage');
    const k = Math.min(1, (st.clientWidth - 60) / size.w, (st.clientHeight - 60) / size.h) || 1;
    $('gdFit').style.cssText = `width:${size.w * k}px;height:${size.h * k}px`;
    $('gdPrev').style.transform = `scale(${k})`;
    $('gdPrev').style.transformOrigin = '0 0';
    $('gdSize').textContent = `· ${size.w} × ${size.h} px${k < 0.995 ? ', shown at ' + Math.round(k * 100) + '%' : ''}`;
    $('gdPctText').textContent = pct + '%';
  }
  function rain(){
    if(d.look.rain) rainOn($('gdRain'), rainList(), d.look);
  }
  function rainList(){
    const off = new Set(d.emotesOff);
    return [...d.rainEmoji, ...d.rainPics.map(picUrl),
      ...(d.useChannelEmotes && em.list ? em.list.filter(e => !off.has(e.id)).map(e => e.big || e.url) : [])];
  }
  const picUrl = p => picSrc[p.id] || p.url || `${server}/goals/rain?id=${encodeURIComponent(d.id)}&p=${encodeURIComponent(p.id)}`;
  const clampMs = () => Math.max(0, Math.min(d.currentMilestone || 0, d.milestones.length - 1));

  // ── Left side ──
  function goalCard(){
    return `<div class="card">
      <h2>Goal</h2>
      <div class="gd-grid">
        <div><label for="gdName">Name</label><input type="text" id="gdName" value="${esc(d.name || '')}"></div>
        <div><label for="gdSrc">Counts</label><select id="gdSrc">${SOURCES.map(([v, l]) => `<option value="${v}" ${d.source === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${d.source === 'sub' ? `<div class="gd-wide"><label class="checkrow" style="margin:0"><input type="checkbox" id="gdResubs" ${d.countResubs !== false ? 'checked' : ''}> Count resubs</label>
          <div class="hint" style="margin:3px 0 0">Resubs count when the viewer shares the message in chat. Untick to count only new and gifted subs.</div></div>` : ''}
        ${d.source === 'custom' ? `<div class="gd-wide hint" style="margin:0">Mods and you add to it in chat: <code>${esc(cmdOf(d.name))} 5</code></div>` : ''}
        <div><label for="gdOrient">Direction</label><select id="gdOrient"><option value="h" ${d.orientation !== 'v' ? 'selected' : ''}>Across</option><option value="v" ${d.orientation === 'v' ? 'selected' : ''}>Up and down</option></select></div>
        <div class="gd-two"><div><label for="gdW">Length (px)</label><input type="number" id="gdW" value="${d.width || 400}" min="40" max="1920"></div>
        <div><label for="gdH">Thickness (px)</label><input type="number" id="gdH" value="${d.height || 80}" min="8" max="1080"></div></div>
      </div>
    </div>`;
  }
  function msCard(){
    return `<div class="card"><h2>Milestones</h2>
      ${d.milestones.map((m, i) => `<div class="row" style="margin-bottom:6px">
        <input type="number" data-mt="${i}" value="${esc(String(m.target))}" style="width:100px" aria-label="Target" placeholder="Target">
        <input type="text" data-ml="${i}" value="${esc(m.label || '')}" style="flex:1" aria-label="Label" placeholder="Label (optional)">
        <button type="button" class="btn-sm btn-ghost" data-mx="${i}" title="Remove this milestone" ${d.milestones.length < 2 ? 'disabled' : ''}>&#x2715;</button></div>`).join('')}
      <button type="button" class="btn-sm" id="gdMsAdd">+ Add milestone</button></div>`;
  }
  function lookCard(){
    const own = !!d.useCss;
    return `<div class="card"><h2>Look</h2>
      ${own ? '' : `<div class="hint" style="margin:0 0 10px">Pick a style, then change anything you like.</div><div id="gdStyles">${pickTilesHtml(STYLES.map(s => ({ id:s.id, name:s.name, on:styleMatches(d.look, s), sampleHtml:`<span class="gd-sample" data-sample="${s.id}"><span></span></span>` })))}</div>`}
      <label class="checkrow" style="margin-top:${own ? 0 : 12}px"><input type="checkbox" id="gdOwn" ${own ? 'checked' : ''}> Use custom CSS</label>
      ${own ? cssHtml() : ''}
    </div>`;
  }
  function cssHtml(){
    return `<div class="hint" style="margin:6px 0 8px">Your CSS decides the look now. Untick to go back to your design; your CSS is kept.</div>
      <label for="gdCss" class="sr-only">Your CSS</label>
      <textarea id="gdCss" class="gd-css" spellcheck="false">${esc(d.css)}</textarea>
      <div class="warn" id="gdCssWarn" style="display:none"></div>
      <div class="row mt" style="flex-wrap:wrap"><button type="button" class="btn-sm" id="gdCssSample">Put the sample back</button>
        <button type="button" class="btn-sm" id="gdCssDesign">Start from my design</button></div>
      <details class="mt"><summary>Everything you can style</summary>
        ${CSS_PARTS.map(p => `<div class="gd-head" style="margin-top:12px">${esc(p.title)}</div><table class="gd-parts">${p.rows.map(([a, b]) => `<tr><td><code>${esc(a)}</code></td><td>${esc(b)}</td></tr>`).join('')}</table>`).join('')}
      </details>`;
  }
  function moreHtml(){
    const v = d.orientation === 'v', own = !!d.useCss;
    return `<button type="button" class="btn-sm full" id="gdMore" aria-expanded="${more}" style="margin-bottom:14px">${more ? 'Hide the detailed settings' : 'Customise every setting'}</button>
      ${!more ? '' : GROUPS.filter(g => !(own && g.look)).map(g => foldHtml('goaldes:' + g.id, g.title, g.hint, `<div class="gd-grid" data-group="${g.id}">${groupHtml(g, v, own)}</div>`)).join('')}`;
  }
  const groupHtml = (g, v, own) => g.rows.map(r => rowHtml(r, d.look, v, own)).join('');
  function celebCard(){
    return `<div class="card"><h2>Celebration</h2>
      <label class="checkrow" style="margin-top:0"><input type="checkbox" data-k="rain" ${d.look.rain ? 'checked' : ''}> Emoji rain when a target is reached</label>
      ${d.look.rain ? `<div class="gd-rainbox" id="gdRainBox">${rainHtml()}</div>` : ''}
      <div class="row mt"><button type="button" class="btn-sm" id="gdSfx">Choose sound…</button>
        <span class="hint" style="margin:0;flex:1">${d.celebSound ? esc(d.celebSound.split(/[\\/]/).pop()) : 'No sound'}</span>
        ${d.celebSound ? '<button type="button" class="btn-sm btn-ghost" id="gdSfxClear">Clear</button>' : ''}</div></div>`;
  }

  // Everything about the rain: what is in it, ways to add more, and a test.
  function rainHtml(){
    const off = new Set(d.emotesOff), on = em.list ? em.list.filter(e => !off.has(e.id)).length : 0;
    const nothing = !d.rainEmoji.length && !d.rainPics.length && !(d.useChannelEmotes && (on || em.loading));
    return `<div class="gd-head" style="margin-top:0">In the rain <span class="gd-note">click one to take it out</span></div>
      <div class="gd-tiles">${d.rainEmoji.map((e, i) => `<button type="button" data-re="${i}" title="Take out">${esc(e)}</button>`).join('')}${
        d.rainPics.map((p, i) => `<button type="button" data-rp="${i}" title="Take out"><img src="${esc(picUrl(p))}" alt="Picture ${i + 1}"></button>`).join('')}${
        d.useChannelEmotes && on ? `<span class="hint" style="margin:0;align-self:center">+ ${on} channel emote${on === 1 ? '' : 's'}</span>` : ''}</div>
      ${nothing ? '<div class="warn" style="margin-top:6px">Nothing is in the rain, so the usual 8 emoji will be used.</div>' : ''}
      <label for="gdEmojiIn" class="mt">Add emoji <span class="gd-note">any emoji works. Press Windows + . (period) for the full list</span></label>
      <div class="row"><input type="text" id="gdEmojiIn" placeholder="Type or paste here" style="flex:1"><button type="button" class="btn-sm" id="gdEmojiAdd">Add</button></div>
      <div class="row mt" style="flex-wrap:wrap"><button type="button" class="btn-sm" id="gdPalette" aria-expanded="${palette}">${palette ? 'Hide emoji' : 'Pick emoji'}</button>
        <button type="button" class="btn-sm" id="gdPicAdd">Add picture…</button>
        <button type="button" class="btn-sm" id="gdPicUrl">Add from web address…</button>
        <button type="button" class="btn-sm btn-ghost" id="gdRainReset">Use the original 8</button></div>
      ${palette ? `<div class="gd-tiles gd-pal">${PALETTE.map(e => `<button type="button" data-pal="${esc(e)}" class="${d.rainEmoji.includes(e) ? 'on' : ''}" aria-pressed="${d.rainEmoji.includes(e)}">${esc(e)}</button>`).join('')}</div>` : ''}
      <label class="checkrow mt"><input type="checkbox" id="gdEmotes" ${d.useChannelEmotes ? 'checked' : ''}> Rain my channel emotes too</label>
      ${d.useChannelEmotes ? emotesHtml(off, on) : ''}
      <div class="gd-grid mt"><div><label for="gd_rainSize">Size (px)</label><input type="number" id="gd_rainSize" data-k="rainSize" value="${d.look.rainSize}" min="8" max="200"></div>
        <div><label for="gd_rainCount">How many</label><input type="number" id="gd_rainCount" data-k="rainCount" value="${d.look.rainCount}" min="1" max="200"></div></div>
      <button type="button" class="btn-sm btn-gold mt full" id="gdRainTest">Test the rain</button>
      <div class="hint">It plays in the preview. On stream it falls inside your Goals browser source, so make that source taller for a longer fall.</div>`;
  }
  function emotesHtml(off, on){
    if(em.loading) return '<div class="hint">Loading your emotes…</div>';
    if(em.error) return `<div class="warn" style="margin-top:6px">SPARK could not load your emotes: ${esc(em.error)}</div><button type="button" class="btn-sm mt" id="gdEmRetry">Try again</button>`;
    if(!em.list || !em.list.length) return '<div class="hint">Twitch lists no emotes for your channel yet.</div><button type="button" class="btn-sm mt" id="gdEmRetry">Look again</button>';
    return `<div class="row" style="margin:8px 0 6px"><span class="hint" style="margin:0;flex:1">${on} of ${em.list.length} in the rain. Click to turn one on or off.</span>
        <button type="button" class="btn-sm btn-ghost" id="gdEmAll">All</button><button type="button" class="btn-sm btn-ghost" id="gdEmNone">None</button></div>
      <div class="gd-emotes">${em.list.map(e => `<button type="button" data-em="${esc(e.id)}" class="${off.has(e.id) ? '' : 'on'}" aria-pressed="${!off.has(e.id)}" title="${esc(e.name)}"><img src="${esc(e.big || e.url)}" alt=""><span>${esc(e.name)}</span></button>`).join('')}</div>`;
  }
  // Redraws only the rain settings, keeping the emote list where it was scrolled to.
  function drawRain(){
    const box = $('gdRainBox'); if(!box) return;
    const at = (box.querySelector('.gd-emotes') || {}).scrollTop || 0;
    box.innerHTML = rainHtml();
    const g = box.querySelector('.gd-emotes'); if(g) g.scrollTop = at;
  }
  async function getEmotes(fresh){
    em = { list:em.list, error:'', loading:true }; drawRain();
    try{ em = { list:await loadEmotes(fresh), error:'', loading:false }; }
    catch(e){ em = { list:null, error:e && e.message ? e.message : String(e), loading:false }; }
    if(modal.isConnected) drawRain();
  }
  function addEmoji(){
    const inp = $('gdEmojiIn'), got = emojiIn(inp.value);
    if(!got.length){ toast(inp.value.trim() ? 'No emoji in that. Letters and numbers cannot rain.' : 'Type or paste an emoji first.', 'warn'); return; }
    got.forEach(e => { if(!d.rainEmoji.includes(e)) d.rainEmoji.push(e); });
    drawRain(); $('gdEmojiIn').focus();
  }
  const newId = () => Math.random().toString(36).slice(2, 10);

  function draw(){
    const at = left.scrollTop;
    left.innerHTML = goalCard() + msCard() + lookCard() + moreHtml() + celebCard();
    wireFolds(left);
    samples();
    left.scrollTop = at;
    checkCss();
  }
  // Small pictures of each style on its tile.
  function samples(){
    left.querySelectorAll('[data-sample]').forEach(el => {
      const s = STYLES.find(x => x.id === el.dataset.sample);
      renderGoal(el.firstElementChild, { id:'gd-s-' + s.id, name:'Goal', current:60, milestones:[{ target:100 }], currentMilestone:0, width:230, height:76, orientation:'h',
        look:Object.assign({}, s.look, { fillMs:0 }) }, { still:true });
    });
  }
  // Redraws one fold in place, so rows appear and go without the page jumping.
  function redrawGroups(){
    const v = d.orientation === 'v', own = !!d.useCss;
    left.querySelectorAll('[data-group]').forEach(el => {
      const g = GROUPS.find(x => x.id === el.dataset.group);
      const html = groupHtml(g, v, own);
      if(el.dataset.html !== html){ el.dataset.html = html; el.innerHTML = html; }
    });
  }
  function markStyle(){
    left.querySelectorAll('#gdStyles [data-pick]').forEach(b => {
      const on = styleMatches(d.look, STYLES.find(s => s.id === b.dataset.pick));
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  }

  function checkCss(){
    const w = $('gdCssWarn'); if(!w) return;
    const bare = String(d.css || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"\n]*"|'[^'\n]*'/g, '');
    const open = (bare.match(/\{/g) || []).length, close = (bare.match(/\}/g) || []).length;
    const msg = /\/\*/.test(bare) ? 'A note is not closed: a /* has no */ after it, so the CSS below it is ignored.'
      : open > close ? 'A { has no } to close it, so some of the CSS is ignored.'
      : close > open ? 'There is a } too many, so some of the CSS may be ignored.' : '';
    w.textContent = msg; w.style.display = msg ? 'block' : 'none';
  }
  function setCss(css, what){
    const was = d.css;
    d.css = css; $('gdCss').value = css; checkCss(); preview();
    if(was && was !== css) undoToast(what, { onUndo:() => { if(!modal.isConnected) return; d.css = was; const t = $('gdCss'); if(t) t.value = was; checkCss(); preview(); } });
  }

  // A picture from this PC as something the window can show, or '' with a
  // message when it cannot be opened.
  async function openPicture(f){
    try{
      const bytes = await window.__TAURI__.fs.readFile(f);
      return URL.createObjectURL(new Blob([bytes], { type:/\.svg$/i.test(f) ? 'image/svg+xml' : '' }));
    }catch(err){ toast('SPARK could not open that picture: ' + (err && err.message ? err.message : err), 'err'); return ''; }
  }

  // ── Events ──
  left.addEventListener('keydown', e => { if(e.target.id === 'gdEmojiIn' && e.key === 'Enter'){ e.preventDefault(); addEmoji(); } });
  left.addEventListener('input', e => {
    const t = e.target, k = t.dataset.k;
    if(t.id === 'gdName') d.name = t.value;
    else if(t.id === 'gdW') d.width = Math.max(40, Math.min(1920, parseInt(t.value) || 400));
    else if(t.id === 'gdH') d.height = Math.max(8, Math.min(1080, parseInt(t.value) || 80));
    else if(t.id === 'gdCss'){ d.css = t.value; checkCss(); }
    else if(t.dataset.mt !== undefined) d.milestones[+t.dataset.mt].target = Math.max(0, parseFloat(t.value) || 0);
    else if(t.dataset.ml !== undefined) d.milestones[+t.dataset.ml].label = t.value;
    else if(k && t.type === 'number'){
      const n = parseFloat(t.value);
      if(!Number.isFinite(n)) return;     // still being typed
      d.look[k] = Math.max(Number(t.min), Math.min(Number(t.max), n));
    }
    else if(k && (t.type === 'text' || t.type === 'color')) d.look[k] = t.value;
    else return;
    preview(); markStyle();
  });
  left.addEventListener('change', e => {
    const t = e.target, k = t.dataset.k;
    if(t.id === 'gdSrc'){ d.source = t.value; draw(); }
    else if(t.id === 'gdOrient'){ d.orientation = t.value; redrawGroups(); }
    else if(t.id === 'gdName'){ if(d.source === 'custom') draw(); }
    else if(t.id === 'gdResubs') d.countResubs = t.checked;
    else if(t.id === 'gdEmotes'){ d.useChannelEmotes = t.checked; drawRain(); if(t.checked && !em.list) getEmotes(); }
    else if(t.id === 'gdOwn'){
      d.useCss = t.checked;
      if(d.useCss && !String(d.css || '').trim()) d.css = SAMPLE_CSS;
      draw();
    }
    else if(t.type === 'number'){
      // Leaving a box shows the value really in use.
      if(k) t.value = d.look[k];
      else if(t.id === 'gdW') t.value = d.width;
      else if(t.id === 'gdH') t.value = d.height;
      redrawGroups();
    }
    else if(k){
      d.look[k] = t.type === 'checkbox' ? t.checked : t.dataset.k.endsWith('Weight') ? Number(t.value) : t.value;
      if(k === 'rain') draw(); else redrawGroups();
    }
    preview(); markStyle();
  });
  left.addEventListener('click', async e => {
    const b = e.target.closest ? e.target.closest('button') : null;
    if(!b) return;
    if(b.dataset.pick){
      const s = STYLES.find(x => x.id === b.dataset.pick);
      d.look = applyLook(d.look, s.look);
      redrawGroups(); markStyle(); preview();
    }
    else if(b.dataset.chip){
      const inp = $('gd_' + b.dataset.for); if(!inp) return;
      const at = inp.selectionStart ?? inp.value.length;
      inp.value = inp.value.slice(0, at) + b.dataset.chip + inp.value.slice(inp.selectionEnd ?? at);
      inp.focus(); inp.selectionStart = inp.selectionEnd = at + b.dataset.chip.length;
      inp.dispatchEvent(new Event('input', { bubbles:true }));
    }
    else if(b.dataset.mx !== undefined){ d.milestones.splice(+b.dataset.mx, 1); draw(); preview(); }
    else if(b.id === 'gdMsAdd'){
      const last = Number(d.milestones[d.milestones.length - 1].target) || 0;
      d.milestones.push({ target:last ? last * 2 : 100, label:'' }); draw(); preview();
    }
    else if(b.id === 'gdMore'){
      more = !more;
      try{ localStorage.setItem('spark_goal_more', more ? '1' : '0'); }catch(err){}
      draw();
    }
    else if(b.id === 'gdCssSample') setCss(SAMPLE_CSS, 'The sample is back in the box.');
    else if(b.id === 'gdCssDesign') setCss('/* Your design as CSS */\n\n' + designCss(d), 'Your design is in the box as CSS.');
    else if(b.id === 'gdIconPick'){
      const f = await dialog.open({ multiple:false, filters:[{ name:'Pictures', extensions:['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }] });
      if(!f || !modal.isConnected) return;
      const src = await openPicture(f); if(!src) return;
      if(iconSrc) URL.revokeObjectURL(iconSrc);
      iconSrc = src;
      d.look.iconFile = f; d.look.iconVer = (Number(d.look.iconVer) || 0) + 1;
      redrawGroups(); preview();
    }
    else if(b.dataset.re !== undefined){ d.rainEmoji.splice(+b.dataset.re, 1); drawRain(); }
    else if(b.dataset.rp !== undefined){ d.rainPics.splice(+b.dataset.rp, 1); drawRain(); }
    else if(b.dataset.pal){
      const i = d.rainEmoji.indexOf(b.dataset.pal);
      if(i < 0) d.rainEmoji.push(b.dataset.pal); else d.rainEmoji.splice(i, 1);
      drawRain();
    }
    else if(b.dataset.em){
      const i = d.emotesOff.indexOf(b.dataset.em);
      if(i < 0) d.emotesOff.push(b.dataset.em); else d.emotesOff.splice(i, 1);
      drawRain();
    }
    else if(b.id === 'gdEmojiAdd') addEmoji();
    else if(b.id === 'gdPalette'){ palette = !palette; drawRain(); }
    else if(b.id === 'gdRainReset'){ d.rainEmoji = [...DEFAULT_RAIN]; drawRain(); }
    else if(b.id === 'gdEmAll'){ d.emotesOff = []; drawRain(); }
    else if(b.id === 'gdEmNone'){ d.emotesOff = em.list.map(e => e.id); drawRain(); }
    else if(b.id === 'gdEmRetry') getEmotes(true);
    else if(b.id === 'gdRainTest') rain();
    else if(b.id === 'gdPicAdd'){
      const got = await dialog.open({ multiple:true, filters:[{ name:'Pictures', extensions:['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }] });
      for(const f of (Array.isArray(got) ? got : got ? [got] : [])){
        if(!modal.isConnected) return;
        const src = await openPicture(f); if(!src) continue;
        const p = { id:newId(), file:f };
        picSrc[p.id] = src; d.rainPics.push(p);
      }
      drawRain();
    }
    else if(b.id === 'gdPicUrl'){
      asking = true;
      const u = await uiPrompt('Paste the address of a picture, starting with https://', '', { okText:'Add' });
      asking = false;
      if(u === null || !modal.isConnected) return;
      const url = u.trim();
      if(!/^https:\/\/\S+$/i.test(url)){ toast('That is not a picture address. It has to start with https://', 'warn'); return; }
      const works = await new Promise(r => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = url; });
      if(!modal.isConnected) return;
      if(!works){ toast('No picture loaded from that address. Use the address of the picture itself, not the page it is on.', 'err'); return; }
      d.rainPics.push({ id:newId(), url }); drawRain();
    }
    else if(b.id === 'gdSfx'){
      const f = await dialog.open({ multiple:false, filters:[{ name:'Audio', extensions:['mp3', 'wav', 'ogg', 'm4a'] }] });
      if(f && modal.isConnected){ d.celebSound = f; draw(); }
    }
    else if(b.id === 'gdSfxClear'){ d.celebSound = null; draw(); }
  });

  $('gdPct').addEventListener('input', e => { pct = Number(e.target.value); moved = true; preview(); });
  $('gdHit').addEventListener('click', () => {
    pct = 100; moved = true; $('gdPct').value = 100; preview();
    goalHit($('gdPrev')); rain();
    if(d.celebSound) playSound(d.celebSound, { force:true });
  });
  const setBg = v => {
    const st = $('gdStage');
    st.classList.toggle('transparency-grid', v === 'grid'); st.classList.toggle('stg-dark', v === 'dark'); st.classList.toggle('gd-light', v === 'light');
    modal.querySelectorAll('[data-gdbg]').forEach(b => b.classList.toggle('on', b.dataset.gdbg === v));
    try{ localStorage.setItem('spark_goal_bg', v); }catch(e){}
  };
  modal.querySelectorAll('[data-gdbg]').forEach(b => b.addEventListener('click', () => setBg(b.dataset.gdbg)));
  let bg = 'dark'; try{ bg = localStorage.getItem('spark_goal_bg') || 'dark'; }catch(e){}
  setBg(['grid', 'dark', 'light'].includes(bg) ? bg : 'dark');

  // Sharing the look with other goals.
  if(others.length) $('gdShare').innerHTML = `<details><summary>Use this look on other goals too</summary><div class="gd-share-list">${
    others.map(o => `<label class="checkrow" style="margin:0"><input type="checkbox" data-share="${esc(o.id)}"> ${esc(o.name || 'Goal')}</label>`).join('')}</div></details>`;

  $('gdSave').addEventListener('click', () => {
    d.name = String(d.name || '').trim() || bar.name || 'Goal';
    d.currentMilestone = clampMs();
    const copyTo = [...modal.querySelectorAll('[data-share]:checked')].map(c => c.dataset.share);
    closeOpen(true);
    onSave(d, copyTo);
  });
  $('gdCancel').addEventListener('click', () => close());
  $('gdX').addEventListener('click', () => close());
  // A press that starts on the dark edge closes; one that starts inside and is
  // let go outside (selecting text) does not.
  modal.addEventListener('mousedown', e => { if(e.target === modal) close(); });

  let asking = false;
  async function close(now){
    if(!now){
      if(asking) return;
      if(JSON.stringify(d) !== before){
        asking = true;
        const go = await uiConfirm('Close without saving your changes to this goal?', { okText:'Close without saving', cancelText:'Keep editing', danger:true });
        asking = false;
        if(!go) return;
      }
    }
    document.removeEventListener('keydown', onKey);
    sizer.disconnect();
    [iconSrc, ...Object.values(picSrc)].forEach(u => { if(u) URL.revokeObjectURL(u); });
    modal.remove();
    closeOpen = null;
  }
  const onKey = e => { if(e.key === 'Escape' && !e.defaultPrevented && !asking) close(); };
  document.addEventListener('keydown', onKey);
  closeOpen = close;

  const sizer = new ResizeObserver(() => preview());
  draw();
  sizer.observe($('gdStage'));
  $('gdReal').textContent = Math.floor(d.current || 0).toLocaleString('en-US');
  preview();
  if(d.useChannelEmotes) getEmotes();
}
