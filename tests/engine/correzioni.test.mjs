/* Regressioni: errori corretti dopo la 16.0. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDemo } from '../../src/data/demo/generator.js';
import { starterData } from '../../src/data/demo/index.js';
import { optimize, afb1Check } from '../../src/engine/formulation.js';
import { registerRunOps, acceptIngLotOps } from '../../src/engine/operations.js';
import { labelFor } from '../../src/engine/label.js';
import { SPECIES, afb1Level } from '../../src/engine/nutrients.js';
import { num } from '../../src/core/io.js';

const today = '2026-09-23';
const d = generateDemo({ today });
const map = a => Object.fromEntries(a.map(x => [x.id, x]));
const milk = d.formulas.find(f => f.specId === 'sp-vl18'), spec = d.specs.find(s => s.id === 'sp-vl18');
const prod = d.products.find(p => p.formulaId === milk.id);
const run = (x, tonnes = 5) => registerRunOps(x, { productId: prod.id, lineId: prod.lineId, tonnes, date: today });
const withMais = AFB1 => ({ ...d, ingLots: d.ingLots.map(l => l.ingId === 'mais' ? { ...l, analyses: { ...l.analyses, AFB1 } } : l) });
const apply = (x, ops) => { for (const o of ops) x[o.coll] = o.kind === 'add' ? [o.obj, ...x[o.coll]] : x[o.coll].map(y => y.id !== o.id ? y : typeof o.patch === 'function' ? o.patch(y) : { ...y, ...o.patch }); };

test('aflatossina: produzione bloccata se i lotti reali superano il limite', () => {
  const r = run(withMais(19));
  assert.equal(r.ops, null); assert.ok(r.afb1.value > 5); assert.match(r.error, /bloccata/);
  assert.ok(run(withMais(2)).ops);
});
test('aflatossina: se il FIFO supera il limite si usano i lotti più puliti, con traccia nel lotto', () => {
  const x = withMais(19);
  x.ingLots = [{ ...x.ingLots.find(l => l.ingId === 'mais' && l.status === 'accettato'), id: 'pulito', code: 'Z', date: today, remaining: 50, analyses: { AFB1: 1 } }, ...x.ingLots];
  const r = run(x);
  assert.ok(r.ops && r.afb1.reordered && r.afb1.value <= 5); assert.match(r.lot.note, /FIFO/);
  assert.ok(r.lot.comp.some(c => c.l === 'pulito'));
});
test('aflatossina: un’analisi mancante vale il caso peggiore, non zero', () => {
  const mais = { ...map(d.ingredients).mais, contam: {} };
  assert.deepEqual(afb1Level(mais), { value: 20, basis: 'ignoto' });
  assert.equal(afb1Level({ category: 'minerale' }).value, 0);
  assert.equal(afb1Check([{ ing: 'mais', kg: 1000 }], { mais }, 'bovini-latte').value, 20);
  const r = optimize({ ingredients: d.ingredients.map(i => i.id === 'mais' ? mais : i), spec, lines: [], options: { contaminant: { AFB1: 5 } } });
  if (r.status === 'optimal') { assert.ok(afb1Check(r.lines, { ...map(d.ingredients), mais }, 'bovini-latte').value <= 5 + 1e-6); assert.deepEqual(r.afb1Assumed, ['mais']); }
  const u = withMais(null); u.ingredients = u.ingredients.map(i => i.id === 'mais' ? mais : i);
  assert.equal(run(u).ops, null);
});
test('demo: nessun lotto per specie sensibili oltre il limite', () => {
  const L = map(d.ingLots), P = map(d.products), I = map(d.ingredients);
  for (const l of d.lots) if (SPECIES[P[l.productId].species].afb1 === 'giovani_lattifere')
    assert.ok(l.comp.reduce((s, c) => s + c.kg * afb1Level(I[L[c.l].ingId], L[c.l]).value, 0) / (l.tonnes * 1000) <= 5, l.code);
});
test('la variazione massima non allarga mai la specifica', () => {
  const kg = milk.lines.find(l => l.ing === 'mais').kg;
  const at = max => optimize({ ingredients: d.ingredients, spec: { ...spec, ingLimits: { ...spec.ingLimits, mais: { min: 0, max } } }, lines: milk.lines, options: { maxChange: 30 } });
  const r = at(kg - 100);
  assert.equal(r.status, 'infeasible'); assert.match(r.message, /Mais/);
  const ok = at(kg - 5); if (ok.status === 'optimal') assert.ok((ok.lines.find(l => l.ing === 'mais')?.kg ?? 0) <= kg - 5 + 1e-6);
});
test('scorte e lotti restano allineati anche per i microingredienti', () => {
  const x = structuredClone(d), tot = () => Object.fromEntries(x.ingredients.map(i => [i.id, x.ingLots.filter(l => l.ingId === i.id && l.status === 'accettato').reduce((s, l) => s + l.remaining, 0)]));
  const s0 = map(x.ingredients), l0 = tot();
  for (let k = 0; k < 40; k++) { const r = run(x, 4); assert.ok(r.ops, r.error); apply(x, r.ops); }
  const l1 = tot();
  for (const i of x.ingredients) assert.ok(Math.abs((s0[i.id].stock - i.stock) - (l0[i.id] - l1[i.id])) < 0.02, i.id);
  assert.ok(map(x.ingredients).premix.stock < s0.premix.stock - 1);
  const lot = { ...x.ingLots[0], ingId: 'premix', status: 'in attesa', remaining: 0.04 };
  const p0 = map(x.ingredients).premix.stock; apply(x, acceptIngLotOps(x, lot, { accept: true }));
  assert.ok(Math.abs(map(x.ingredients).premix.stock - p0 - 0.04) < 1e-6);
});
test('numeri italiani con il punto delle migliaia', () => {
  for (const [s, v] of [['1.250', 1250], ['1.234.567', 1234567], ['1.250,50', 1250.5], ['240,00', 240], ['1234.5', 1234.5], ['0.305', 0.305], ['12.5', 12.5]]) assert.equal(num(s), v, s);
});
test('cartellino: additivi solo dalla scheda della premiscela', () => {
  const mk = ings => labelFor({ product: prod, formula: milk, spec, ingById: map(ings), company: {} });
  const own = starterData().ingredients;
  assert.ok(mk(d.ingredients).additives.length && !mk(d.ingredients).additivesMissing);
  assert.equal(mk(own).additives.length, 0); assert.equal(mk(own).additivesMissing, true);
});
