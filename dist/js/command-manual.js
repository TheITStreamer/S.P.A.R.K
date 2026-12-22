// ── Command Manual ───────────────────────────────────────────────────────────
// Builds a list of every chat command SPARK answers to, grouped by who can use
// it, as Discord markdown. The Settings tab owns the button.
//
// It reads the saved data straight from SPARK's backend at the moment of the
// copy, so every tab's latest settings are included even if that tab is still
// holding a change in memory for its next save.

// Discord's message limit without Nitro is 2000. Room is left for the
// "Part 1 of 2" line added when the manual is split.
const LIMIT = 1970;

const SECTIONS = [
  { perm:'viewer',      title:'💬 Everyone' },
  { perm:'follower',    title:'💙 Followers' },
  { perm:'sub',         title:'💜 Subscribers' },
  { perm:'vip',         title:'🌟 VIPs' },
  { perm:'mod',         title:'🛡️ Mods' },
  { perm:'broadcaster', title:'🎥 Broadcaster' },
];

const PERM_KEYS = SECTIONS.map(s => s.perm);

function normPerm(p){
  return PERM_KEYS.includes(p) ? p : 'viewer';
}

function toolOn(data, id){
  const t = ((data.settings || {}).toolToggles || {})[id];
  return !t || t.enabled !== false;
}

function bang(s){
  const t = String(s || '').trim().toLowerCase();
  if(!t) return '';
  return t.startsWith('!') ? t : '!' + t;
}

// The lowest role ticked in a set of role checkboxes.
function lowestRole(roles){
  const r = roles || {};
  if(r.viewer) return 'viewer';
  if(r.follower) return 'follower';
  if(r.sub) return 'sub';
  if(r.vip) return 'vip';
  if(r.mod) return 'mod';
  return 'broadcaster';
}

// ── Built-in commands ────────────────────────────────────────────────────────
// Each entry: { cmd, about, perm }. `cmd` may include how to type it.

function builtIns(data, enabledOnly){
  const out = [];
  const add = (cmd, about, perm) => out.push({ cmd, about, perm: normPerm(perm) });
  const use = id => !enabledOnly || toolOn(data, id);

  // Quotes
  if(use('quotes')){
    const qc = (data.quotes || {}).cfg || {};
    add('!quote', 'A random quote. Add a number (!quote 12) or a word (!quote pizza) to pick one.', 'viewer');
    add('!addquote', 'Save a quote: !addquote what they said', lowestRole(qc.addRoles || { mod:true }));
    add('!editquote', 'Change a quote: !editquote 12 new text', 'mod');
    add('!delquote', 'Delete a quote: !delquote 12', 'mod');
  }

  // Song Request
  const sr = (data.songrequest || {}).cfg || {};
  if(use('songrequest') && (!enabledOnly || sr.allowSrCommand !== false)){
    add('!sr', 'Request a song: !sr song name or YouTube link', sr.srCmdWho || 'sub');
    add('!srblock', 'Block the song playing now and skip it.', 'mod');
  }

  // Tasks and Pomodoro
  if(use('tasks')){
    add('!task add', 'Add a task to the list: !task add your task', 'viewer');
    add('!task done', 'Finish one of your tasks: !task done 1', 'viewer');
    add('!task remove', 'Remove all of someone\'s tasks: !task remove name', 'mod');
    add('!task clear', 'Clear the whole task list.', 'mod');
  }
  const pomo = ((data.tasks || {}).pomo || {}).cfg || {};
  if(!enabledOnly || pomo.enabled !== false){
    add('!pomo', 'Control the pomodoro timer: !pomo start, pause, resume, skip or reset', 'mod');
  }

  // Timers
  if(use('timers')){
    const TIMER = ((data.timers || {}).autoGlobal || {}).timerCmdWho || 'mod';
    add('!timer', 'Restart a timer by its name: !timer break', TIMER);
    add('!stm', 'Start a timer by number: !stm 1, or !stm all', 'mod');
    add('!ptm', 'Pause a timer by number: !ptm 1, or !ptm all', 'mod');
    add('!rtm', 'Reset a timer by number: !rtm 1, or !rtm all', 'mod');
    add('!dtm', 'Remove a timer by number: !dtm 1', 'mod');
    add('!ctm', 'Remove every timer.', 'mod');
  }

  // Stream markers (always on; a custom !mark command replaces it)
  add('!mark', 'Drop a stream marker, with an optional note: !mark clutch play', 'mod');

  // Counters
  if(use('counters')){
    const list = (data.counters || {}).counters || [];
    list.forEach(c => {
      const name = c.name || 'counter';
      if(c.incCmd) add(bang(c.incCmd), `Add to the ${name} counter.` + (c.allowArg ? ` Add a number to add more: ${bang(c.incCmd)} 3` : ''), c.permission);
      if(c.decCmd) add(bang(c.decCmd), `Take one off the ${name} counter.`, c.permission);
      if(c.resetCmd) add(bang(c.resetCmd), `Reset the ${name} counter to 0.`, 'mod');
    });
  }

  // Goals
  if(use('goals')){
    const bars = (data.goals || {}).bars || [];
    bars.forEach(b => {
      if(b.source !== 'custom' || !b.name) return;
      const c = '!' + String(b.name).toLowerCase().replace(/\s/g, '');
      add(c, `Add progress to the ${b.name} goal: ${c} 5`, 'mod');
    });
  }

  // Giveaway. Older saves held one giveaway under cfg.
  if(use('giveaway')){
    const ga = data.giveaway || {};
    const list = Array.isArray(ga.giveaways) ? ga.giveaways
      : [Object.assign({ name: String((ga.cfg || {}).entryWord || 'giveaway').replace(/^!+/, '') }, ga.cfg || {})];
    list.forEach(g => {
      const word = bang(g.name || 'giveaway');
      let perm = 'mod';
      if(g.allowViewer !== false) perm = 'viewer';
      else if(g.allowFollower !== false) perm = 'follower';
      else if(g.allowSubscriber !== false) perm = 'sub';
      else if(g.allowVip !== false) perm = 'vip';
      add(word, `Enter the ${g.name || 'giveaway'} giveaway while it is open.`, perm);
      add(word + ' open', `Open the ${g.name || 'giveaway'} giveaway.`, 'mod');
      add(word + ' close', `Close the ${g.name || 'giveaway'} giveaway.`, 'mod');
      add(word + ' add name 3', 'Add entries for someone by hand. The number is optional.', 'mod');
      add(word + ' entries', 'See how many entries you have.', 'viewer');
    });
    add(list.length > 1 ? '!draw name' : '!draw', list.length > 1 ? 'Draw a winner from the giveaway with that name.' : 'Draw a giveaway winner.', 'mod');
  }

  // Wheel chat commands that are switched on. Each is listed under the
  // lowest role allowed to use it.
  if(use('wheel')){
    const cc = (data.wheel || {}).chatCmds || {};
    const about = {
      list:   ['', 'List what is on the wheel, numbered, with each chance.'],
      chance: [' 5', 'See the chance of the entry with that number.'],
      set:    [' 5 2%', 'Set the chance of the entry with that number. The others share what is left.'],
      add:    [' Pizza', 'Add an entry to the wheel.'],
      remove: [' 5', 'Take the entry with that number off the wheel.'],
    };
    Object.keys(about).forEach(k => {
      const c = cc[k];
      if(!c || !c.enabled || !c.word) return;
      add(bang(c.word) + about[k][0], about[k][1], lowestRole(c.roles || { mod:true }));
    });
  }

  // Dates
  if(use('dates')){
    const d = data.dates || {};
    (Array.isArray(d.types) ? d.types : []).forEach(t => {
      if(!t || !t.key) return;
      if(enabledOnly && t.enabled === false) return;
      const k = String(t.key).toLowerCase();
      const name = String(t.name || k).toLowerCase();
      const ageNote = t.showAge ? ' Add the year to show your age.' : ' The year is optional.';
      add(`!add${k}`, `Save your ${name}: !add${k} Oct 17.${ageNote} !edit${k} changes it.`, 'viewer');
      add(`!${k}`, `See your ${name} and how many days are left. Add a name to check someone else.`, 'viewer');
      add(`!del${k}`, `Remove your ${name}.`, 'viewer');
    });
    const events = Array.isArray(d.events) ? d.events : [];
    if(!enabledOnly || events.length){
      const rc = bang((d.cfg && d.cfg.releaseCmd) || '!release');
      add(rc, `Countdown to what's coming up. Add a word to find one: ${rc} update`, 'viewer');
    }
  }

  // Command manager
  if(use('commands')){
    add('!addcom', 'Add a chat command: !addcom !name what it says', 'mod');
    add('!editcom', 'Change what a command says: !editcom !name new text', 'mod');
    add('!delcom', 'Delete a command: !delcom !name', 'mod');
  }

  // Overlays on stream
  const oc = (data.settings || {}).overlayCmd || {};
  if(!enabledOnly || oc.enabled !== false){
    const on = bang(oc.name || '!overlay');
    add(on, `Switch an overlay on or off: ${on} goals off, ${on} chat on, ${on} all off`, oc.who || 'mod');
  }

  return out;
}

// ── Custom commands ──────────────────────────────────────────────────────────
// A command that runs on an event (a raid, a follow) is an automation rather
// than something people type, so it is only listed when it has a description.

function customs(data, enabledOnly){
  if(enabledOnly && !toolOn(data, 'commands')) return [];
  const list = (data.commands || {}).commands || [];
  return list
    .filter(c => c && c.name)
    .filter(c => !enabledOnly || c.enabled !== false)
    .filter(c => !(Array.isArray(c.events) && c.events.length) || String(c.about || '').trim())
    .map(c => {
      const aliases = (c.aliases || []).map(bang).filter(Boolean);
      return {
        cmd: bang(c.name),
        also: aliases,
        about: String(c.about || '').trim(),
        perm: normPerm(c.permission),
      };
    });
}

// ── Markdown ─────────────────────────────────────────────────────────────────

function line(e){
  let s = '• `' + e.cmd + '`';
  if(e.also && e.also.length) s += ' (also ' + e.also.map(a => '`' + a + '`').join(', ') + ')';
  if(e.about) s += ' — ' + e.about;
  return s;
}

// Returns { parts: [string], count: number }. One part unless the manual is
// longer than a Discord message, in which case it is split between lines and
// a section that carries on into the next part says so.
export function buildManual(data, opts = {}){
  const enabledOnly = !!opts.enabledOnly;
  const channel = opts.channel ? String(opts.channel) : '';
  const all = builtIns(data, enabledOnly).concat(customs(data, enabledOnly));

  // One entry per command name; a custom command never shares a built-in name.
  const seen = new Set();
  const entries = all.filter(e => { const k = e.cmd.toLowerCase(); if(seen.has(k)) return false; seen.add(k); return true; });

  const title = '# 📖 ' + (channel ? channel + "'s " : '') + 'Chat Commands';
  const parts = [];
  let cur = title;

  const push = (text, heading) => {
    const next = cur ? cur + '\n' + text : text;
    if(next.length <= LIMIT){ cur = next; return; }
    parts.push(cur);
    cur = heading ? heading + ' (continued)\n' + text : text;
  };

  SECTIONS.forEach(sec => {
    const rows = entries.filter(e => e.perm === sec.perm).sort((a, b) => a.cmd.localeCompare(b.cmd));
    if(!rows.length) return;
    const heading = '## ' + sec.title;
    // A heading never sits alone at the bottom of a part.
    const first = heading + '\n' + line(rows[0]);
    if(cur && (cur + '\n\n' + first).length > LIMIT){ parts.push(cur); cur = first; }
    else cur = cur ? cur + '\n\n' + first : first;
    rows.slice(1).forEach(r => push(line(r), heading));
  });

  if(cur) parts.push(cur);
  if(parts.length > 1) return { parts: parts.map((p, i) => p + `\n-# Part ${i + 1} of ${parts.length}`), count: entries.length };
  return { parts, count: entries.length };
}
