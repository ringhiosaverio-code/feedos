/* FeedOS 17 · Operazioni che toccano più archivi insieme (un solo passo annullabile):
 * arrivo di un ordine d'acquisto (anche parziale) → lotto di materia prima in attesa; esito dell'accettazione con la causa del respingimento;
 * storno di un arrivo non ancora usato;
 * registrazione di produzione → prelievo FIFO dai lotti, nuovo lotto di prodotto, scorte aggiornate. */
import { round, dayOfYear, uid } from '../core/util.js';
import { AFB1_LIMITS, SPECIES, afb1Level } from './nutrients.js';

/** Codice lotto di materia prima: M01-26264-07 (materia prima, anno e giorno dell'anno, progressivo). */
export function ingLotCode(ing, date, n) { return `${ing.code.replace('MP', 'M')}-${date.slice(2, 4)}${String(dayOfYear(date)).padStart(3, '0')}-${String(n % 100).padStart(2, '0')}`; }
export function lotCode(line, date, n) { return `L${date.slice(2, 4)}${String(dayOfYear(date)).padStart(3, '0')}-${line.code}-${String(n % 100).padStart(2, '0')}`; }

/** Arrivo di un ordine: il lotto nasce «in attesa» finché l'analisi di accettazione non lo libera.
 *  Un arrivo sotto il 98% della quantità ancora aperta lascia l'ordine «parziale» con il residuo da ricevere. */
export function receivePurchaseOps(d, po, { date, tonnes, ddt, analyses } = {}) {
  const ing = d.ingredients.find(i => i.id === po.ingId);
  if (!ing) return null;
  const prev = po.status === 'parziale' ? +po.receivedT || 0 : 0;
  const t = round(+tonnes || Math.max(0, (+po.tonnes || 0) - prev), 2);
  const total = round(prev + t, 2);
  const status = total >= 0.98 * (+po.tonnes || 0) ? 'ricevuto' : 'parziale';
  const n = d.ingLots.filter(l => l.ingId === ing.id).length + 1;
  const sup = (d.suppliers || []).find(s => s.id === po.supplierId) || (d.suppliers || []).find(s => s.name === (po.supplier || ing.supplier));
  const lot = {
    id: uid('il'), code: ingLotCode(ing, date, n), ingId: ing.id, supplier: po.supplier || ing.supplier, supplierId: sup?.id || po.supplierId || null, date, tonnes: t, remaining: t,
    price: +po.price || +ing.price || 0, ddt: ddt || '', poId: po.id,
    analyses: { PG: analyses?.PG ?? null, UM: analyses?.UM ?? null, AFB1: analyses?.AFB1 ?? null },
    status: 'in attesa', note: 'Arrivo registrato in FeedOS: in attesa dell’analisi di accettazione',
  };
  return [
    { kind: 'update', coll: 'purchases', id: po.id, patch: { status, receivedAt: date, receivedT: total, ...(sup && !po.supplierId ? { supplierId: sup.id } : {}) } },
    { kind: 'add', coll: 'ingLots', obj: lot },
  ];
}

/** Cause di respingimento di un lotto di materia prima. */
export const REJECT_REASONS = [
  { id: 'AFB1', label: 'Aflatossina B1 oltre il limite' }, { id: 'umidità', label: 'Umidità eccessiva' }, { id: 'proteina', label: 'Proteina sotto il contratto' },
  { id: 'corpi estranei', label: 'Corpi estranei o infestanti' }, { id: 'documenti', label: 'Documenti mancanti o non conformi' }, { id: 'altro', label: 'Altro' },
];

/** Esito dell'accettazione di un lotto di materia prima: aggiorna stato e scorta disponibile; un respingimento porta la causa. */
export function acceptIngLotOps(d, lot, { analyses, accept, reason }) {
  const ing = d.ingredients.find(i => i.id === lot.ingId);
  const status = accept ? 'accettato' : 'bloccato';
  const ops = [{ kind: 'update', coll: 'ingLots', id: lot.id, patch: { analyses: { ...lot.analyses, ...analyses }, status, ...(accept ? {} : { rejectReason: reason || 'altro' }) } }];
  if (ing && accept && lot.status !== 'accettato') ops.push({ kind: 'update', coll: 'ingredients', id: ing.id, patch: x => ({ ...x, stock: round((+x.stock || 0) + (+lot.remaining || 0), 4) }) });
  if (ing && !accept && lot.status === 'accettato') ops.push({ kind: 'update', coll: 'ingredients', id: ing.id, patch: x => ({ ...x, stock: round(Math.max(0, (+x.stock || 0) - (+lot.remaining || 0)), 4) }) });
  return ops;
}

/**
 * Storno di un arrivo registrato per errore: solo se il lotto non è stato usato (residuo = quantità, nessun prelievo).
 * Toglie il lotto (e la sua scorta se era accettato) e riapre l'ordine. → {ops} oppure {error}
 */
export function reverseReceiptOps(d, ingLotId) {
  const lot = (d.ingLots || []).find(l => l.id === ingLotId);
  if (!lot) return { error: 'Lotto non trovato.' };
  const used = (d.lots || []).some(p => (p.comp || []).some(c => c.l === ingLotId)) || Math.abs((+lot.remaining || 0) - (+lot.tonnes || 0)) > 0.001;
  if (used) return { error: 'Il lotto è già stato usato in produzione: non si può stornare (registra una rettifica d’inventario).' };
  const ops = [{ kind: 'remove', coll: 'ingLots', id: lot.id }];
  if (lot.status === 'accettato') ops.push({ kind: 'update', coll: 'ingredients', id: lot.ingId, patch: x => ({ ...x, stock: round(Math.max(0, (+x.stock || 0) - (+lot.remaining || 0)), 4) }) });
  const po = lot.poId && (d.purchases || []).find(p => p.id === lot.poId);
  if (po) {
    const left = round(Math.max(0, (+po.receivedT || 0) - (+lot.tonnes || 0)), 2);
    ops.push({ kind: 'update', coll: 'purchases', id: po.id, patch: left > 0.001 ? { status: 'parziale', receivedT: left } : { status: 'confermato', receivedAt: null, receivedT: null } });
  }
  return { ops };
}

/** Prelievo FIFO: i lotti accettati più vecchi, arrivati entro la data di produzione («first»: criterio che precede la data). */
export function allocateFIFO(ingLots, ingId, kg, date, first) {
  const avail = ingLots.filter(l => l.ingId === ingId && l.status === 'accettato' && (+l.remaining || 0) > 1e-6 && l.date <= date)
    .sort((a, b) => (first ? first(a, b) : 0) || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.code < b.code ? -1 : 1));
  const comp = [], take = {};
  let need = kg;
  for (const l of avail) {
    if (need <= 1e-6) break;
    const t = Math.min(need, (+l.remaining) * 1000);
    comp.push({ l: l.id, ing: ingId, kg: round(t, 1) });
    take[l.id] = t / 1000;
    need -= t;
  }
  return { comp, take, short: need > 0.5 ? need : 0 };
}

/**
 * Registrazione di produzione. Restituisce { ops, lot, shortages } — se mancano materie prime tracciate
 * (lotti non registrati o non accettati) non si registra nulla: la tracciabilità deve restare completa.
 * L'aflatossina B1 si calcola sui lotti davvero prelevati: se il FIFO supera il limite della specie si usano prima i lotti
 * con meno AFB1; se non basta, la produzione è bloccata.
 */
export function registerRunOps(d, r) {
  const product = d.products.find(p => p.id === r.productId);
  const formula = d.formulas.find(f => f.id === product?.formulaId);
  const line = d.lines.find(l => l.id === r.lineId);
  if (!product || !formula || !line) return { ops: null, shortages: [], error: 'Prodotto, formula o linea mancanti.' };
  const tonnes = +r.tonnes || 0;
  if (!(tonnes > 0)) return { ops: null, shortages: [], error: 'Indica le tonnellate prodotte.' };
  const ingById = Object.fromEntries(d.ingredients.map(i => [i.id, i])), ingLotById = Object.fromEntries(d.ingLots.map(l => [l.id, l]));
  const level = l => afb1Level(ingById[l.ingId], l).value;
  const pick = first => {
    const comp = [], lotTake = {}, shortages = [];
    for (const l of formula.lines) {
      const a = allocateFIFO(d.ingLots, l.ing, tonnes * (+l.kg), r.date, first);
      comp.push(...a.comp);
      for (const [id, t] of Object.entries(a.take)) lotTake[id] = (lotTake[id] || 0) + t;
      if (a.short) shortages.push({ ing: l.ing, kg: a.short });
    }
    const value = Object.entries(lotTake).reduce((s, [id, t]) => s + t * level(ingLotById[id]), 0) / tonnes;
    const unknown = Object.keys(lotTake).filter(id => afb1Level(ingById[ingLotById[id].ingId], ingLotById[id]).basis === 'ignoto');
    return { comp, lotTake, shortages, value, unknown };
  };
  const limit = AFB1_LIMITS[SPECIES[formula.species || product.species]?.afb1 || 'altri'];
  let sel = pick(), reordered = false;
  if (sel.shortages.length) return { ops: null, shortages: sel.shortages };
  if (sel.value > limit + 1e-9) { sel = pick((a, b) => level(a) - level(b)); reordered = true; }
  const afb1 = { value: sel.value, limit, reordered, unknown: sel.unknown };
  if (sel.value > limit + 1e-9) return { ops: null, shortages: [], afb1, error: `Produzione bloccata: con i lotti disponibili l’aflatossina B1 stimata è ${sel.value.toFixed(1).replace('.', ',')} µg/kg, oltre il limite di ${limit} µg/kg per questa specie.${sel.unknown.length ? ' Alcuni lotti sono senza analisi e contano al valore massimo ammesso: registra l’analisi.' : ' Servono lotti con meno aflatossina o un’altra formula.'}` };
  const { comp, lotTake } = sel;
  const n = d.runs.length + 1;
  const runId = uid('r');
  const lot = { id: 'lt-' + runId, code: lotCode(line, r.date, n), runId, productId: product.id, date: r.date, tonnes: round(tonnes, 2), comp, status: 'in attesa', analyses: [], afb1Est: round(afb1.value, 2),
    ...(reordered ? { note: 'Lotti scelti per minor aflatossina B1 invece che in ordine FIFO: il FIFO avrebbe superato il limite della specie' } : {}) };
  const run = { id: runId, date: r.date, lineId: line.id, productId: product.id, formulaId: formula.id, formulaVersion: formula.version, tonnes: round(tonnes, 2),
    hours: +r.hours || null, kwh: +r.kwh || null, gplKg: +r.gplKg || 0, waste: +r.waste || 0, lotId: lot.id, shift: r.shift || '', note: r.note || '',
    estimated: r.estimated && typeof r.estimated === 'object' ? { ...r.estimated } : null }; // valori stimati (ore, kWh, GPL) non misurati
  const ops = [{ kind: 'add', coll: 'runs', obj: run }, { kind: 'add', coll: 'lots', obj: lot }];
  const byIng = {};
  for (const [id, t] of Object.entries(lotTake)) {
    const il = d.ingLots.find(x => x.id === id);
    ops.push({ kind: 'update', coll: 'ingLots', id, patch: x => ({ ...x, remaining: round(Math.max(0, (+x.remaining || 0) - t), 4) }) });
    byIng[il.ingId] = (byIng[il.ingId] || 0) + t;
  }
  for (const [ing, t] of Object.entries(byIng)) ops.push({ kind: 'update', coll: 'ingredients', id: ing, patch: x => ({ ...x, stock: round(Math.max(0, (+x.stock || 0) - t), 4) }) });
  // il piano della settimana si considera avanzato: nulla da aggiornare, il confronto piano/consuntivo è calcolato
  return { ops, lot, run, shortages: [], afb1 };
}
