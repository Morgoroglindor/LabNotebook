"""Made-up potential sweeps in the instruments' text formats, for the tests: a reversible couple at E° = 0.25 V
(Epa 0.28 V, Epc 0.22 V) between -0.2 and 0.7 V, two cycles, 100 mV/s."""
import numpy as np


def cv(cycles=2, step=0.002):
    up = np.arange(-0.2, 0.7, step)
    down = up[::-1]
    one = np.concatenate([up, down])
    e = np.tile(one, cycles)
    i = []
    for k in range(cycles):
        ia = 5e-6 * np.exp(-((up - 0.28) / 0.05) ** 2) + 1.5e-6 * (1 / (1 + np.exp(-(up - 0.28) / 0.03))) + 4e-7
        ic = -5e-6 * np.exp(-((down - 0.22) / 0.05) ** 2) - 1.5e-6 * (1 / (1 + np.exp((down - 0.22) / 0.03))) - 4e-7
        i.append(np.concatenate([ia, ic]))
    i = np.concatenate(i)
    cyc = np.repeat(np.arange(1, cycles + 1), len(one))
    t = np.arange(len(e)) * step / 0.1
    return e, i, cyc, t


def chi():
    e, i, _, _ = cv()
    head = 'Nov. 24, 2026   10:12:01\nCyclic Voltammetry\nFile: ferro.bin\nInstrument Model:  CHI660E\n' \
           'Init E (V) = -0.2\nHigh E (V) = 0.7\nLow E (V) = -0.2\nScan Rate (V/s) = 0.1\nSegment = 4\n\nPotential/V, Current/A\n'
    return head + ''.join(f'{a:.3f}, {b:.4e}\n' for a, b in zip(e, i))


def gamry():
    e, i, cyc, t = cv()
    out = 'EXPLAIN\nTAG\tCV\nSCANRATE\tQUANT\t100\tScan Rate (mV/s)\n'
    for c in (1, 2):
        m = cyc == c
        out += f'CURVE{c}\tTABLE\n\tPt\tT\tVf\tIm\tVu\tCycle\n\t#\ts\tV vs. Ref.\tA\tV\t#\n'
        out += ''.join(f'\t{k}\t{tt:.3f}\t{a:.5f}\t{b:.5e}\t0\t{c - 1}\n' for k, (tt, a, b) in enumerate(zip(t[m], e[m], i[m])))
    return out


def biologic():
    e, i, cyc, t = cv()
    rows = ''.join(f'{tt:.4f}\t{a * 1000:.3f}'.replace('.', ',') + f'\t{str(b * 1e3).replace(".", ",")}\t{c:.0f}\n'
                   for tt, a, b, c in zip(t, e, i, cyc))
    head = 'EC-Lab ASCII FILE\nNb header lines : 6\n\nCyclic Voltammetry\ndE/dt\t100,000\ndE/dt unit\tmV/s\n'
    return head + 'time/s\tEwe/mV\t<I>/mA\tcycle number\n' + rows


def mtt_workbook(path):
    """A 96-well MTT plate as a Tecan-like Excel export: column 1 blanks, 12 controls (1.0), rows A-C compound X
    (IC50 10 µM), D-F compound Y (IC50 50 µM), doses 100 µM down 1:2 across columns 2-11."""
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(['Application: Tecan i-control'])
    ws.append(['Label: MTT 570 nm'])
    ws.append([None] + list(range(1, 13)))
    doses = [100 / 2 ** k for k in range(10)]
    for r, letter in enumerate('ABCDEFGH'):
        ic50 = 10 if r < 3 else 50 if r < 6 else None
        row = [letter, 0.05]
        for k, d in enumerate(doses):
            v = 0.05 + 0.95 / (1 + (d / ic50)) if ic50 else 1.0
            row.append(round(v * (1 + 0.01 * ((r + k) % 3 - 1)), 4))
        row.append(1.0)
        ws.append(row)
    wb.save(path)
    return doses


def mtt_layout(doses):
    wells = {}
    for letter in 'ABCDEFGH':
        wells[f'{letter}1'] = dict(role='blank')
        wells[f'{letter}12'] = dict(role='control')
    for r, letter in enumerate('ABCDEF'):
        for k, d in enumerate(doses):
            wells[f'{letter}{k + 2}'] = dict(role='sample', group='X' if r < 3 else 'Y', conc=d)
    return dict(plate=0, wells=wells, unit='µM', target='HepG2')


def nmr_ethyl_acetate(sf=400.13, n=32768, sw_ppm=16.0, offset=12.0):
    """(ppm, y) of ethyl acetate in CDCl3: 4.12 (q, J 7.1, 2H), 2.05 (s, 3H), 1.26 (t, J 7.1, 3H), CDCl3 7.26."""
    ppm = offset - np.arange(n) * sw_ppm / n
    y = np.zeros(n)
    w = 0.8 / sf                                              # Lorentzian half-width (0.8 Hz)

    def lines(centre, j, weights, h):
        k = len(weights)
        for i, wt in enumerate(weights):
            pos = centre + (i - (k - 1) / 2) * j / sf
            y[:] += h * wt / sum(weights) * w / np.pi / ((ppm - pos) ** 2 + w ** 2)
    lines(4.12, 7.1, [1, 3, 3, 1], 2)
    lines(2.05, 0, [1], 3)
    lines(1.26, 7.1, [1, 2, 1], 3)
    lines(7.26, 0, [1], 0.15)
    rng = np.random.default_rng(1)
    y = y * 1e4 + rng.normal(0, 2, n)
    return ppm, y


def bruker_zip(path):
    """The spectrum as a zipped Bruker experiment folder (10/acqus, 10/pdata/1/procs, 1r as int32, NC_proc -2)."""
    import zipfile
    ppm, y = nmr_ethyl_acetate()
    nc = -2
    data = np.round(y / 2.0 ** nc).astype('<i4').tobytes()
    procs = (f'##TITLE= procs\n##$SI= {len(y)}\n##$SF= 400.13\n##$OFFSET= {ppm[0]}\n##$SW_p= {16.0 * 400.13}\n'
             f'##$NC_proc= {nc}\n##$BYTORDP= 0\n##$DTYPP= 0\n##END=\n')
    acqus = '##TITLE= acqus\n##$NUC1= <1H>\n##$SFO1= 400.13\n##$SOLVENT= <CDCl3>\n##END=\n'
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr('ethyl_acetate/10/acqus', acqus)
        z.writestr('ethyl_acetate/10/fid', b'\0' * 64)
        z.writestr('ethyl_acetate/10/pdata/1/procs', procs)
        z.writestr('ethyl_acetate/10/pdata/1/1r', data)
        z.writestr('ethyl_acetate/10/pdata/1/title', 'Ethyl acetate 1H\n')


def jcamp_nmr():
    """The spectrum as an NMR JCAMP-DX export (Hz axis, (X++(Y..Y)) uncompressed)."""
    ppm, y = nmr_ethyl_acetate(n=16384)
    sf = 400.13
    hz = ppm * sf
    head = (f'##TITLE= ethyl acetate\n##JCAMP-DX= 5.01\n##DATA TYPE= NMR SPECTRUM\n##.OBSERVE FREQUENCY= {sf}\n'
            f'##.OBSERVE NUCLEUS= ^1H\n##.SOLVENT NAME= CDCl3\n##XUNITS= HZ\n##YUNITS= ARBITRARY UNITS\n##XFACTOR= 1\n'
            f'##YFACTOR= 1\n##FIRSTX= {hz[0]}\n##LASTX= {hz[-1]}\n##NPOINTS= {len(y)}\n##XYDATA= (X++(Y..Y))\n')
    rows = ''.join(f'{hz[i]:.4f} ' + ' '.join(f'{v:.1f}' for v in y[i:i + 8]) + '\n' for i in range(0, len(y), 8))
    return head + rows + '##END=\n'


def kinetic_workbook(path):
    """An enzyme assay read every minute for 30 min (wells across, times down as 0:01:00): blanks in column 1 (no
    enzyme), controls in 12 (rate 0.02 / min), inhibitor Z in rows A-C, 100 µM 1:2 across columns 2-11, IC50 5 µM."""
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(['Kinetic measurement, 405 nm'])
    wells = [f'{r}{c}' for r in 'ABCDEFGH' for c in range(1, 13)]
    ws.append(['Time [s]', 'Temp. [°C]'] + wells)
    doses = [100 / 2 ** k for k in range(10)]

    def rate(w):
        r, c = w[0], int(w[1:])
        if c == 1:
            return 0.0
        if c == 12 or r not in 'ABC':
            return 0.02
        return 0.02 / (1 + doses[c - 2] / 5)
    for minute in range(31):
        ws.append([minute * 60, 37.0] + [round(0.05 + rate(w) * minute, 5) for w in wells])
    wb.save(path)
    return doses
