"""
Spectra through Xpectra's readers (labcore/spectra): Cary UV-vis .DSW / .BSW / .BSK, Cary Eclipse fluorescence
.FBSW / .FDSW, the instruments' CSV export, JASCO, JCAMP-DX, SPC, OPUS, WDF, XRD formats and kinetics tables.

lambda max and peaks as Xpectra finds them (spectra.lambda_max / spectra.find_peaks), above the solvent cutoff for
UV-vis scans (spectra.cutoff); scans grouped into series as Xpectra groups them (spectra.series_of).
`arrays` (saved with the dataset) hold every scan and time trace for the Xpectra page; `meta` says what each one is.
"""
import numpy as np

from . import ReadError, Result, origin
from .common import finite, trace

MAX_TRACES = 40                 # spectra drawn in the stored preview (every n-th of a long kinetics run)
MAX_SUMMARY = 200
MAX_DETAIL_LINES = 80
TECHNIQUE = {'absorbance': 'uv-vis', 'fluorescence': 'fluorescence', 'ir': 'ir', 'raman': 'raman', 'xrd': 'xrd',
             'cd': 'cd', 'ht': 'cd'}
PEAK_KINDS = ('absorbance', 'fluorescence', 'cd')
BLANKS = 'Baselines'


def read(path, original_name):
    import cary_reader

    try:
        f = cary_reader.read(path)
    except ValueError as e:
        raise ReadError(str(e)) from e
    reader = f'Xpectra {origin("spectra")}'
    if isinstance(f, cary_reader.TableFile) or not getattr(f, 'traces', None):
        return _kinetics(f.columns if hasattr(f, 'columns') else [], reader)
    return _spectra(f, reader)


def _peaks(t, x, y):
    import spectra as sp
    row = {}
    if t.kind in PEAK_KINDS and len(x) > 2:
        lo = sp.cutoff(x, y) if t.kind == 'absorbance' else None
        wl, val = sp.lambda_max(x, y, lo=lo)
        row.update(lambda_max=finite(wl, 6), max_value=finite(val), cutoff_nm=finite(lo, 5),
                   peaks=[[finite(a, 6), finite(b)] for a, b in sp.find_peaks(x, y, lo=lo, max_peaks=5)])
    if t.kind == 'fluorescence':
        row.update(excitation_nm=finite(getattr(t, 'excitation', None)), emission_nm=finite(getattr(t, 'emission', None)))
    return row


def _spectra(f, reader):
    import spectra as sp

    shown = [t for t in f.traces if not t.is_blank] or list(f.traces)
    kinds = [t.kind for t in shown]
    main_kind = max(set(kinds), key=kinds.count)
    try:
        _keys, key_of = sp.series_of(shown)
    except Exception:
        key_of = lambda t: None
    rows, metas, arrays = [], [], {}
    shown_ids = {id(t) for t in shown}                       # (Trace compares its arrays: no 'in')
    for i, t in enumerate(f.traces):
        x, y = t.sorted()
        blank = id(t) not in shown_ids
        row = dict(name=t.name, describe=t.describe, kind=t.kind, points=int(len(x)),
                   x_range=[finite(x[0], 6), finite(x[-1], 6)] if len(x) else None,
                   collected=t.collected.isoformat() if t.collected else None, elapsed_min=finite(t.elapsed), **_peaks(t, x, y))
        if not blank and len(rows) < MAX_SUMMARY:
            rows.append(row)
        series = BLANKS if blank else (key_of(t) or '')
        if not series and not blank:
            try:
                series = sp.series_key(t.name)
            except Exception:
                series = t.name
        arrays[f'x{i}'], arrays[f'y{i}'] = x.astype(np.float64), y.astype(np.float32)
        metas.append(dict(row, i=i, series=series, blank=blank, x_label=t.x_label, y_label=t.y_label,
                          time=finite(t.elapsed) if t.elapsed is not None else finite(_time_of(t)),
                          details=list(t.lines[:MAX_DETAIL_LINES])))
    columns = list(getattr(f, 'columns', []) or [])
    for j, c in enumerate(columns):
        arrays[f'kx{j}'], arrays[f'ky{j}'] = np.asarray(c.x, float), np.asarray(c.y, np.float32)

    step = max(1, int(np.ceil(len(shown) / MAX_TRACES)))
    first = shown[0]
    traces = [trace(*t.sorted(), name=t.name) for t in shown[::step]]
    plots = [dict(id='spectra', title=first.describe if len(set(t.describe for t in shown)) == 1 else 'Spectra',
                  xlabel=first.x_label, ylabel=first.y_label, traces=traces,
                  note=f'every {step}th of {len(shown)} spectra drawn' if step > 1 else '')]
    if columns:
        plots.append(_kinetics_plot(columns))
    summary = dict(kind='spectra', technique_label=first.describe, count=len(shown),
                   blanks=len(f.traces) - len(shown), instrument=first.info.get('Instrument', ''), traces=rows,
                   lambda_max=rows[0].get('lambda_max') if len(rows) == 1 else None,
                   series=list(dict.fromkeys(m['series'] for m in metas if not m['blank'])),
                   kinetics_columns=[c.name for c in columns])
    meta = dict(kind='spectra', traces=metas, columns=[_column_meta(c) for c in columns])
    return Result(technique=TECHNIQUE.get(main_kind, 'other'), reader=reader, summary=summary, preview=dict(plots=plots),
                  arrays=arrays, meta=meta)


def _time_of(t):
    import spectra as sp
    try:
        return sp.time_from_name(t.name)
    except Exception:
        return None


def _column_meta(c):
    return dict(name=c.name, time_header=c.time_header or 'Time (min)', absorbance=bool(getattr(c, 'absorbance', False)),
                details=list(getattr(c, 'lines', [])[:MAX_DETAIL_LINES]))


def _kinetics_plot(columns):
    return dict(id='kinetics', title='Kinetics', xlabel=columns[0].time_header or 'Time (min)', ylabel='Value',
                traces=[trace(c.x, c.y, name=c.name) for c in columns[:MAX_TRACES]])


def _kinetics(columns, reader):
    if not columns:
        raise ReadError('No spectra or kinetics columns in this file')
    summary = dict(kind='kinetics', count=len(columns),
                   columns=[dict(name=c.name, points=int(len(c.x)), t_range=[finite(c.x[0]), finite(c.x[-1])] if len(c.x) else None)
                            for c in columns])
    arrays = {}
    for j, c in enumerate(columns):
        arrays[f'kx{j}'], arrays[f'ky{j}'] = np.asarray(c.x, float), np.asarray(c.y, np.float32)
    return Result(technique='kinetics', reader=reader, summary=summary, preview=dict(plots=[_kinetics_plot(columns)]),
                  arrays=arrays, meta=dict(kind='kinetics', traces=[], columns=[_column_meta(c) for c in columns]))


def all_data(arrays, meta, max_points=4000):
    """Everything the Xpectra page draws: each scan (x ascending) and time trace, with what it is. A scan with the
    same x as an earlier one gets that one's index as `x` instead of the numbers again."""
    from .common import downsample
    out, last_x, last_i = [], None, None
    for m in meta.get('traces', []):
        x, y = downsample(arrays[f'x{m["i"]}'], arrays[f'y{m["i"]}'], max_points)
        if last_x is not None and len(x) == len(last_x) and np.array_equal(x, last_x):
            xs = last_i                                           # the same wavelengths as the one before: its index
        else:
            xs, last_x, last_i = [finite(v, 7) for v in x], x, len(out)
        out.append(dict(m, x=xs, y=[finite(v, 5) for v in y]))
    cols = []
    for j, c in enumerate(meta.get('columns', [])):
        x, y = downsample(arrays[f'kx{j}'], arrays[f'ky{j}'], max_points)
        cols.append(dict(c, x=[finite(v, 7) for v in x], y=[finite(v, 6) for v in y]))
    return dict(traces=out, columns=cols)
