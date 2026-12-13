// ── Overlays on stream ───────────────────────────────────────────────────────
// Switches an overlay off on stream without taking it out of OBS or off a
// Master Overlay. An overlay that is off hides itself in every browser source
// that shows it, its boxes on every Master Overlay included, until it is
// switched back on. SPARK's own previews still show it.
//
// settings.overlayHidden = { tool: true }   overlays that are off
// settings.overlayCmd    = { enabled, name, who, reply }
//
// The chat command (default !overlay) switches them from chat:
//   !overlay goals off     !overlay chat on     !overlay all off
// "who" is the lowest role allowed to use it: broadcaster, mod, vip, sub,
// follower or viewer. Every role above it can use it too.

import { store } from './store.js';
import { $, esc } from './utils.js';

const { invoke } = window.__TAURI__.core;

export const OVERLAY_DEFS = [
  { id:'wheel',      label:'Wheel',            words:['wheel','spin'] },
  { id:'giveaway',   label:'Giveaway',         words:['giveaway','giveaways'] },
  { id:'timers',     label:'Timers',           words:['timers','timer'] },
  { id:'tasks',      label:'Tasks',            words:['tasks','task','todo','cowork'] },
  { id:'pomodoro',   label:'Pomodoro',         words:['pomodoro','pomo'] },
  { id:'goals',      label:'Goals',            words:['goals','goal'] },
  { id:'checkins',   label:'Check-ins',        words:['checkins','checkin','check-ins','check-in'] },
  { id:'nowplaying', label:'Now Playing',      words:['nowplaying','np','music','song'] },
  { id:'srqueue',    label:'Song queue',       words:['srqueue','queue','songqueue'] },
  { id:'chat',       label:'Chat',             words:['chat'] },
  { id:'counters',   label:'Counters',         words:['counters','counter'] },
  { id:'credits',    label:'Credits',          words:['credits'] },
  { id:'commands',   label:'Commands popups',  words:['commands','popups','popup'] },
  { id:'diy',        label:'D.I.Y widgets',    words:['diy','widgets','widget'] },
];

const WHO = [
  { v:'broadcaster', l:'Broadcaster only' },
  { v:'mod',         l:'Mods and up' },
  { v:'vip',         l:'VIPs and up' },
  { v:'sub',         l:'Subs and up' },
  { v:'follower',    l:'Followers and up' },
  { v:'viewer',      l:'Everyone' },
];

export function labelOfOverlay(id){
  return (OVERLAY_DEFS.find(d => d.id === id) || {}).label || id;
}

function hiddenMap(){
  const s = store.settings;
  if(!s.overlayHidden || typeof s.overlayHidden !== 'object') s.overlayHidden = {};
  return s.overlayHidden;
}
function cmdCfg(){
  const s = store.settings;
  if(!s.overlayCmd || typeof s.overlayCmd !== 'object') s.overlayCmd = {};
  const c = s.overlayCmd;
  if(c.enabled === undefined) c.enabled = true;
  if(!c.name) c.name = '!overlay';
  if(!WHO.some(w => w.v === c.who)) c.who = 'mod';
  if(c.reply === undefined) c.reply = true;
  return c;
}

export function overlayHidden(id){ return hiddenMap()[id] === true; }

// Only the overlays that are off go to the overlay server.
function sendHidden(){
  const out = {};
  const m = hiddenMap();
  Object.keys(m).forEach(k => { if(m[k] === true) out[k] = true; });
  invoke('set_overlay_hidden', { hidden: out }).catch(err => {
    console.warn('set_overlay_hidden failed:', err);
  });
}
function saveSettings(){
  invoke('save_app_settings', { data: store.settings }).catch(()=>{});
}
function announce(){
  window.dispatchEvent(new CustomEvent('spark-overlays-hidden'));
}

// Switches one overlay, or several at once, on or off on stream.
export function setOverlaysHidden(ids, off){
  const m = hiddenMap();
  ids.forEach(id => { if(off) m[id] = true; else delete m[id]; });
  sendHidden();
  saveSettings();
  announce();
}
export function setOverlayHidden(id, off){ setOverlaysHidden([id], off); }

// ── Chat command ─────────────────────────────────────────────────────────────

async function permitted(tier, d){
  if(d.is_broadcaster) return true;
  if(tier === 'broadcaster') return false;
  if(d.is_mod) return true;
  if(tier === 'mod') return false;
  if(d.is_vip) return true;
  if(tier === 'vip') return false;
  if(d.is_sub) return true;
  if(tier === 'sub') return false;
  if(tier === 'follower'){
    try{ return await invoke('twitch_check_follower', { userId: d.user_id, broadcasterId: store.twitch.userId }); }
    catch(e){ return false; }
  }
  return true;
}

function findOverlay(word){
  const w = String(word || '').toLowerCase().replace(/[^a-z0-9.-]/g, '');
  if(!w) return null;
  return OVERLAY_DEFS.find(d => d.id === w || d.words.includes(w) || d.label.toLowerCase().replace(/[^a-z0-9.-]/g, '') === w) || null;
}

const ON_WORDS  = ['on', 'show', 'enable', 'enabled', 'start'];
const OFF_WORDS = ['off', 'hide', 'disable', 'disabled', 'stop'];

let lastReplyAt = 0;
function reply(text){
  const c = cmdCfg();
  if(!c.reply) return;
  // One reply every 2 seconds at most, so a spammed command cannot flood chat.
  const now = Date.now();
  if(now - lastReplyAt < 2000) return;
  lastReplyAt = now;
  invoke('twitch_send_chat_message', { message: text }).catch(()=>{});
}

function usage(){
  return 'Use ' + cmdCfg().name + ' <overlay> on or off. Overlays: ' + OVERLAY_DEFS.map(d => d.words[0]).join(', ') + ', or all.';
}

async function onChat(e){
  const d = e.detail || {};
  const c = cmdCfg();
  if(!c.enabled) return;
  const parts = String(d.message || '').trim().split(/\s+/);
  const name = c.name.trim().toLowerCase();
  if(!parts[0] || parts[0].toLowerCase() !== name) return;
  if(!(await permitted(c.who, d))) return;

  const a = (parts[1] || '').toLowerCase();
  const b = (parts[2] || '').toLowerCase();
  // Either order works: "!overlay goals off" or "!overlay off goals".
  let target = a, state = b;
  if(ON_WORDS.includes(a) || OFF_WORDS.includes(a)){ target = b; state = a; }
  const off = OFF_WORDS.includes(state) ? true : ON_WORDS.includes(state) ? false : null;

  if(!target || off === null){ reply(usage()); return; }

  if(target === 'all' || target === 'everything'){
    setOverlaysHidden(OVERLAY_DEFS.map(x => x.id), off);
    reply(off ? 'Every overlay is off.' : 'Every overlay is back on.');
    return;
  }
  const def = findOverlay(target);
  if(!def){ reply('No overlay called "' + target.slice(0, 30) + '". ' + usage()); return; }
  setOverlayHidden(def.id, off);
  reply(def.label + (off ? ' overlay is off.' : ' overlay is back on.'));
}

// ── Settings card ────────────────────────────────────────────────────────────

export function renderOverlaySwitchCard(host){
  if(!host) return;
  const c = cmdCfg();
  const m = hiddenMap();
  host.innerHTML = `
    <h2>Overlays on Stream</h2>
    <div class="hint" style="margin-bottom:10px">Untick an overlay to hide it on stream. It stays in OBS and on your Master Overlays and comes back when you tick it again. SPARK's own previews still show it.</div>
    <div id="ovSwList" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 12px">
      ${OVERLAY_DEFS.map(d => `<label class="checkrow" style="margin:0"><input type="checkbox" class="ov-sw" data-id="${esc(d.id)}"${m[d.id] === true ? '' : ' checked'}> ${esc(d.label)}</label>`).join('')}
    </div>
    <div class="row mt" style="gap:8px;flex-wrap:wrap">
      <button type="button" class="btn-sm btn-ghost" id="ovSwAllOn">All on</button>
      <button type="button" class="btn-sm btn-ghost" id="ovSwAllOff">All off</button>
    </div>
    <div style="font-weight:700;margin:16px 0 6px">Chat command</div>
    <label class="checkrow"><input type="checkbox" id="ovCmdOn"${c.enabled ? ' checked' : ''}> Let chat switch overlays on and off</label>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-items:end">
      <div><label for="ovCmdName">Command</label><input type="text" id="ovCmdName" value="${esc(c.name)}" maxlength="30"></div>
      <div><label for="ovCmdWho">Who can use it</label><select id="ovCmdWho">${WHO.map(w => `<option value="${w.v}"${c.who === w.v ? ' selected' : ''}>${w.l}</option>`).join('')}</select></div>
    </div>
    <label class="checkrow mt"><input type="checkbox" id="ovCmdReply"${c.reply ? ' checked' : ''}> Reply in chat</label>
    <div class="hint" id="ovCmdHelp"></div>
    <div class="warn" id="ovCmdWarn" style="display:none;margin-top:8px">Everyone can switch your overlays off. Anyone in chat could hide them mid-stream.</div>`;

  const help = () => {
    const n = esc(cmdCfg().name);
    $('ovCmdHelp').innerHTML = `Type <code>${n} goals off</code> or <code>${n} chat on</code>. <code>${n} all off</code> switches every overlay. The names to use: ${OVERLAY_DEFS.map(d => '<code>' + esc(d.words[0]) + '</code>').join(', ')}.`;
    $('ovCmdWarn').style.display = cmdCfg().who === 'viewer' ? '' : 'none';
  };
  help();

  host.querySelectorAll('input.ov-sw').forEach(cb => cb.addEventListener('change', () => {
    setOverlayHidden(cb.dataset.id, !cb.checked);
  }));
  $('ovSwAllOn').addEventListener('click', () => setOverlaysHidden(OVERLAY_DEFS.map(x => x.id), false));
  $('ovSwAllOff').addEventListener('click', () => setOverlaysHidden(OVERLAY_DEFS.map(x => x.id), true));
  $('ovCmdOn').addEventListener('change', e => { cmdCfg().enabled = e.target.checked; saveSettings(); });
  $('ovCmdReply').addEventListener('change', e => { cmdCfg().reply = e.target.checked; saveSettings(); });
  $('ovCmdWho').addEventListener('change', e => { cmdCfg().who = e.target.value; saveSettings(); help(); });
  $('ovCmdName').addEventListener('change', e => {
    let v = e.target.value.trim().split(/\s+/)[0] || '!overlay';
    if(!v.startsWith('!')) v = '!' + v;
    e.target.value = v;
    cmdCfg().name = v;
    saveSettings(); help();
  });
}

function syncCard(){
  const m = hiddenMap();
  document.querySelectorAll('#ovSwList input.ov-sw').forEach(cb => { cb.checked = m[cb.dataset.id] !== true; });
}

// For the Command Manual.
export function overlayCmdInfo(){
  const c = cmdCfg();
  return { enabled: !!c.enabled, name: c.name, who: c.who };
}

export function initOverlaySwitch(){
  cmdCfg();
  // The overlay server keeps this in memory only, so it goes on every launch.
  sendHidden();
  window.addEventListener('spark-chat', onChat);
  window.addEventListener('spark-overlays-hidden', syncCard);
}
