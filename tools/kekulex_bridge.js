
// ---------------------------------------------------------------------------------------------------------------------
// Lab notebook bridge - appended to Kekulex's app.js by the notebook's tools/sync_kekulex.mjs (not part of Kekulex).
// Inside the notebook Kekulex runs in an <iframe> of the same origin and talks to the page with postMessage:
//   page -> Kekulex  {target: 'kekulex', type: 'load', sed}       show this drawing (.sed dict; null = empty)
//                    {target: 'kekulex', type: 'render', sed, id, px} -> {source: 'kekulex', type: 'rendered', id, png}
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
