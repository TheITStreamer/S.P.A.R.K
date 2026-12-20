import { store, toolBlocked } from './store.js';
import { $, esc, flash, renderOverlayBar } from './utils.js';
import { fontOptionsHtml } from './fonts.js';
import { initPomodoro, renderPomodoroUI, pomoData, pomoTasksChanged } from './pomodoro.js';
import { uiAlert, uiConfirm, uiPrompt, undoToast, toast } from './ui.js';
import { foldHtml, wireFolds, pickTilesHtml } from './kit.js';
import { createStage } from './stage.js';

const { invoke } = window.__TAURI__.core;

function defaultBox(headerColor, posMode){
  return {
    bg:'#140e28', bgOpacity:88,
    textColor:'#f5f1ff', headerColor,
    borderColor:'#ffffff', borderWidth:1,
    shape:'rounded', borderRadius:14,
    fontSize:15, headerSize:11,
    width:320, padding:14,
    position:{ mode:posMode, x:20, y:20 },
  };
}

let cfg = {
  maxViewer:3, maxFollower:5, maxSubscriber:10,
  completedFade:true, fadeSecs:10,
  hostBox:   defaultBox('#ffc83d', 'top-left'),
  viewerBox: defaultBox('#b8aee0', 'top-right'),
  overlay: {
    font:'', rowSpacing:3, completedStyle:'strikethrough',
    separateBoxes:false,
    position:{ mode:'top-left', x:20, y:20 },
  },
};
let tasks = [];
let nextNum = 1;

// ── Utilities ─────────────────────────────────────────────────────────────────
function deepMerge(target, source){
  if(!source) return target;
  for(const k in source){
    const sv = source[k];
    if(sv && typeof sv==='object' && !Array.isArray(sv) && target[k] && typeof target[k]==='object'){
      deepMerge(target[k], sv);
    } else {
      target[k] = sv;
    }
  }
  return target;
}

function hostLabel(){
  const login = store.twitch && store.twitch.login;
  if(!login) return 'Host';
  return login.charAt(0).toUpperCase()+login.slice(1);
}

let saveTimer_k = null;
function persist(){
  syncViewerLook();
  if(stage) stage.refresh();
  clearTimeout(saveTimer_k);
  saveTimer_k = setTimeout(()=>{ invoke('save_tasks',{data:{cfg,tasks,nextNum,pomo:pomoData()}}); },300);
  pushOverlay();
}
function pushOverlay(){
  invoke('tasks_overlay_update',{state:{tasks,cfg,hostDisplay:hostLabel()}});
}

function uid(){ return Math.random().toString(36).slice(2,10); }

// Keep displayed numbers contiguous (1..N) whenever the task list changes,
// so removing a task doesn't leave gaps or push future numbers up forever.
function renumber(){
  tasks.forEach((t,i)=>{ t.num=i+1; });
  nextNum = tasks.length+1;
}

// ── Task operations ────────────────────────────────────────────────────────────
// In-flight guard: the awaited follower lookup yields, so two rapid
// "!task add" messages could both pass the limit check and go one over.
const addingTask = new Set();
async function addTask(username, userId, display, text, isMod, isSub, isBroadcaster){
  text = text.trim();
  if(!text) return;
  if(addingTask.has(userId)) return;
  addingTask.add(userId);
  try{ await doAddTask(username, userId, display, text, isMod, isSub, isBroadcaster); }
  finally{ addingTask.delete(userId); }
}
async function doAddTask(username, userId, display, text, isMod, isSub, isBroadcaster){
  const isHost = isBroadcaster;
  const userTasks = tasks.filter(t=>t.userId===userId&&!t.done);
  let limit = cfg.maxViewer;
  if(isHost||isMod){ limit=999; }
  else if(isSub){ limit=cfg.maxSubscriber; }
  else {
    try{
      const f=await invoke('twitch_check_follower',{userId,broadcasterId:store.twitch.userId});
      if(f) limit=cfg.maxFollower;
    }catch(e){}
  }
  if(userTasks.length>=limit) return;
  tasks.push({
    id:uid(), num:0, username, userId,
    display: display||username, text, done:false, doneAt:null,
    isHost: isHost||false,
  });
  renumber();
  renderTaskList(); persist();
}

function addHostTaskFromInput(){
  const inputEl = $('tkManualText');
  if(!inputEl) return;
  const v = inputEl.value.trim(); if(!v) return;
  tasks.push({
    id:uid(), num:0, username:'host', userId:'host',
    display: hostLabel(), text:v, done:false, doneAt:null, isHost:true,
  });
  renumber();
  inputEl.value=''; renderTaskList(); persist();
}

function doneTask(username, userId, num, isMod, isBroadcaster){
  const t = tasks.find(t=>t.num===num&&(t.userId===userId||isMod||isBroadcaster)&&!t.done);
  if(!t) return;
  setDone(t, true);
}

function removeUserTasks(username){
  tasks=tasks.filter(t=>t.username.toLowerCase()!==username.toLowerCase());
  renumber();
  renderTaskList(); persist();
}

function clearAllTasks(){
  tasks=[]; nextNum=1; renderTaskList(); persist();
}

// ── Render helpers ────────────────────────────────────────────────────────────
const CHECK_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
const X_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function rowHtml(t){
  const label = t.done ? 'Mark not done' : 'Mark done';
  return `<div class="tk-row${t.done?' done':''}">
    <span class="tk-num">${t.num}</span>
    <span class="tk-text">${esc(t.text)}</span>
    <button type="button" class="tk-ib${t.done?' on':''}" data-done="${t.id}" title="${label}" aria-label="${label}">${CHECK_SVG}</button>
    <button type="button" class="tk-ib" data-del="${t.id}" title="Remove" aria-label="Remove">${X_SVG}</button>
  </div>`;
}

function sectionHtml(label, list){
  return `<div class="tk-grp">${esc(label)}</div>${list.map(rowHtml).join('')}`;
}

// A finished task is removed after the fade time, unless it was un-ticked or
// removed in the meantime.
function scheduleFade(t){
  if(!cfg.completedFade) return;
  setTimeout(()=>{
    if(!t.done || !tasks.includes(t)) return;
    tasks=tasks.filter(x=>x!==t); renumber(); renderTaskList(); persist();
  }, cfg.fadeSecs*1000);
}

function setDone(t, done){
  t.done=done; t.doneAt=done?Date.now():null;
  renderTaskList(); persist();
  if(done) scheduleFade(t);
}

function renderTaskList(){
  const el=$('taskListApp'); if(!el) return;
  const count=$('tkCount'); if(count) count.textContent=String(tasks.length);

  if(!tasks.length){
    el.innerHTML='<div class="tk-empty">No tasks yet.</div>';
  } else {
    const hostTasks = tasks.filter(t=>t.isHost);
    const groups = {}, order = [];
    tasks.filter(t=>!t.isHost).forEach(t=>{
      if(!groups[t.userId]){ groups[t.userId]={display:t.display,tasks:[]}; order.push(t.userId); }
      groups[t.userId].tasks.push(t);
    });
    let html='';
    if(hostTasks.length) html += sectionHtml(hostLabel(), hostTasks);
    order.forEach(id=>{ html += sectionHtml('@'+groups[id].display, groups[id].tasks); });
    el.innerHTML=html;
  }
  if(stage) stage.refresh();
  pomoTasksChanged();
}

// ── Live preview ──────────────────────────────────────────────────────────────
let stage = null;

// The corner the overlay sits in, for the preview's Close-up view.
function stageFocus(){
  const pos = cfg.overlay.separateBoxes ? cfg.hostBox.position : cfg.overlay.position;
  const w = Number(cfg.hostBox.width) || 320;
  switch(pos && pos.mode){
    case 'top-right':    return { x:1920, y:0 };
    case 'bottom-left':  return { x:0, y:1080 };
    case 'bottom-right': return { x:1920, y:1080 };
    case 'custom':       return { x:(Number(pos.x)||0) + w/2, y:(Number(pos.y)||0) + 120 };
    default:             return { x:0, y:0 };
  }
}

function initStage(){
  const host=$('tkStage'); if(!host || stage) return;
  stage = createStage(host, {
    title: 'Live preview',
    sources: ()=>{
      const u = store.overlayUrls || {};
      const list = [{ url:u.tasks, full:true }];
      if(pomoData().cfg.enabled) list.push({ url:u.pomodoro, full:true });
      return list;
    },
    focus: stageFocus,
    empty: ()=> tasks.length ? '' : 'No tasks yet, so the overlay is empty. Add one on the left, or a viewer can type !task add in chat.',
  });
}

// ── Style presets ─────────────────────────────────────────────────────────────
// A preset sets the colours, border and shape of both boxes. Sizes and
// positions are left alone.
const PRESETS = [
  { id:'classic', name:'Classic', box:{ bg:'#140e28', bgOpacity:88, textColor:'#f5f1ff', headerColor:'#ffc83d', borderColor:'#ffffff', borderWidth:1, shape:'rounded' }, viewer:{ headerColor:'#b8aee0' } },
  { id:'glass',   name:'Glass',   box:{ bg:'#141620', bgOpacity:80, textColor:'#eef0f6', headerColor:'#c4b9ff', borderColor:'#3a3f52', borderWidth:1, shape:'rounded' } },
  { id:'bold',    name:'Bold',    box:{ bg:'#9d8cff', bgOpacity:100, textColor:'#0d0f15', headerColor:'#0d0f15', borderColor:'#0d0f15', borderWidth:0, shape:'rounded' } },
  { id:'minimal', name:'Minimal', box:{ bg:'#000000', bgOpacity:35, textColor:'#ffffff', headerColor:'#ffffff', borderColor:'#ffffff', borderWidth:0, shape:'square' } },
  { id:'paper',   name:'Paper',   box:{ bg:'#f6f1e3', bgOpacity:100, textColor:'#2b2418', headerColor:'#8a5a12', borderColor:'#2b2418', borderWidth:0, shape:'custom', borderRadius:6 } },
];

function presetMatches(p){
  return Object.keys(p.box).every(k=>String(cfg.hostBox[k]).toLowerCase()===String(p.box[k]).toLowerCase());
}

function applyPreset(p){
  Object.assign(cfg.hostBox, p.box);
  Object.assign(cfg.viewerBox, p.box, cfg.overlay.sameLook ? {} : (p.viewer||{}));
  buildLeft(); renderTaskList(); persist();
}

function rgba(hex, opacity){
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex||''));
  if(!m) return hex;
  const n = parseInt(m[1],16);
  return `rgba(${n>>16},${(n>>8)&255},${n&255},${Math.max(0,Math.min(100,Number(opacity)))/100})`;
}

function sampleHtml(b){
  const r = b.shape==='pill' ? 14 : b.shape==='square' ? 0 : b.shape==='custom' ? Math.min(Number(b.borderRadius)||0, 12) : 8;
  const border = Number(b.borderWidth) ? `1px solid ${b.borderColor}` : '0';
  return `<span class="pick-sample" style="background:${rgba(b.bg,b.bgOpacity)};color:${b.textColor};border:${border};border-radius:${r}px"><b style="color:${b.headerColor}">Tasks</b><br>1. Pumpkins<br>2. Reply to DMs</span>`;
}

function presetsHtml(){
  const tiles = PRESETS.map(p=>({ id:p.id, name:p.name, sampleHtml:sampleHtml(p.box), on:presetMatches(p) }));
  if(!tiles.some(t=>t.on)) tiles.push({ id:'custom', name:'Your own', sampleHtml:sampleHtml(cfg.hostBox), on:true });
  return pickTilesHtml(tiles);
}

// "Chat's tasks box looks the same as mine": the viewer box copies every
// look setting from the host box before each save. Positions are separate.
function syncViewerLook(){
  if(!cfg.overlay.sameLook) return;
  BOX_FIELDS.forEach(f=>{ cfg.viewerBox[f.key]=cfg.hostBox[f.key]; });
}

// ── Visual settings field definitions ──────────────────────────────────────────
const BOX_FIELDS = [
  {key:'bg', label:'Background colour', type:'color'},
  {key:'bgOpacity', label:'Background opacity %', type:'number', min:0, max:100, w:70},
  {key:'textColor', label:'Text colour', type:'color'},
  {key:'headerColor', label:'Header colour', type:'color'},
  {key:'borderColor', label:'Border colour', type:'color'},
  {key:'borderWidth', label:'Border width (px)', type:'number', min:0, max:20, w:70},
  {key:'shape', label:'Shape', type:'select', options:[['rounded','Rounded'],['pill','Pill'],['square','Square'],['custom','Custom']]},
  {key:'borderRadius', label:'Border radius (px)', type:'number', min:0, max:200, w:70, showIf:b=>b.shape==='custom'},
  {key:'fontSize', label:'Task font size (px)', type:'number', min:8, max:48, w:70},
  {key:'headerSize', label:'Header font size (px)', type:'number', min:8, max:48, w:70},
  {key:'width', label:'Box width (px)', type:'number', min:100, max:1000, w:80},
  {key:'padding', label:'Padding (px)', type:'number', min:0, max:80, w:70},
];

const POS_OPTIONS = [['top-left','Top-Left'],['top-right','Top-Right'],['bottom-left','Bottom-Left'],['bottom-right','Bottom-Right'],['custom','Custom']];

function fieldRow(id, label, inputHtml){
  return `<div class="row mt"><label style="flex:1" for="${id}">${label}</label>${inputHtml}</div>`;
}

function boxFieldsHtml(prefix, box){
  return BOX_FIELDS.filter(f=>!f.showIf||f.showIf(box)).map(f=>{
    const id=`tk${prefix}_${f.key}`;
    let input;
    if(f.type==='color') input=`<input type="color" id="${id}" value="${box[f.key]}">`;
    else if(f.type==='number') input=`<input type="number" id="${id}" value="${box[f.key]}" min="${f.min}" max="${f.max}" style="width:${f.w}px">`;
    else if(f.type==='select') input=`<select id="${id}">${f.options.map(([v,l])=>`<option value="${v}"${box[f.key]===v?' selected':''}>${l}</option>`).join('')}</select>`;
    return fieldRow(id,f.label,input);
  }).join('');
}

function posFieldsHtml(prefix, pos, label){
  let html = fieldRow(`tk${prefix}_posMode`,label||'Position',
    `<select id="tk${prefix}_posMode">${POS_OPTIONS.map(([v,l])=>`<option value="${v}"${pos.mode===v?' selected':''}>${l}</option>`).join('')}</select>`);
  if(pos.mode==='custom'){
    html += fieldRow(`tk${prefix}_posX`,'X (px)',`<input type="number" id="tk${prefix}_posX" value="${pos.x}" style="width:70px">`);
    html += fieldRow(`tk${prefix}_posY`,'Y (px)',`<input type="number" id="tk${prefix}_posY" value="${pos.y}" style="width:70px">`);
  }
  return html;
}

function wireBoxFields(prefix, boxKey){
  BOX_FIELDS.forEach(f=>{
    const id=`tk${prefix}_${f.key}`;
    const elm=$(id); if(!elm) return;
    const evName = f.type==='color' ? 'input' : 'change';
    elm.addEventListener(evName, e=>{
      cfg[boxKey][f.key] = f.type==='number' ? +e.target.value : e.target.value;
      if(f.key==='shape'){ buildLeft(); renderTaskList(); }
      persist();
    });
  });
}

function wirePosFields(prefix, posObj){
  const modeEl=$(`tk${prefix}_posMode`);
  if(modeEl) modeEl.addEventListener('change', e=>{
    posObj.mode = e.target.value;
    buildLeft(); renderTaskList();
    persist();
  });
  const xEl=$(`tk${prefix}_posX`);
  if(xEl) xEl.addEventListener('change', e=>{ posObj.x=+e.target.value; persist(); });
  const yEl=$(`tk${prefix}_posY`);
  if(yEl) yEl.addEventListener('change', e=>{ posObj.y=+e.target.value; persist(); });
}

// ── Build UI ──────────────────────────────────────────────────────────────────
const CUSTOM_KEY = 'spark_tasks_custom';
function customOpen(){ try{ return localStorage.getItem(CUSTOM_KEY)==='1'; }catch(e){ return false; } }

function rulesHtml(){
  return `
    <div class="row"><label style="flex:1" for="tkMaxViewer">Most tasks a viewer can have at once</label><input type="number" id="tkMaxViewer" value="${cfg.maxViewer}" min="0" style="width:70px"></div>
    <div class="row mt"><label style="flex:1" for="tkMaxFollower">Followers</label><input type="number" id="tkMaxFollower" value="${cfg.maxFollower}" min="0" style="width:70px"></div>
    <div class="row mt"><label style="flex:1" for="tkMaxSub">Subscribers</label><input type="number" id="tkMaxSub" value="${cfg.maxSubscriber}" min="0" style="width:70px"></div>
    <div class="hint">Mods and you have no limit.</div>
    <label class="checkrow mt"><input type="checkbox" id="tkFadeEnabled"${cfg.completedFade?' checked':''}> Remove finished tasks on their own</label>
    <div class="row mt"><label for="tkFadeSecs" style="flex:1">After this many seconds</label><input type="number" id="tkFadeSecs" value="${cfg.fadeSecs}" min="1" max="60" style="width:70px"></div>`;
}

function lookHtml(){
  const sep = !!cfg.overlay.separateBoxes, same = !!cfg.overlay.sameLook, open = customOpen();
  const positions = sep
    ? posFieldsHtml('Host', cfg.hostBox.position, 'My box position') + posFieldsHtml('Viewer', cfg.viewerBox.position, "Chat's box position")
    : posFieldsHtml('Combined', cfg.overlay.position, 'Position');
  return `<section class="card">
    <h2>Overlay look</h2>
    <div class="hint" style="margin:0 0 10px">Pick a style. The preview on the right changes with it.</div>
    <div id="tkPresets">${presetsHtml()}</div>
    <label class="checkrow mt"><input type="checkbox" id="tkSameLook"${same?' checked':''}> Chat's tasks box looks the same as mine</label>
    <label class="checkrow"><input type="checkbox" id="tkSeparateBoxes"${sep?' checked':''}> Show my tasks and chat's tasks in separate boxes</label>
    ${positions}
    ${fieldRow('tkTextSize','Text size (px)',`<input type="number" id="tkTextSize" value="${cfg.hostBox.fontSize}" min="8" max="48" style="width:70px">`)}
    <button type="button" class="btn-sm mt" id="tkCustomise" aria-expanded="${open}">${open?'Hide the detailed settings':'Customise every setting'}</button>
    <div id="tkCustomBox"${open?'':' hidden'}>
      <h3 class="tk-sub">My tasks box</h3>
      ${boxFieldsHtml('Host', cfg.hostBox)}
      ${same ? '' : `<h3 class="tk-sub">Chat's tasks box</h3>${boxFieldsHtml('Viewer', cfg.viewerBox)}`}
      <h3 class="tk-sub">Whole overlay</h3>
      <div class="row mt"><label style="flex:1" for="tkOverlayFont">Font</label>
        <select id="tkOverlayFont" style="min-width:160px">
          ${fontOptionsHtml(cfg.overlay.font, { blank:'Default (System)' })}
        </select>
      </div>
      <div class="row mt"><label style="flex:1" for="tkRowSpacing">Row spacing (px)</label><input type="number" id="tkRowSpacing" value="${cfg.overlay.rowSpacing}" min="0" max="30" style="width:70px"></div>
      <div class="row mt"><label style="flex:1" for="tkCompletedStyle">Finished tasks</label>
        <select id="tkCompletedStyle">
          <option value="strikethrough"${cfg.overlay.completedStyle==='strikethrough'?' selected':''}>Crossed out</option>
          <option value="fade"${cfg.overlay.completedStyle==='fade'?' selected':''}>Faded</option>
          <option value="hide"${cfg.overlay.completedStyle==='hide'?' selected':''}>Hidden</option>
        </select>
      </div>
    </div>
  </section>`;
}

function pomoFoldBody(){
  return `<div id="pomoCard"></div>
    <div class="row mt" style="font-size:.76rem;color:var(--muted)">
      <span>Pomodoro overlay URL</span>
      <input type="text" id="pomoOverlayUrl" readonly style="flex:1;font-size:.75rem" aria-label="Pomodoro overlay URL">
      <button type="button" class="btn-sm" id="pomoCopyUrl">Copy</button>
    </div>`;
}

function buildLeft(){
  const el=$('tasksLeft'); if(!el) return;
  const scroll = el.scrollTop;
  el.innerHTML=`
  <section class="card">
    <h2><span style="flex:1">Task list <span class="tag" id="tkCount">0</span></span>
      <button type="button" class="btn-sm btn-ghost" id="tkClearDone">Clear done</button>
      <button type="button" class="btn-sm btn-ghost" id="tkClearBtn">Clear all</button></h2>
    <div class="row">
      <input type="text" id="tkManualText" placeholder="Add a task for yourself" maxlength="200" style="flex:1" aria-label="New task">
      <button type="button" class="btn-sm btn-gold" id="tkManualAdd">Add</button>
    </div>
    <div id="taskListApp" class="mt"></div>
    <div class="hint">Viewers add their own with <code>!task add …</code> and tick them off with <code>!task done 2</code>.</div>
  </section>
  ${foldHtml('tasks-rules', 'Rules', 'Limits per viewer, auto-remove', rulesHtml())}
  ${lookHtml()}
  ${foldHtml('tasks-pomo', 'Pomodoro', 'Focus timer', pomoFoldBody())}`;
  wireFolds(el);

  $('tkClearBtn').addEventListener('click',async()=>{ if(await uiConfirm('Clear all tasks?', { okText:'Clear', danger:true })) clearAllTasks(); });
  $('tkClearDone').addEventListener('click',()=>{
    if(!tasks.some(t=>t.done)) return;
    tasks=tasks.filter(t=>!t.done); renumber(); renderTaskList(); persist();
  });
  $('tkManualAdd').addEventListener('click', addHostTaskFromInput);
  $('tkManualText').addEventListener('keydown', e=>{
    if(e.key==='Enter'){ e.preventDefault(); addHostTaskFromInput(); }
  });
  $('taskListApp').addEventListener('click', e=>{
    const b = e.target.closest ? e.target.closest('button') : null;
    if(!b) return;
    if(b.dataset.done){
      const t=tasks.find(x=>x.id===b.dataset.done); if(t) setDone(t, !t.done);
    } else if(b.dataset.del){
      tasks=tasks.filter(x=>x.id!==b.dataset.del); renumber(); renderTaskList(); persist();
    }
  });

  $('tkFadeEnabled').addEventListener('change',e=>{ cfg.completedFade=e.target.checked; persist(); });
  $('tkFadeSecs').addEventListener('change',e=>{ cfg.fadeSecs=Math.max(1,+e.target.value); persist(); });
  $('tkMaxViewer').addEventListener('change',e=>{ cfg.maxViewer=Math.max(0,+e.target.value); persist(); });
  $('tkMaxFollower').addEventListener('change',e=>{ cfg.maxFollower=Math.max(0,+e.target.value); persist(); });
  $('tkMaxSub').addEventListener('change',e=>{ cfg.maxSubscriber=Math.max(0,+e.target.value); persist(); });

  $('tkPresets').addEventListener('click', e=>{
    const b = e.target.closest ? e.target.closest('[data-pick]') : null;
    const p = b && PRESETS.find(x=>x.id===b.dataset.pick);
    if(p) applyPreset(p);
  });
  $('tkSameLook').addEventListener('change', e=>{
    cfg.overlay.sameLook = e.target.checked;
    syncViewerLook(); buildLeft(); renderTaskList(); persist();
  });
  $('tkSeparateBoxes').addEventListener('change', e=>{
    cfg.overlay.separateBoxes = e.target.checked;
    buildLeft(); renderTaskList(); persist();
  });
  $('tkTextSize').addEventListener('change', e=>{
    const v = Math.max(8, Math.min(48, +e.target.value || 15));
    cfg.hostBox.fontSize = v; cfg.viewerBox.fontSize = v;
    buildLeft(); renderTaskList(); persist();
  });
  $('tkCustomise').addEventListener('click', ()=>{
    try{ localStorage.setItem(CUSTOM_KEY, customOpen() ? '0' : '1'); }catch(e){}
    buildLeft(); renderTaskList();
  });

  wireBoxFields('Host','hostBox');
  wireBoxFields('Viewer','viewerBox');
  if(!cfg.overlay.separateBoxes) wirePosFields('Combined', cfg.overlay.position);
  else {
    wirePosFields('Host', cfg.hostBox.position);
    wirePosFields('Viewer', cfg.viewerBox.position);
  }
  $('tkOverlayFont').addEventListener('change', e=>{ cfg.overlay.font=e.target.value; persist(); });
  $('tkRowSpacing').addEventListener('change', e=>{ cfg.overlay.rowSpacing=Math.max(0,+e.target.value); persist(); });
  $('tkCompletedStyle').addEventListener('change', e=>{ cfg.overlay.completedStyle=e.target.value; persist(); });

  renderOverlayBar('tkOverlayMode','tkOverlayUrl','tkCopyUrl','tasks',store.overlayUrls);

  const pu=$('pomoOverlayUrl');
  if(pu){
    pu.value=store.overlayUrls.pomodoro||'';
    const pb=$('pomoCopyUrl');
    if(pb) pb.addEventListener('click',()=>{ navigator.clipboard.writeText(pu.value); flash(pb,'Copied ✓'); });
  }

  renderPomodoroUI(); // pomoCard was just recreated
  el.scrollTop = scroll;
}

// Attached exactly once (buildLeft() re-runs on visual-setting changes and
// would otherwise register duplicate listeners, causing chat commands to fire multiple times).
let chatListenerAttached = false;
function attachChatListener(){
  if(chatListenerAttached) return;
  chatListenerAttached = true;
  window.addEventListener('spark-chat',e=>{
    const d=e.detail;
    const raw=(d.message||'').trim();
    const lower=raw.toLowerCase();
    const isMod=d.is_mod||d.is_broadcaster;
    if(lower.startsWith('!task')){ if(toolBlocked('tasks', d.display||d.username)) return; }
    if(lower.startsWith('!task add ')){
      const text=raw.slice(10).trim();
      addTask(d.username,d.user_id,d.display||d.username,text,d.is_mod,d.is_sub,d.is_broadcaster);
    } else if(lower.startsWith('!task done ')){
      const num=parseInt(raw.slice(11));
      if(!isNaN(num)) doneTask(d.username,d.user_id,num,isMod,d.is_broadcaster);
    } else if(isMod&&lower.startsWith('!task remove ')){
      removeUserTasks(raw.slice(13).replace(/^@/,'').trim());
    } else if(isMod&&lower==='!task clear'){
      clearAllTasks();
    }
  });
}

export async function initTasks(){
  const d=store.tasks;
  if(d.cfg) deepMerge(cfg, d.cfg);
  // Overlays cannot read the app's theme colours, so a colour saved as one
  // (var(--...)) is replaced with the matching real colour.
  [cfg.hostBox, cfg.viewerBox].forEach(b=>{ if(b && /^var\(/.test(String(b.textColor||''))) b.textColor='#f5f1ff'; });
  if(d.tasks) tasks=d.tasks;
  renumber(); // normalize any gaps in the saved numbering
  // First run with the "looks the same" switch: on only if the two boxes
  // already look the same, so nothing on stream changes.
  if(typeof cfg.overlay.sameLook!=='boolean'){
    cfg.overlay.sameLook = BOX_FIELDS.every(f=>String(cfg.hostBox[f.key])===String(cfg.viewerBox[f.key]));
  }

  initPomodoro(d.pomo||null, {
    persist,
    getHostTasks: ()=>tasks.filter(t=>t.isHost&&!t.done),
    completeTask: (id)=>{
      const t=tasks.find(t=>t.id===id&&!t.done);
      if(t) setDone(t, true);
    },
  });

  buildLeft();
  attachChatListener();
  initStage();
  renderTaskList();
}

// ── Home widget ────────────────────────────────────────────────────────────────
// Your own tasks only (not viewers'), the same list as the top of this tab.
export function tasksHomeState(){
  return tasks.filter(t => t.isHost).map(t => ({ id: t.id, num: t.num, text: t.text, done: !!t.done }));
}
export function taskHomeToggle(id){
  const t = tasks.find(x => x.id === id); if(t) setDone(t, !t.done);
}
export function taskHomeAdd(text){
  const v = String(text || '').trim(); if(!v) return false;
  tasks.push({ id: uid(), num: 0, username: 'host', userId: 'host', display: hostLabel(), text: v, done: false, doneAt: null, isHost: true });
  renumber(); renderTaskList(); persist();
  return true;
}
