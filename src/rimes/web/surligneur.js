// Surligneur de rimes : lit les données JSON de la page et colore le texte.
// couleur = famille de sons, intensité = force, trait plein = fin de vers, pointillé = rime interne.
(() => {
  const D = JSON.parse(document.getElementById('rimes-data').textContent);
  const T = D.texte;
  const FAM = D.familles;
  const TYPES = ['exacte', 'assonance', 'consonance', 'multi', 'identite'];
  const TYPE_LABEL = { exacte: 'exacte', assonance: 'assonance', consonance: 'consonance', multi: 'multisyllabique', identite: 'même mot' };
  const maxD = D.rimes.reduce((m, r) => Math.max(m, r.d), 1);
  const st = {
    seuil: D.seuil_defaut,
    dist: D.distance_defaut ? D.distance_defaut : Infinity,
    types: new Set(TYPES),
    phon: false,
    seule: null,
  };
  const $ = (id) => document.getElementById(id);

  const lines = [];
  {
    let p = 0;
    for (const l of T.split('\n')) { lines.push([p, p + l.length]); p += l.length + 1; }
  }
  const versByStart = new Map();
  for (const v of D.vers) if (v.kind === 'lyric') versByStart.set(v.s, v);

  function hexRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function bg(hex, s) {
    const [r, g, b] = hexRgb(hex);
    const a = 0.14 + 0.62 * Math.max(0, Math.min(1, (s - 0.4) / 0.6));
    return `rgba(${r},${g},${b},${a.toFixed(2)})`;
  }
  const visible = () =>
    D.rimes.filter((r) => r.s >= st.seuil && r.d <= st.dist && st.types.has(r.t) && (st.seule === null || r.f === st.seule));

  let spansByRhyme = new Map();

  function render() {
    const vis = visible();
    const marks = [];
    for (const r of vis) {
      marks.push({ s: r.a[0], e: r.a[1], r, fin: r.fa });
      marks.push({ s: r.b[0], e: r.b[1], r, fin: r.fb });
    }
    const unsure = st.phon ? D.incertains : [];
    const out = $('texte');
    out.textContent = '';
    spansByRhyme = new Map();
    for (const [ls, le] of lines) {
      const row = document.createElement('div');
      row.className = 'ligne';
      const lm = marks.filter((m) => m.s < le && m.e > ls);
      const lu = unsure.filter((u) => u.s < le && u.e > ls);
      const cuts = new Set([ls, le]);
      for (const m of lm) { cuts.add(Math.max(ls, m.s)); cuts.add(Math.min(le, m.e)); }
      for (const u of lu) { cuts.add(Math.max(ls, u.s)); cuts.add(Math.min(le, u.e)); }
      const pts = [...cuts].sort((a, b) => a - b);
      for (let k = 0; k < pts.length - 1; k++) {
        const x = pts[k], y = pts[k + 1];
        if (x === y) continue;
        const txt = T.slice(x, y);
        const cov = lm.filter((m) => m.s <= x && m.e >= y).sort((a, b) => b.r.s - a.r.s);
        const isUnsure = lu.some((u) => u.s <= x && u.e >= y);
        if (!cov.length && !isUnsure) { row.append(txt); continue; }
        const sp = document.createElement('span');
        sp.textContent = txt;
        if (isUnsure) sp.classList.add('incertain');
        if (cov.length) {
          const best = cov[0];
          const c = FAM[best.r.f].couleur;
          sp.classList.add('rime');
          sp.style.background = bg(c, best.r.s);
          sp.style.borderBottom = `3px ${best.fin ? 'solid' : 'dotted'} ${c}`;
          sp._rimes = cov.map((m) => m.r);
          for (const m of cov) {
            if (!spansByRhyme.has(m.r.id)) spansByRhyme.set(m.r.id, []);
            spansByRhyme.get(m.r.id).push(sp);
          }
        }
        row.append(sp);
      }
      if (!row.childNodes.length) row.append('​');
      out.append(row);
      const v = versByStart.get(ls);
      if (st.phon && v) {
        const ph = document.createElement('div');
        ph.className = 'phon' + (v.review ? ' review' : '');
        ph.textContent = '/' + v.ipa + '/' + (v.review ? '   ⚠ vers recollé (ligne coupée ?)' : '');
        out.append(ph);
      }
    }
    renderSide(vis);
  }

  function renderSide(vis) {
    // mesures
    const cov = new Set();
    for (const r of vis) {
      for (let i = r.sa[0]; i <= r.sa[1]; i++) cov.add(i);
      for (let i = r.sb[0]; i <= r.sb[1]; i++) cov.add(i);
    }
    const fin = vis.filter((r) => r.p === 'finale');
    const rich = { pauvre: 0, suffisante: 0, riche: 0 };
    for (const r of fin) if (r.r in rich) rich[r.r]++;
    const pct = (x) => Math.round(x * 100) + ' %';
    $('mesures').innerHTML = `
      <dt>Rimes affichées</dt><dd>${vis.length}</dd>
      <dt>Densité</dt><dd>${pct(cov.size / Math.max(1, D.syllabes))} des syllabes</dd>
      <dt>Longueur moyenne</dt><dd>${vis.length ? (vis.reduce((a, r) => a + r.n, 0) / vis.length).toFixed(2) : '0'} syll.</dd>
      <dt>Part de rimes internes</dt><dd>${vis.length ? pct(vis.filter((r) => r.p !== 'finale').length / vis.length) : '–'}</dd>
      <dt>Rimes finales</dt><dd>${fin.length} : ${rich.riche} riches, ${rich.suffisante} suffisantes, ${rich.pauvre} pauvres</dd>`;
    // légende
    const count = new Map();
    for (const r of vis) count.set(r.f, (count.get(r.f) || 0) + 1);
    const leg = $('legende');
    leg.textContent = '';
    const fams = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
    for (const [f, n] of fams) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fam' + (st.seule === f ? ' on' : '');
      b.innerHTML = `<i style="background:${FAM[f].couleur}"></i>${esc(FAM[f].label)} <small>${n}</small>`;
      b.title = st.seule === f ? 'Tout réafficher' : 'Afficher seulement cette famille';
      b.onclick = () => { st.seule = st.seule === f ? null : f; render(); };
      leg.append(b);
    }
    if (st.seule !== null && !count.has(st.seule)) { st.seule = null; }
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // survol : les deux côtés de la rime s'allument, le détail s'affiche
  let lit = [];
  function light(rimes) {
    for (const s of lit) s.classList.remove('lit');
    lit = [];
    if (!rimes) return;
    for (const r of rimes.slice(0, 1)) for (const s of spansByRhyme.get(r.id) || []) { s.classList.add('lit'); lit.push(s); }
  }
  function detail(rimes) {
    const box = $('detail');
    if (!rimes) { box.innerHTML = '<p class="hint">Survole une rime pour voir son détail.</p>'; return; }
    box.innerHTML = rimes.slice(0, 5).map((r) => `
      <div class="d">
        <b style="color:${FAM[r.f].couleur}">${TYPE_LABEL[r.t]}</b> · ${r.p} · force ${r.s.toFixed(2)}
        <div class="pair">« ${esc(T.slice(r.a[0], r.a[1]))} » / « ${esc(T.slice(r.b[0], r.b[1]))} »</div>
        <div class="ipa">/${esc(r.ia)}/ — /${esc(r.ib)}/</div>
        <div class="small">${r.n} syllabe${r.n > 1 ? 's' : ''} · richesse ${r.r} · ${r.d === 0 ? 'même vers' : r.d + ' vers d\'écart'}
        · voyelles ${r.x.V} · fin ${r.x.C} · rareté ${r.x.R}</div>
      </div>`).join('');
  }
  $('texte').addEventListener('mouseover', (e) => {
    const sp = e.target.closest('.rime');
    light(sp ? sp._rimes : null);
    detail(sp ? sp._rimes : null);
  });

  // contrôles
  const seuil = $('seuil'), dist = $('dist');
  seuil.value = st.seuil;
  dist.max = maxD + 1;
  dist.value = st.dist === Infinity ? maxD + 1 : st.dist;
  const showLabels = () => {
    $('seuil-v').textContent = Number(st.seuil).toFixed(2);
    $('dist-v').textContent = st.dist === Infinity ? 'tout le texte' : st.dist === 0 ? 'même vers' : `≤ ${st.dist} vers`;
  };
  seuil.oninput = () => { st.seuil = Number(seuil.value); showLabels(); render(); };
  dist.oninput = () => { const v = Number(dist.value); st.dist = v > maxD ? Infinity : v; showLabels(); render(); };
  for (const t of TYPES) {
    const cb = $('t-' + t);
    cb.checked = true;
    cb.onchange = () => { cb.checked ? st.types.add(t) : st.types.delete(t); render(); };
  }
  const phon = $('phon');
  phon.onchange = () => { st.phon = phon.checked; render(); };
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'p' && !e.ctrlKey && !e.metaKey && e.target.tagName !== 'INPUT') {
      phon.checked = !phon.checked; st.phon = phon.checked; render();
    }
  });
  showLabels();
  detail(null);
  render();
})();
