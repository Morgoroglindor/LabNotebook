
// ---------------------------------------------------------------------------------------------------------------------
// Lab notebook bridge - appended to Kekulex's app.js by the notebook's tools/sync_kekulex.mjs (not part of Kekulex).
// Inside the notebook Kekulex runs in an <iframe> of the same origin and talks to the page with postMessage:
//   page -> Kekulex  {target: 'kekulex', type: 'load', sed}       show this drawing (.sed dict; null = empty)
//                    {target: 'kekulex', type: 'render', sed, id, px} -> {source: 'kekulex', type: 'rendered', id, png}
//                    {target: 'kekulex', type: 'build', id, reactants, products, above, below} -> {type: 'built', id, sed, molecules, missing}
//                    (a reaction from SMILES: reactants, the arrow with texts above / below, products)
//   Kekulex -> page  {source: 'kekulex', type: 'ready'}           RDKit started, ready for 'load'
//                    {source: 'kekulex', type: 'loaded', molecules}  after 'load' (not an edit: nothing to save)
//                    {source: 'kekulex', type: 'change', sed, molecules: [{smiles, inchikey, formula, exact, mw, role}]}
//   role: 'reactant' / 'product' around the reaction arrow (null without an arrow); molecules left to right
// The drawing is the notebook's, so Kekulex's own autosave (localStorage) is not used to open one here.
if (window.parent !== window) {
  const post = msg => window.parent.postMessage({ source: 'kekulex', ...msg }, location.origin);
  let loading = false, changeTimer = null;

  // Reactants / products around the first straight arrow, as Kekulex's stoich.reaction_columns decides: structures
  // left of the tail, above or below the arrow are reactants (reagents, catalysts), right of the head products.
  const roleOf = (cx, d = doc) => {
    const ar = [...d.arrows.values()].find(a => !String(a.kind || '').startsWith('curved'));
    if (!ar) return null;
    const lo = Math.min(ar.x1, ar.x2), hi = Math.max(ar.x1, ar.x2), forward = ar.x2 >= ar.x1;
    const after = forward ? cx > hi : cx < lo;
    return after ? 'product' : 'reactant';
  };
  const molecules = (d = doc) => {
    if (!RD || !d.atoms.size) return [];
    return d.fragments([...d.atoms.keys()]).map(frag => {
      const info = analyse(RD, d, new Set(frag));
      const cx = frag.reduce((s, a) => s + d.atoms.get(a).x, 0) / frag.length;
      return { smiles: info.smiles, inchikey: info.inchikey, formula: info.formula, exact: info.exact, mw: info.average,
               role: roleOf(cx, d), cx };
    }).filter(m => m.smiles).sort((a, b) => a.cx - b.cx);
  };
  const report = () => {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      try { post({ type: 'change', sed: doc.toDict(), molecules: molecules() }); } catch (e) { console.warn('kekulex bridge', e); }
    }, 400);
  };

  // Only changes made by someone working in the drawing are reported (and so saved): nothing Kekulex does on its own
  // when a page opens, and nothing before the first click, touch or key press inside it.
  let touched = false;
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, () => { touched = true; }, true);
  const edited0 = edited;                                  // every change of the drawing goes through edited()
  edited = function () { edited0(); if (!loading && touched) report(); };

  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.data?.target !== 'kekulex') return;
    if (e.data.type === 'load') {
      loading = true;
      try {
        doc = e.data.sed ? Doc.fromDict(e.data.sed) : new Doc();
        undo.length = 0; redo.length = 0; state.sel.clear();
        edited(); resize(); fit(); syncHistory();
      } finally { loading = false; }
      try { post({ type: 'loaded', molecules: molecules() }); } catch (err) { console.warn('kekulex bridge', err); }
    } else if (e.data.type === 'build') {              // a reaction drawn from SMILES (a procedure of the library)
      try {
        const d = new Doc(), gap = 1.0, pad = 0.8, missing = [];
        let x = 0;
        const put = smi => {                             // laid out by Kekulex (RDKit), placed to the right of what is there
          if (typeof smi === 'object' && smi) {          // {text}: a compound without a structure, written by its name
            const t = d.texts.get(d.addText(x, -0.35, String(smi.text || '')));
            t.formula = !!smi.formula;
            x += String(smi.text || '').length * 0.3 + gap;
            return true;
          }
          const r = insertSmiles(RD, d, smi, 0, 0);
          if (!r || !r.ids.length) { missing.push(smi); return false; }
          const xs = r.ids.map(i => d.atoms.get(i).x), lo = Math.min(...xs), hi = Math.max(...xs);
          for (const i of r.ids) d.atoms.get(i).x += x - lo + pad;   // room for the end atoms' labels (OH, HO)
          x += (hi - lo) + 2 * pad + gap;
          return true;
        };
        const row = list => list.forEach((smi, k) => { if (put(smi) && k < list.length - 1) { d.addText(x - gap / 2 - 0.15, 0.15, '+'); } });
        row(e.data.reactants || []);
        if (e.data.arrow === false) {                    // structures only (a compound to edit): no arrow, no products
          post({ type: 'built', id: e.data.id, sed: d.toDict(), molecules: molecules(d), missing });
          return;
        }
        // a label is a string or {text, formula}: formula draws its digits after a letter as subscripts (H2SO4), as the
        // desktop does; long labels go in lines of ~18 characters, cut at commas
        const wrap = list => list.filter(Boolean).flatMap(l => {
          const text = typeof l === 'string' ? l : String(l.text || ''), formula = typeof l === 'object' && !!l.formula;
          const lines = [];
          for (const part of text.split(/,\s*/)) {
            const last = lines.length - 1;
            if (last >= 0 && (lines[last] + ', ' + part).length <= 18) lines[last] += ', ' + part; else lines.push(part);
          }
          return lines.map(t => ({ text: t, formula }));
        });
        const above = wrap(e.data.above || []), below = wrap(e.data.below || []);
        const longest = Math.max(0, ...above.map(t => t.text.length), ...below.map(t => t.text.length));
        const len = Math.max(2.5, Math.min(10, longest * 0.3 + 1.2));
        d.addArrow(x, 0, x + len, 0, 'forward');
        const label = (l, y) => Object.assign(d.texts.get(d.addText(x + len / 2, y, l.text)), { align: 'center', formula: l.formula });
        above.forEach((l, k) => label(l, -1.0 - (above.length - 1 - k) * 0.85));
        below.forEach((l, k) => label(l, 0.35 + k * 0.85));
        x += len + gap;
        row(e.data.products || []);
        post({ type: 'built', id: e.data.id, sed: d.toDict(), molecules: molecules(d), missing });
      } catch (err) { post({ type: 'built', id: e.data.id, sed: null, molecules: [], error: String(err) }); }
    } else if (e.data.type === 'render') {             // a picture of a drawing, drawn by Kekulex itself
      try {
        const d = e.data.sed ? Doc.fromDict(e.data.sed) : null;
        const c = d ? toCanvas(d, e.data.px || 70) : null;
        post({ type: 'rendered', id: e.data.id, png: c ? c.toDataURL('image/png') : null, width: c?.width || 0, height: c?.height || 0,
               molecules: d ? molecules(d) : [] });
      } catch (err) { post({ type: 'rendered', id: e.data.id, png: null, error: String(err) }); }
    }
  });

  const waitReady = setInterval(() => {
    if (window.kekulex) { clearInterval(waitReady); post({ type: 'ready' }); }
  }, 50);
}
