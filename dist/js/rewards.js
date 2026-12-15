// ── Channel point rewards made by SPARK ──────────────────────────────────────
// Creates a channel point reward from inside SPARK. By default every redeem
// counts as done the moment it happens, so nothing waits in Twitch's request
// queue. With { skipQueue:false } each redeem waits until SPARK marks it done
// or gives the points back, which is what lets a tab refund a redeem it could
// not use.
//
// openCreateReward(opts) resolves the new reward ({ id, title, cost }) or null
// if the popup was closed without creating one.

const { invoke } = window.__TAURI__.core;

function errText(e){ return String(e && e.message ? e.message : e); }

export function openCreateReward(opts = {}){
  const skipQueue = opts.skipQueue !== false;
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'spk-dlg-scrim';
    wrap.style.zIndex = '9000';
    wrap.innerHTML = `<div class="spk-dlg" role="dialog" aria-modal="true" style="width:460px">
      <div class="spk-dlg-title">Create a channel point reward</div>
      <div class="hint" style="margin:0 0 10px">You can still change its picture and colour on Twitch.</div>
      <label for="rwTitle">Name</label>
      <input type="text" id="rwTitle" maxlength="45" placeholder="e.g. Hydrate!">
      <div class="row mt" style="gap:10px">
        <div style="flex:1"><label for="rwCost">Cost (points)</label><input type="number" id="rwCost" min="1" value="500"></div>
      </div>
      <label class="mt" for="rwPrompt">Description (optional)</label>
      <input type="text" id="rwPrompt" maxlength="200" placeholder="What the viewer sees when they pick it">
      <label class="checkrow"><input type="checkbox" id="rwInput"> Viewer has to type something</label>
      <div class="hint" id="rwMsg" style="min-height:1.2em"></div>
      <div class="spk-dlg-btns">
        <button type="button" class="btn-sm btn-ghost" id="rwCancel">Cancel</button>
        <button type="button" class="btn-sm btn-gold" id="rwCreate">Create reward</button>
      </div>
    </div>`;
    const q = sel => wrap.querySelector(sel);
    const done = v => { document.removeEventListener('keydown', onKey, true); wrap.remove(); resolve(v); };
    const onKey = e => { if(e.key === 'Escape'){ e.preventDefault(); done(null); } };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('mousedown', e => { if(e.target === wrap) done(null); });
    q('#rwCancel').addEventListener('click', () => done(null));

    let busy = false;
    q('#rwCreate').addEventListener('click', async () => {
      if(busy) return;
      const title = q('#rwTitle').value.trim();
      const cost = parseInt(q('#rwCost').value, 10);
      const msg = q('#rwMsg');
      if(!title){ msg.textContent = 'Give the reward a name.'; return; }
      if(!(cost >= 1)){ msg.textContent = 'The cost has to be at least 1 point.'; return; }
      busy = true;
      q('#rwCreate').disabled = true;
      msg.textContent = 'Creating…';
      try{
        const r = await invoke('twitch_create_spark_reward', {
          title, cost,
          prompt: q('#rwPrompt').value.trim(),
          inputRequired: q('#rwInput').checked,
          skipQueue,
        });
        done(r && r.id ? r : null);
      }catch(e){
        msg.textContent = 'Twitch said: ' + errText(e);
        busy = false;
        q('#rwCreate').disabled = false;
      }
    });

    document.body.appendChild(wrap);
    setTimeout(() => q('#rwTitle').focus(), 0);
  });
}

// A reward list entry's label.
export function rewardLabel(rw){
  return rw.title || rw.id;
}
