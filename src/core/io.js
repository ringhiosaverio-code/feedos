/* FeedOS 16 · scambio di file: scaricamento, CSV all'italiana (punto e virgola, virgola decimale), lettura file. */
import { toast } from './store.js';
import { META as EDITION } from '../editions/meta.js';

/** Scarica un contenuto come file (funziona offline, senza server). Dentro una pagina ospite che offre il salvataggio
 * (visualizzatore di claude.ai, permesso «downloads») il file passa da lì, con la conferma di chi guarda.
 * → Promise<boolean>: vero se il file è stato consegnato (dal browser, o accettato da chi guarda).
 * opts.notify = false: nessun avviso di riuscita (chi chiama ne mostra uno suo). */
export function download(filename, content, mime = 'text/plain;charset=utf-8', opts = {}) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const host = typeof window !== 'undefined' ? window.claude : null;
  if (!host?.use) { saveByLink(filename, blob); return Promise.resolve(true); }
  return host.use('downloads').then(dl => {
    if (!dl) { toast(`Questa vista non permette di scaricare file: apri ${EDITION.product} dal file HTML per esportare`, 'err'); return false; }
    return dl.save({ filename, data: blob }).then(() => { if (opts.notify !== false) toast(`File pronto: ${filename}`); return true; }, e => {
      const code = e?.code || 'unavailable';
      if (code === 'declined') return false; // chi guarda ha detto no: niente da fare
      if (code === 'rate_limited') toast('C’è già una richiesta di salvataggio aperta: conferma o chiudi quella, poi riprova', 'err');
      else if (code === 'rejected_extension' || code === 'extension_not_enabled') toast(`Il formato di ${filename} non si può scaricare da questa vista`, 'err');
      else toast(`Questa vista non permette di scaricare file: apri ${EDITION.product} dal file HTML per esportare`, 'err');
      return false;
    });
  }, () => { saveByLink(filename, blob); return true; });
}
function saveByLink(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// celle che un foglio di calcolo interpreterebbe come formula (= + - @, tabulazione, a capo iniziale)
const RISKY = /^[=+\-@\t\r]/, NUMERIC = /^[+-]?\d+(?:[.,]\d+)*$/;
const q = v => {
  if (v == null) return '';
  let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  if (typeof v !== 'number' && RISKY.test(s) && !NUMERIC.test(s)) s = "'" + s;
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
/** CSV con separatore «;» e BOM, leggibile da Excel in italiano. cols: [{key|value(row), label}]
 *  Le celle di testo che iniziano con = + - @ ricevono un apice davanti (niente formule eseguite all'apertura). */
export function toCSV(rows, cols) {
  const head = cols.map(c => q(c.label)).join(';');
  const body = rows.map(r => cols.map(c => q(c.value ? c.value(r) : r[c.key])).join(';'));
  return '﻿' + [head, ...body].join('\r\n');
}

/** Lettura CSV tollerante: separatore «;» o «,» o tabulazione, virgolette, numeri con virgola decimale. */
export function parseCSV(text) {
  const t = String(text).replace(/^﻿/, '');
  const first = t.split(/\r?\n/)[0] || '';
  const sep = [';', '\t', ','].map(s => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', inQ = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inQ) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter(r => r.some(c => String(c).trim() !== ''));
  if (!clean.length) return { header: [], rows: [] };
  const header = clean[0].map(h => h.trim());
  return { header, rows: clean.slice(1).map(r => Object.fromEntries(header.map((h, k) => [h, (r[k] ?? '').trim()]))) };
}

/** Numero da testo italiano o internazionale: «1.234,5» · «1.250» · «1234.5» · «12,3 %». */
export function num(s) {
  if (s == null) return null;
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  let x = String(s).trim().replace(/[€%\s]/g, '');
  if (!x) return null;
  if (x.includes(',') && x.includes('.')) x = x.lastIndexOf(',') > x.lastIndexOf('.') ? x.replace(/\./g, '').replace(',', '.') : x.replace(/,/g, '');
  else if (x.includes(',')) x = x.replace(',', '.');
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(x)) x = x.replace(/\./g, ''); // «1.250» in un file italiano sono milleduecentocinquanta
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
}

export function readFile(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(file); });
}

export function stamp() { const d = new Date(); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
