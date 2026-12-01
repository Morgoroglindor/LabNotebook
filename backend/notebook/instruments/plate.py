"""
Plate reader exports (Tecan, BMG, BioTek, Molecular Devices … as Excel or text): every plate in the file, found as a grid
with the column numbers 1, 2, 3 … across and the row letters A, B, C … down, or as a well list (A01 0.523). 6- to
384-well plates.

`fit(summary, layout)` turns a plate into dose-response curves: each well is a blank (0 %), a control (100 %: untreated),
a sample well of a group (a compound) at a concentration, or left out. Responses are % of control after the blank; a
four-parameter logistic in log concentration gives each group's IC50 (where the curve crosses 50 %), Hill slope and R².
"""
import math
import re

import numpy as np

from . import ReadError, Result
from .common import finite

PLATE_EXT = ('.xlsx', '.xlsm', '.xls', '.csv', '.txt', '.tsv')
_WELL = re.compile(r'^([A-Pa-p])\s*0?(\d{1,2})$')
LETTERS = 'ABCDEFGHIJKLMNOP'


def _number(v):
    if v is None:
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v) if math.isfinite(float(v)) else None
    t = str(v).strip().replace(',', '.')
    if re.fullmatch(r'[-+]?\d+(\.\d*)?([eE][-+]?\d+)?', t):
        return float(t)
    return None


def _rows_of(path, ext):
    """Every sheet's rows as lists of cell values."""
    if ext in ('.xlsx', '.xlsm'):
        import openpyxl
        try:
            wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        except Exception as e:
            raise ReadError(f'Not an Excel workbook: {e}') from e
        sheets = []
        for ws in wb.worksheets:
            sheets.append((ws.title, [list(r) for r in ws.iter_rows(values_only=True, max_row=5000, max_col=400)]))
        wb.close()
        return sheets
    raw = open(path, 'rb').read(5_000_000)
    text = next((raw.decode(enc) for enc in ('utf-8-sig', 'cp1252', 'latin-1') if _decodes(raw, enc)), raw.decode('latin-1'))
    lines = text.splitlines()
    sample = '\n'.join(lines[:200])
    sep = max(('\t', ';', ','), key=sample.count)
    return [('', [[c.strip().strip('"') for c in l.split(sep)] for l in lines])]


def _decodes(raw, enc):
    try:
        raw.decode(enc)
        return True
    except UnicodeDecodeError:
        return False


def _title_above(rows, r, c):
    """A label for a plate: the nearest text a few rows above its grid (e.g. 'Absorbance 570 nm', 'Label: MTT')."""
    for rr in range(r - 1, max(-1, r - 6), -1):
        texts = [str(x).strip() for x in rows[rr] if x is not None and str(x).strip() and _number(x) is None]
        if texts:
            return ' '.join(texts)[:80]
    return ''


def _grids(rows):
    """Plates as (title, row letters, column count, values) from grids with 1 … n across and A … down."""
    out = []
    for r, row in enumerate(rows):
        cells = [_number(x) for x in row]
        for c in range(len(cells)):
            if cells[c] != 1:
                continue
            n = 0
            while c + n < len(cells) and cells[c + n] == n + 1:
                n += 1
            if n not in (3, 4, 6, 8, 12, 24):
                continue
            letters, values = [], []
            for rr in range(r + 1, min(len(rows), r + 1 + 16)):
                lab = str(rows[rr][c - 1]).strip() if c >= 1 and c - 1 < len(rows[rr]) and rows[rr][c - 1] is not None else ''
                if lab.upper() != LETTERS[len(letters)]:
                    break
                vals = [_number(rows[rr][c + k]) if c + k < len(rows[rr]) else None for k in range(n)]
                if not any(v is not None for v in vals):
                    break
                letters.append(LETTERS[len(letters)])
                values.append(vals)
            if len(letters) >= 2:
                out.append((_title_above(rows, r, c), letters, n, values))
    return out


def _well_list(rows):
    """A plate from a list of wells (A01 / A1 and a value beside it), as BMG and some Tecan exports write it."""
    found = {}
    for row in rows:
        for k, x in enumerate(row[:-1]):
            m = _WELL.match(str(x).strip()) if x is not None else None
            if m:
                v = next((_number(y) for y in row[k + 1:k + 4] if _number(y) is not None), None)
                if v is not None:
                    found[(m.group(1).upper(), int(m.group(2)))] = v
                break
    if len(found) < 6:
        return []
    n_rows = max(LETTERS.index(a) for a, _ in found) + 1
    n_cols = max(b for _, b in found)
    letters = list(LETTERS[:n_rows])
    values = [[found.get((a, b)) for b in range(1, n_cols + 1)] for a in letters]
    return [('', letters, n_cols, values)]


_TIME_HEAD = re.compile(r'time|tempo|cycle|ciclo|\bt\b|kinetic', re.I)


def _minutes(v, unit='min'):
    """Minutes from 30, '0:00:30', '00:01:30', '90 s'."""
    if v is None:
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v) / 60 if unit == 's' else float(v) * 60 if unit == 'h' else float(v)
    if hasattr(v, 'hour') and hasattr(v, 'minute'):                  # Excel time cells
        return v.hour * 60 + v.minute + getattr(v, 'second', 0) / 60
    t = str(v).strip()
    m = re.fullmatch(r'(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)', t)
    if m:
        return int(m.group(1)) * 60 + int(m.group(2)) + float(m.group(3)) / 60
    m = re.fullmatch(r'(\d+):(\d{1,2}(?:\.\d+)?)', t)
    if m:
        return int(m.group(1)) + float(m.group(2)) / 60
    n = _number(t)
    return _minutes(n, unit) if n is not None else None


def _kinetic_table(rows):
    """Wells across, times down (Tecan / BioTek kinetic exports): {times (min), series {well: [values]}}, or None."""
    for r, row in enumerate(rows):
        wells = {k: _WELL.match(str(x).strip()) for k, x in enumerate(row) if x is not None and _WELL.match(str(x).strip())}
        if len(wells) < 6:
            continue
        first = min(wells)
        tcol = next((k for k in range(first) if row[k] is not None and _TIME_HEAD.search(str(row[k]))), first - 1 if first else None)
        if tcol is None or tcol < 0:
            continue
        head = str(row[tcol] or '').lower()
        unit = 's' if re.search(r'\[s\]|\(s\)|\bsec|\bs\b', head) else 'h' if re.search(r'\[h\]|\(h\)', head) else 'min'
        times, series = [], {f'{m.group(1).upper()}{int(m.group(2))}': [] for m in wells.values()}
        for row2 in rows[r + 1:]:
            t = _minutes(row2[tcol] if tcol < len(row2) else None, unit)
            if t is None:
                if times:
                    break
                continue
            times.append(t)
            for k, m in wells.items():
                series[f'{m.group(1).upper()}{int(m.group(2))}'].append(_number(row2[k]) if k < len(row2) else None)
        if len(times) >= 3:
            return dict(times=times, series=series)
    return None


def _kinetics_of_grids(plates):
    """Several plates of the same shape read one after another (Cycle 1, 2 …; 0 s, 30 s …): their time series."""
    if len(plates) < 3 or len({(len(p['rows']), p['cols']) for p in plates}) != 1:
        return None
    times = []
    for p in plates:
        m = re.search(r'([\d.]+)\s*(s|sec|min|h)\b', p['name'], re.I)
        times.append(_minutes(float(m.group(1)), {'sec': 's'}.get(m.group(2).lower(), m.group(2).lower())) if m else None)
    unit = 'min'
    if any(t is None for t in times) or len(set(times)) != len(times):
        times, unit = list(range(1, len(plates) + 1)), 'cycle'
    series = {}
    for r, letter in enumerate(plates[0]['rows']):
        for c in range(plates[0]['cols']):
            series[f'{letter}{c + 1}'] = [p['values'][r][c] for p in plates]
    return dict(times=[float(t) for t in times], series=series, unit=unit)


def plates_in(path, ext):
    """(plates, kinetics or None) of a file."""
    plates, kinetics = [], None
    for title, rows in _rows_of(path, ext):
        kin = _kinetic_table(rows)
        if kin and kinetics is None:
            kinetics = dict(kin, unit='min')
            last = {w: v[-1] for w, v in kin['series'].items()}
            n_rows = max(LETTERS.index(w[0]) for w in last) + 1
            n_cols = max(int(w[1:]) for w in last)
            plates.append(dict(name=f'{title or "Kinetics"}: last read ({kin["times"][-1]:.4g} min)', rows=list(LETTERS[:n_rows]),
                               cols=n_cols, values=[[last.get(f'{a}{b}') for b in range(1, n_cols + 1)] for a in LETTERS[:n_rows]]))
            continue
        for t, letters, n, values in _grids(rows) or _well_list(rows):
            plates.append(dict(name=t or title or f'Plate {len(plates) + 1}', rows=letters, cols=n, values=values))
    if kinetics is None:
        kinetics = _kinetics_of_grids(plates)
    return plates, kinetics


def claims(path, ext):
    if ext not in PLATE_EXT:
        return False
    try:
        return bool(plates_in(path, ext)[0])
    except Exception:
        return False


def read(path, original_name):
    import os
    ext = os.path.splitext(original_name)[1].lower()
    plates, kinetics = plates_in(path, ext)
    if not plates:
        raise ReadError('No plate found (a grid with 1, 2, 3 … across and A, B, C … down, or a list of wells)')
    for p in plates:
        p['values'] = [[finite(v) for v in row] for row in p['values']]
    first = plates[0]
    wells = sum(1 for row in first['values'] for v in row if v is not None)
    summary = dict(kind='plate', count=len(plates), wells=wells, format=len(first['rows']) * first['cols'],
                   plates=plates, names=[p['name'] for p in plates])
    if kinetics:
        summary['kinetics'] = dict(times=[finite(t, 6) for t in kinetics['times']], unit=kinetics.get('unit', 'min'),
                                   series={w: [finite(v) for v in vs] for w, vs in kinetics['series'].items()})
    return Result(technique='plate', reader='Notebook plate reader', summary=summary, preview={})


# ------------------------------------------------------------------------------------------------ dose-response

def _logistic(logx, bottom, top, logic50, hill):
    return bottom + (top - bottom) / (1 + 10 ** ((logx - logic50) * hill))


def _well_value(plate, well):
    m = _WELL.match(well)
    if not m:
        return None
    r, c = LETTERS.index(m.group(1).upper()), int(m.group(2)) - 1
    if r >= len(plate['values']) or c >= len(plate['values'][r]):
        return None
    return plate['values'][r][c]


def fit(summary, layout):
    """Fit each group of the layout; returns {groups: [...], blank, control, plate}."""
    from scipy.optimize import curve_fit
    plates = summary.get('plates') or []
    if not plates:
        raise ValueError('This file has no plate.')
    k = int(layout.get('plate') or 0)
    if not 0 <= k < len(plates):
        raise ValueError('No such plate in the file.')
    plate = plates[k]
    wells = layout.get('wells') or {}
    measure = layout.get('measure') or 'read'
    kin = summary.get('kinetics')
    if kin and measure != 'read':
        value = lambda w: _kinetic_value(kin, w, measure, layout.get('window'))
    else:
        value = lambda w: _well_value(plate, w)
    vals = lambda role: [v for w, d in wells.items() if d.get('role') == role for v in [value(w)] if v is not None]
    blanks, controls = vals('blank'), vals('control')
    blank = float(np.mean(blanks)) if blanks else 0.0
    if not controls:
        raise ValueError('Mark the control wells (100 %: untreated cells or no inhibitor).')
    control = float(np.mean(controls))
    if abs(control - blank) < 1e-12:
        raise ValueError('The controls read the same as the blanks.')
    groups = {}
    for w, d in wells.items():
        if d.get('role') != 'sample' or not d.get('group'):
            continue
        v, conc = value(w), _number(d.get('conc'))
        if v is None or conc is None or conc <= 0:
            continue
        groups.setdefault(str(d['group']), {}).setdefault(conc, []).append(100 * (v - blank) / (control - blank))
    out = []
    for name, by_conc in groups.items():
        concs = sorted(by_conc)
        means = [float(np.mean(by_conc[c])) for c in concs]
        sds = [float(np.std(by_conc[c], ddof=1)) if len(by_conc[c]) > 1 else None for c in concs]
        n = max(len(v) for v in by_conc.values())
        g = dict(name=name, n=n, points=[dict(conc=c, mean=finite(m, 5), sd=finite(s, 4)) for c, m, s in zip(concs, means, sds)])
        if len(concs) >= 4:
            x = np.log10(np.repeat(concs, [len(by_conc[c]) for c in concs]))
            y = np.concatenate([by_conc[c] for c in concs])
            lo, hi = math.log10(concs[0]), math.log10(concs[-1])
            p0 = [min(means), max(means), (lo + hi) / 2, 1.0]
            try:
                p, _ = curve_fit(_logistic, x, y, p0=p0, bounds=([-50, 0, lo - 3, 0.1], [100, 250, hi + 3, 10]), maxfev=20000)
                bottom, top, logic50, hill = (float(v) for v in p)
                pred = _logistic(x, *p)
                ss = float(np.sum((y - np.mean(y)) ** 2))
                r2 = 1 - float(np.sum((y - pred) ** 2)) / ss if ss > 0 else None
                crosses = min(bottom, top) < 50 < max(bottom, top)
                ic50 = 10 ** logic50 if crosses else None
                g.update(bottom=finite(bottom, 4), top=finite(top, 4), hill=finite(hill, 3), r2=finite(r2, 4),
                         ic50=finite(ic50, 4) if ic50 and 10 ** (lo - 1) <= ic50 <= 10 ** (hi + 1) else None,
                         beyond=('above' if logic50 > hi else 'below' if logic50 < lo else '') if crosses else
                         ('above' if min(means) > 50 else 'below' if max(means) < 50 else ''),
                         curve=[[finite(10 ** t, 5), finite(_logistic(t, *p), 5)] for t in np.linspace(lo - 0.3, hi + 0.3, 60)])
            except (RuntimeError, ValueError) as e:
                g['error'] = f'The curve could not be fitted: {e}'[:200]
        else:
            g['error'] = 'At least 4 concentrations are needed for a curve.'
        out.append(g)
    return dict(plate=k, blank=finite(blank, 5), control=finite(control, 5), groups=out, measure=measure,
                unit=layout.get('unit') or 'µM', target=layout.get('target') or '')


def _kinetic_value(kin, well, measure, window=None):
    """One number per well from its time series: the final read, the initial rate (slope over the window, else the
    first quarter of the run), or the area under the curve over the window."""
    m = _WELL.match(well)
    key = f'{m.group(1).upper()}{int(m.group(2))}' if m else well
    ys = kin['series'].get(key)
    if not ys:
        return None
    t = np.array(kin['times'], float)
    y = np.array([np.nan if v is None else v for v in ys], float)
    window = list(window or []) + [None, None]
    lo = t[0] if window[0] in (None, '') else float(window[0])
    hi = window[1]
    hi = (t[0] + (t[-1] - t[0]) / 4 if measure == 'slope' else t[-1]) if hi in (None, '') else float(hi)
    good = np.isfinite(y)
    if measure == 'final':
        return float(y[good][-1]) if good.any() else None
    sel = (t >= lo) & (t <= hi) & good
    if sel.sum() < 2:
        return None
    if measure == 'slope':
        return float(np.polyfit(t[sel], y[sel], 1)[0])
    if measure == 'auc':
        return float(np.trapezoid(y[sel], t[sel]))
    return None
