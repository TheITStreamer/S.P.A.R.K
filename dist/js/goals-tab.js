import { store, toolEnabled, toolBlocked } from './store.js';
import { $, esc, renderOverlayBar, renderPartPicker } from './utils.js';
import { renderGoal, goalSize, goalState, lookOf, lookFromOldBar, applyLook, loadGoogleFont, STYLES, DEFAULT_RAIN } from './bar-renderer.js';
import { openGoalDesigner, SOURCES, cmdOf } from './goal-designer.js';
import { playSound as playAudioFile } from './audio.js';
import { undoToast, toast } from './ui.js';

const { invoke } = window.__TAURI__.core;

let bars = [];
let saveTimer = null;
function uid(){ return Math.random().toString(36).slice(2,10); }
let refreshPartPicker = ()=>{};

// The Master Overlay tab lists each goal so it can have its own box.
function shareParts(){
  store.goals = { ...(store.goals||{}), bars };
  refreshPartPicker();
  window.dispatchEvent(new CustomEvent('spark-parts-changed', { detail:{ tool:'goals' } }));
}

// ── Persist ───────────────────────────────────────────────────────────────────
// quiet: the overlay has just been told, as part of a celebration.
function persist(quiet){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(()=>{ invoke('save_goals',{data:{bars}}); }, 200);
  if(!quiet) pushOverlay();
  shareParts();
}

// What the overlay needs to draw each goal. `extra` adds one-off fields to one
// goal, such as the celebration.
function overlayGoals(list, extra){
  return list.map(shown).map(b => ({
    id:b.id, name:b.name, current:b.current,
    milestones:b.milestones, currentMilestone:b.currentMilestone,
    orientation:b.orientation, width:b.width, height:b.height,
    look:b.look, useCss:!!b.useCss, css:b.useCss ? b.css : '',
    active:b.active, source:b.source,
    ...(extra ? extra(b) : {}),
  }));
}
const party = b => ({ _celebrate:true, _rain:rainItems(b) });

// What falls when a goal is reached: its emoji, its pictures and, when switched
// on, the channel's emotes less the ones turned off.
function rainItems(b){
  const pics = (b.rainPics||[]).map(p => p.url || `/goals/rain?id=${encodeURIComponent(b.id)}&p=${encodeURIComponent(p.id)}`);
  const off = new Set(b.emotesOff||[]);
  const own = b.useChannelEmotes && emotes ? emotes.filter(e => !off.has(e.id)).map(e => e.big || e.url) : [];
  return [...(b.rainEmoji||[]), ...pics, ...own];
}

function pushOverlay(){
  invoke('goals_overlay_update',{ goals: overlayGoals(bars) });
}

// ── Tests ─────────────────────────────────────────────────────────────────────
// What simulated events have added to each goal, by goal id. It shows on top of
// the real count, is never saved, and stays until it is cleared.
const tests = new Map();

// The goal as it looks with its tests on top.
function shown(b){
  const n = tests.get(b.id);
  if(!n) return b;
  const current = (b.current||0) + n;
  return { ...b, current, currentMilestone:Math.max(b.currentMilestone||0, milestoneAt(b, current)) };
}

function addTests(amountFor){
  const hits = new Set();
  let any = false;
  bars.forEach(b => {
    const n = amountFor(b);
    if(!n) return;
    any = true;
    const before = shown(b);
    tests.set(b.id, (tests.get(b.id)||0) + n);
    if(reaches(before, before.current||0, (before.current||0) + n)){
      hits.add(b.id);
      if(b.celebSound) playAudioFile(b.celebSound);
    }
    refreshBar(b);
  });
  if(any) invoke('goals_overlay_update',{ goals: overlayGoals(bars, b => hits.has(b.id) ? party(b) : {}) });
}

export const goalTestsOn = () => bars.some(b => tests.has(b.id));

// Puts the real count back on one goal, or on all of them.
export function clearGoalTests(id){
  if(id) tests.delete(id); else tests.clear();
  bars.forEach(b => { if(!id || b.id===id) refreshBar(b); });
  pushOverlay();
}

// ── Progress ──────────────────────────────────────────────────────────────────
// True when going from one number to another reaches the current target or any
// later one. Past the last target nothing is left to reach.
function reaches(bar, from, to){
  return (bar.milestones||[]).slice(bar.currentMilestone||0).some(m => from < m.target && to >= m.target);
}

function addProgress(bar, amount){
  const was = bar.current||0;
  bar.current = was + amount;
  // A single big jump (e.g. a huge cheer) can cross several milestones —
  // advance through every one it clears, celebrating once.
  const hit = reaches(bar, was, bar.current);
  while(bar.currentMilestone < bar.milestones.length-1
        && bar.current >= bar.milestones[bar.currentMilestone].target){
    bar.currentMilestone++;
  }
  refreshBar(bar);
  if(hit) celebrate(bar);
  persist(hit);
}

// The first target a count has not reached yet, or the last one.
function milestoneAt(bar, n){
  const next = bar.milestones.findIndex(m => m.target > n);
  return next < 0 ? bar.milestones.length-1 : next;
}

// A count typed in or fetched: the bar moves to the first target not reached
// yet, without celebrating.
function setCurrent(bar, n){
  bar.current = n;
  bar.currentMilestone = milestoneAt(bar, n);
  refreshBar(bar);
  persist();
}

// Commands tab: "Trigger a SPARK tool" -> Goals.
window.addEventListener('spark-action', e => {
  const d = e.detail || {};
  if(d.tool !== 'goals' || !toolEnabled('goals')) return;
  const want = String(d.target || '').toLowerCase();
  const bar = want ? bars.find(b => String(b.name||'').toLowerCase() === want) : bars[0];
  if(!bar) return;
  if(d.action === 'add') addProgress(bar, Number.isFinite(d.amount) ? d.amount : 0);
});

function celebrate(bar){
  if(bar.celebSound) playAudioFile(bar.celebSound);
  invoke('goals_overlay_update',{ goals: overlayGoals(bars, b => b.id===bar.id ? party(bar) : {}) });
}

// ── Twitch ────────────────────────────────────────────────────────────────────
window.addEventListener('spark-goal', e=>{
  if(!toolEnabled('goals')) return;
  const d=e.detail;
  const amountFor = bar => {
    if(!bar.active) return 0;
    if(bar.source==='follower' && d.kind==='follow') return d.amount||1;
    if(bar.source==='sub'      && d.kind==='sub')    return d.resub && bar.countResubs===false ? 0 : (d.amount||1);
    if(bar.source==='bits'     && d.kind==='bits')   return d.amount||0;
    return 0;
  };
  // Simulated events leave the saved totals alone, unless the Simulate menu is
  // set to count them.
  if(d && d._test){ addTests(amountFor); return; }
  bars.forEach(bar=>{ const n = amountFor(bar); if(n) addProgress(bar, n); });
});

window.addEventListener('spark-chat', e=>{
  const d=e.detail;
  if(!d.is_mod&&!d.is_broadcaster) return;
  const msg=(d.message||'').trim();
  if(!msg.startsWith('!')) return;
  const parts=msg.slice(1).split(' ');
  if(parts.length<2) return;
  const cmd=parts[0].toLowerCase(), amount=parseFloat(parts[1]);
  if(isNaN(amount)) return;
  const anyMatch=bars.some(bar=>bar.source==='custom'&&cmdOf(bar.name)==='!'+cmd);
  if(!anyMatch) return;
  if(toolBlocked('goals', d.display||d.username)) return;
  bars.forEach(bar=>{
    if(bar.source==='custom'&&cmdOf(bar.name)==='!'+cmd) addProgress(bar,amount);
  });
});

async function fetchFollowerCount(bar, statusEl){
  if(!store.twitch.userId){ if(statusEl) statusEl.textContent='Connect Twitch first.'; return; }
  if(statusEl) statusEl.textContent='Fetching...';
  try{
    const n=await invoke('twitch_get_follower_count',{broadcasterId:store.twitch.userId});
    tests.delete(bar.id);
    setCurrent(bar, n);
    if(statusEl) statusEl.textContent='Fetched: '+n;
  }catch(e){ if(statusEl) statusEl.textContent='Error: '+String(e); }
}

// The channel's emotes, one list for every goal. Null until they have loaded.
let emotes = null;
async function loadEmotes(fresh){
  if(emotes && !fresh) return emotes;
  if(!store.twitch.userId) throw new Error('Connect Twitch in Settings first.');
  const r=await invoke('twitch_get_channel_emotes',{broadcasterId:store.twitch.userId});
  emotes=((r&&r.emotes)||[]).filter(e=>e.id&&e.url);
  return emotes;
}
const wantEmotes = () => { if(bars.some(b=>b.useChannelEmotes)) loadEmotes().catch(()=>{}); };

// ── Goal cards ────────────────────────────────────────────────────────────────
// Each card shows its goal as the overlay draws it, scaled down to fit.
const CARD_W = 330, CARD_H = 150, CARD_H_UP = 300;
const server = () => String((store.overlayUrls||{}).goals||'').replace(/\/goals.*$/,'');

function drawCard(real){
  const bar=shown(real);
  const box=document.getElementById('bm-'+bar.id); if(!box) return;
  const size=goalSize(bar), k=Math.min(1, CARD_W/size.w, (bar.orientation==='v'?CARD_H_UP:CARD_H)/size.h);
  box.style.width=size.w*k+'px'; box.style.height=size.h*k+'px';
  box.firstElementChild.style.transform=`scale(${k})`;
  loadGoogleFont(lookOf(bar).font);
  renderGoal(box.firstElementChild, bar, { server:server(), still:true });
}

function progressText(real){
  const bar=shown(real);
  const s=goalState(bar, lookOf(bar));
  return `${Math.floor(s.current)} / ${s.target}${s.label?' ('+esc(s.label)+')':''} ${s.count>1?`<span class="tag">Milestone ${s.index+1}/${s.count}</span>`:''}`;
}

function refreshBar(bar){
  drawCard(bar);
  const t=document.getElementById('bt-'+bar.id);
  if(t) t.innerHTML=progressText(bar);
  const n=tests.get(bar.id), note=document.getElementById('bx-'+bar.id);
  if(note){
    note.hidden=!n;
    note.querySelector('span').textContent=n?`Test: ${n>0?'+':''}${n} on top of your real count of ${Math.floor(bar.current||0)}. This shows on your overlay but is not saved.`:'';
  }
  const mi=document.getElementById('bi-'+bar.id);
  if(mi && document.activeElement!==mi) mi.value=Math.floor(bar.current||0);
}

function renderBarList(){
  const el=$('goalBarList'); if(!el) return;
  if(!bars.length){ el.innerHTML='<div class="hint">No goal bars yet.</div>'; return; }
  el.innerHTML=bars.map(barCardHtml).join('');
  bars.forEach(bar=>{ refreshBar(bar); wireCard(bar); });
}

const sourceName = v => (SOURCES.find(s=>s[0]===v)||['',v])[1].replace(/ \(.*$/,'');

function barCardHtml(bar){
  return `<div class="goal-card" id="bc-${bar.id}">
    <div class="goal-card-header">
      <span class="goal-name">${esc(bar.name)}</span>
      <span class="tag">${esc(sourceName(bar.source))}${bar.source==='sub'&&bar.countResubs===false?', no resubs':''}</span>
      ${bar.useCss?'<span class="tag">Custom CSS</span>':''}
      <label class="checkrow" style="margin:0;flex-shrink:0"><input type="checkbox" class="ba" ${bar.active?'checked':''}> On</label>
      <button class="btn-sm" data-try title="Plays the celebration on your overlay. Your count does not change.">Test</button>
      <button class="btn-sm" data-edit>Edit</button>
      <button class="btn-sm del" data-del>Remove</button>
    </div>
    <div class="goal-mini" id="bm-${bar.id}"><div></div></div>
    <div id="bt-${bar.id}" style="font-size:.75rem;color:var(--muted);margin-top:5px"></div>
    <div id="bx-${bar.id}" class="goal-test" hidden><span></span><button class="btn-sm" data-clear>Clear test</button></div>
    ${bar.source==='custom'?`<div class="hint">Chat: <code>${esc(cmdOf(bar.name))} 5</code></div>`:''}
    <div class="row mt" style="gap:6px">
      <label for="bi-${bar.id}" style="font-size:.78rem;color:var(--muted);flex-shrink:0;margin:0">Count now:</label>
      <input id="bi-${bar.id}" type="number" value="${Math.floor(bar.current||0)}" style="width:95px">
      <button class="btn-sm" data-set>Set</button>
      ${bar.source==='follower'?`<button class="btn-sm btn-ghost" data-fetch title="Get your follower count from Twitch">Fetch</button>`:''}
    </div>
    <div id="bs-${bar.id}" class="hint" style="min-height:14px"></div>
  </div>`;
}

function wireCard(bar){
  const card=document.getElementById('bc-'+bar.id); if(!card) return;
  card.querySelector('.ba').addEventListener('change',e=>{ bar.active=e.target.checked; persist(); });
  card.querySelector('[data-del]').addEventListener('click',()=>{
    const at=bars.indexOf(bar);
    bars=bars.filter(b=>b!==bar); renderBarList(); persist();
    undoToast(`Removed "${bar.name}".`, { onUndo:()=>{ bars.splice(Math.min(at,bars.length),0,bar); renderBarList(); persist(); } });
  });
  card.querySelector('[data-edit]').addEventListener('click',()=>edit(bar));
  card.querySelector('[data-try]').addEventListener('click',()=>{
    if(!bar.active){ toast('This goal is switched off. Tick On first.', 'warn'); return; }
    celebrate(bar);
  });
  card.querySelector('[data-clear]').addEventListener('click',()=>clearGoalTests(bar.id));
  card.querySelector('[data-set]').addEventListener('click',()=>{
    tests.delete(bar.id);
    setCurrent(bar, parseFloat(document.getElementById('bi-'+bar.id).value)||0);
  });
  card.querySelector('[data-fetch]')?.addEventListener('click',()=>{
    fetchFollowerCount(bar, document.getElementById('bs-'+bar.id));
  });
}

function edit(bar){
  openGoalDesigner(bar, {
    others: bars.filter(b=>b!==bar),
    server: server(),
    loadEmotes,
    onSave(draft, copyTo){
      // Counting may have gone on while the window was open.
      const { current, ...rest } = draft;
      Object.assign(bar, rest);
      bars.forEach(b=>{
        if(!copyTo.includes(b.id)) return;
        b.look=applyLook(b.look, bar.look);
        b.useCss=!!bar.useCss;
        if(bar.useCss) b.css=bar.css;
      });
      wantEmotes();
      setCurrent(bar, bar.current||0);
      renderBarList();
    },
  });
}

// ── Build left column ─────────────────────────────────────────────────────────
function buildLeft(){
  const el=$('goalsLeft'); if(!el) return;
  el.innerHTML=`
  <div class="card">
    <h2>New Goal Bar</h2>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
      <div><label for="gn-name">Name</label><input type="text" id="gn-name" placeholder="Follower Goal"></div>
      <div><label for="gn-src">Counts</label><select id="gn-src">${SOURCES.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></div>
      <div><label>First target</label><input type="number" id="gn-target" value="100" min="1"></div>
      <div><label>Orientation</label><select id="gn-orient">
        <option value="h">Horizontal</option>
        <option value="v">Vertical</option>
      </select></div>
    </div>
    <button class="btn-gold full mt" id="gn-create">+ Create Goal Bar</button>
  </div>
  <div class="card" style="margin-bottom:60px">
    <h2>Goal Bars</h2>
    <div id="goalBarList"></div>
  </div>`;

  $('gn-create').addEventListener('click',()=>{
    const name=($('gn-name').value.trim()||'Goal');
    const bar={
      id:uid(), name, source:$('gn-src').value, countResubs:true,
      milestones:[{target:parseInt($('gn-target').value)||100, label:''}],
      currentMilestone:0, current:0,
      orientation:$('gn-orient').value, width:400, height:80,
      look:{ ...STYLES[0].look }, useCss:false, css:'',
      celebSound:null, lookRev:1, rainEmoji:[...DEFAULT_RAIN], rainPics:[], useChannelEmotes:false, emotesOff:[],
      active:true,
    };
    if(bar.source==='follower') fetchFollowerCount(bar, null);
    bars.push(bar);
    $('gn-name').value='';
    renderBarList();
    persist();
  });

  renderOverlayBar('goOverlayMode','goOverlayUrl','goCopyUrl','goals',store.overlayUrls);
  refreshPartPicker = renderPartPicker('goOverlayUrl','goals','only',
    ()=>[{ v:'', l:'All goals' }].concat(bars.map(b=>({ v:String(b.id), l:b.name||'Goal' }))));
  renderBarList();
}

// A look without a revision number has its numbers above a vertical bar, where
// they rarely fit. They move beside the name.
function startLook(b){
  if(!b.look) return lookFromOldBar(b);
  if(b.lookRev || b.look.valuePosV!=='top') return b.look;
  return { ...b.look, valuePosV: b.look.namePosV==='in' ? 'in' : 'left' };
}

export async function initGoals(){
  const d=store.goals||{};
  // A goal saved before goals had a look gets one that draws the same picture.
  // One with no emoji list rains the usual ones, or only the channel's emotes
  // when those are switched on.
  bars=(d.bars||[]).map(({ _emojis, ...b })=>({...b, look:startLook(b), lookRev:1,
    rainEmoji:b.rainEmoji||(b.useChannelEmotes?[]:[...DEFAULT_RAIN]), rainPics:b.rainPics||[], emotesOff:b.emotesOff||[]}));
  wantEmotes();
  buildLeft();
  pushOverlay();   // so the overlay has the goals from the start, not from their first change
  // Channel emotes need Twitch, which connects a little after SPARK opens.
  window.addEventListener('spark-twitch-status',e=>{
    if(e.detail?.connected) wantEmotes();
  });
}

// ── Home widget ────────────────────────────────────────────────────────────────
export function goalsHomeList(){ return bars.map(b => ({ id: b.id, name: b.name || 'Goal' })); }
export function goalHomeState(id){
  const b = bars.find(x => x.id === id); if(!b) return null;
  const ms = (b.milestones || [])[b.currentMilestone] || { target: 100, label: '' };
  return { id: b.id, name: b.name || 'Goal', current: Number(b.current) || 0, target: Number(ms.target) || 0, label: ms.label || '' };
}
