"""Real instrument files through the readers. Set NB_SAMPLES to a folder holding them (searched recursively);
without it, or when a file is not there, the test is skipped.

    set NB_SAMPLES=C:\\Users\\me\\Desktop  &&  python -m pytest notebook/tests/test_real_files.py
"""
import glob
import os

import pytest

from notebook import instruments

ROOT = os.environ.get('NB_SAMPLES', '')


def find(name):
    if not ROOT:
        pytest.skip('NB_SAMPLES not set')
    hits = glob.glob(os.path.join(ROOT, '**', name), recursive=True)
    if not hits:
        pytest.skip(f'{name} not under NB_SAMPLES')
    return hits[0]


def test_lcd_with_pda_and_ms():
    r = instruments.read_file(find('NeoBn_2.lcd'), 'NeoBn_2.lcd')
    s = r.summary
    assert r.technique == 'lc' and s['has_ms'] and s['wavelengths'][2] == 500
    assert s['peak_count'] > 5 and abs(sum(p['area_pct'] for p in s['peaks']) - 100) < 1
    assert s['gradient']['points']
    assert [p['id'] for p in r.preview['plots']] == ['chromatogram']
    from notebook.instruments import lc                       # what the LC viewer page shows, as LC viewer shows it
    a = r.arrays
    assert a['A'].shape == (len(a['t']), 500)
    sp = lc.spectrum_at(a, 21.14)
    assert [round(m['nm']) for m in sp['maxima']] == [267, 481] and sp['mean_of'] == 3
    ms = lc.ms_at(a, 21.13)
    assert ms['scan'] == 635 and ms['labels'][0]['mz'] == pytest.approx(591.1, abs=.1)
    assert lc.tic(a)['events'] == [0, 1]


def test_empty_lcd_says_why():
    with pytest.raises(instruments.ReadError, match='no PDA data'):
        instruments.read_file(find('Indicaxan_8%4.lcd'), 'Indicaxan_8%4.lcd')


def test_fluorescence_emission():
    name = 'ph7_H2O_Ex_531_Em_550_5_5_.FBSW'
    r = instruments.read_file(find(name), name)
    t = r.summary['traces'][0]
    assert r.technique == 'fluorescence' and t['excitation_nm'] == 531 and t['lambda_max'] > 531


def test_scanning_kinetics():
    name = 'cinetica_malonabeet_def.BSK'
    r = instruments.read_file(find(name), name)
    assert r.technique == 'uv-vis' and r.summary['count'] > 100
    series = {m['series'] for m in r.meta['traces']}
    assert series == {'Sample1', 'Sample2', 'Baselines'}
    assert all(m['time'] is not None for m in r.meta['traces'] if not m['blank'])
    assert len(r.preview['plots'][0]['traces']) <= 40


def test_kinetics_fit_of_a_scanning_run():
    import fitting
    import numpy as np
    from notebook.instruments import spectra as sp_adapter  # noqa: F401  (sets up the reader path)
    import spectra as sp
    name = 'cinetica_malonabeet_def.BSK'
    r = instruments.read_file(find(name), name)
    pts = sorted((m['time'], sp.abs_at(r.arrays[f'x{m["i"]}'], r.arrays[f'y{m["i"]}'].astype(float), 520))
                 for m in r.meta['traces'] if m['series'] == 'Sample2' and m['time'] is not None)
    x, y = np.array([p[0] for p in pts]), np.array([p[1] for p in pts])
    fit = fitting.fit('exp1', x, y)
    assert fit.ok and fit.r2 > 0.9 and fit.derived()['t½'][0] > 0
