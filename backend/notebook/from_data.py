"""
Results rows from a data file: what the readers found, put in the columns of an entry's kind. A spectrum gives its
technique and λmax (and the solvent, when the file name says it); a chromatogram its main peak's retention time and area
%; a voltammogram Epa, Epc, E1/2 and the scan rate; a fitted plate one row per compound with its IC50.

Columns are matched by their key or label, so a kind a lab made itself ('Emission max', 'tR', 'EC50') is filled too.
"""
import re

SOLVENTS = [(r'\b(mecn|acn|acetonitrile|acetonitrila)\b', 'MeCN'), (r'\b(meoh|methanol|metanol)\b', 'MeOH'),
            (r'\b(etoh|ethanol|etanol)\b', 'EtOH'), (r'\b(h2o|water|agua|água)\b', 'water'), (r'\bdmso\b', 'DMSO'),
            (r'\bdmf\b', 'DMF'), (r'\bthf\b', 'THF'), (r'\b(dcm|ch2cl2)\b', 'CH₂Cl₂'), (r'\bchcl3\b', 'CHCl₃'),
            (r'\bpbs\b', 'PBS'), (r'\b(etoac|acoet)\b', 'EtOAc'), (r'\btoluene\b', 'toluene'), (r'\bacetone\b', 'acetone'),
            (r'\b(buffer|tampao|tampão)\b', 'buffer')]

# what a column is, from its key and label: (pattern, what)
WHAT = [(r'\b(lmax|λ ?max|lambda ?max|abs(orption)? max|em(ission)? max|wavelength)\b|λmax', 'lmax'),
        (r'\btechnique\b|\bmethod\b', 'technique'), (r'\bsolvent\b|\bsolvente\b', 'solvent'),
        (r'\bexcitation\b|\bex\b|λ ?ex', 'excitation'), (r'\beps\b|ε|epsilon|molar abs', 'eps'),
        (r'\bepa\b', 'epa'), (r'\bepc\b', 'epc'), (r'\be ?1/2\b|\be12\b|\be½|half.?wave', 'e12'),
        (r'Δ ?ep|delta ?ep|\bdep\b', 'dep'), (r'scan ?rate|\brate\b', 'rate'),
        (r'\b(ic50|ec50|ec 50|ic 50)\b', 'ic50'), (r'\bhill\b', 'hill'), (r'\br2\b|\br²', 'r2'),
        (r'\bnmr\b|\brmn\b', 'nmr'), (r'\bcompound\b|\bcomposto\b', 'compound'), (r'cell|target|alvo', 'target'), (r'replicate|^n$|\bn\b', 'n'),
        (r'\b(rt|tr|t_?r|retention)\b', 'rt'), (r'purity|pureza|area', 'area')]


_CONC = {'m': 1.0, 'mm': 1e-3, 'µm': 1e-6, 'um': 1e-6, 'μm': 1e-6, 'nm': 1e-9, 'mol/l': 1.0, 'mmol/l': 1e-3, 'µmol/l': 1e-6}


def molar(text):
    """mol/L from '10 µM', '2.5e-5 M', '0,1 mM' (None when it does not say)."""
    m = re.search(r'([\d.,]+(?:e-?\d+)?)\s*(mol/l|mmol/l|µmol/l|mm|µm|μm|um|nm|m)\b', (text or '').lower().replace('×10', 'e'))
    if not m:
        return None
    try:
        return float(m.group(1).replace(',', '.')) * _CONC[m.group(2)]
    except (ValueError, KeyError):
        return None


def path_cm(*texts):
    """The cell's path length in cm from '1 cm cell', '2 mm', 'path 0.5 cm' (1 cm when none says)."""
    for t in texts:
        m = re.search(r'([\d.,]+)\s*(cm|mm)\b', (t or '').lower())
        if m:
            v = float(m.group(1).replace(',', '.'))
            return v / 10 if m.group(2) == 'mm' else v
    return 1.0


def what_of(col):
    text = f"{col.get('key', '')} {col.get('label', '')}".lower()
    for pattern, what in WHAT:
        if re.search(pattern, text):
            return what
    return None


def solvent_in(*texts):
    t = ' '.join(x for x in texts if x).lower().replace('_', ' ').replace('-', ' ')
    return next((name for pattern, name in SOLVENTS if re.search(pattern, t)), None)


def _known(ds):
    """What the file says, by meaning: {'lmax': 522.0, 'technique': 'Fluorescence', ...}."""
    s, k = ds.summary or {}, {}
    if s.get('kind') == 'spectra':
        t = (s.get('traces') or [{}])[0]
        k.update(technique=ds.get_technique_display(), lmax=t.get('lambda_max'), excitation=t.get('excitation_nm'))
        k['solvent'] = solvent_in(ds.original_name, t.get('name'), ds.notes)
        if ds.technique == 'uv-vis' and t.get('max_value') and s.get('count') == 1:
            exp = ds.owner_experiment
            cond = (exp.conditions or {}) if exp is not None else {}
            c = molar(cond.get('concentration'))
            if c:                                             # ε = A / (c l), the path from the settings (1 cm if not said)
                path = path_cm(cond.get('settings'), cond.get('notes'), ds.notes)
                k['eps'] = round(t['max_value'] / (c * path), -1 if t['max_value'] / (c * path) > 1000 else 2)
        k['solvent'] = k['solvent'] or solvent_in(((ds.owner_experiment.conditions or {}).get('solvent') if ds.owner_experiment else '') or '')
    elif s.get('kind') == 'chromatogram' and s.get('main_peak'):
        k.update(technique='HPLC', rt=s['main_peak'].get('rt'), area=s['main_peak'].get('area_pct'))
    elif s.get('kind') == 'nmr' and s.get('text'):
        k.update(technique=s.get('label', 'NMR').split(' (')[0], nmr=f"{s['label']} {s['text']}", solvent=s.get('solvent') or None)
    elif s.get('kind') == 'cv':
        k.update(technique='Cyclic voltammetry', epa=s.get('epa'), epc=s.get('epc'), e12=s.get('e12'),
                 dep=s.get('delta_ep_mv'), rate=s.get('scan_rate_mv_s'))
        k['solvent'] = solvent_in(ds.original_name, ds.notes)
    return {a: b for a, b in k.items() if b not in (None, '')}


def _row(columns, known):
    values = {}
    for col in columns:
        w = what_of(col)
        if w and w in known:
            v = known[w]
            values[col['key']] = round(v, 4) if isinstance(v, float) and col.get('kind') == 'number' else v
    return values


def proposals(ds, columns):
    """[{values, sample, label, note}] for the kind's columns: one row, or one per fitted compound of a plate."""
    out = []
    fits = (ds.analysis or {}).get('fit')
    if ds.technique == 'plate' and fits:
        for g in fits.get('groups', []):
            sig3 = lambda v: float(f'{v:.3g}') if isinstance(v, (int, float)) else None
            known = dict(compound=g['name'], target=fits.get('target') or None, n=g.get('n'), hill=sig3(g.get('hill')),
                         r2=g.get('r2'), ic50=sig3(g.get('ic50')), technique='Plate reader')
            known = {a: b for a, b in known.items() if b not in (None, '')}
            values = _row(columns, known)
            note = ''
            if g.get('ic50') is None and g.get('points'):
                unit = fits.get('unit') or 'µM'
                concs = [p['conc'] for p in g['points']]
                note = (f"IC50 above {max(concs):g} {unit}" if g.get('beyond') == 'above' else
                        f"IC50 below {min(concs):g} {unit}" if g.get('beyond') == 'below' else 'no IC50 from the fit')
            if values:
                out.append(dict(values=values, sample=ds.sample_id, label=g['name'], note=note))
        return out
    values = _row(columns, _known(ds))
    if values:
        out.append(dict(values=values, sample=ds.sample_id, label=ds.original_name, note=''))
    return out
