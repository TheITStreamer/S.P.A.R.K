// ── Tab layouts ──────────────────────────────────────────────────────────────
// Every tab follows one pattern: its main cards stay open at the top, and the
// rest of its settings fold away under their titles. Tabs with an overlay show
// it on the live preview stage, a 1920 × 1080 picture of the stream.
//
// Tasks, Chat, Credits and D.I.Y set up their own stage because their preview
// needs tab state; the rest are listed here.

import { store } from './store.js';
import { $ } from './utils.js';
import { autoFold } from './kit.js';
import { createStage } from './stage.js';

// Left column id → which cards stay open, and which of those go first.
const FOLDS = {
  wheelLeft:       { id:'wheel',       keep:['Subjects', 'Colour Theme'],            first:['Subjects'] },
  giveawayLeft:    { id:'giveaway',    keep:['Status', 'Entrants'],                  first:['Status', 'Entrants'] },
  timersLeft:      { id:'timers',      keep:['Active Timers', 'New Timer'],          first:['Active Timers'] },
  goalsLeft:       { id:'goals',       keep:['Goal Bars'],                           first:['Goal Bars'] },
  checkinsLeft:    { id:'checkins',    keep:['Check-in Configs'],                    first:['Check-in Configs'] },
  countersLeft:    { id:'counters',    keep:['Counters'],                            first:['Counters'] },
  creditsLeft:     { id:'credits',     keep:['Session', 'Style Preset'],             first:['Session', 'Style Preset'] },
  songrequestLeft: { id:'songrequest', keep:['Manual Request', 'Pear Desktop Connection'], first:['Manual Request', 'Pear Desktop Connection'] },
  bcLeft:          { id:'broadcast',   keep:['Status', 'Stream Info'],               first:['Status', 'Stream Info'] },
};

// Stage host id → the overlay it shows and its usual browser source size and corner.
// The size can be changed in the stage's bar to match the real source.
const STAGES = {
  gaStage:  { tool:'giveaway', w:600, h:600, anchor:'c' },
  tmStage:  { tool:'timers',   w:320, h:300, anchor:'tr' },
  goStage:  { tool:'goals',    w:480, h:160, anchor:'bl' },
  ciStage:  { tool:'checkins', w:400, h:200, anchor:'br',
              empty:'Check-in popups appear here when someone checks in. Use a test redeem to see one.' },
  cntStage: { tool:'counters', w:420, h:420, anchor:'tr' },
};

export function initLayouts(){
  Object.entries(FOLDS).forEach(([el, opts]) => {
    try{ autoFold($(el), opts); }catch(e){ console.error('fold ' + el + ':', e); }
  });
  Object.entries(STAGES).forEach(([el, s]) => {
    const host = $(el); if(!host) return;
    try{
      createStage(host, {
        title: 'Live preview',
        sizeKey: s.tool,
        sources: () => [{ url:(store.overlayUrls || {})[s.tool] || '', w:s.w, h:s.h, anchor:s.anchor }],
        empty: () => s.empty || '',
      });
    }catch(e){ console.error('stage ' + el + ':', e); }
  });
}
