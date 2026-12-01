"""
Cyclic voltammetry and other potential sweeps: CH Instruments text exports, Gamry .DTA, BioLogic .mpt (EC-Lab text),
Metrohm Autolab (NOVA) exports and any table whose header names a potential and a current column.

The cycle analysed is the second when there are several (the first one often differs: the electrode settles), else the
only one. Its anodic sweep (potential rising) gives Epa at the most prominent current maximum, its cathodic sweep Epc at
the most prominent minimum; E1/2 = (Epa + Epc) / 2 and ΔEp = Epa − Epc. A maximum at the switching potential is not a
peak. Currents are shown in µA, potentials in V as the file gives them (vs. its reference).
"""
import re

import numpy as np

from . import ReadError, Result
from .common import downsample, finite

EC_EXT = ('.dta', '.mpt', '.ids')
_POT = re.compile(r'potential|\bewe\b|ewe/|\bvf\b|^e\s*[/(]|^e$|^e \(|^e/|\bvolt', re.I)
_CUR = re.compile(r'current|<i>|^i\s*[/(]|^i$|^im$|^i/|\bim\b|ampere', re.I)
_TIME = re.compile(r'^t$|^t\s*[/(]|time', re.I)
_CYCLE = re.compile(r'cycle|^scan$|^scan\b', re.I)
MAX_CYCLES_DRAWN = 10


def _text(path):
    raw = open(path, 'rb').read(30_000_000)
    for enc in ('utf-8', 'cp1252', 'latin-1'):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode('latin-1', 'replace')


def _split(line, sep):
    return [c.strip().strip('"') for c in (line.split(sep) if sep else line.split())]


def _sep_of(line):
    for sep in ('\t', ';', ','):
        if line.count(sep) >= 1:
            return sep
    return None


def _num(cell, comma):
    cell = cell.strip()
    if comma:
        cell = cell.replace(',', '.')
    return float(cell)


def _header(cells):
    """Indexes of potential, current, time and cycle columns in a header row (None when it is not one)."""
    pot = [i for i, c in enumerate(cells) if _POT.search(c)]
    cur = [i for i, c in enumerate(cells) if _CUR.search(c)]
    if not pot or not cur:
        return None
    # Autolab: 'Potential applied (V)' and 'WE(1).Potential (V)': the applied one is the sweep
    applied = [i for i in pot if 'applied' in cells[i].lower()]
    p = applied[0] if applied else pot[0]
    c = next((i for i in cur if i != p), None)
    if c is None:
        return None
    t = next((i for i, x in enumerate(cells) if _TIME.search(x) and i not in (p, c)), None)
    k = next((i for i, x in enumerate(cells) if _CYCLE.search(x) and i not in (p, c)), None)
    return dict(pot=p, cur=c, time=t, cycle=k, names=cells)


def _current_factor(name, unit_row=''):
    """To µA from the unit in the header ('Current/A', '<I>/mA', 'Im' with 'A' below it)."""
    text = f'{name} {unit_row}'.replace('μ', 'µ')
    if re.search(r'\bnA\b|/nA|\(nA\)', text):
        return 1e-3
    if re.search(r'µA|uA', text):
        return 1.0
    if re.search(r'\bmA\b|/mA|\(mA\)', text):
        return 1e3
    return 1e6


def _pot_factor(name, unit_row=''):
    return 1e-3 if re.search(r'\bmV\b|/mV|\(mV\)', f'{name} {unit_row}') else 1.0


def claims(path, ext):
    """Is this text file a potential sweep? (Header with a potential and a current column.)"""
    if ext in EC_EXT:
        return True
    try:
        with open(path, 'rb') as f:
            head = f.read(200_000).decode('latin-1', 'replace')
    except OSError:
        return False
    for line in head.splitlines()[:400]:
        cells = _split(line, _sep_of(line))
        if 2 <= len(cells) <= 40 and _header(cells) and not re.search(r'wavelength|retention|\bnm\b', line, re.I):
            return True
    return False


def _scan_rate(text):
    """mV/s from the file's own settings, when it says them."""
    m = re.search(r'Scan Rate \(V/s\)\s*=\s*([\d.eE+-]+)', text)                       # CH Instruments
    if m:
        return float(m.group(1)) * 1000
    m = re.search(r'SCANRATE\s+QUANT\s+([\d.eE+-]+)\s+Scan Rate \((m?V)/s\)', text)     # Gamry
    if m:
        return float(m.group(1)) * (1 if m.group(2) == 'mV' else 1000)
    m = re.search(r'dE/dt\s+([\d.,eE+-]+)\s*\n\s*dE/dt unit\s+(m?V)/s', text)          # BioLogic
    if m:
        return float(m.group(1).replace(',', '.')) * (1 if m.group(2) == 'mV' else 1000)
    m = re.search(r'scan ?rate[^\d\n]{0,20}([\d.]+)\s*(mV|V)\s*/?\s*s', text, re.I)
    if m:
        return float(m.group(1)) * (1 if m.group(2) == 'mV' else 1000)
    return None


def _table(text):
    """(columns as arrays, header info, unit row) of the first table with a potential and a current column."""
    lines = text.splitlines()
    gamry = any(l.startswith('CURVE') and 'TABLE' in l for l in lines[:2000])
    for i, line in enumerate(lines):
        sep = _sep_of(line)
        cells = _split(line, sep)
        if len(cells) < 2:
            continue
        h = _header(cells)
        if not h:
            continue
        units = ''
        start = i + 1
        if gamry or (start < len(lines) and not re.search(r'\d', lines[start].replace('#', ''))):
            units = lines[start] if start < len(lines) else ''
            ucells = _split(units, sep)
            if ucells and not any(re.fullmatch(r'[-+]?[\d.,eE+-]+', u or 'x') for u in ucells if u):
                start += 1
            else:
                units = ''
        comma = False
        rows = []
        for line2 in lines[start:]:
            if not line2.strip():
                continue
            if gamry and line2.startswith('CURVE'):                    # the next cycle's table: skip its header
                continue
            c2 = _split(line2, sep)
            if len(c2) < len(cells) - 1:
                if rows and not gamry:
                    break
                continue
            try:
                if not rows and sep != ',' and re.search(r'\d,\d', line2) and '.' not in line2.replace('..', ''):
                    comma = True
                row = [_num(c2[j], comma) if j < len(c2) and c2[j] != '' else np.nan for j in range(len(cells))]
            except ValueError:
                if rows and not gamry:
                    break
                continue
            rows.append(row)
        if len(rows) >= 10:
            a = np.array(rows, float)
            return a, h, units
    raise ReadError('No potential and current columns found (a CV export: Potential/V, Current/A …)')


def _sweeps(e):
    """Index ranges of monotonic sweeps, splitting where the potential turns (with a little noise allowed)."""
    d = np.diff(e)
    tol = max(np.nanmax(np.abs(d)) * 0.05, 1e-9)
    sign = np.sign(np.where(np.abs(d) < tol, 0, d))
    for i in range(1, len(sign)):                             # carry the last direction over flat steps
        if sign[i] == 0:
            sign[i] = sign[i - 1]
    cuts = [0] + [i + 1 for i in range(1, len(sign)) if sign[i] != 0 and sign[i - 1] != 0 and sign[i] != sign[i - 1]] + [len(e)]
    return [(a, b, sign[min(a, len(sign) - 1)]) for a, b in zip(cuts[:-1], cuts[1:]) if b - a >= 5]


def _peak(e, i, kind):
    """(E, I) of the most prominent maximum (kind 'a') or minimum ('c') of one sweep, not at its ends."""
    from scipy.signal import find_peaks
    y = i if kind == 'a' else -i
    span = np.nanmax(y) - np.nanmin(y)
    if not np.isfinite(span) or span <= 0:
        return None
    idx, props = find_peaks(y, prominence=span * 0.08)
    edge = max(2, int(len(y) * 0.02))
    good = [(p, pr) for p, pr in zip(idx, props['prominences']) if edge <= p < len(y) - edge]
    if not good:
        return None
    p = max(good, key=lambda x: x[1])[0]
    return float(e[p]), float(i[p])


def analyse(e, i):
    """Epa, Epc, E1/2, ΔEp (mV), ipa, ipc of one cycle."""
    out = {}
    for a, b, s in _sweeps(e):
        kind = 'a' if s > 0 else 'c'
        if f'ep{kind}' in out:
            continue
        pk = _peak(e[a:b], i[a:b], kind)
        if pk:
            out[f'ep{kind}'], out[f'ip{kind}_ua'] = pk
    if 'epa' in out and 'epc' in out:
        out['e12'] = (out['epa'] + out['epc']) / 2
        out['delta_ep_mv'] = (out['epa'] - out['epc']) * 1000
    return out


def read(path, original_name):
    text = _text(path)
    a, h, units = _table(text)
    ucells = _split(units, _sep_of(units)) if units else []
    unit_of = lambda j: ucells[j] if j < len(ucells) else ''
    e = a[:, h['pot']] * _pot_factor(h['names'][h['pot']], unit_of(h['pot']))
    i = a[:, h['cur']] * _current_factor(h['names'][h['cur']], unit_of(h['cur']))
    ok = np.isfinite(e) & np.isfinite(i)
    cyc = a[:, h['cycle']] if h['cycle'] is not None else None
    t = a[:, h['time']] if h['time'] is not None else None
    e, i = e[ok], i[ok]
    cyc = cyc[ok] if cyc is not None else None
    t = t[ok] if t is not None else None
    if len(e) < 10:
        raise ReadError('Too few points in the potential sweep')
    # cycles: as the file numbers them, else every two sweeps
    if cyc is not None and len(np.unique(cyc[np.isfinite(cyc)])) > 1:
        numbers = [c for c in np.unique(cyc[np.isfinite(cyc)])]
        cycles = [np.where(cyc == c)[0] for c in numbers]
    else:
        sw = _sweeps(e)
        cycles = [np.arange(sw[k][0], sw[min(k + 1, len(sw) - 1)][1]) for k in range(0, len(sw), 2)] or [np.arange(len(e))]
    cycles = [c for c in cycles if len(c) >= 10] or [np.arange(len(e))]
    chosen = 1 if len(cycles) > 1 else 0
    c = cycles[chosen]
    res = analyse(e[c], i[c])
    rate = _scan_rate(text)
    if rate is None and t is not None and len(t) > 10:
        dt = np.diff(t)
        de = np.abs(np.diff(e))
        good = dt > 0
        if good.any():
            rate = float(np.median(de[good] / dt[good]) * 1000)
    traces = []
    for k, cc in enumerate(cycles[:MAX_CYCLES_DRAWN]):
        x, y = downsample(e[cc], i[cc], 3000)
        traces.append(dict(name=f'cycle {k + 1}' + (' (analysed)' if k == chosen else ''), x=[finite(v) for v in x],
                           y=[finite(v) for v in y]))
    marks = [dict(x=finite(res[k]), label=lab) for k, lab in (('epa', 'Epa'), ('epc', 'Epc'), ('e12', 'E1/2')) if k in res]
    vendor = ('Gamry' if 'CURVE' in text[:200000] and 'TABLE' in text[:200000] else 'BioLogic EC-Lab' if 'EC-Lab' in text[:5000]
              else 'CH Instruments' if 'CHI' in text[:3000] or 'Scan Rate (V/s)' in text[:5000]
              else 'Autolab' if 'WE(1)' in text[:5000] else '')
    summary = dict(kind='cv', cycles=len(cycles), analysed_cycle=chosen + 1, points=int(len(e)), instrument=vendor,
                   e_range=[finite(np.nanmin(e)), finite(np.nanmax(e))], scan_rate_mv_s=finite(rate, 4),
                   **{k: finite(v, 5) for k, v in res.items()})
    plots = [dict(id='cv', title='Cyclic voltammogram', xlabel='E (V)', ylabel='I (µA)', traces=traces, marks=marks,
                  note=f'every cycle drawn up to {MAX_CYCLES_DRAWN} of {len(cycles)}' if len(cycles) > MAX_CYCLES_DRAWN else '')]
    return Result(technique='electrochemistry', reader=f'Notebook CV reader{f" ({vendor})" if vendor else ""}',
                  summary=summary, preview=dict(plots=plots))
