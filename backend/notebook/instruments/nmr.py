"""
NMR spectra: Bruker experiments as processed in TopSpin (the experiment folder, e.g. 10/ with acqus and pdata/1/1r,
uploaded as a .zip) and JCAMP-DX NMR exports (MestReNova, TopSpin, Delta, ACD: ##DATA TYPE= NMR SPECTRUM).

What is found, as one writes it in an SI:
  ¹H: peaks above the noise grouped into multiplets (lines closer than 20 Hz), each with its shift (centre), pattern
      (s, d, t, q, dd, m), J in Hz and integral in protons (the integrals scaled so the smallest multiplet is a whole
      number of H): "δ 7.31 (d, J = 8.4 Hz, 2H), 4.12 (q, J = 7.1 Hz, 2H), 1.25 (t, J = 7.1 Hz, 3H)".
  ¹³C and other nuclei: the peaks' shifts, "δ 170.9, 128.4, 60.3, 14.2".
The solvent's residual peaks are named, not counted. An FID that was never processed is not transformed here: process
it (Fourier transform, phase, reference) in TopSpin or MestReNova first.
"""
import os
import re

import numpy as np

from . import ReadError, Result
from .common import downsample, finite

NUCLEI = {'1H': '¹H', '13C': '¹³C', '19F': '¹⁹F', '31P': '³¹P', '15N': '¹⁵N', '11B': '¹¹B', '29Si': '²⁹Si', '2H': '²H'}
SOLVENTS = {  # residual ¹H and ¹³C signals (Fulmer et al., Organometallics 2010)
    'CDCl3': ('CDCl₃', [7.26], [77.16]), 'DMSO': ('DMSO-d₆', [2.50], [39.52]), 'D2O': ('D₂O', [4.79], []),
    'MeOD': ('CD₃OD', [3.31, 4.87], [49.00]), 'Acetone': ('acetone-d₆', [2.05], [29.84, 206.26]),
    'C6D6': ('C₆D₆', [7.16], [128.06]), 'CD3CN': ('CD₃CN', [1.94], [1.32, 118.26]), 'CD2Cl2': ('CD₂Cl₂', [5.32], [53.84]),
    'THF': ('THF-d₈', [1.72, 3.58], [25.31, 67.21]), 'Tol': ('toluene-d₈', [2.08, 6.97, 7.01, 7.09], [20.43, 137.48])}
_SOLVENT_ALIASES = [(r'cdcl3|chloroform', 'CDCl3'), (r'dmso', 'DMSO'), (r'd2o|water', 'D2O'), (r'meod|cd3od|methanol', 'MeOD'),
                    (r'acetone', 'Acetone'), (r'c6d6|benzene', 'C6D6'), (r'cd3cn|acetonitrile', 'CD3CN'),
                    (r'cd2cl2|dichloromethane', 'CD2Cl2'), (r'thf', 'THF'), (r'tol', 'Tol')]
J_MAX_HZ = 20.0


def _param(text, name):
    m = re.search(rf'##\$?{re.escape(name)}=\s*(?:\(\d+\.\.\d+\)\s*)?<?([^>\n]*)>?', text)
    return m.group(1).strip() if m else None


def _solvent_key(name):
    t = (name or '').lower()
    return next((key for pattern, key in _SOLVENT_ALIASES if re.search(pattern, t)), None)


def is_bruker(folder):
    return os.path.isfile(os.path.join(folder, 'acqus')) and os.path.isdir(os.path.join(folder, 'pdata'))


def find_bruker(folder):
    """The Bruker experiment folder inside an unzipped upload (the first with acqus and pdata), or None."""
    for dirpath, _dirs, files in os.walk(folder):
        if 'acqus' in files and os.path.isdir(os.path.join(dirpath, 'pdata')):
            return dirpath
    return None


def read_bruker(folder, original_name=''):
    pdata = os.path.join(folder, 'pdata')
    procnos = sorted((d for d in os.listdir(pdata) if os.path.isfile(os.path.join(pdata, d, '1r'))), key=lambda d: (d != '1', d))
    if not procnos:
        raise ReadError('A Bruker experiment without a processed spectrum (pdata/1/1r): process it in TopSpin first '
                        '(Fourier transform, phase, reference), then zip the experiment folder again')
    proc = os.path.join(pdata, procnos[0])
    procs = open(os.path.join(proc, 'procs'), encoding='latin-1').read()
    acqus = open(os.path.join(folder, 'acqus'), encoding='latin-1').read()
    si = int(float(_param(procs, 'SI') or 0))
    sf = float(_param(procs, 'SF') or _param(acqus, 'SFO1') or 0)
    offset = float(_param(procs, 'OFFSET') or 0)
    sw_hz = float(_param(procs, 'SW_p') or 0)
    nc = int(float(_param(procs, 'NC_proc') or 0))
    big = (_param(procs, 'BYTORDP') or '0').strip() == '1'
    dtyp = (_param(procs, 'DTYPP') or '0').strip()
    raw = open(os.path.join(proc, '1r'), 'rb').read()
    dt = np.dtype(('>' if big else '<') + ('f8' if dtyp == '2' else 'i4'))
    y = np.frombuffer(raw, dtype=dt).astype(float) * (2.0 ** nc if dtyp != '2' else 1.0)
    if si and len(y) > si:
        y = y[:si]
    if not sf or not sw_hz or len(y) < 16:
        raise ReadError('The Bruker parameters (procs: SF, SW_p, OFFSET) could not be read')
    ppm = offset - np.arange(len(y)) * (sw_hz / sf) / len(y)
    nucleus = (_param(acqus, 'NUC1') or '1H').strip('<>')
    title_file = os.path.join(proc, 'title')
    title = open(title_file, encoding='latin-1').read().strip().splitlines()[0] if os.path.isfile(title_file) else ''
    return _analyse(ppm, y, nucleus, sf, _param(acqus, 'SOLVENT') or '', title or original_name, 'Bruker TopSpin')


def is_jcamp_nmr(path):
    try:
        with open(path, 'rb') as f:
            head = f.read(20000).decode('latin-1', 'replace').upper()
    except OSError:
        return False
    return '##DATA TYPE=' in head.replace('DATATYPE', 'DATA TYPE') and 'NMR' in head and 'FID' not in head.split('##DATA TYPE=')[-1][:40]


def read_jcamp(path, original_name=''):
    from other_formats import _LDR, _jcamp_xy                  # Xpectra's JCAMP decoder (ASDF compression)
    lines = open(path, encoding='latin-1').read().splitlines()
    head, form, rows = {}, None, []
    for line in lines:
        m = _LDR.match(line)
        if m:
            key = m.group(1).upper().replace(' ', '').replace('-', '').replace('_', '')
            if form is not None and key == 'END':
                break
            if key in ('XYDATA', 'XYPOINTS', 'PEAKTABLE'):
                form = key
            else:
                head.setdefault(key, m.group(2).strip())
            continue
        if form is not None and line.strip() and not line.startswith('$$'):
            rows.append(line.split('$$')[0])
    if form is None or 'NMR' not in head.get('DATATYPE', '').upper():
        raise ReadError('Not an NMR JCAMP file (no ##DATA TYPE= NMR SPECTRUM with XY data)')
    try:
        x, y = _jcamp_xy(head, form, rows)
    except (ValueError, KeyError) as e:
        raise ReadError(f'The NMR JCAMP data could not be read: {e}') from e
    sf = float(head.get('.OBSERVEFREQUENCY') or 0)
    if 'HZ' in head.get('XUNITS', '').upper():
        if not sf:
            raise ReadError('The JCAMP file gives Hz but not the observe frequency')
        x = x / sf
        m = re.search(r',\s*([-\d.]+)\s*\)\s*$', head.get('.SHIFTREFERENCE', ''))
        if m:                                                   # (INTERNAL, CDCl3, point, ppm)
            pt = re.findall(r'[-\d.]+', head['.SHIFTREFERENCE'])
            if len(pt) >= 2:
                k = int(float(pt[-2])) - 1
                if 0 <= k < len(x):
                    x = x - x[k] + float(pt[-1])
    nucleus = (head.get('.OBSERVENUCLEUS') or '^1H').replace('^', '')
    return _analyse(x, y, nucleus, sf, head.get('.SOLVENTNAME', ''), head.get('TITLE') or original_name, 'JCAMP-DX')


# ------------------------------------------------------------------------------------------------ analysis

def _noise(y):
    d = np.diff(y)
    return float(np.median(np.abs(d - np.median(d))) * 1.4826 / np.sqrt(2)) or float(np.std(y)) or 1.0


def _pattern(lines, sf):
    """(s/d/t/q/dd/m, [J in Hz]) of a multiplet's lines [(ppm, height)] sorted by ppm."""
    n = len(lines)
    if n == 1:
        return 's', []
    pos = np.array([p for p, _ in lines]) * sf
    h = np.array([v for _, v in lines])
    gaps = np.abs(np.diff(pos))
    even = gaps.max() - gaps.min() < max(0.6, 0.12 * gaps.mean())
    rel = h / h.max()
    if n == 2 and rel.min() > 0.5:
        return 'd', [gaps[0]]
    if n == 3 and even and abs(rel[1] - 1) < 0.25 and abs(rel[0] - 0.5) < 0.25 and abs(rel[2] - 0.5) < 0.25:
        return 't', [gaps.mean()]
    if n == 4 and even and rel[0] < 0.55 and rel[3] < 0.55 and rel[1] > 0.75 and rel[2] > 0.75:
        return 'q', [gaps.mean()]
    if n == 4 and abs(gaps[0] - gaps[2]) < max(0.6, 0.12 * gaps[0]) and rel.min() > 0.5:
        return 'dd', sorted([gaps[1] + gaps[0], gaps[0]], reverse=True)
    return 'm', []


def _analyse(ppm, y, nucleus, sf, solvent_raw, title, source):
    order = np.argsort(ppm)
    ppm, y = np.asarray(ppm, float)[order], np.asarray(y, float)[order]
    ok = np.isfinite(ppm) & np.isfinite(y)
    ppm, y = ppm[ok], y[ok]
    if len(y) < 16:
        raise ReadError('Too few points in the NMR spectrum')
    nuc = re.sub(r'[^0-9A-Za-z]', '', nucleus) or '1H'
    proton = nuc == '1H'
    key = _solvent_key(solvent_raw) or _solvent_key(title)
    solvent = SOLVENTS[key][0] if key else (solvent_raw or '').strip()
    residual = (SOLVENTS[key][1] if proton else SOLVENTS[key][2]) if key else []
    from scipy.signal import find_peaks
    noise = _noise(y)
    top = float(np.max(y))
    step = float(np.median(np.diff(ppm)))
    idx, props = find_peaks(y, height=max(8 * noise, 0.004 * top), prominence=max(6 * noise, 0.003 * top))
    peaks = [_vertex(ppm, y, i) for i in idx]
    multiplets = []
    if proton and sf:
        groups, cur = [], []
        for p in peaks:
            if cur and (p[0] - cur[-1][0]) * sf > J_MAX_HZ:
                groups.append(cur)
                cur = []
            cur.append(p)
        if cur:
            groups.append(cur)
        for k, g in enumerate(groups):
            lo, hi = g[0][0], g[-1][0]
            # the integral reaches out to the tails, up to half way to the next multiplet
            pad_lo = min(0.04, (lo - groups[k - 1][-1][0]) / 2) if k else 0.04
            pad_hi = min(0.04, (groups[k + 1][0][0] - hi) / 2) if k + 1 < len(groups) else 0.04
            sel = (ppm >= lo - max(pad_lo, 2 * step)) & (ppm <= hi + max(pad_hi, 2 * step))
            area = float(np.trapezoid(y[sel], ppm[sel])) if sel.sum() > 1 else 0.0
            centre = float(np.average([p for p, _ in g], weights=[v for _, v in g]))
            kind, js = _pattern(g, sf)
            solv = next((r for r in residual if abs(centre - r) < 0.03), None)
            multiplets.append(dict(ppm=round(centre, 2), range=[round(lo, 3), round(hi, 3)], pattern=kind,
                                   j=[round(float(j), 1) for j in js], area=area, lines=len(g),
                                   solvent=solv is not None, water=_is_water(centre, key)))
        counted = [m for m in multiplets if not m['solvent'] and not m['water'] and m['area'] > 0]
        if counted:
            unit = _proton_unit([m['area'] for m in counted])
            for m in multiplets:
                m['h'] = round(m['area'] / unit, 2) if unit else None
                m['nh'] = int(round(m['h'])) if m['h'] is not None else None
    for m in multiplets:
        m['area'] = finite(m['area'], 5)
    shown = [m for m in multiplets if not m['solvent'] and not m['water'] and (m.get('nh') or 0) >= 1] if proton \
        else []
    others = [p for p in peaks if not any(abs(p[0] - r) < 0.15 for r in residual)] if not proton else []
    label = f"{NUCLEI.get(nuc, nuc)} NMR ({round(sf) if sf else '?'} MHz{', ' + solvent if solvent else ''})"
    if proton:
        parts = []
        for m in sorted(shown, key=lambda m: -m['ppm']):
            inside = [m['pattern']]
            if m['j']:
                inside.append(f"J = {', '.join(f'{j:.1f}' for j in m['j'])} Hz")
            inside.append(f"{m['nh']}H")
            centre = f"{m['range'][1]:.2f}–{m['range'][0]:.2f}" if m['pattern'] == 'm' and m['range'][1] - m['range'][0] > 0.03 else f"{m['ppm']:.2f}"
            parts.append(f"{centre} ({', '.join(inside)})")
        text = 'δ ' + ', '.join(parts) + '.' if parts else ''
    else:
        text = 'δ ' + ', '.join(f'{p:.1f}' for p, _ in sorted(others, key=lambda p: -p[0])) + '.' if others else ''
    xs, ys = downsample(ppm[::-1], y[::-1], 6000)
    marks = [dict(x=finite(m['ppm'], 5), label=f"{m['ppm']:.2f}") for m in shown[:30]] if proton else \
        [dict(x=finite(p, 5), label=f'{p:.1f}') for p, _ in others[:40]]
    plots = [dict(id='nmr', title=title or label, xlabel='δ (ppm)', ylabel='intensity', xreverse=True,
                  traces=[dict(name=NUCLEI.get(nuc, nuc), x=[finite(v) for v in xs], y=[finite(v) for v in ys])], marks=marks)]
    summary = dict(kind='nmr', nucleus=nuc, label=label, frequency_mhz=finite(sf, 6), solvent=solvent, text=text,
                   multiplets=multiplets[:200], peaks=[[finite(p, 6), finite(v, 4)] for p, v in peaks[:400]],
                   points=int(len(y)), source=source, title=title)
    return Result(technique='nmr', reader=f'Notebook NMR reader ({source})', summary=summary, preview=dict(plots=plots))


def _vertex(x, y, i):
    """A peak's position and height between the points: the top of the parabola through it and its neighbours."""
    if 0 < i < len(y) - 1:
        a, b, c = y[i - 1], y[i], y[i + 1]
        den = a - 2 * b + c
        if den < 0:
            d = 0.5 * (a - c) / den
            if abs(d) < 1:
                return float(x[i] + d * (x[i + 1] - x[i])), float(b - 0.25 * (a - c) * d)
    return float(x[i]), float(y[i])


def _is_water(centre, key):
    water = {'CDCl3': 1.56, 'DMSO': 3.33, 'MeOD': 4.87, 'Acetone': 2.84, 'C6D6': 0.40, 'CD3CN': 2.13, 'CD2Cl2': 1.52,
             'THF': 2.46, 'Tol': 0.43}.get(key)
    return water is not None and abs(centre - water) < 0.05


def _proton_unit(areas):
    """The area of one proton: the one (from the smallest multiplet as 1, 2 or 3 H) that makes all areas closest to
    whole numbers."""
    a = np.array(areas)
    best, best_err = None, None
    for k in (1, 2, 3):
        unit = a.min() / k
        h = a / unit
        err = float(np.sum((h - np.round(h)) ** 2) / len(h)) + 0.02 * k        # fewer protons preferred when equal
        if best_err is None or err < best_err:
            best, best_err = unit, err
    return best
