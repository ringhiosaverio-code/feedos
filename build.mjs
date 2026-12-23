/* FeedOS 16 · build: un unico file HTML offline (caratteri, stile e codice incorporati).
 * Uscite: dist/FeedOS-16.html (completa, con il profilo «dati della tesi»),
 *         dist/FeedOS-16-demo.html (pubblica: solo dati dimostrativi),
 *         dist/artifact/feedos-16.html (pubblica, senza scheletro html/head/body, per la pubblicazione). */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
// esbuild dalla cartella del progetto (npm install)
let esbuild;
try { esbuild = require('esbuild'); } catch { console.error('esbuild non trovato: esegui prima «npm install».'); process.exit(1); }
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const dist = p => path.join(ROOT, 'dist', p);
fs.mkdirSync(dist('artifact'), { recursive: true });

const FONTS = [['FeedOS Sans', 'sans-400', 400, 'normal'], ['FeedOS Sans', 'sans-700', 700, 'normal'], ['FeedOS Sans', 'sans-400i', 400, 'italic'],
  ['FeedOS Display', 'display-700', 700, 'normal'], ['FeedOS Display', 'display-400', 400, 'normal'], ['FeedOS Mono', 'mono-400', 400, 'normal'], ['FeedOS Mono', 'mono-700', 700, 'normal']];
const fontCss = FONTS.map(([fam, f, w, st]) => `@font-face{font-family:'${fam}';src:url(data:font/woff;base64,${fs.readFileSync(path.join(ROOT, 'fonts', f + '.woff')).toString('base64')}) format('woff');font-weight:${w};font-style:${st};font-display:swap}`).join('\n');
// app.css per primo (variabili e componenti di base), poi i fogli dei singoli moduli in ordine alfabetico
const STYLES = path.join(ROOT, 'src/styles');
const css = ['app.css', ...fs.readdirSync(STYLES).filter(f => f.endsWith('.css') && f !== 'app.css').sort()]
  .map(f => `/* ${f} */\n` + fs.readFileSync(path.join(STYLES, f), 'utf8')).join('\n');

// versione pubblica: chi importa data/thesis.js riceve un modulo vuoto, così i dati della tesi non vengono nemmeno letti
const noThesis = {
  name: 'senza-tesi',
  setup(b) {
    b.onResolve({ filter: /(^|[\\/])data[\\/]thesis\.js$/ }, () => ({ path: 'thesis-pubblica', namespace: 'vuoto' }));
    b.onLoad({ filter: /.*/, namespace: 'vuoto' }, () => ({ contents: 'export const THESIS = null;', loader: 'js' }));
  },
};
// edizione agrofarmaci (DifesaOS): i moduli editions/meta.js e editions/app.js diventano quelli di editions/agrofarmaci/
const edition = id => ({
  name: 'edizione-' + id,
  setup(b) {
    b.onResolve({ filter: /(^|[\\/])editions[\\/](meta|app)\.js$/ }, a => {
      const which = /meta\.js$/.test(a.path) ? 'meta' : 'app';
      if (a.importer.includes(path.join('editions', id))) return null; // i file dell'edizione importano i propri
      return { path: path.join(ROOT, 'src', 'editions', id, which + '.js') };
    });
  },
});
async function bundle(full, ed = null) {
  const r = await esbuild.build({
    plugins: [...(full ? [] : [noThesis]), ...(ed ? [edition(ed)] : [])],
    entryPoints: [path.join(ROOT, 'src/main.jsx')], bundle: true, minify: true, format: 'iife', write: false, jsx: 'automatic', target: ['es2020'],
    define: { 'process.env.NODE_ENV': '"production"', __FULL__: String(full), __EDITION__: JSON.stringify(ed || 'mangimi') }, nodePaths: [path.join(ROOT, 'node_modules')], legalComments: 'none', metafile: true,
    logLevel: 'error',
  });
  return { js: r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'), meta: r.metafile };
}
const FAVICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#101A14"/><rect y="25" width="32" height="7" fill="#D5940F"/><text x="16" y="21" font-family="Arial Narrow,Arial" font-weight="700" font-size="18" fill="#EDF1EC" text-anchor="middle">F</text></svg>');
const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>FeedOS 18</title><meta name="description" content="FeedOS 17 · sistema operativo del mangimificio: controllo di gestione, finanza, formulazione, acquisti, produzione, qualità, commerciale, economia ed ESG."><link rel="icon" href="${FAVICON}"><meta name="theme-color" content="#101A14">`;
const noscript = `<noscript><div style="max-width:640px;margin:40px auto;font:15px/1.5 Arial,sans-serif;padding:20px">FeedOS 18 ha bisogno di JavaScript. Apri il file con Chrome, Edge, Safari o Firefox.</div></noscript>`;

const t0 = Date.now();
// il profilo della tesi è riservato e non sta nel repository: senza quel file si creano solo le versioni pubbliche
const full = fs.existsSync(path.join(ROOT, 'src/data/thesis.js')) ? await bundle(true) : null;
const pub = await bundle(false);
const page = js => `<!doctype html><html lang="it"><head>${head}<style>${fontCss}\n${css}</style></head><body><div id="root"></div>${noscript}<script>${js}</script></body></html>`;
if (full) fs.writeFileSync(dist('FeedOS-16.html'), page(full.js));
fs.writeFileSync(dist('FeedOS-16-demo.html'), page(pub.js));
fs.writeFileSync(dist('artifact/feedos-16.html'), `<title>FeedOS 18</title><style>${fontCss}\n${css}</style><div id="root"></div><script>${pub.js}</script>`);
// DifesaOS (edizione agrofarmaci): solo la versione pubblica con l'azienda dimostrativa inventata
const agro = await bundle(false, 'agrofarmaci');
const AGRO_TITLE = 'DifesaOS 1.0';
const agroHead = head.replace('<title>FeedOS 18</title>', `<title>${AGRO_TITLE}</title>`)
  .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="DifesaOS · gestione dell’azienda di agrofarmaci: registrazioni e sostanze attive, schede di sicurezza, Seveso e ADR, campagne e premi, controllo di gestione, finanza, produzione, qualità ed ESG.">');
fs.writeFileSync(dist('DifesaOS-demo.html'), `<!doctype html><html lang="it"><head>${agroHead}<style>${fontCss}\n${css}</style></head><body><div id="root"></div>${noscript.replace('FeedOS 16', 'DifesaOS')}<script>${agro.js}</script></body></html>`);
fs.writeFileSync(dist('artifact/difesaos.html'), `<title>${AGRO_TITLE}</title><style>${fontCss}\n${css}</style><div id="root"></div><script>${agro.js}</script>`);
const kb = f => (fs.statSync(dist(f)).size / 1024).toFixed(0) + ' KB';
console.log(`build in ${Date.now() - t0} ms · completa ${full ? kb('FeedOS-16.html') : 'non creata (manca il profilo riservato)'} · pubblica ${kb('FeedOS-16-demo.html')} · artifact ${kb('artifact/feedos-16.html')} · DifesaOS ${kb('DifesaOS-demo.html')}`);
if (process.argv.includes('--meta')) console.log(await esbuild.analyzeMetafile((full || pub).meta, { verbose: false }));
const LEAK = ['Galtieri', 'Modugno', 'AVIGAL', 'Avigal', '89.450', '58.759.661'];
const leak = LEAK.filter(w => pub.js.includes(w));
if (leak.length) { console.error('ATTENZIONE: la versione pubblica contiene', leak); process.exitCode = 1; }
// DifesaOS: nessun dato riservato e nessun marchio reale di aziende di agrofarmaci nel file pubblico
const agroLeak = [...LEAK, 'Gowan', 'GOWAN', 'Isagro', 'ISAGRO'].filter(w => agro.js.includes(w));
if (agroLeak.length) { console.error('ATTENZIONE: la versione DifesaOS contiene', agroLeak); process.exitCode = 1; }
if (Object.keys(agro.meta.inputs).some(f => /(^|[\\/])src[\\/]data[\\/]thesis\.js$/.test(f))) { console.error('ATTENZIONE: la versione DifesaOS include thesis.js'); process.exitCode = 1; }
// il modulo con i dati della tesi non deve entrare nella versione pubblica (controllo sugli ingressi del bundle, non solo sul testo)
const thesisIn = Object.keys(pub.meta.inputs).filter(f => /(^|[\\/])src[\\/]data[\\/]thesis\.js$/.test(f));
if (thesisIn.length) { console.error('ATTENZIONE: la versione pubblica include', thesisIn.join(', ')); process.exitCode = 1; }
