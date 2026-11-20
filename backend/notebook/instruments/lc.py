"""
Chromatography files through LC viewer's readers (labcore/lc): .lcd, .qgd, ANDI .cdf, mzML, Agilent OpenLab .dx,
Agilent .D / Waters .raw folders (uploaded as .zip), LabSolutions ASCII exports and plain time / signal tables.

Peak detection and integration use the same steps and defaults as LC viewer's batch peak table (batch.py): AsLS
baseline (lambda 1e7, p 1e-3), threshold max(4 sigma noise, 2 % of the tallest point), pda_tools.auto_peaks.

read() returns the summary and preview stored with the dataset, and `arrays`: the PDA matrix and the MS scans,
saved next to the raw file (Dataset.derived) so the LC viewer page can ask for any wavelength, time or scan:
chromatogram(), spectrum_at(), ms_at().
"""
import os
import zipfile

import numpy as np

from . import ReadError, Result, origin
from .common import downsample, finite, trace

DEFAULT_NM = 254.0            # the channel shown and integrated when the file has a full PDA range
BAND_NM = 4.0
MAX_PEAKS = 40
MIN_PDA_WAVELENGTHS = 10      # fewer columns are single-wavelength detector channels, not a spectrum
FILL_POINTS = 160             # points per filled peak area sent to the browser


def claims(path, ext):
    """For extensions both programs read: is this LC viewer's kind of file?"""
    import datasources
    if ext == '.dx':
        return zipfile.is_zipfile(path)          # OpenLab .dx is a zip package; a JCAMP-DX spectrum is text
    try:
        return datasources.is_labsolutions_ascii(path)
    except Exception:
        return False


def default_channel(wl):
    wl = np.asarray(wl, float)
    if len(wl) == 0:
        return None
    if len(wl) == 1:
        return float(wl[0])
    if wl.min() <= DEFAULT_NM <= wl.max():
        return DEFAULT_NM
    return float(wl[len(wl) // 2])


def read(path, original_name):
    import datasources

    try:
        src = datasources.open_data(path)
    except ValueError as e:
        raise ReadError(str(e)) from e
    kind = datasources.kind_of(path)
    with src:
        unit = getattr(src, 'unit_label', 'Absorbance (mAU)')
        pda_error = ''
        try:
            t, wl, A = src.pda()[:3]
            t, wl, A = np.asarray(t, float), np.asarray(wl, float), np.asarray(A, float)
            if A.ndim == 1:
                A = A[:, None]
        except Exception as e:                                   # e.g. 'holds no PDA data, no detector channel ...'
            t = wl = A = None
            pda_error = str(e)
        has_ms = bool(getattr(src, 'has_ms', False)) and len(getattr(src, 't_min', [])) > 0
        try:
            gradient = src.method_gradient()
        except Exception:
            gradient = None
        note = getattr(src, 'note', '') or ''
        sample_name = getattr(src, 'name', '') or os.path.splitext(original_name)[0]
        ms = _ms_arrays(src) if has_ms else {}

    if t is None or not len(t):
        if not has_ms:
            raise ReadError(pda_error or 'The file holds no chromatogram LC viewer can show')
        t, wl, A, unit = ms['ms_t'], np.zeros(0), ms['ms_tic'][:, None].astype(float), 'TIC (counts)'
    arrays = dict(t=t.astype(np.float64), wl=wl.astype(np.float64), A=A.astype(np.float32), **ms)
    meta = dict(unit=unit, sample_name=sample_name, gradient=_gradient(gradient))

    nm = default_channel(wl) if len(wl) else None
    chrom = chromatogram(arrays, nm)
    rows, main = chrom['peaks'], chrom['main_peak']
    summary = dict(
        kind='chromatogram', sample_name=sample_name, file_kind=datasources.KIND_NAMES.get(kind, kind),
        channel_nm=finite(nm, 5) if nm is not None else None, signal=unit,
        wavelengths=[finite(wl.min(), 5), finite(wl.max(), 5), int(len(wl))] if len(wl) >= MIN_PDA_WAVELENGTHS else None,
        channels=[finite(v, 5) for v in wl] if 0 < len(wl) < MIN_PDA_WAVELENGTHS else None,
        time_range=[finite(t[0], 5), finite(t[-1], 5)], has_ms=has_ms, ms_events=int(len(ms.get('ms_events', []))),
        peaks=[{k: v for k, v in r.items() if k != 'fill'} for r in rows], peak_count=chrom['peak_count'], main_peak=main,
        purity_area_pct=main['area_pct'] if main else None,
        gradient=meta['gradient'], note=note,
        integration='LC viewer defaults: AsLS baseline, threshold max(4 sigma, 2 % of max)',
    )
    label = f'{nm:g} nm' if nm is not None else 'TIC'
    plots = [dict(id='chromatogram', title=f'Chromatogram, {label}', xlabel='Time (min)', ylabel=unit,
                  traces=[dict(name=label, x=chrom['t'], y=chrom['y'])], marks=[dict(x=r['rt'], label=str(r['n'])) for r in rows])]
    return Result(technique='lc', reader=f'LC viewer {origin("lc")}', summary=summary, preview=dict(plots=plots),
                  arrays=arrays, meta=meta)


def _ms_arrays(src):
    """All MS scans as flat arrays: scan times, events, TIC, and the m/z / intensity of every scan (offsets)."""
    scans = src.scans
    lengths = np.array([len(m) for m, _i in scans], dtype=np.int64)
    offsets = np.concatenate([[0], np.cumsum(lengths)])
    mz = np.concatenate([np.asarray(m, np.float32) for m, _i in scans]) if len(scans) else np.zeros(0, np.float32)
    inten = np.concatenate([np.asarray(i, np.float32) for _m, i in scans]) if len(scans) else np.zeros(0, np.float32)
    ev = np.asarray(getattr(src, 'scan_event', np.zeros(len(scans), int)), dtype=np.int32)
    return dict(ms_t=np.asarray(src.t_min, float), ms_tic=np.asarray(src.tic, np.float64), ms_event=ev,
                ms_offsets=offsets, ms_mz=mz, ms_int=inten, ms_events=np.unique(ev))


def _band(arrays, nm, bw):
    import pda_tools
    wl, A = arrays['wl'], arrays['A']
    if nm is None or len(wl) == 0:
        return A[:, 0].astype(float)
    if len(wl) < MIN_PDA_WAVELENGTHS:                            # detector channels: the nearest one
        return A[:, int(np.argmin(np.abs(wl - nm)))].astype(float)
    return pda_tools.extract_chromatogram(wl, A.astype(float), nm, bw)


def chromatogram(arrays, nm, bw=BAND_NM, library=None):
    """The chromatogram at nm (band bw), its integrated peaks (with their filled areas for the plot) and the main one.
    With a full PDA, each peak also gets its PDA purity (LC viewer's peak_tools.peak_purity, 0-1000) and, given a
    compound library (LC viewer's library entries), the name of the compound it matches (library.match)."""
    import pda_tools
    import peak_tools
    t = arrays['t']
    y = _band(arrays, nm, bw)
    if len(y) < 8:
        raise ReadError('Too few points in the chromatogram')
    yc = pda_tools.correct_baseline(y, 'asls', 1e7, 1e-3)[0]
    thr = max(4 * pda_tools.noise_sigma(yc), 0.02 * float(np.nanmax(yc)), 1e-12)
    peaks = pda_tools.auto_peaks(t, yc, thr)
    total = sum(max(p['area_min'], 0) for p in peaks) or 1.0
    rows = []
    pda = len(arrays['wl']) >= MIN_PDA_WAVELENGTHS
    ordered = sorted(peaks, key=lambda p: p['rt'])[:MAX_PEAKS]
    names = _identify(arrays, ordered, library) if (library and pda) else {}
    for i, p in enumerate(ordered, 1):
        fx, fy = downsample(p['ts'], p['ys'], FILL_POINTS)                 # on the baseline-corrected trace, as
        _fx, fb = downsample(p['ts'], p['base'], FILL_POINTS)              # LC viewer draws it ('BL')
        rows.append(dict(n=i, rt=finite(p['rt'], 5), start=finite(p['start'], 5), end=finite(p['end'], 5),
                         height=finite(p['height']), area=finite(p['area_s']), area_pct=finite(100 * p['area_min'] / total, 4),
                         fwhm_s=finite(p['fwhm_s'], 4),
                         purity=_purity(arrays, p) if pda else None,
                         **names.get(i - 1, {}),
                         fill=dict(x=[finite(v, 7) for v in fx], y=[finite(v) for v in fy], base=[finite(v) for v in fb])))
    main = max(rows, key=lambda r: r['area'] or 0) if rows else None
    xs, ys = downsample(t, yc)
    return dict(nm=finite(nm, 5) if nm is not None else None, bw=bw, t=[finite(v, 7) for v in xs], y=[finite(v) for v in ys],
                peaks=rows, peak_count=len(peaks),
                main_peak={k: v for k, v in main.items() if k != 'fill'} if main else None)


def spectrum_at(arrays, minutes, mean_of=3):
    """The UV-vis spectrum at a time (mean of `mean_of` scans, as LC viewer shows it) and its maxima."""
    from scipy.signal import find_peaks
    t, wl, A = arrays['t'], arrays['wl'], arrays['A']
    if len(wl) < MIN_PDA_WAVELENGTHS:
        return None
    i = int(np.clip(np.searchsorted(t, minutes), 0, len(t) - 1))
    a, b = max(i - mean_of // 2, 0), min(i + mean_of // 2 + 1, len(t))
    s = A[a:b].astype(float).mean(axis=0)
    ok = wl >= 220
    maxima = []
    if ok.sum() > 5:
        span = float(np.nanmax(s[ok]) - np.nanmin(s[ok])) or 1.0
        idx, props = find_peaks(s[ok], prominence=0.08 * span)
        best = np.argsort(props['prominences'])[::-1][:3]
        maxima = [dict(nm=finite(wl[ok][idx[j]], 5), value=finite(s[ok][idx[j]])) for j in sorted(best, key=lambda j: idx[j])]
    return dict(t=finite(t[i], 6), mean_of=b - a, wl=[finite(v, 6) for v in wl], y=[finite(v) for v in s], maxima=maxima)


def ms_at(arrays, minutes, event=None):
    """The mass spectrum of the scan nearest to a time (in one MS event), with its most intense ions labelled."""
    if 'ms_t' not in arrays or not len(arrays['ms_t']):
        return None
    ev = arrays['ms_event']
    events = arrays['ms_events']
    event = int(events[0]) if event is None else int(event)
    idx = np.flatnonzero(ev == event)
    if not len(idx):
        return None
    k = int(np.argmin(np.abs(arrays['ms_t'][idx] - minutes)))
    j = int(idx[k])
    o = arrays['ms_offsets']
    mz, inten = arrays['ms_mz'][o[j]:o[j + 1]].astype(float), arrays['ms_int'][o[j]:o[j + 1]].astype(float)
    top = np.argsort(inten)[::-1][:8]
    return dict(t=finite(arrays['ms_t'][j], 6), scan=k + 1, event=event, mz=[finite(v, 7) for v in mz],
                intensity=[finite(v) for v in inten], labels=[dict(mz=finite(mz[k], 7), intensity=finite(inten[k])) for k in top])


def tic(arrays, event=None):
    """The total ion chromatogram of one MS event (normalized to its maximum, as LC viewer draws it)."""
    if 'ms_t' not in arrays or not len(arrays['ms_t']):
        return None
    events = [int(e) for e in arrays['ms_events']]
    event = events[0] if event is None else int(event)
    m = arrays['ms_event'] == event
    tt, yy = arrays['ms_t'][m], arrays['ms_tic'][m].astype(float)
    top = float(yy.max()) if len(yy) and yy.max() > 0 else 1.0
    xs, ys = downsample(tt, yy / top)
    return dict(event=event, events=events, max=finite(top), t=[finite(v, 7) for v in xs], y=[finite(v) for v in ys])


def _gradient(g):
    if not g:
        return None
    return dict(points=[[finite(a, 5), finite(b, 5)] for a, b in g.get('points', [])], flow=finite(g.get('flow')),
                temperature=finite(g.get('temperature')))


def _purity(arrays, p):
    import peak_tools
    try:
        r = peak_tools.peak_purity(arrays['t'], arrays['wl'], arrays['A'].astype(float), p)
    except Exception:
        return None
    return finite(r['purity'], 4) if r else None


def apex(arrays, p):
    """(wl, spectrum) at a peak's apex, background corrected and smoothed, as LC viewer stores it in its library."""
    import peak_tools
    return peak_tools.clean_apex(arrays['t'], arrays['wl'], arrays['A'].astype(float), p)


def ions_at(arrays, rt, n=5):
    m = ms_at(arrays, rt)
    return [l['mz'] for l in (m['labels'] if m else [])][:n]


def _identify(arrays, peaks, library):
    import library as lib
    cands = []
    for p in peaks:
        wl, spec = apex(arrays, p)
        cands.append(dict(rt=p['rt'], wl=wl, spec=spec, ions=ions_at(arrays, p['rt'])))
    out = {}
    for i, entry, score, mz in lib.match(library, cands):
        out[i] = dict(name=entry['name'], match_uv=finite(score, 4), match_mz=finite(mz, 6))
    return out


def peak_for_library(arrays, nm, rt, bw=BAND_NM):
    """LC viewer's library entry fields for the integrated peak nearest rt at nm: (rt, wl, spectrum, main m/z, ions)."""
    import pda_tools
    y = _band(arrays, nm, bw)
    yc = pda_tools.correct_baseline(y, 'asls', 1e7, 1e-3)[0]
    thr = max(4 * pda_tools.noise_sigma(yc), 0.02 * float(np.nanmax(yc)), 1e-12)
    peaks = pda_tools.auto_peaks(arrays['t'], yc, thr)
    if not peaks:
        raise ReadError('No peak there')
    p = min(peaks, key=lambda q: abs(q['rt'] - rt))
    wl, spec = apex(arrays, p) if len(arrays['wl']) >= MIN_PDA_WAVELENGTHS else (None, None)
    ions = ions_at(arrays, p['rt'])
    return p['rt'], wl, spec, (ions[0] if ions else None), ions
