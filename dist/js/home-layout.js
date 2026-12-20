// ── Home layout ──────────────────────────────────────────────────────────────
// The Home tab as a set of widgets in three places: one full-width row at the
// top, then two columns. Every widget can be moved (drag by its grip while
// Customise is on), removed, and added back. Home's own cards (numbers, info,
// quick actions, music, chat, events) are widgets too; their markup and wiring
// stay in home.js, which hands them in through builtinHtml and afterRender.
//
// The other widgets show one thing from another tab and press that tab's own
// functions, so they behave exactly like the buttons there.
//
// Saved in settings.home: { zones:{ top:[ids], left:[ids], right:[ids] },
//                           widgets:{ id:{ type, cfg } } }
// Home's own cards use their type as their id and need no entry in widgets.

import { store } from './store.js';
import { $, esc } from './utils.js';
import { toast, uiConfirm } from './ui.js';
import { selectTab } from './tab-chrome.js';
import { giveawayHomeList, giveawayHomeState, giveawayHomeAction } from './giveaway-tab.js';
import { goalsHomeList, goalHomeState } from './goals-tab.js';
import { tasksHomeState, taskHomeToggle, taskHomeAdd } from './tasks-tab.js';
import { pomoHome, pomoHomeAction } from './pomodoro.js';
import { datesHome } from './dates-tab.js';
import { countersHomeList, counterHomeState, counterHomeStep } from './counters-tab.js';
import { timersHomeList, timerHomeState, timerHomeAction } from './timers-tab.js';
import { commandsHomeList, runCommandByIdAsBroadcaster } from './commands-tab.js';
import { checkinsHome } from './checkins-tab.js';
import { quotesHome, quoteHomeAdd } from './quotes-tab.js';
import { pollsHome, pollsHomeRefresh } from './broadcast-tab.js';

const { invoke } = window.__TAURI__.core;

// needs: which thing the widget shows, picked when it is added (and with ⚙).
const TYPES = {
  stats:    { name:'Stream numbers',    about:'Viewers, followers, subs and bits.', builtin:true },
  info:     { name:'Stream info',       about:'Your title and category.', builtin:true },
  actions:  { name:'Quick actions',     about:'Spin, giveaway, ad, marker, shoutout and raid buttons.', builtin:true },
  music:    { name:'Now playing',       about:'The song playing and what is up next.', builtin:true },
  chat:     { name:'Chat',              about:'A small chat window with a send box.', builtin:true },
  events:   { name:'Recent events',     about:'Follows, subs, cheers and raids.', builtin:true },
  giveaway: { name:'Giveaway',          about:'How many entries, with Open, Close and Draw.', multi:true, needs:true, tab:'giveaway' },
  goal:     { name:'Goal',              about:'One goal as a bar, a percent, or both.', multi:true, needs:true, tab:'goals' },
  tasks:    { name:'Tasks',             about:'Your own tasks to tick off, plus the Pomodoro timer.', tab:'tasks' },
  dates:    { name:'Dates',             about:'Birthdays and countdowns in the next two weeks.', tab:'dates' },
  counter:  { name:'Counter',           about:'One counter, with − and + buttons.', multi:true, needs:true, tab:'counters' },
  timer:    { name:'Timer',             about:'One timer with Start, Pause, Reset and Hide.', multi:true, needs:true, tab:'timers' },
  commands: { name:'Command buttons',   about:'Run your own commands with one click.', multi:true, needs:true, tab:'commands' },
  checkins: { name:'Check-ins',         about:'Who got First Claim and how many have checked in.', tab:'checkins' },
  quotes:   { name:'Quotes',            about:'The newest quote and a box to add one.', tab:'quotes' },
  polls:    { name:'Poll & prediction', about:'Live results while a poll or prediction is running.', tab:'broadcast' },
};
const ZONES = ['top', 'left', 'right'];
const DATE_DAYS = 14;
const POLL_MS = 15 * 1000;
const CMD_MAX = 12;

let opts = null;          // { host, editBtn, builtinHtml(id), afterRender() }
let lay = null;
let editing = false;
const lastHtml = new Map();
let pollAt = 0;

function defaultZones(){ return { top:['stats'], left:['info', 'actions', 'music'], right:['chat', 'events'] }; }
function uid(){ return Math.random().toString(36).slice(2, 9); }
function typeOf(id){ return TYPES[id] && TYPES[id].builtin ? id : ((lay.widgets[id] || {}).type || ''); }
function placed(){ return ZONES.flatMap(z => lay.zones[z]); }

// ── Load and save ────────────────────────────────────────────────────────────

function load(){
  const s = store.settings.home;
  const out = { zones: defaultZones(), widgets: {} };
  if(s && s.zones && typeof s.zones === 'object'){
    out.widgets = (s.widgets && typeof s.widgets === 'object') ? s.widgets : {};
    const seen = new Set();
    ZONES.forEach(z => {
      out.zones[z] = (Array.isArray(s.zones[z]) ? s.zones[z] : []).filter(id => {
        if(typeof id !== 'string' || seen.has(id)) return false;
        const builtin = TYPES[id] && TYPES[id].builtin;
        const w = out.widgets[id];
        const ok = builtin || (w && TYPES[w.type] && !TYPES[w.type].builtin);
        if(ok) seen.add(id);
        return ok;
      });
    });
    // Widgets that are no longer placed anywhere are forgotten.
    Object.keys(out.widgets).forEach(id => { if(!seen.has(id)) delete out.widgets[id]; });
  }
  lay = out;
}

function save(){
  store.settings.home = lay;
  invoke('save_app_settings', { data: store.settings }).catch(() => {});
}

function saveFromDom(){
  ZONES.forEach(z => {
    const el = opts.host.querySelector('.hm-zone[data-zone="' + z + '"]');
    lay.zones[z] = el ? [...el.querySelectorAll(':scope > .hm-w')].map(w => w.dataset.wid) : [];
  });
  save();
}

// ── Building ─────────────────────────────────────────────────────────────────

function barHtml(id, type){
  const T = TYPES[type];
  return `<div class="hm-wbar">
      <span class="hm-grip" title="Drag to move" aria-hidden="true">&#x2807;&#x2807;</span>
      <span class="hm-wname">${esc(T.name)}</span>
      ${T.needs ? `<button type="button" class="hm-wbtn" data-wset="${esc(id)}" title="Change what it shows">&#9881;</button>` : ''}
      <button type="button" class="hm-wbtn" data-wdel="${esc(id)}" title="Remove from Home">&#x2715;</button>
    </div>`;
}

function footHtml(type, id){
  if(type === 'tasks') return `<div class="hm-send"><input type="text" data-hin="${esc(id)}" placeholder="Add a task for yourself" maxlength="200"><button type="button" class="btn-gold" data-hact="taskadd" data-wid2="${esc(id)}">Add</button></div>`;
  if(type === 'quotes') return `<div class="hm-send"><input type="text" data-hin="${esc(id)}" placeholder="Add a quote" maxlength="400"><button type="button" class="btn-gold" data-hact="quoteadd" data-wid2="${esc(id)}">Add</button></div>`;
  return '';
}

function widgetHtml(id){
  const type = typeOf(id);
  const T = TYPES[type];
  if(!T) return '';
  if(T.builtin) return `<div class="hm-w" data-wid="${esc(id)}">${barHtml(id, type)}${opts.builtinHtml(id)}</div>`;
  return `<div class="hm-w" data-wid="${esc(id)}">${barHtml(id, type)}
      <div class="card"><h2 data-wtitle>${esc(T.name)}</h2><div data-wbody></div>${footHtml(type, id)}</div>
    </div>`;
}

function render(){
  const z = lay.zones;
  opts.host.innerHTML = `
    <div class="hm-editbar">
      <button type="button" class="btn-sm btn-gold" data-hedit="add">+ Add widget</button>
      <button type="button" class="btn-sm btn-ghost" data-hedit="reset">Reset layout</button>
      <span class="hint" style="margin:0;flex:1">Drag a widget by its grip to move it. &#x2715; takes it off Home. Press Done at the top when you are finished.</span>
    </div>
    <div class="hm-zone hm-zone-top" data-zone="top">${z.top.map(widgetHtml).join('')}</div>
    <div class="hm-grid">
      <div class="hm-col hm-zone" data-zone="left">${z.left.map(widgetHtml).join('')}</div>
      <div class="hm-col hm-zone" data-zone="right">${z.right.map(widgetHtml).join('')}</div>
    </div>`;
  applyEditing();
  lastHtml.clear();
  try{ opts.afterRender(); }catch(e){ console.error('home builtins:', e); }
  paintWidgets();
}

function applyEditing(){
  opts.host.classList.toggle('hm-editing', editing);
  if(opts.editBtn){
    opts.editBtn.textContent = editing ? 'Done' : 'Customise';
    opts.editBtn.classList.toggle('btn-gold', editing);
  }
}

// ── Painting the widgets from other tabs ─────────────────────────────────────

function needPick(id, text){
  return `<div class="hm-empty">${esc(text)}</div>
    <div class="hm-wbtns"><button type="button" class="btn-sm" data-wset="${esc(id)}">Choose</button></div>`;
}
function openTabBtn(type, label){
  const tab = TYPES[type] && TYPES[type].tab;
  return tab ? `<button type="button" class="btn-sm btn-ghost" data-hopen="${esc(tab)}">${esc(label)}</button>` : '';
}
function btn(act, id, label, o){
  o = o || {};
  return `<button type="button" class="btn-sm${o.cls ? ' ' + o.cls : ''}" data-hact="${act}" data-wid2="${esc(id)}"`
    + (o.arg != null ? ` data-arg="${esc(o.arg)}"` : '') + (o.off ? ' disabled' : '') + (o.title ? ` title="${esc(o.title)}"` : '')
    + `>${label}</button>`;
}
function plural(n, one, many){ return n + ' ' + (n === 1 ? one : many); }
function safe(fn, fallback){ try{ return fn(); }catch(e){ return fallback; } }

const PAINT = {
  giveaway(id, cfg){
    const s = safe(() => giveawayHomeState(cfg.id), null);
    if(!s) return { title:'Giveaway', html: needPick(id, 'Pick which giveaway to show.') };
    return { title: '!' + s.name, html: `
      <div class="hm-wrow">
        <div><div class="hm-big">${s.entries.toLocaleString()}</div>
        <div class="hint" style="margin:0">${plural(s.entries, 'entry', 'entries')} from ${plural(s.people, 'person', 'people')}</div></div>
        <span class="status-pill ${s.open ? 'pill-open' : 'pill-closed'}">${s.open ? 'OPEN' : 'CLOSED'}</span>
      </div>
      <div class="hm-wbtns">
        ${btn('gaopen', id, 'Open', { off: s.open })}
        ${btn('gaclose', id, 'Close', { off: !s.open })}
        ${btn('gadraw', id, 'Draw', { cls:'btn-gold', off: !s.people })}
      </div>
      ${s.lastWinner ? `<div class="hint">Last winner: ${esc(s.lastWinner)}</div>` : ''}` };
  },

  goal(id, cfg){
    const s = safe(() => goalHomeState(cfg.id), null);
    if(!s) return { title:'Goal', html: needPick(id, 'Pick which goal to show.') };
    const pct = s.target > 0 ? Math.max(0, Math.min(100, Math.round(100 * s.current / s.target))) : 0;
    const show = cfg.show || 'both';
    const nums = `<div class="hint" style="margin:0">${s.current.toLocaleString()} / ${s.target.toLocaleString()}${s.label ? ' · ' + esc(s.label) : ''}</div>`;
    const bar = `<div class="hm-gbar"><div style="width:${pct}%"></div></div>`;
    let html;
    if(show === 'pct') html = `<div class="hm-big">${pct}%</div>${nums}`;
    else if(show === 'bar') html = `${nums}${bar}`;
    else html = `<div class="hm-wrow"><div class="hm-big">${pct}%</div></div>${bar}<div style="margin-top:6px">${nums}</div>`;
    return { title: s.name, html };
  },

  tasks(id){
    const list = safe(() => tasksHomeState(), []);
    const p = safe(() => pomoHome(), { on:false });
    let html = list.length
      ? list.map(t => `<div class="hm-tk-row${t.done ? ' done' : ''}">
          <button type="button" class="hm-tk${t.done ? ' on' : ''}" data-hact="task" data-wid2="${esc(id)}" data-arg="${esc(t.id)}" title="${t.done ? 'Mark not done' : 'Mark done'}">${t.done ? '&#10003;' : ''}</button>
          <span class="t">${esc(t.text)}</span></div>`).join('')
      : '<div class="hm-empty">No tasks of your own yet.</div>';
    if(p.on){
      const running = p.active && !p.paused && p.phase !== 'await';
      html += `<div class="hm-pomo">
          <div><div class="hm-pomo-k">Pomodoro${p.label ? ' · ' + esc(p.label) : ''}${p.paused ? ' · paused' : ''}</div>
          <div class="hm-pomo-t">${p.time || (p.active ? 'Ready' : '–')}</div></div>
          <div class="hm-wbtns" style="margin:0">
            ${running ? btn('pomo', id, 'Pause', { arg:'pause' }) : btn('pomo', id, p.paused ? 'Resume' : 'Start', { arg:'start', cls:'btn-gold' })}
            ${btn('pomo', id, 'Skip', { arg:'skip', off: !p.active, cls:'btn-ghost' })}
            ${btn('pomo', id, 'Reset', { arg:'reset', off: !p.active, cls:'btn-ghost' })}
          </div>
        </div>`;
    }
    return { title:'Tasks', html };
  },

  dates(){
    const list = safe(() => datesHome(DATE_DAYS), []).slice(0, 8);
    const html = list.length
      ? list.map(d => `<div class="hm-li${d.today ? ' today' : ''}"><span>${esc(d.text)}</span><span class="when">${esc(d.when)}</span></div>`).join('')
      : '<div class="hm-empty">Nothing in the next two weeks.</div>';
    return { title:'Dates', html };
  },

  counter(id, cfg){
    const s = safe(() => counterHomeState(cfg.id), null);
    if(!s) return { title:'Counter', html: needPick(id, 'Pick which counter to show.') };
    const buttons = cfg.buttons !== false
      ? `<div class="hm-wbtns">${btn('cnt', id, '&minus;', { arg:'-1', title:'Take one step off' })}${btn('cnt', id, '+', { arg:'1', cls:'btn-gold', title:'Add one step' })}</div>`
      : '';
    return { title: s.name, html: `<div class="hm-big">${s.value.toLocaleString()}</div>${buttons}` };
  },

  timer(id, cfg){
    const s = safe(() => timerHomeState(cfg.id), null);
    if(!s) return { title:'Timer', html: needPick(id, 'Pick which timer to show.') };
    const state = s.running ? 'Running' : (s.done ? 'Done' : 'Paused');
    return { title: s.name, html: `
      <div class="hm-wrow"><div class="hm-big">${esc(s.time)}</div><span class="hint" style="margin:0">${state}${s.hidden ? ' · hidden from overlay' : ''}</span></div>
      <div class="hm-wbtns">
        ${btn('tm', id, 'Start', { arg:'start', cls:'btn-gold', off: s.running })}
        ${btn('tm', id, 'Pause', { arg:'pause', off: !s.running })}
        ${btn('tm', id, 'Reset', { arg:'reset', cls:'btn-ghost' })}
        ${btn('tm', id, s.hidden ? 'Show' : 'Hide', { arg:'hide', cls:'btn-ghost', title: s.hidden ? 'Show it on the overlay again' : 'Take it off the overlay' })}
      </div>` };
  },

  commands(id, cfg){
    const all = safe(() => commandsHomeList(), []);
    const ids = Array.isArray(cfg.ids) ? cfg.ids : [];
    const list = ids.map(x => all.find(c => c.id === x)).filter(Boolean);
    if(!list.length) return { title:'Commands', html: needPick(id, 'Pick which commands get a button.') };
    return { title:'Commands', html: `<div class="hm-cmds">${list.map(c =>
      btn('cmd', id, esc(c.name) + (c.enabled ? '' : ' (off)'), { arg: c.id, off: !c.enabled, title: c.enabled ? 'Run ' + c.name : 'Switched off in the Commands tab' })
    ).join('')}</div>` };
  },

  checkins(){
    const s = safe(() => checkinsHome(), { firstOn:false, first:'', lists:[] });
    let html = '';
    if(s.firstOn) html += `<div class="hm-li"><span>First Claim</span><span class="when">${s.first ? '&#129351; ' + esc(s.first) : 'Nobody yet this stream'}</span></div>`;
    html += s.lists.map(l => `<div class="hm-li"><span>${esc(l.name)}</span><span class="when">${plural(l.count, 'check-in', 'check-ins')} this stream</span></div>`).join('');
    if(!html) html = '<div class="hm-empty">No check-ins set up yet.</div>';
    return { title:'Check-ins', html };
  },

  quotes(){
    const s = safe(() => quotesHome(), { count:0, latest:'' });
    const html = s.latest
      ? `<div class="hm-quote">${esc(s.latest)}</div><div class="hint">${plural(s.count, 'quote', 'quotes')} saved</div>`
      : '<div class="hm-empty">No quotes yet.</div>';
    return { title:'Quotes', html };
  },

  polls(id){
    const s = safe(() => pollsHome(), { poll:null, pred:null });
    let html = '';
    const p = s.poll;
    if(p){
      const total = (p.choices || []).reduce((n, c) => n + (c.votes || 0), 0);
      const left = p.ends_at ? Math.max(0, Math.round((new Date(p.ends_at).getTime() - Date.now()) / 1000)) : 0;
      html += `<div class="hm-pp-t">Poll: ${esc(p.title || '')}</div>`
        + (p.choices || []).map(c => {
          const pct = total ? Math.round(100 * (c.votes || 0) / total) : 0;
          return `<div class="hm-pp-row"><span>${esc(c.title || '')}</span><span class="when">${(c.votes || 0).toLocaleString()} · ${pct}%</span></div>
            <div class="hm-gbar thin"><div style="width:${pct}%"></div></div>`;
        }).join('')
        + `<div class="hint">${left ? left + 's left' : 'ending…'}</div>`;
    }
    const r = s.pred;
    if(r){
      const pts = (r.outcomes || []).reduce((n, o) => n + (o.points || 0), 0);
      html += `<div class="hm-pp-t">Prediction: ${esc(r.title || '')}</div>`
        + (r.outcomes || []).map(o => {
          const pct = pts ? Math.round(100 * (o.points || 0) / pts) : 0;
          return `<div class="hm-pp-row"><span>${esc(o.title || '')}</span><span class="when">${(o.users || 0).toLocaleString()} people · ${(o.points || 0).toLocaleString()} pts</span></div>
            <div class="hm-gbar thin"><div style="width:${pct}%"></div></div>`;
        }).join('')
        + `<div class="hint">${r.status === 'LOCKED' ? 'Locked. Pick the winner in Broadcast.' : 'Open for predictions.'}</div>`;
    }
    if(!html) html = '<div class="hm-empty">Nothing running. Start a poll or prediction in Broadcast.</div>';
    return { title:'Poll & prediction', html: html + `<div class="hm-wbtns">${openTabBtn('polls', 'Open Broadcast')}</div>` };
  },
};

// True while Home is the open tab and SPARK's window is not minimised.
let onScreen = true;
function shown(){ return onScreen && !document.hidden; }

function paintWidgets(){
  if(!opts || !shown()) return;
  opts.host.querySelectorAll('.hm-w').forEach(el => {
    const id = el.dataset.wid;
    const w = lay.widgets[id];
    if(!w || !PAINT[w.type]) return;
    let r;
    try{ r = PAINT[w.type](id, w.cfg || {}); }
    catch(e){ r = { title: TYPES[w.type].name, html: '<div class="hm-empty">Could not show this right now.</div>' }; }
    const t = el.querySelector('[data-wtitle]');
    if(t && t.textContent !== r.title) t.textContent = r.title;
    if(lastHtml.get(id) === r.html) return;
    lastHtml.set(id, r.html);
    const b = el.querySelector('[data-wbody]');
    if(b) b.innerHTML = r.html;
  });
  // Polls change on Twitch's side, and one started on twitch.tv is only
  // noticed by asking, so ask now and then while the widget is on Home.
  if(store.twitch.connected && placed().some(id => typeOf(id) === 'polls') && Date.now() - pollAt > POLL_MS){
    pollAt = Date.now();
    Promise.resolve().then(() => pollsHomeRefresh()).catch(() => {});
  }
}

function repaint(id){ if(id) lastHtml.delete(id); paintWidgets(); }

// ── Clicks ───────────────────────────────────────────────────────────────────

function errText(e){ return String(e && e.message ? e.message : e); }

async function onAction(act, id, arg, b){
  const w = lay.widgets[id];
  const cfg = (w && w.cfg) || {};
  try{
    if(act === 'gaopen') giveawayHomeAction(cfg.id, 'open');
    else if(act === 'gaclose') giveawayHomeAction(cfg.id, 'close');
    else if(act === 'gadraw'){
      const name = giveawayHomeAction(cfg.id, 'draw');
      toast(name ? 'Winner: ' + name : 'No entrants yet.', name ? 'ok' : 'warn');
    }
    else if(act === 'task') taskHomeToggle(arg);
    else if(act === 'pomo') pomoHomeAction(arg);
    else if(act === 'cnt') counterHomeStep(cfg.id, Number(arg));
    else if(act === 'tm') timerHomeAction(cfg.id, arg);
    else if(act === 'cmd'){
      if(b) b.disabled = true;
      try{ await runCommandByIdAsBroadcaster(arg); }
      finally{ if(b) b.disabled = false; }
    }
    else if(act === 'taskadd' || act === 'quoteadd'){
      const inp = opts.host.querySelector('[data-hin="' + CSS.escape(id) + '"]');
      const text = inp ? inp.value.trim() : '';
      if(!text) return;
      if(act === 'taskadd'){ if(taskHomeAdd(text)) inp.value = ''; }
      else {
        if(b) b.disabled = true;
        try{ const q = await quoteHomeAdd(text); if(q){ inp.value = ''; toast('Quote #' + q.n + ' saved.', 'ok'); } }
        finally{ if(b) b.disabled = false; }
      }
    }
  }catch(e){ toast(errText(e), 'err'); }
  repaint(id);
}

function onClick(e){
  const t = e.target && e.target.closest ? e.target : null;
  if(!t) return;
  const ed = t.closest('[data-hedit]');
  if(ed){
    const a = ed.dataset.hedit;
    if(a === 'add') openAdd();
    else if(a === 'reset') resetLayout();
    else if(a === 'done') setEditing(false);
    return;
  }
  const del = t.closest('[data-wdel]');
  if(del){ removeWidget(del.dataset.wdel); return; }
  const set = t.closest('[data-wset]');
  if(set){ openConfig(set.dataset.wset, false); return; }
  const open = t.closest('[data-hopen]');
  if(open){ selectTab(open.dataset.hopen); return; }
  const act = t.closest('[data-hact]');
  if(act && !act.disabled) onAction(act.dataset.hact, act.dataset.wid2, act.dataset.arg, act);
}

function onKey(e){
  if(e.key !== 'Enter') return;
  const inp = e.target && e.target.closest ? e.target.closest('[data-hin]') : null;
  if(!inp) return;
  e.preventDefault();
  const id = inp.dataset.hin;
  const type = typeOf(id);
  const b = inp.parentElement && inp.parentElement.querySelector('[data-hact]');
  onAction(type === 'tasks' ? 'taskadd' : 'quoteadd', id, null, b);
}

// ── Adding, removing, resetting ──────────────────────────────────────────────

function setEditing(v){ editing = !!v; applyEditing(); }

function removeWidget(id){
  ZONES.forEach(z => { lay.zones[z] = lay.zones[z].filter(x => x !== id); });
  delete lay.widgets[id];
  save();
  render();
}

async function resetLayout(){
  const ok = await uiConfirm('Put Home back the way it started? Widgets you added are taken off.', { okText:'Reset layout' });
  if(!ok) return;
  lay = { zones: defaultZones(), widgets: {} };
  save();
  render();
}

function placeNew(id, type){
  if(type === 'stats'){ lay.zones.top.push(id); return; }
  const z = lay.zones.left.length <= lay.zones.right.length ? 'left' : 'right';
  lay.zones[z].push(id);
}

function addWidget(type, cfg){
  const T = TYPES[type];
  const id = T.builtin ? type : type + '-' + uid();
  if(!T.builtin) lay.widgets[id] = { type, cfg: cfg || {} };
  placeNew(id, type);
  save();
  render();
  const el = opts.host.querySelector('.hm-w[data-wid="' + CSS.escape(id) + '"]');
  if(el && el.scrollIntoView) el.scrollIntoView({ block:'nearest', behavior:'smooth' });
}

// A small popup of its own, matching Home's other popups.
function popup(title, bodyHtml, buttons){
  const scrim = document.createElement('div');
  scrim.className = 'hm-scrim';
  scrim.innerHTML = `<div class="hm-modal" role="dialog" aria-modal="true">
      <div class="hm-modal-head"><b>${esc(title)}</b><button type="button" class="hm-x" title="Close (Esc)">&#x2715;</button></div>
      <div class="hm-pop-body">${bodyHtml}</div>
      <div class="hm-status" aria-live="polite"></div>
      <div class="hm-btns"></div>
    </div>`;
  document.body.appendChild(scrim);
  const close = () => { document.removeEventListener('keydown', key, true); scrim.remove(); };
  const key = e => { if(e.key === 'Escape'){ e.preventDefault(); close(); } };
  document.addEventListener('keydown', key, true);
  scrim.addEventListener('mousedown', e => { if(e.target === scrim) close(); });
  scrim.querySelector('.hm-x').addEventListener('click', close);
  const box = scrim.querySelector('.hm-btns');
  (buttons || []).forEach(b => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'btn-sm ' + (b.primary ? 'btn-gold' : 'btn-ghost');
    el.textContent = b.label;
    el.addEventListener('click', () => b.onClick(close));
    box.appendChild(el);
  });
  return { scrim, close, q: sel => scrim.querySelector(sel),
           status: (text, kind) => { const s = scrim.querySelector('.hm-status'); s.textContent = text || ''; s.className = 'hm-status' + (kind ? ' ' + kind : ''); } };
}

function openAdd(){
  const on = new Set(placed().map(typeOf));
  const avail = Object.keys(TYPES).filter(t => TYPES[t].multi || !on.has(t));
  const row = t => `<button type="button" class="hm-add-item" data-addtype="${t}"><b>${esc(TYPES[t].name)}</b><span>${esc(TYPES[t].about)}</span></button>`;
  const mine = avail.filter(t => TYPES[t].builtin);
  const more = avail.filter(t => !TYPES[t].builtin);
  const p = popup('Add a widget',
    (more.length ? `<div class="hm-add-h">From your tabs</div>${more.map(row).join('')}` : '')
    + (mine.length ? `<div class="hm-add-h">Home's own cards</div>${mine.map(row).join('')}` : ''),
    [{ label:'Close', onClick: close => close() }]);
  p.scrim.querySelector('.hm-modal').classList.add('hm-modal-wide');
  p.scrim.querySelectorAll('[data-addtype]').forEach(b => b.addEventListener('click', () => {
    const type = b.dataset.addtype;
    p.close();
    if(TYPES[type].needs) openConfig(null, true, type);
    else addWidget(type);
  }));
}

// What each widget can be pointed at. Empty list = nothing to pick yet.
function choicesFor(type){
  if(type === 'giveaway') return safe(() => giveawayHomeList(), []).map(g => ({ id: g.id, name: '!' + g.name }));
  if(type === 'goal')     return safe(() => goalsHomeList(), []);
  if(type === 'counter')  return safe(() => countersHomeList(), []);
  if(type === 'timer')    return safe(() => timersHomeList(), []);
  if(type === 'commands') return safe(() => commandsHomeList(), []);
  return [];
}
const NONE_YET = {
  giveaway:'You have no giveaways yet. Make one in the Giveaway tab first.',
  goal:'You have no goals yet. Make one in the Goals tab first.',
  counter:'You have no counters yet. Make one in the Counters tab first.',
  timer:'You have no timers right now. Add one in the Timers tab first.',
  commands:'You have no commands yet. Make one in the Commands tab first.',
};

// id null with isNew: the widget is only added once Save is pressed.
function openConfig(id, isNew, newType){
  const type = isNew ? newType : typeOf(id);
  const T = TYPES[type];
  if(!T || !T.needs) return;
  const cfg = isNew ? {} : Object.assign({}, (lay.widgets[id] || {}).cfg);
  const list = choicesFor(type);
  if(!list.length){
    popup(T.name, `<div class="hint" style="margin:0">${esc(NONE_YET[type])}</div>`, [
      { label:'Close', onClick: c => c() },
      { label:'Open ' + (T.tab === 'goals' ? 'Goals' : T.tab.charAt(0).toUpperCase() + T.tab.slice(1)), primary:true, onClick: c => { c(); selectTab(T.tab); } },
    ]);
    return;
  }
  let body;
  if(type === 'commands'){
    const picked = new Set(Array.isArray(cfg.ids) ? cfg.ids : []);
    body = `<div class="hint" style="margin-top:0">Tick up to ${CMD_MAX}. Each gets a button that runs it as if you typed it.</div>
      <div class="hm-pick-list">${list.map(c => `<label class="checkrow"><input type="checkbox" data-cmdpick="${esc(c.id)}"${picked.has(c.id) ? ' checked' : ''}> ${esc(c.name)}${c.enabled ? '' : ' <span class="hint" style="margin:0">(off)</span>'}</label>`).join('')}</div>`;
  } else {
    const cur = list.some(x => x.id === cfg.id) ? cfg.id : list[0].id;
    body = `<label for="hmCfgPick">Show</label>
      <select id="hmCfgPick">${list.map(x => `<option value="${esc(x.id)}"${x.id === cur ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
    if(type === 'goal'){
      const sh = cfg.show || 'both';
      body += `<label class="mt">Look</label>
        <select id="hmCfgShow">
          <option value="both"${sh === 'both' ? ' selected' : ''}>Bar and percent</option>
          <option value="bar"${sh === 'bar' ? ' selected' : ''}>Bar only</option>
          <option value="pct"${sh === 'pct' ? ' selected' : ''}>Percent only</option>
        </select>`;
    }
    if(type === 'counter') body += `<label class="checkrow mt"><input type="checkbox" id="hmCfgBtns"${cfg.buttons !== false ? ' checked' : ''}> Show &minus; and + buttons</label>`;
  }
  const p = popup(isNew ? 'Add ' + T.name.toLowerCase() : T.name, body, [
    { label:'Cancel', onClick: c => c() },
    { label: isNew ? 'Add' : 'Save', primary:true, onClick: c => {
      const next = {};
      if(type === 'commands'){
        next.ids = [...p.scrim.querySelectorAll('[data-cmdpick]')].filter(x => x.checked).map(x => x.dataset.cmdpick);
        if(!next.ids.length){ p.status('Tick at least one command.', 'err'); return; }
        if(next.ids.length > CMD_MAX){ p.status('Pick ' + CMD_MAX + ' or fewer.', 'err'); return; }
      } else {
        next.id = p.q('#hmCfgPick').value;
        if(type === 'goal') next.show = p.q('#hmCfgShow').value;
        if(type === 'counter') next.buttons = p.q('#hmCfgBtns').checked;
      }
      c();
      if(isNew){ addWidget(type, next); return; }
      if(!lay.widgets[id]) return;
      lay.widgets[id].cfg = next;
      save();
      repaint(id);
    } },
  ]);
}

// ── Dragging ─────────────────────────────────────────────────────────────────
// mousedown / mousemove rather than the HTML5 drag API, which is unreliable in
// this WebView (same as every other drag handle in SPARK). The widget follows
// the pointer while a dashed gap shows where it will land.

function scrollParent(el){
  for(let p = el.parentElement; p; p = p.parentElement){
    const oy = getComputedStyle(p).overflowY;
    if((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement || document.documentElement;
}

function startDrag(e, w){
  if(e.button !== 0) return;
  e.preventDefault();
  const r = w.getBoundingClientRect();
  const ph = document.createElement('div');
  ph.className = 'hm-ph';
  ph.style.height = r.height + 'px';
  w.parentNode.insertBefore(ph, w);
  const offX = e.clientX - r.left, offY = e.clientY - r.top;
  const sc = scrollParent(opts.host);
  w.classList.add('hm-dragging');
  w.style.width = r.width + 'px';
  w.style.left = r.left + 'px';
  w.style.top = r.top + 'px';
  document.body.appendChild(w);
  document.body.classList.add('hm-drag-on');
  let lastY = e.clientY, scrollTimer = null;

  const place = (x, y) => {
    const under = document.elementFromPoint(x, y);
    const zone = under && under.closest ? under.closest('.hm-zone') : null;
    if(!zone || !opts.host.contains(zone)) return;
    const kids = [...zone.children].filter(c => c !== ph && c.classList.contains('hm-w'));
    let before = null;
    for(const k of kids){
      const kr = k.getBoundingClientRect();
      if(y < kr.top + kr.height / 2){ before = k; break; }
    }
    if(ph.parentNode !== zone || ph.nextSibling !== before) zone.insertBefore(ph, before);
  };
  // Near the top or bottom edge, the page scrolls so far-away spots can be reached.
  const edgeScroll = () => {
    const box = sc.getBoundingClientRect ? sc.getBoundingClientRect() : { top:0, bottom: window.innerHeight };
    const top = Math.max(0, box.top), bottom = Math.min(window.innerHeight, box.bottom);
    let d = 0;
    if(lastY < top + 70) d = -16; else if(lastY > bottom - 70) d = 16;
    if(d){ sc.scrollTop += d; place(parseFloat(w.style.left) + offX, lastY); }
  };
  const move = ev => {
    lastY = ev.clientY;
    w.style.left = (ev.clientX - offX) + 'px';
    w.style.top = (ev.clientY - offY) + 'px';
    place(ev.clientX, ev.clientY);
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    clearInterval(scrollTimer);
    document.body.classList.remove('hm-drag-on');
    w.classList.remove('hm-dragging');
    w.style.width = w.style.left = w.style.top = '';
    ph.replaceWith(w);
    saveFromDom();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
  scrollTimer = setInterval(edgeScroll, 30);
}

function onMouseDown(e){
  if(!editing) return;
  const g = e.target && e.target.closest ? e.target.closest('.hm-grip') : null;
  if(!g) return;
  const w = g.closest('.hm-w');
  if(w) startDrag(e, w);
}

// ── Start ────────────────────────────────────────────────────────────────────

export function initHomeLayout(o){
  opts = o;
  load();
  opts.host.addEventListener('click', onClick);
  opts.host.addEventListener('keydown', onKey);
  opts.host.addEventListener('mousedown', onMouseDown);
  if(opts.editBtn) opts.editBtn.addEventListener('click', () => setEditing(!editing));
  render();
  setInterval(paintWidgets, 1000);
  // Widgets only redraw while Home is on screen; opening it repaints at once.
  try{
    new IntersectionObserver(en => {
      onScreen = en.some(x => x.isIntersecting);
      if(onScreen){ lastHtml.clear(); paintWidgets(); }
    }).observe(opts.host);
  }catch(e){ onScreen = true; }
}
