// Header status strip, Setup checklist and Simulate menu.
//
// The strip shows, at a glance, whether each moving part SPARK depends on is
// working: the Twitch account, the chat reader, the bot, Pear Desktop and the
// overlays open in OBS. The Twitch pill itself is driven by app.js
// (setHeaderStatus); everything else is kept current here.

import { store } from './store.js';
import { selectTab } from './tab-chrome.js';
import { esc } from './utils.js';
import { toast } from './ui.js';
import { reconnectPear } from './songrequest-tab.js';
import { goalTestsOn, clearGoalTests } from './goals-tab.js';

const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);

let pearSeen = false;
const state = {
  chat:     { connected: false, error: '' },
  bot:      { connected: false, login: '', error: '' },
  pear:     { kind: '', msg: '' },
  overlays: 0,
};

function setPill(dotId, textId, kind, text, title){
  const d = $(dotId), t = $(textId);
  if(d) d.className = 'dot' + (kind ? ' ' + kind : '');
  if(t) t.textContent = text;
  if(title && t && t.parentElement) t.parentElement.title = title;
}

function paint(){
  // Chat
  if(!store.twitch.connected){
    setPill('hsChatDot', 'hsChatText', '', 'Chat', 'Chat reader: waiting for the Twitch account.');
  } else if(state.chat.connected){
    setPill('hsChatDot', 'hsChatText', 'on', 'Chat', 'Chat reader is connected.');
  } else {
    setPill('hsChatDot', 'hsChatText', state.chat.error ? 'err' : 'wait', 'Chat',
      state.chat.error || 'Chat reader is connecting…');
  }
  // Bot
  if(state.bot.connected){
    setPill('hsBotDot', 'hsBotText', state.bot.error ? 'err' : 'on', 'Bot',
      state.bot.error || ('Bot account @' + state.bot.login + ' is connected.'));
  } else {
    setPill('hsBotDot', 'hsBotText', '', 'Bot', 'No bot account. Optional: SPARK speaks as you.');
  }
  // Pear. Red only when it was working this session and then dropped; Pear not
  // running at all is normal for anyone not taking song requests.
  const pk = state.pear.kind;
  if(pk === 'on') pearSeen = true;
  setPill('hsPearDot', 'hsPearText', pk === 'on' ? 'on' : (pk === 'err' && pearSeen) ? 'err' : pk === 'wait' ? 'wait' : '', 'Pear',
    state.pear.msg || 'Pear Desktop is not connected. Only needed for song requests.');
  // Overlays
  const busy = Date.now() - refusedAt < 60 * 1000;
  setPill('hsOverlayDot', 'hsOverlayText', busy ? 'err' : state.overlays > 0 ? 'on' : '', 'Overlays: ' + state.overlays,
    busy
      ? 'Too many overlay connections at once. A browser source in OBS may be stuck reloading: refresh your SPARK browser sources in OBS.'
      : state.overlays > 0
      ? state.overlays + ' SPARK overlay' + (state.overlays === 1 ? ' is' : 's are') + ' open in OBS right now.'
      : 'No SPARK overlays are open in OBS right now.');
  renderSetup();
}

async function refreshBot(){
  try{
    const b = await invoke('twitch_bot_status');
    state.bot = { connected: !!b.connected, login: b.login || '', error: b.error || '' };
  }catch(e){}
}

// Rust turns overlay connections away once too many are open at once. When
// that count goes up, the Overlays pill turns red for a minute and a warning
// shows (at most once every 5 minutes).
let refusedSeen = null;
let refusedAt = 0;
let refusedWarnAt = 0;
async function refreshOverlays(){
  try{ state.overlays = Number(await invoke('overlay_client_count')) || 0; }catch(e){}
  try{
    const n = Number(await invoke('overlay_refused_count')) || 0;
    if(refusedSeen !== null && n > refusedSeen){
      refusedAt = Date.now();
      if(refusedAt - refusedWarnAt > 5 * 60 * 1000){
        refusedWarnAt = refusedAt;
        toast('Too many SPARK overlay connections are open at once, so some had to wait. A browser source in OBS may be stuck reloading.\nIn OBS, right-click your SPARK browser sources and choose Refresh, and remove any duplicates.', 'warn', 15000);
      }
    }
    refusedSeen = n;
  }catch(e){}
}

// ── Setup checklist ───────────────────────────────────────────────────────────

function steps(){
  const cid = (store.twitch_tokens && store.twitch_tokens.client_id) || store.twitch.clientId
    || (($('settTwClientId') || {}).value || '').trim();
  return [
    { done: !!cid, title: 'Add your Twitch Client ID',
      hint: 'Settings > Twitch Connection > "How do I get a Client ID?" walks through it (about 2 minutes).', tab: 'settings' },
    { done: !!store.twitch.connected, title: 'Connect your Twitch account',
      hint: 'Turns on redeems, follows, subs and everything else that reacts to your channel.', tab: 'settings' },
    { done: !!state.chat.connected, title: 'Chat reader connected',
      hint: state.chat.error || 'Connects by itself once Twitch is connected. Needed for ! commands and the chat overlay.', tab: 'settings' },
    { done: state.bot.connected, optional: true, title: 'Bot account',
      hint: 'Lets SPARK talk in chat under a separate name. Make the bot a moderator in your channel.', tab: 'settings' },
    { done: state.pear.kind === 'on', optional: true, title: 'Pear Desktop for song requests',
      hint: 'Open Pear, turn on its API Server plugin, set Auth to None.', tab: 'songrequest' },
    { done: state.overlays > 0, title: 'Add an overlay to OBS',
      hint: 'Copy the URL at the bottom of any tab, then in OBS add a Browser Source and paste it. Ticks itself when OBS connects.', tab: 'wheel' },
  ];
}

let setupSig = '';
function renderSetup(force){
  const box = document.querySelector('#setupModal .setup-box');
  if(!box || !$('setupModal').classList.contains('open')) return;
  const list = steps();
  // Redrawn only when a step changes, so the box does not flicker every poll.
  const sig = JSON.stringify(list.map(x => [x.done, x.hint]));
  if(!force && sig === setupSig) return;
  setupSig = sig;
  const need = list.filter(s => !s.optional);
  const doneCount = need.filter(s => s.done).length;
  box.innerHTML =
    '<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">'
    + '<h2 style="margin:0;font-size:1.05rem;flex:1">Set up SPARK</h2>'
    + '<span style="font-size:.8rem;color:var(--muted)">' + doneCount + ' of ' + need.length + ' done</span></div>'
    + '<div class="hint" style="margin-bottom:8px">Ticks update by themselves as each part starts working.</div>'
    + list.map((s, i) =>
      '<div class="setup-step' + (s.done ? ' done' : '') + '">'
      + '<div class="setup-tick">' + (s.done ? '&#10003;' : (i + 1)) + '</div>'
      + '<div class="setup-body"><div class="setup-title">' + esc(s.title) + (s.optional ? '<span class="setup-opt">OPTIONAL</span>' : '') + '</div>'
      + '<div class="setup-hint">' + esc(s.hint) + '</div></div>'
      + (s.done ? '' : '<button type="button" class="btn-sm" data-setup-go="' + esc(s.tab) + '">Go</button>')
      + '</div>').join('')
    + '<div class="row mt" style="justify-content:space-between;align-items:center">'
    + '<label class="checkrow" style="margin:0"><input type="checkbox" id="setupNoAuto"' + (store.settings.setupDismissed ? ' checked' : '') + '> Don\'t open this on start-up</label>'
    + '<button type="button" class="btn-sm btn-gold" id="setupClose">Close</button></div>';

  box.querySelectorAll('[data-setup-go]').forEach(b => b.addEventListener('click', () => {
    closeSetup();
    selectTab(b.dataset.setupGo);
  }));
  $('setupClose').addEventListener('click', closeSetup);
  $('setupNoAuto').addEventListener('change', e => {
    store.settings.setupDismissed = e.target.checked;
    invoke('save_app_settings', { data: store.settings }).catch(() => {});
  });
}

function openSetup(){
  $('setupModal').classList.add('open');
  renderSetup(true);
}
function closeSetup(){ $('setupModal').classList.remove('open'); }

// ── Simulate ──────────────────────────────────────────────────────────────────
// Sends fake events through the same paths real Twitch events take, so every
// overlay, alert and command can be tried without going live. Simulated
// redeems carry a "test-" id, which refund and fulfil calls skip.

let simRewards = [];

function simName(){ return (($('simName') || {}).value || '').trim() || 'TestViewer'; }
function simCounts(){ return !!(($('simCount') || {}).checked); }

function fire(type, detail){
  if(!simCounts()) detail._test = true;
  window.dispatchEvent(new CustomEvent(type, { detail }));
}

// extra: what sets some subs apart, { resub:true } or { gift:true }.
function simGoal(kind, amount, extra, label){
  const name = simName();
  fire('spark-goal', Object.assign({ kind, user_name: name, user_id: 'test-' + name.toLowerCase(), amount }, extra));
  toast('Simulated ' + (label || kind) + (amount > 1 ? ' (' + amount + ')' : '') + ' from ' + name + '.', 'ok', 2500);
}

function simRedeem(){
  const sel = $('simReward');
  const rid = sel ? sel.value : '';
  if(!rid){ toast('Pick a reward first. Rewards load once Twitch is connected.', 'warn'); return; }
  const reward = simRewards.find(r => r.id === rid) || {};
  const name = simName();
  fire('spark-redeem', {
    redemption_id: 'test-' + Date.now(),
    reward_id: rid, reward_title: reward.title || '',
    user_id: 'test-' + name.toLowerCase(), user_name: name, user_login: name.toLowerCase(),
    user_input: ($('simInput') || {}).value || '',
  });
  toast('Simulated redeem "' + (reward.title || rid) + '" from ' + name + '.', 'ok', 2500);
}

// Each press moves a pretend Hype Train up one level: the first press starts
// it at level 1. It ends on its own after a minute without a press, so the next
// test starts a fresh train. Only the app's own listeners hear it (Commands
// triggers); the D.I.Y overlay is fed from Twitch's side and does not.
const simHype = { level: 0, endTimer: null };
function simHypeTrain(){
  clearTimeout(simHype.endTimer);
  const phase = simHype.level === 0 ? 'begin' : 'progress';
  simHype.level++;
  fire('spark-hypetrain', { _phase: phase, id: 'test-train', level: simHype.level, total: simHype.level * 500, goal: (simHype.level + 1) * 500 });
  toast('Simulated Hype Train ' + (phase === 'begin' ? 'start' : 'level ' + simHype.level) + '.', 'ok', 2500);
  simHype.endTimer = setTimeout(() => {
    fire('spark-hypetrain', { _phase: 'end', id: 'test-train', level: simHype.level });
    simHype.level = 0;
  }, 60000);
}

function simChat(){
  const text = (($('simChatText') || {}).value || '').trim();
  if(!text){ toast('Type a chat line first.', 'warn'); return; }
  const role = ($('simRole') || {}).value || 'viewer';
  const name = simName();
  fire('spark-chat', {
    username: name.toLowerCase(), display: name, user_id: 'test-' + name.toLowerCase(),
    msg_id: 'test-' + Date.now(), message: text, action: false,
    is_mod: role === 'mod', is_sub: role === 'sub', is_vip: role === 'vip', is_broadcaster: role === 'broadcaster',
    color: '#9146FF', emotes: '',
  });
}

function showClear(){ $('simClearRow').style.display = goalTestsOn() ? '' : 'none'; }

async function openSim(anchor){
  const menu = $('simMenu');
  if(menu.classList.contains('open')){ menu.classList.remove('open'); return; }
  if(store.twitch.connected){
    try{ const r = await invoke('twitch_get_rewards'); simRewards = (r && r.rewards) || []; }catch(e){ simRewards = []; }
  }
  menu.innerHTML =
    '<div style="font-weight:700;margin-bottom:4px">Simulate an event</div>'
    + '<div class="hint" style="margin:0 0 6px">Runs alerts, overlays and commands as if it came from Twitch. Chat replies are real and appear in your chat.</div>'
    + '<div class="sim-row"><input type="text" id="simName" placeholder="Viewer name" value="TestViewer"></div>'
    + '<div class="sim-grid">'
    + '<button type="button" class="btn-sm" data-sim="follow">Follow</button>'
    + '<button type="button" class="btn-sm" data-sim="sub">Sub</button>'
    + '<button type="button" class="btn-sm" data-sim="resub">Resub</button>'
    + '<button type="button" class="btn-sm" data-sim="gift">5 gift subs</button>'
    + '<button type="button" class="btn-sm" data-sim="bits">100 bits</button>'
    + '<button type="button" class="btn-sm" data-sim="raid">Raid (25)</button>'
    + '<button type="button" class="btn-sm" data-sim="hype">Hype Train +1</button>'
    + '</div>'
    + '<div class="sim-row" id="simClearRow"><span class="hint" style="flex:1;margin:0">Your goals are showing test numbers.</span><button type="button" class="btn-sm" id="simClear">Clear test</button></div>'
    + '<div class="sim-row"><select id="simReward">'
    + (simRewards.length
        ? '<option value="">(pick a reward)</option>' + simRewards.map(r => '<option value="' + esc(r.id) + '">' + esc(r.title) + '</option>').join('')
        : '<option value="">(connect Twitch to list rewards)</option>')
    + '</select></div>'
    + '<div class="sim-row"><input type="text" id="simInput" placeholder="Redeem text (optional)"><button type="button" class="btn-sm" data-sim="redeem">Redeem</button></div>'
    + '<div class="sim-row"><select id="simRole" style="flex:0 0 110px"><option value="viewer">Viewer</option><option value="sub">Sub</option><option value="vip">VIP</option><option value="mod">Mod</option><option value="broadcaster">You</option></select>'
    + '<input type="text" id="simChatText" placeholder="Chat line, e.g. !discord"><button type="button" class="btn-sm" data-sim="chat">Send</button></div>'
    + '<label class="checkrow" style="margin:8px 0 0;font-size:.76rem"><input type="checkbox" id="simCount"> Count toward goals, check-ins and credits</label>'
    + '<div class="hint" style="margin:2px 0 0;font-size:.72rem">Left off, tests still show and play on your overlays but do not change your saved numbers. Goals keep adding tests up until you press Clear test.</div>';

  const r = anchor.getBoundingClientRect();
  menu.style.top = (r.bottom + 6) + 'px';
  menu.style.left = Math.max(10, r.right - 300) + 'px';
  menu.classList.add('open');

  menu.querySelectorAll('[data-sim]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.sim;
    if(k === 'follow') simGoal('follow', 1);
    else if(k === 'sub') simGoal('sub', 1);
    else if(k === 'resub') simGoal('sub', 1, { resub:true }, 'resub');
    else if(k === 'gift') simGoal('sub', 5, { gift:true }, 'gift subs');
    else if(k === 'bits') simGoal('bits', 100);
    else if(k === 'raid') simGoal('raid', 25);
    else if(k === 'hype') simHypeTrain();
    else if(k === 'redeem') simRedeem();
    else if(k === 'chat') simChat();
    showClear();
  }));
  $('simClear').addEventListener('click', () => { clearGoalTests(); showClear(); });
  showClear();
  $('simChatText').addEventListener('keydown', e => { if(e.key === 'Enter') simChat(); });
}

// ── Init ────────────────────────────────────────────────────────────────────

export function initHealth(){
  $('hsTwitch')?.addEventListener('click', () => selectTab('settings'));
  $('hsChat')?.addEventListener('click', () => selectTab('settings'));
  $('hsBot')?.addEventListener('click', () => selectTab('settings'));
  // Connected: opens Song Request. Not connected: tries to reconnect.
  let pearBusy = false;
  $('hsPear')?.addEventListener('click', async () => {
    if(state.pear.kind === 'on'){ selectTab('songrequest'); return; }
    if(pearBusy) return;
    pearBusy = true;
    toast('Trying to reconnect to Pear Desktop…');
    let ok = false;
    try{ ok = await reconnectPear(); }catch(e){ ok = false; }
    pearBusy = false;
    toast(ok ? 'Reconnected to Pear Desktop.' : 'Still cannot reach Pear Desktop. Check it is open and its API Server plugin is on (Auth: None).', ok ? 'ok' : 'warn');
  });
  $('hsOverlays')?.addEventListener('click', openSetup);
  $('hsSetup')?.addEventListener('click', openSetup);
  $('hsSimulate')?.addEventListener('click', e => openSim(e.currentTarget));
  $('setupModal')?.addEventListener('mousedown', e => { if(e.target.id === 'setupModal') closeSetup(); });
  document.addEventListener('mousedown', e => {
    const m = $('simMenu');
    if(m && m.classList.contains('open') && !m.contains(e.target) && e.target.id !== 'hsSimulate') m.classList.remove('open');
  });

  if(window.__spkPear) state.pear = window.__spkPear;
  window.addEventListener('spark-pear-status', e => { state.pear = e.detail || state.pear; paint(); });
  window.addEventListener('spark-chat-status', e => { state.chat = e.detail || state.chat; paint(); });
  window.addEventListener('spark-twitch-status', () => { refreshBot().then(paint); });
  window.addEventListener('spark-send-error', e => {
    if(e.detail && e.detail.source === 'bot') refreshBot().then(paint);
  });

  invoke('twitch_chat_status').then(c => { if(c) state.chat = c; paint(); }).catch(() => {});
  refreshBot().then(paint);
  refreshOverlays().then(paint);
  setInterval(() => { refreshOverlays().then(paint); }, 3000);
  setInterval(() => { refreshBot().then(paint); }, 20000);

  // First launch with nothing connected: open the checklist once.
  if(!store.settings.setupDismissed && !(store.twitch_tokens && store.twitch_tokens.connected)){
    setTimeout(openSetup, 600);
  }
  paint();
}
