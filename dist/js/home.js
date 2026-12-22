// ── Home ─────────────────────────────────────────────────────────────────────
// The screen SPARK opens on: how the stream is doing right now, the buttons you
// reach for mid-stream, what is playing, a short window onto chat, and the
// latest follows, subs, cheers and raids.
//
// Nothing here is new plumbing. Every number comes from a command another tab
// already uses (stream info, follower count, sub count), every live update
// from an event app.js already forwards (spark-chat, spark-goal, spark-stream),
// and the music from a read-only snapshot the Song Request tab hands out. The
// fetches run in the background and never hold up boot; if Twitch is not
// connected the tiles just show a dash.
//
// Also owns the LIVE pill in the header, because it uses the same stream info.

import { store } from './store.js';
import { chatHtml } from './chat-text.js';
import { $, esc } from './utils.js';
import { selectTab } from './tab-chrome.js';
import { toast, uiConfirm } from './ui.js';
import { songSnapshot, removeQueuedSong, quickAddSong, musicControl } from './songrequest-tab.js';
import { commandExists, runCommandAsBroadcaster } from './commands-tab.js';
import { initHomeLayout } from './home-layout.js';

const { invoke } = window.__TAURI__.core;

const CHAT_MAX     = 40;               // kept in memory; the box scrolls
const EVENTS_MAX   = 8;
const UPCOMING_MAX = 5;
const STREAM_MS    = 60 * 1000;        // Rust caches stream info for 30s anyway
const COUNTS_MS    = 2 * 60 * 1000;    // follower and sub totals
const TRACK_KEY    = 'spark_home_stream';

let info = { live:false, title:'', game:'', started_at:'', viewers:null };
let followers = null;
let subs = null;
let chat = [];
let events = [];
let lastRaider = '';
let busy = {};                         // action id -> true while its call is running
let homeOnScreen = true;               // false while another tab is open
function homeShown(){ return homeOnScreen && !document.hidden; }

// Baselines for the small "+3 this stream" lines and the running viewer
// average. While live they are tied to that stream's start time and kept in
// localStorage, so restarting SPARK mid-stream does not reset them. While
// offline they count from when SPARK was opened and are not kept.
let track = { key:'', viewerSum:0, viewerN:0, followBase:null, subBase:null };
let sessionBase = { followBase:null, subBase:null };

// ── Init ─────────────────────────────────────────────────────────────────────

export function initHome(){
  const root = $('homeRoot');
  if(!root) return;
  root.innerHTML = template();
  // The cards below the header are widgets: home-layout.js places them where
  // they were left, and hands each of Home's own cards back here to wire up.
  initHomeLayout({
    host: $('hmLayout'),
    editBtn: $('hmCustomise'),
    builtinHtml,
    afterRender: () => { wireBuiltins(); lastMusicHtml = ''; paintAll(); },
  });
  try{ const t = JSON.parse(localStorage.getItem(TRACK_KEY) || 'null'); if(t && t.key) track = t; }catch(e){}

  window.addEventListener('spark-chat', onChat);
  window.addEventListener('spark-chat-shared', onChat);
  window.addEventListener('spark-goal', onGoal);
  window.addEventListener('spark-chat-clear', onChatClear);
  window.addEventListener('spark-chat-assets', paintChat);
  window.addEventListener('spark-stream', () => { refreshStream(); });
  window.addEventListener('spark-twitch-status', e => {
    if(e.detail && e.detail.connected) refreshAll();
    else paintStats();
  });

  paintAll();
  // In the background, a moment after boot: the first seconds are the busiest
  // and Twitch may not be connected yet. The status event above catches up.
  setTimeout(refreshAll, 2500);
  setInterval(refreshStream, STREAM_MS);
  setInterval(refreshCounts, COUNTS_MS);
  setInterval(paintUptime, 1000);
  setInterval(() => { if(homeShown()) paintMusic(); }, 2000);
  // Home is only redrawn while it is on screen. Chat and events keep being
  // collected either way, so opening Home shows everything straight away.
  try{
    new IntersectionObserver(en => {
      homeOnScreen = en.some(x => x.isIntersecting);
      if(homeOnScreen){ lastMusicHtml = ''; paintAll(); }
    }).observe(root);
  }catch(e){ homeOnScreen = true; }
  setInterval(paintEvents, 30 * 1000);   // keeps "5m ago" honest
}

function statTile(id, label, hl){
  return `<button type="button" class="hm-stat${hl ? ' hl' : ''}" data-stat="${id}" title="Click to hide or show this number">
      <span class="k">${label}</span>
      <span class="v" id="hmV-${id}">–</span>
      <span class="d" id="hmD-${id}"></span>
    </button>`;
}

function template(){
  return `
  <div class="hm-wrap">
    <div class="hm-head">
      <div>
        <div class="hm-title">Today's stream</div>
        <div class="hm-sub" id="hmSub">Not live right now.</div>
      </div>
      <button type="button" class="btn-sm btn-ghost" id="hmCustomise" title="Move, add or remove widgets">Customise</button>
    </div>
    <div class="hm-layout" id="hmLayout"></div>
  </div>`;
}

// Home's own cards. Each is one widget; the ids inside stay the same so the
// painting below finds them wherever they have been moved.
function builtinHtml(id){
  if(id === 'stats') return `<div class="hm-stats">
      ${statTile('viewers', 'Viewers', true)}
      ${statTile('followers', 'Followers')}
      ${statTile('subs', 'Subs')}
      ${statTile('bits', 'Bits this stream')}
    </div>`;
  if(id === 'info') return `<div class="card">
      <h2>Stream info</h2>
      <div class="hm-info-title" id="hmTitle">–</div>
      <div class="hint" style="margin-top:0" id="hmGame"></div>
      <div class="row mt"><button type="button" class="btn-sm btn-ghost" id="hmEditInfo">Edit in Broadcast</button></div>
    </div>`;
  if(id === 'actions') return `<div class="card">
      <h2>Quick actions</h2>
      <div class="hm-actions">
        <button type="button" class="btn-gold" id="hmSpin">Spin wheel</button>
        <button type="button" id="hmGiveaway">Giveaway</button>
        <button type="button" id="hmAd">Run ad (60s)</button>
        <button type="button" id="hmMarker">Stream marker</button>
        <button type="button" id="hmShoutout">Shoutout</button>
        <button type="button" id="hmRaid">Raid</button>
      </div>
    </div>`;
  if(id === 'music') return `<div class="card">
      <h2>Now playing</h2>
      <div id="hmMusic"></div>
      <div class="hm-send">
        <input type="text" id="hmSongInput" placeholder="Add a song: name or YouTube link" maxlength="200">
        <button type="button" class="btn-gold" id="hmSongAdd">Add</button>
      </div>
      <div class="hint" id="hmSongMsg" style="min-height:1.2em"></div>
      <div class="row"><button type="button" class="btn-sm btn-ghost" id="hmOpenSr">Open Song Request</button></div>
    </div>`;
  if(id === 'chat') return `<div class="card">
      <h2>Chat</h2>
      <div class="hm-chat" id="hmChat"></div>
      <div class="hm-send">
        <input type="text" id="hmChatInput" placeholder="Send a message to chat" maxlength="500">
        <button type="button" class="btn-gold" id="hmChatSend">Send</button>
      </div>
    </div>`;
  if(id === 'events') return `<div class="card">
      <h2>Recent events</h2>
      <div class="hm-events" id="hmEvents"></div>
    </div>`;
  return '';
}

// Runs each time the widgets are laid out again. Only cards that are on Home
// are wired; the rest are simply not there.
function on(id, ev, fn){ const el = $(id); if(el) el.addEventListener(ev, fn); }
function wireBuiltins(){
  on('hmEditInfo', 'click', () => selectTab('broadcast'));
  on('hmGiveaway', 'click', () => selectTab('giveaway'));
  on('hmSpin', 'click', openWheel);
  on('hmAd', 'click', runAd);
  on('hmMarker', 'click', addMarker);
  on('hmShoutout', 'click', openShoutout);
  on('hmRaid', 'click', openRaid);

  on('hmChatSend', 'click', sendChat);
  on('hmChatInput', 'keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); sendChat(); } });

  // Clicking a tile hides its number (some streamers would rather not watch
  // their numbers live). Saved in settings, so it sticks per profile.
  document.querySelectorAll('#homeRoot .hm-stat').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.stat;
    const hidden = store.settings.homeHidden || (store.settings.homeHidden = {});
    hidden[id] = !hidden[id];
    invoke('save_app_settings', { data: store.settings }).catch(() => {});
    paintStats();
  }));

  on('hmOpenSr', 'click', () => selectTab('songrequest'));
  // The x on an "up next" row. The list is rebuilt every 2 seconds, so the
  // click is caught on the box rather than on each button.
  on('hmMusic', 'click', e => {
    const ctl = e.target && e.target.closest ? e.target.closest('button[data-music]') : null;
    if(ctl){ pressMusic(ctl.dataset.music); return; }
    const b = e.target && e.target.closest ? e.target.closest('button[data-rmq]') : null;
    if(!b) return;
    removeQueuedSong(b.dataset.rmq);
    lastMusicHtml = '';
    paintMusic();
  });
  on('hmSongAdd', 'click', addSong);
  on('hmSongInput', 'keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); addSong(); } });
}

// ── Fetching ─────────────────────────────────────────────────────────────────

function refreshAll(){
  refreshStream();
  refreshCounts();
}

async function refreshStream(){
  if(!store.twitch.connected){ paintAll(); return; }
  try{
    const si = await invoke('twitch_get_stream_info');
    if(si) info = si;
  }catch(e){ /* tiles keep their last value; the header strip shows Twitch problems */ }
  syncTrack();
  if(info.live && typeof info.viewers === 'number'){
    track.viewerSum += info.viewers;
    track.viewerN++;
    saveTrack();
  }
  paintAll();
}

async function refreshCounts(){
  if(!store.twitch.connected) return;
  try{ followers = await invoke('twitch_get_follower_count', { broadcasterId: store.twitch.userId }); }catch(e){}
  try{ subs = await invoke('twitch_get_sub_count'); }catch(e){}
  syncTrack();
  paintStats();
}

// A new stream (a different start time) starts fresh baselines. Baselines
// are filled the first time a count is known for that stream.
function syncTrack(){
  if(info.live && info.started_at && track.key !== info.started_at){
    track = { key: info.started_at, viewerSum:0, viewerN:0, followBase:null, subBase:null };
  }
  const base = info.live ? track : sessionBase;
  if(base.followBase == null && followers != null) base.followBase = followers;
  if(base.subBase == null && subs != null) base.subBase = subs;
  if(info.live) saveTrack();
}

function saveTrack(){
  try{ localStorage.setItem(TRACK_KEY, JSON.stringify(track)); }catch(e){}
}

// Bits come from the recap that recap.js is already recording for this stream.
// It writes to store.recaps on a one-second debounce, so this reads it then.
function bitsOf(r){
  if(!r || !Array.isArray(r.bits)) return 0;
  return r.bits.reduce((n, b) => n + (Number(b.amount) || 0), 0);
}
function bitsThisStream(){
  const c = store.recaps && store.recaps.current;
  if(!c || c.endedAt) return 0;
  return bitsOf(c);
}
function bitsLastStream(){
  const h = store.recaps && store.recaps.history;
  return Array.isArray(h) && h.length ? bitsOf(h[0]) : null;
}

// ── Live events ──────────────────────────────────────────────────────────────

function onChat(e){
  const d = e.detail || {};
  if(!d.message) return;
  chat.push({
    id: d.msg_id || '',
    userId: d.user_id || '',
    name: d.display || d.username || '',
    color: safeColor(d.color),
    text: String(d.message),
    emotes: d.emotes || '',
    action: !!d.action,
  });
  if(chat.length > CHAT_MAX) chat.splice(0, chat.length - CHAT_MAX);
  // Added on its own, so the emotes already showing are not loaded again.
  const box = $('hmChat');
  if(!box || !box.querySelector('.hm-msg')){ paintChat(); return; }
  const stick = atBottom(box);
  box.insertAdjacentHTML('beforeend', chatRow(chat[chat.length - 1]));
  while(box.childElementCount > CHAT_MAX) box.firstElementChild.remove();
  if(stick) toBottom(box);
}

// Moderation removes the message here too, the same as the Broadcast chat.
function onChatClear(e){
  const d = e.detail || {};
  if(d.kind === 'msg' && d.msg_id)        chat = chat.filter(m => m.id !== d.msg_id);
  else if(d.kind === 'user' && d.user_id) chat = chat.filter(m => m.userId !== d.user_id);
  else if(d.kind === 'all')               chat = [];
  else return;
  paintChat();
}

function onGoal(e){
  const d = e.detail || {};
  const name = d.user_name || 'Anonymous';
  const amount = Number(d.amount) || 0;
  let label = '', text = '';
  if(d.kind === 'follow'){ label = 'Follow'; text = name; if(followers != null && !d._test) followers++; }
  else if(d.kind === 'sub'){ label = 'Sub'; text = name + (amount > 1 ? ' (' + amount + ')' : ''); }
  else if(d.kind === 'bits'){ label = 'Bits'; text = name + ' cheered ' + amount; }
  else if(d.kind === 'raid'){ label = 'Raid'; text = name + ' with ' + amount; lastRaider = name; }
  else return;
  events.unshift({ label, text, at: Date.now() });
  if(events.length > EVENTS_MAX) events.length = EVENTS_MAX;
  paintEvents();
  paintStats();
  setTimeout(paintStats, 1500);   // after recap.js has saved the new bits
}

// ── Popups ───────────────────────────────────────────────────────────────────
// Home's own small popups rather than the shared ui.js dialogs: these stay
// open to show progress and the result (or the error) in place, and the wheel
// one has a wheel to watch, which a one-question dialog cannot do.

let modal = null;

function openModal(title, bodyHtml){
  closeModal();
  const scrim = document.createElement('div');
  scrim.className = 'hm-scrim';
  scrim.innerHTML = `<div class="hm-modal" role="dialog" aria-modal="true">
      <div class="hm-modal-head"><b>${esc(title)}</b><button type="button" class="hm-x" title="Close (Esc)">&#x2715;</button></div>
      ${bodyHtml}
      <div class="hm-status" aria-live="polite"></div>
      <div class="hm-btns"></div>
    </div>`;
  document.body.appendChild(scrim);
  const onKey = e => { if(e.key === 'Escape'){ e.preventDefault(); closeModal(); } };
  document.addEventListener('keydown', onKey, true);
  scrim.addEventListener('mousedown', e => { if(e.target === scrim) closeModal(); });
  scrim.querySelector('.hm-x').addEventListener('click', closeModal);
  modal = { scrim, onKey, cleanup: [] };
  return modal;
}

function closeModal(){
  if(!modal) return;
  document.removeEventListener('keydown', modal.onKey, true);
  modal.cleanup.forEach(fn => { try{ fn(); }catch(e){} });
  modal.scrim.remove();
  modal = null;
}

function q(sel){ return modal ? modal.scrim.querySelector(sel) : null; }

function setStatus(text, kind){
  const s = q('.hm-status');
  if(!s) return;
  s.textContent = text || '';
  s.className = 'hm-status' + (kind ? ' ' + kind : '');
}

// buttons: [{ label, primary, onClick }]
function setButtons(buttons){
  const box = q('.hm-btns');
  if(!box) return;
  box.innerHTML = '';
  buttons.forEach(b => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'btn-sm ' + (b.primary ? 'btn-gold' : 'btn-ghost');
    el.textContent = b.label;
    el.addEventListener('click', b.onClick);
    box.appendChild(el);
  });
}

function errText(e){ return String(e && e.message ? e.message : e); }

// Previous, play/pause and next, sent straight to Pear Desktop.
async function pressMusic(cmd){
  try{
    await musicControl(cmd);
  }catch(e){
    setText('hmSongMsg', 'Could not reach Pear Desktop. Check it is open and its API Server plugin is on (' + errText(e) + ').');
  }
}

// ── Wheel popup ──
// Presses the Wheel tab's own Spin button, so the spin goes through exactly
// the same code as spinning there (overlay, sound, chat announcement, winner
// removal). The popup copies the Wheel tab's canvas every frame and shows the
// winner that tab writes out.

function openWheel(){
  openModal('Wheel', `<div class="hm-wheel">
      <div class="hm-wheel-ptr"></div>
      <canvas id="hmWheelCanvas" width="300" height="300"></canvas>
    </div>
    <div class="hm-winner" id="hmWinner"></div>`);
  const m = modal;
  const src = $('wCanvas');
  const dst = q('#hmWheelCanvas');
  const winEl = $('wheelWinner');
  if(!src || !dst || !winEl || !$('wSpinBtn')){
    setStatus('The Wheel tab did not load, so it cannot spin.', 'err');
    setButtons([{ label:'Close', onClick: closeModal }]);
    return;
  }

  const ctx = dst.getContext('2d');
  let raf = 0;
  const frame = () => {
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src, 0, 0, dst.width, dst.height);
    raf = requestAnimationFrame(frame);
  };
  frame();
  m.cleanup.push(() => cancelAnimationFrame(raf));

  // The Wheel tab writes "<name><small>spun by…</small>" when it lands and
  // clears it when a spin starts. Only the name is wanted here.
  const showWinner = () => {
    const first = winEl.childNodes[0];
    const name = first ? (first.textContent || '').trim() : '';
    const w = q('#hmWinner');
    if(w) w.textContent = name ? 'Winner: ' + name : '';
    if(name){ setStatus(''); setButtons(afterSpinButtons()); }
  };
  const mo = new MutationObserver(showWinner);
  mo.observe(winEl, { childList:true, subtree:true, characterData:true });
  m.cleanup.push(() => mo.disconnect());

  spin();
}

function openWheelTab(){ closeModal(); selectTab('wheel'); }

function afterSpinButtons(){
  return [
    { label:'Open Wheel tab', onClick: openWheelTab },
    { label:'Close', onClick: closeModal },
    { label:'Spin again', primary:true, onClick: spin },
  ];
}

function spin(){
  const btn = $('wSpinBtn');
  const w = q('#hmWinner'); if(w) w.textContent = '';
  if(btn.disabled){
    // The Wheel tab disables Spin while a spin is running and when it is empty.
    if(document.querySelector('#wItemList .hint')){
      setStatus('The wheel is empty. Add entries in the Wheel tab first.', 'err');
      setButtons([{ label:'Close', onClick: closeModal }, { label:'Open Wheel tab', primary:true, onClick: openWheelTab }]);
    } else {
      setStatus('Already spinning…');
      setButtons([{ label:'Close', onClick: closeModal }]);
    }
    return;
  }
  setStatus('');
  setButtons([{ label:'Close', onClick: closeModal }]);
  btn.click();
}

// ── Shoutout popup ──

// Two kinds of shoutout, either or both:
//   Twitch shoutout — Twitch's own /shoutout, the on-screen Follow card.
//                     Twitch limits it to one every 2 minutes, and one per
//                     channel per hour.
//   !so command     — the streamer's own !so from the Commands tab, run as if
//                     they typed "!so name" (chat message, overlay picture,
//                     whatever they built). No Twitch limit.
// Which ones are ticked is remembered in settings.
const SO_CMD = '!so';

function openShoutout(){
  const hasCmd = commandExists(SO_CMD);
  const pick = Object.assign({ twitch:true, cmd:true }, store.settings.homeShoutout || {});
  openModal('Shoutout', `<label for="hmSoName">Twitch name to shout out</label>
    <input type="text" id="hmSoName" placeholder="channel name" maxlength="40">
    <label class="checkrow"><input type="checkbox" id="hmSoTwitch"> Twitch shoutout (/shoutout)</label>
    <label class="checkrow"><input type="checkbox" id="hmSoCmd"> My ${SO_CMD} command</label>
    ${hasCmd ? '' : `<div class="hint">You have no ${SO_CMD} command switched on in the Commands tab.</div>`}`);
  const inp = q('#hmSoName');
  const cbTw = q('#hmSoTwitch'), cbCmd = q('#hmSoCmd');
  inp.value = lastRaider || '';
  cbTw.checked = pick.twitch !== false;
  cbCmd.checked = hasCmd && pick.cmd !== false;
  cbCmd.disabled = !hasCmd;

  const remember = () => {
    store.settings.homeShoutout = { twitch: cbTw.checked, cmd: hasCmd ? cbCmd.checked : pick.cmd };
    invoke('save_app_settings', { data: store.settings }).catch(() => {});
  };
  cbTw.addEventListener('change', remember);
  cbCmd.addEventListener('change', remember);

  // Each part reports on its own line, so a Twitch cooldown does not hide
  // that the !so message still went out.
  const go = async () => {
    if(busy.shoutout) return;
    const login = cleanLogin(inp.value);
    if(!login){ setStatus('Type a Twitch name first.', 'err'); return; }
    if(!cbTw.checked && !cbCmd.checked){ setStatus('Tick at least one kind of shoutout.', 'err'); return; }
    busy.shoutout = true;
    setStatus('Sending…');
    const lines = [];
    let failed = false;
    try{
      if(cbCmd.checked){
        try{ await runCommandAsBroadcaster(SO_CMD + ' ' + login); lines.push(SO_CMD + ' ran for ' + login + '.'); }
        catch(e){ failed = true; lines.push(SO_CMD + ': ' + errText(e)); }
      }
      if(cbTw.checked){
        try{
          const u = await lookup(login);
          await invoke('twitch_send_shoutout', { targetId: u.id });
          lines.push('Twitch shoutout sent to ' + u.name + '.');
        }catch(e){ failed = true; lines.push('Twitch shoutout: ' + errText(e)); }
      }
      setStatus(lines.join('\n'), failed ? 'err' : 'ok');
      if(!failed) setButtons([{ label:'Done', primary:true, onClick: closeModal }]);
    }finally{ busy.shoutout = false; }
  };
  inp.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); go(); } });
  setButtons([{ label:'Cancel', onClick: closeModal }, { label:'Shout out', primary:true, onClick: go }]);
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}

// ── Raid popup ──
// Same two steps as Broadcast: look the channel up, then confirm, because a
// raid moves your viewers once Twitch's countdown ends.

function openRaid(){
  openModal('Raid', `<label for="hmRaidName">Channel to raid</label>
    <input type="text" id="hmRaidName" placeholder="channel name" maxlength="40">`);
  const inp = q('#hmRaidName');
  let target = null;

  const askFirst = () => setButtons([{ label:'Cancel', onClick: closeModal }, { label:'Next', primary:true, onClick: check }]);

  const check = async () => {
    if(busy.raid) return;
    const login = cleanLogin(inp.value);
    if(!login){ setStatus('Type a channel name first.', 'err'); return; }
    busy.raid = true;
    setStatus('Looking up ' + login + '…');
    try{
      target = await lookup(login);
      setStatus('Raid ' + target.name + '? Twitch shows a 90-second countdown before your viewers are moved.');
      setButtons([{ label:'Back', onClick: () => { target = null; setStatus(''); askFirst(); } },
                  { label:'Start raid', primary:true, onClick: start }]);
    }catch(e){ setStatus(errText(e), 'err'); }
    finally{ busy.raid = false; }
  };

  const start = async () => {
    if(busy.raid || !target) return;
    busy.raid = true;
    try{
      await invoke('twitch_start_raid', { targetId: target.id });
      setStatus('Raiding ' + target.name + '. The countdown has started.', 'ok');
      setButtons([{ label:'Cancel raid', onClick: cancel }, { label:'Done', primary:true, onClick: closeModal }]);
    }catch(e){ setStatus(errText(e), 'err'); }
    finally{ busy.raid = false; }
  };

  const cancel = async () => {
    try{
      await invoke('twitch_cancel_raid');
      setStatus('Raid cancelled.', 'ok');
      setButtons([{ label:'Done', primary:true, onClick: closeModal }]);
    }catch(e){ setStatus(errText(e), 'err'); }
  };

  inp.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); if(!target) check(); } });
  inp.addEventListener('input', () => { if(target){ target = null; setStatus(''); askFirst(); } });
  askFirst();
  setTimeout(() => inp.focus(), 0);
}

function cleanLogin(v){ return String(v || '').trim().replace(/^@/, '').toLowerCase(); }

async function lookup(login){
  const u = await invoke('twitch_get_user_by_login', { login });
  if(!u || !u.id) throw new Error('Could not find a Twitch channel called ' + login + '.');
  return { id: String(u.id), name: u.display_name || u.login || login };
}

// ── Other actions ────────────────────────────────────────────────────────────

async function guarded(id, btn, fn){
  if(busy[id]) return;
  busy[id] = true;
  if(btn) btn.disabled = true;
  try{ await fn(); }
  catch(e){ toast(errText(e), 'err'); }
  finally{ busy[id] = false; if(btn) btn.disabled = false; }
}

function runAd(){
  return guarded('ad', $('hmAd'), async () => {
    const ok = await uiConfirm('Run a 60 second ad break now?', { okText: 'Run ad' });
    if(!ok) return;
    await invoke('twitch_start_commercial', { length: 60 });
    toast('Ad break started.', 'ok');
  });
}

function addMarker(){
  return guarded('marker', $('hmMarker'), async () => {
    await invoke('twitch_create_stream_marker', { description: 'Marked from SPARK Home' });
    toast('Stream marker added.', 'ok');
  });
}

// Quick add goes through Song Request's own "Queue" box path, as the host, so
// it skips cooldowns and per-viewer limits. A name is searched on YouTube
// Music, which can take a few seconds.
async function addSong(){
  const inp = $('hmSongInput');
  if(!inp) return;
  const text = (inp.value || '').trim();
  if(!text || busy.song) return;
  busy.song = true;
  const btn = $('hmSongAdd'); if(btn) btn.disabled = true;
  setText('hmSongMsg', 'Looking for that song…');
  try{
    const ok = await quickAddSong(text);
    if(ok){ inp.value = ''; setText('hmSongMsg', 'Added to the queue.'); }
    else setText('hmSongMsg', 'Could not add that one. It may not have been found, be blocked, or the queue may be full.');
  }catch(e){ setText('hmSongMsg', errText(e)); }
  finally{ busy.song = false; if(btn) btn.disabled = false; lastMusicHtml = ''; paintMusic(); }
}

function sendChat(){
  const inp = $('hmChatInput');
  if(!inp) return;
  const text = (inp.value || '').trim();
  if(!text) return;
  return guarded('chat', $('hmChatSend'), async () => {
    await invoke('twitch_send_chat_message', { message: text });
    inp.value = '';
  });
}

// ── Painting ─────────────────────────────────────────────────────────────────

function paintAll(){
  paintStats();
  paintInfo();
  paintUptime();
  paintMusic();
  paintChat();
  paintEvents();
}

function fmtNum(n){ return (n == null || isNaN(n)) ? '–' : Number(n).toLocaleString(); }

// "+3 this stream", "no change this stream", "−2 this stream".
function deltaText(cur, base, suffix){
  if(cur == null || base == null) return { text:'', cls:'' };
  const d = cur - base;
  if(d === 0) return { text:'no change ' + suffix, cls:'' };
  return { text:(d > 0 ? '+' : '−') + Math.abs(d).toLocaleString() + ' ' + suffix, cls: d > 0 ? 'up' : 'down' };
}

function paintTile(id, value, delta){
  const hidden = !!(store.settings.homeHidden && store.settings.homeHidden[id]);
  const tile = document.querySelector('#homeRoot .hm-stat[data-stat="' + id + '"]');
  if(tile) tile.classList.toggle('off', hidden);
  setText('hmV-' + id, hidden ? '–' : value);
  const d = $('hmD-' + id);
  if(d){
    d.textContent = hidden ? '' : ((delta && delta.text) || '');
    d.className = 'd' + (delta && delta.cls && !hidden ? ' ' + delta.cls : '');
  }
}

function paintStats(){
  const on = store.twitch.connected;
  const live = on && info.live;
  const base = info.live ? track : sessionBase;
  const suffix = info.live ? 'this stream' : 'since SPARK opened';

  const avg = live && track.viewerN ? Math.round(track.viewerSum / track.viewerN) : null;
  paintTile('viewers', live ? fmtNum(info.viewers) : (on ? 'Offline' : '–'),
            { text: avg != null ? 'avg ' + avg.toLocaleString() : '' });

  paintTile('followers', on ? fmtNum(followers) : '–', on ? deltaText(followers, base.followBase, suffix) : null);
  paintTile('subs',      on ? fmtNum(subs) : '–',      on ? deltaText(subs, base.subBase, suffix) : null);

  // Compared with the last finished stream, and only while live: offline the
  // count is 0 and "−1,200 vs last stream" would be noise.
  const bits = bitsThisStream();
  const last = bitsLastStream();
  paintTile('bits', fmtNum(bits), live && last != null ? deltaText(bits, last, 'vs last stream') : null);
}

function paintInfo(){
  setText('hmTitle', info.title || (store.twitch.connected ? 'No title set' : 'Connect Twitch in Settings to see your stream here.'));
  setText('hmGame', info.game ? 'Category: ' + info.game : '');
}

function uptimeText(){
  const t = Date.parse(info.started_at || '');
  if(!info.live || !t) return '';
  let s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60);   s -= m * 60;
  return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function paintUptime(){
  const up = uptimeText();
  const pill = $('livePill');
  if(pill){
    pill.classList.toggle('on', !!info.live);
    setText('livePillText', info.live ? 'LIVE ' + up : 'Offline');
  }
  setText('hmSub', info.live ? 'Live for ' + up + '.' : 'Not live right now.');
}

function fmtClock(sec){
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

// Only redrawn when something visible changed, so the 2-second refresh does
// not keep rebuilding the box for nothing.
let lastMusicHtml = '';
function paintMusic(){
  const box = $('hmMusic');
  if(!box) return;
  let s = null;
  try{ s = songSnapshot(); }catch(e){}
  let html;
  const playing = !!(s && s.playing);
  const controls = `<div class="hm-np-ctl">
      <button type="button" class="btn-sm btn-ghost" data-music="previous" title="Previous song" aria-label="Previous song">&#9198;</button>
      <button type="button" class="btn-sm" data-music="${playing ? 'pause' : 'play'}" title="${playing ? 'Pause' : 'Play'}">${playing ? '&#9208; Pause' : '&#9654; Play'}</button>
      <button type="button" class="btn-sm btn-ghost" data-music="next" title="Next song" aria-label="Next song">&#9197;</button>
    </div>`;
  const rows = list => list.map((x, i) =>
    `<div class="hm-np-row"><span class="n">${i + 1}</span><span class="t">${esc(x.title)}</span><span class="r">${esc(x.requester || '')}</span>`
    + `<button type="button" class="hm-np-x" data-rmq="${esc(x.id)}" title="Remove from queue">&#x2715;</button></div>`).join('');
  if(!s || !s.title){
    const q = (s && s.upcoming) || [];
    html = `<div class="hm-empty">Nothing playing. Connect Pear Desktop in Song Request to see your music here.</div>`
      + controls
      + (q.length ? `<div class="hm-np-q">In the queue</div>${rows(q.slice(0, UPCOMING_MAX))}` : '');
  } else {
    const pct = s.duration ? Math.min(100, Math.round(100 * s.position / s.duration)) : 0;
    const all = s.upcoming || [];
    const up = all.slice(0, UPCOMING_MAX);
    const more = all.length - up.length;
    html = `<div class="hm-np-title">${esc(s.title)}</div>
      <div class="hint" style="margin-top:2px">${esc(s.artist || '')}${s.requester ? ' · requested by ' + esc(s.requester) : ''}${s.playing ? '' : ' · paused'}</div>
      <div class="hm-np-bar"><div style="width:${pct}%"></div></div>
      <div class="hm-np-time"><span>${fmtClock(s.position)}</span><span>${fmtClock(s.duration)}</span></div>
      ${controls}
      <div class="hm-np-q">${up.length ? 'Up next' : 'Nothing queued'}</div>
      ${rows(up)}
      ${more > 0 ? `<div class="hint">and ${more} more</div>` : ''}`;
  }
  if(html === lastMusicHtml) return;
  lastMusicHtml = html;
  box.innerHTML = html;
}

const atBottom = box => box.scrollHeight - box.scrollTop - box.clientHeight < 40;
// An emote's width is only known once it has loaded, which can add a line.
function toBottom(box){
  const go = () => { box.scrollTop = box.scrollHeight; };
  go();
  box.querySelectorAll('img').forEach(i => { if(!i.complete) i.addEventListener('load', go, { once:true }); });
}
const chatRow = m => `<div class="hm-msg"><span class="who" style="color:${m.color}">${esc(m.name)}</span> `
  + `<span${m.action ? ' style="font-style:italic"' : ''}>${chatHtml(m.text, m.emotes)}</span></div>`;

function paintChat(){
  const box = $('hmChat');
  if(!box) return;
  if(!chat.length){ box.innerHTML = '<div class="hm-empty">Chat messages show up here as they come in.</div>'; return; }
  // Stay pinned to the newest message unless the user has scrolled up to read.
  const stick = atBottom(box);
  box.innerHTML = chat.map(chatRow).join('');
  if(stick) toBottom(box);
}

function paintEvents(){
  const box = $('hmEvents');
  if(!box) return;
  if(!events.length){ box.innerHTML = '<div class="hm-empty">Follows, subs, cheers and raids show up here.</div>'; return; }
  box.innerHTML = events.map(ev =>
    `<div class="hm-ev"><span class="kind">${ev.label}</span><span>${esc(ev.text)}</span>`
    + `<span class="when">${timeAgo(ev.at)}</span></div>`
  ).join('');
}

function timeAgo(at){
  const s = Math.floor((Date.now() - at) / 1000);
  if(s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if(m < 60) return m + 'm ago';
  return Math.floor(m / 60) + 'h ago';
}

function setText(id, text){ const el = $(id); if(el) el.textContent = text; }

// Chat colours come from Twitch, but they end up inside a style attribute, so
// only a plain #rgb / #rrggbb value is let through.
function safeColor(c){
  return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(String(c || '')) ? c : 'var(--gold-ink)';
}
