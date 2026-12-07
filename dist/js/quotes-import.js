// Reads a quotes file into SPARK's quote shape: { n, text, game, date, by }.
//
// Two formats are understood:
//
//   Mix It Up export (tab separated, header "#  Quote  Game  Date/Time").
//     Fields are never wrapped in quotes, so a quote that starts with " is
//     taken literally. Mix It Up writes "0001-01-01 12:00 AM" for a quote with
//     no date. On older quotes the Game column holds the date and the
//     Date/Time column holds that empty marker; those come in as a date with
//     no game.
//
//   SPARK's own Export CSV (Number, Quote, Game, Date, Added by).
//
// Returns { quotes, format } or throws an Error with a readable message.

const EMPTY_DATE = /^0001-01-01/;
const DATE_ONLY = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/;

// "2025-07-21 7:25 PM" or "2025-01-18 11:28" -> "2025-07-21". Empty if not a date.
function isoDate(v){
  const s = String(v || '').trim();
  if(!s || EMPTY_DATE.test(s)) return '';
  const m = DATE_ONLY.exec(s);
  if(!m) return '';
  return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

function looksLikeDate(v){ return DATE_ONLY.test(String(v || '').trim()); }

// Quote-aware CSV, for SPARK's own export.
function parseCsv(text){
  const rows = [];
  let row = [], cell = '', i = 0, inQ = false;
  while(i < text.length){
    const ch = text[i];
    if(inQ){
      if(ch === '"'){
        if(text[i + 1] === '"'){ cell += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      cell += ch; i++; continue;
    }
    if(ch === '"' && cell === ''){ inQ = true; i++; continue; }
    if(ch === ','){ row.push(cell); cell = ''; i++; continue; }
    if(ch === '\r'){ i++; continue; }
    if(ch === '\n'){ row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += ch; i++;
  }
  if(cell !== '' || row.length){ row.push(cell); rows.push(row); }
  return rows;
}

export function parseQuotesFile(raw){
  const text = String(raw || '').replace(/^﻿/, '');
  const lines = text.split(/\r?\n/);
  const header = (lines[0] || '').toLowerCase();

  // Mix It Up: tab separated with a Quote column.
  if(header.includes('\t') && header.includes('quote')){
    const cols = lines[0].split('\t').map(c => c.trim().toLowerCase());
    const iNum = cols.indexOf('#');
    const iQuote = cols.indexOf('quote');
    const iGame = cols.indexOf('game');
    const iDate = cols.findIndex(c => c.startsWith('date'));
    if(iQuote < 0) throw new Error('This file has no Quote column.');
    const quotes = [];
    lines.slice(1).forEach(line => {
      if(!line.trim()) return;
      const f = line.split('\t');
      const body = (f[iQuote] || '').trim();
      if(!body) return;
      let game = iGame >= 0 ? (f[iGame] || '').trim() : '';
      let date = iDate >= 0 ? isoDate(f[iDate]) : '';
      // Older Mix It Up quotes: the date sits in the Game column.
      if(looksLikeDate(game)){
        if(!date) date = isoDate(game);
        game = '';
      }
      const n = iNum >= 0 ? parseInt(f[iNum], 10) : NaN;
      quotes.push({ n: Number.isFinite(n) && n > 0 ? n : null, text: body, game, date, by: '' });
    });
    return { quotes, format: 'Mix It Up' };
  }

  // SPARK export: comma separated with Number and Quote columns.
  const rows = parseCsv(text);
  const cols = (rows[0] || []).map(c => c.trim().toLowerCase());
  const iQuote = cols.indexOf('quote');
  if(iQuote >= 0){
    const iNum = cols.indexOf('number');
    const iGame = cols.indexOf('game');
    const iDate = cols.indexOf('date');
    const iBy = cols.indexOf('added by');
    const quotes = [];
    rows.slice(1).forEach(r => {
      const body = (r[iQuote] || '').trim();
      if(!body) return;
      const n = iNum >= 0 ? parseInt(r[iNum], 10) : NaN;
      quotes.push({
        n: Number.isFinite(n) && n > 0 ? n : null,
        text: body,
        game: iGame >= 0 ? (r[iGame] || '').trim() : '',
        date: iDate >= 0 ? isoDate(r[iDate]) : '',
        by: iBy >= 0 ? (r[iBy] || '').trim() : '',
      });
    });
    return { quotes, format: 'SPARK' };
  }

  throw new Error('SPARK does not recognise this file. It reads Mix It Up quote exports and SPARK\'s own Export CSV.');
}
