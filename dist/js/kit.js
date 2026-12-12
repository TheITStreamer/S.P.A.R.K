// ── Shared building blocks for tab layouts ───────────────────────────────────
// foldHtml       a card whose body opens and closes from its heading. Which
//                folds are open is remembered per fold id.
// wireFolds      makes every fold inside a container clickable; call after the
//                container's HTML is set.
// autoFold       folds a tab's settings cards for it, keeping its main cards open.
// pickTilesHtml  a row of style tiles, each with a small sample and a name.

const FOLD_KEY = 'spark_folds';

function openFolds(){
  try{ return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; }
  catch(e){ return {}; }
}

function escText(s){
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// forceOpen opens it this time without changing what is remembered.
export function foldHtml(id, title, hint, bodyHtml, forceOpen){
  const open = !!forceOpen || !!openFolds()[id];
  return `<section class="card fold${open ? '' : ' closed'}" data-fold="${escText(id)}">
    <button type="button" class="fold-head" aria-expanded="${open}">
      <svg class="fold-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      <span>${title}</span><span class="fold-hint">${hint || ''}</span>
    </button>
    <div class="fold-body">${bodyHtml}</div>
  </section>`;
}

function wireFold(sec){
  if(sec.dataset.wired) return;
  sec.dataset.wired = '1';
  const btn = sec.querySelector(':scope > .fold-head');
  if(!btn) return;
  btn.addEventListener('click', () => {
    const open = sec.classList.toggle('closed') === false;
    btn.setAttribute('aria-expanded', String(open));
    const all = openFolds();
    if(open) all[sec.dataset.fold] = true; else delete all[sec.dataset.fold];
    try{ localStorage.setItem(FOLD_KEY, JSON.stringify(all)); }catch(e){}
  });
}

export function wireFolds(container){
  if(container) container.querySelectorAll('.fold[data-fold]').forEach(wireFold);
}

// Folds every settings card placed directly in a container, keeping the ones
// named in keep open as plain cards. Cards a tab adds or swaps later are
// folded too, so a tab that rebuilds a card in place needs no changes.
//   id     a name for the tab, so each fold's open state is its own
//   keep   card titles (start of the heading text, any case) to leave open
//   hints  { 'Card title': 'short summary shown on the closed fold' }
//   first  kept card titles to move to the top, in this order
export function autoFold(container, { id, keep = [], hints = {}, first = [] } = {}){
  if(!container) return;
  const lc = v => String(v || '').trim().toLowerCase();
  const keeps = keep.map(lc);
  const titleOf = card => {
    const h = card.querySelector(':scope > h2');
    if(!h) return '';
    const c = h.cloneNode(true);
    c.querySelectorAll('button, input, select, .tag').forEach(n => n.remove());
    return c.textContent.replace(/\s+/g, ' ').trim();
  };
  const wrap = card => {
    const title = titleOf(card);
    if(!title || keeps.some(k => lc(title).startsWith(k))){ card.dataset.nofold = '1'; return; }
    const h = card.querySelector(':scope > h2');
    // A heading with no controls in it would only repeat the fold's own title.
    if(h && !h.querySelector('button, input, select')) h.classList.add('fold-dup');
    const holder = document.createElement('div');
    holder.innerHTML = foldHtml(id + ':' + title, escText(title), escText(hints[title]), '');
    const sec = holder.firstElementChild;
    container.insertBefore(sec, card);
    sec.querySelector('.fold-body').appendChild(card);
    wireFold(sec);
  };
  const firsts = first.map(lc);
  const scan = () => {
    Array.from(container.children).forEach(ch => {
      if(ch.classList.contains('card') && !ch.classList.contains('fold') && !ch.dataset.nofold) wrap(ch);
    });
    // Main cards to the top. Each is moved only when out of place, so the
    // moves this makes do not set off another round.
    let at = null;
    firsts.forEach(f => {
      const card = Array.from(container.children).find(ch => ch.dataset.nofold && lc(titleOf(ch)).startsWith(f));
      if(!card) return;
      const want = at ? at.nextElementSibling : container.firstElementChild;
      if(card !== want) container.insertBefore(card, want);
      at = card;
    });
  };
  new MutationObserver(scan).observe(container, { childList:true });
  scan();
}

// tiles: [{ id, name, sampleHtml, on }]. Each tile is a button carrying
// data-pick="<id>"; the caller listens for clicks on the container.
export function pickTilesHtml(tiles){
  return `<div class="pick-grid">${tiles.map(t =>
    `<button type="button" class="pick-tile${t.on ? ' on' : ''}" data-pick="${escText(t.id)}" aria-pressed="${!!t.on}">
      <span class="pick-stage">${t.sampleHtml}</span>
      <span class="pick-name">${escText(t.name)}</span>
    </button>`).join('')}</div>`;
}
