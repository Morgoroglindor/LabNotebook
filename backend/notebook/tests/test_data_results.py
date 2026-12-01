"""Data files that fill the results: voltammograms (Epa, Epc, E1/2), plate reader exports (IC50), spectra (λmax)."""
import io

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from notebook.instruments import electrochem, plate
from notebook.models import AuditEvent, Dataset, Profile, set_category
from notebook.tests import ec_files

User = get_user_model()
pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def upload_file(name, content):
    f = io.BytesIO(content.encode() if isinstance(content, str) else content)
    f.name = name
    return f


@pytest.fixture
def grad():
    u = User.objects.create_user('gil', password='a-long-password-1')
    set_category(u, Profile.GRADUATE)
    c = APIClient()
    c.force_authenticate(User.objects.get(pk=u.pk))
    project = c.post('/api/projects/', {'code': 'EC', 'name': 'Redox'}, format='json').data
    types = {t['key']: t for t in c.get(f"/api/types/?project={project['id']}").data}
    return c, project, types


@pytest.mark.parametrize('name, make', [('ferro.txt', ec_files.chi), ('cv.DTA', ec_files.gamry), ('cv.mpt', ec_files.biologic)])
def test_voltammograms_of_three_instruments(tmp_path, name, make):
    p = tmp_path / name
    p.write_text(make())
    r = electrochem.read(str(p), name)
    s = r.summary
    assert r.technique == 'electrochemistry' and s['cycles'] == 2 and s['analysed_cycle'] == 2
    assert abs(s['epa'] - 0.28) < 0.01 and abs(s['epc'] - 0.22) < 0.01 and abs(s['e12'] - 0.25) < 0.005
    assert 50 < s['delta_ep_mv'] < 80 and s['scan_rate_mv_s'] == pytest.approx(100, rel=0.02)
    assert r.preview['plots'][0]['marks'][0]['label'] == 'Epa'


def test_a_spectrum_csv_is_not_taken_for_a_voltammogram(tmp_path):
    p = tmp_path / 'uv.csv'
    p.write_text('Wavelength (nm),Abs\n' + ''.join(f'{x},{x % 7}\n' for x in range(300, 400)))
    assert not electrochem.claims(str(p), '.csv')


def test_cv_in_an_electrochemistry_entry_fills_its_results_row(grad):
    c, project, types = grad
    e = c.post('/api/experiments/', {'project': project['id'], 'type': 'electrochemistry', 'title': 'Ferrocene in MeCN'}, format='json').data
    r = c.post('/api/datasets/', {'experiment': e['id'], 'file': upload_file('ferrocene_MeCN.txt', ec_files.chi())}, format='multipart')
    assert r.status_code == 201 and r.data['technique'] == 'electrochemistry' and r.data['status'] == 'parsed', r.data
    rows = c.get(f"/api/datasets/{r.data['id']}/results/?type={types['electrochemistry']['id']}").data
    assert len(rows) == 1
    v = rows[0]['values']
    assert v['e12'] == pytest.approx(0.25, abs=0.005) and v['rate'] == pytest.approx(100) and 'epa' in v and 'epc' in v
    row = c.post('/api/results/', {'project': project['id'], 'type': types['electrochemistry']['id'], 'experiment': e['id'],
                                   'dataset': r.data['id'], 'values': v}, format='json')
    assert row.status_code == 201 and row.data['dataset'] == r.data['id']


def test_a_plate_is_read_fitted_and_gives_one_row_per_compound(grad, tmp_path):
    c, project, types = grad
    path = tmp_path / 'mtt.xlsx'
    doses = ec_files.mtt_workbook(str(path))
    e = c.post('/api/experiments/', {'project': project['id'], 'type': 'assay', 'title': 'MTT HepG2'}, format='json').data
    r = c.post('/api/datasets/', {'experiment': e['id'], 'file': upload_file('mtt.xlsx', path.read_bytes())}, format='multipart')
    assert r.status_code == 201 and r.data['technique'] == 'plate', r.data
    assert r.data['summary']['format'] == 96 and r.data['summary']['names'] == ['Label: MTT 570 nm']
    # no controls: said so
    bad = c.post(f"/api/datasets/{r.data['id']}/plate/", {'layout': {'wells': {'A1': {'role': 'blank'}}}}, format='json')
    assert bad.status_code == 400 and 'control' in str(bad.data)
    fit = c.post(f"/api/datasets/{r.data['id']}/plate/", {'layout': ec_files.mtt_layout(doses)}, format='json')
    assert fit.status_code == 200, fit.data
    groups = {g['name']: g for g in fit.data['analysis']['fit']['groups']}
    assert groups['X']['ic50'] == pytest.approx(10, rel=0.1) and groups['Y']['ic50'] == pytest.approx(50, rel=0.1)
    assert groups['X']['n'] == 3 and groups['X']['r2'] > 0.98
    assert AuditEvent.objects.filter(action='plate analysed', dataset_id=r.data['id']).exists()
    rows = c.get(f"/api/datasets/{r.data['id']}/results/?type={types['assay']['id']}").data
    by = {x['values']['compound']: x['values'] for x in rows}
    assert set(by) == {'X', 'Y'} and by['X']['target'] == 'HepG2' and by['X']['n'] == 3
    assert by['Y']['ic50'] == pytest.approx(50, rel=0.1)


def test_plate_fit_says_when_the_curve_never_reaches_half(tmp_path):
    path = tmp_path / 'p.xlsx'
    doses = ec_files.mtt_workbook(str(path))
    s = plate.read(str(path), 'p.xlsx').summary
    layout = ec_files.mtt_layout(doses)
    for k, d in enumerate(doses):                           # row G: untreated wells given doses: never below 50 %
        layout['wells'][f'G{k + 2}'] = dict(role='sample', group='inactive', conc=d)
    g = next(x for x in plate.fit(s, layout)['groups'] if x['name'] == 'inactive')
    assert g.get('ic50') is None and g['beyond'] == 'above'


def test_a_fluorescence_spectrum_fills_technique_lambda_max_and_solvent(grad):
    c, project, types = grad
    e = c.post('/api/experiments/', {'project': project['id'], 'type': 'spectroscopy', 'title': 'Emission'}, format='json').data
    rows = 'Wavelength (nm),Intensity\n' + ''.join(f'{x},{100 * 2.718 ** (-((x - 522) / 16) ** 2):.3f}\n' for x in range(450, 650))
    r = c.post('/api/datasets/', {'experiment': e['id'], 'file': upload_file('BX1_emission_MeOH.csv', rows)}, format='multipart')
    v = c.get(f"/api/datasets/{r.data['id']}/results/?type={types['spectroscopy']['id']}").data[0]['values']
    assert v == {'technique': 'Fluorescence', 'solvent': 'MeOH', 'lmax': 522.0}


def test_each_kind_has_its_own_conditions_and_owners_change_them(grad):
    c, project, types = grad
    assert [x['key'] for x in types['electrochemistry']['conditions']][:4] == ['electrolyte', 'solvent', 'working', 'reference']
    assert types['assay']['conditions'][0]['label'] == 'Cells / target'
    assert 'conditions' in types['spectroscopy']['sections']
    t = c.post('/api/types/', {'project': project['id'], 'name': 'EPR', 'sections': ['conditions', 'results'],
                               'columns': [{'key': 'g', 'label': 'g-value', 'unit': '', 'kind': 'number'}],
                               'conditions': [{'label': 'Microwave power', 'placeholder': '2 mW'}, {'label': ''},
                                              {'label': 'Temperature'}]}, format='json')
    assert t.status_code == 201, t.data
    assert t.data['conditions'] == [dict(key='microwave_power', label='Microwave power', placeholder='2 mW'),
                                    dict(key='temperature', label='Temperature', placeholder='')]
    assert Dataset.objects.count() == 0


def test_a_kinetic_plate_is_fitted_on_the_initial_rates(tmp_path):
    path = tmp_path / 'kin.xlsx'
    doses = ec_files.kinetic_workbook(str(path))
    s = plate.read(str(path), 'kin.xlsx').summary
    assert s['kinetics']['times'][:3] == [0.0, 1.0, 2.0] and len(s['kinetics']['times']) == 31 and s['format'] == 96
    layout = ec_files.mtt_layout(doses)
    for w in list(layout['wells']):
        if layout['wells'][w].get('group') == 'Y':
            del layout['wells'][w]
        elif layout['wells'][w].get('group') == 'X':
            layout['wells'][w]['group'] = 'Z'
    by_read = {g['name']: g for g in plate.fit(s, layout)['groups']}             # the last read: also an IC50 of 5
    layout['measure'] = 'slope'
    by_rate = {g['name']: g for g in plate.fit(s, layout)['groups']}
    assert by_rate['Z']['ic50'] == pytest.approx(5, rel=0.05) and by_read['Z']['ic50'] == pytest.approx(5, rel=0.15)
    layout['measure'], layout['window'] = 'auc', [0, 10]
    assert plate.fit(s, layout)['groups'][0]['ic50'] == pytest.approx(5, rel=0.15)


def test_nmr_bruker_and_jcamp_give_the_si_line(grad, tmp_path):
    from notebook import instruments
    zp = tmp_path / 'etoac.zip'
    ec_files.bruker_zip(str(zp))
    jp = tmp_path / 'etoac.jdx'
    jp.write_text(ec_files.jcamp_nmr(), encoding='latin-1')
    line = 'δ 4.12 (q, J = 7.1 Hz, 2H), 2.05 (s, 3H), 1.26 (t, J = 7.1 Hz, 3H).'
    for p in (zp, jp):
        r = instruments.read_file(str(p), p.name)
        assert r.technique == 'nmr' and r.summary['label'] == '¹H NMR (400 MHz, CDCl₃)' and r.summary['text'] == line
        assert any(m['solvent'] for m in r.summary['multiplets'])                       # CDCl3 7.26 named, not counted
    # through an entry: read, and offered for a column named NMR
    c, project, types = grad
    t = c.post('/api/types/', {'project': project['id'], 'name': 'Characterisation', 'sections': ['results'],
                               'columns': [{'key': 'nmr', 'label': '1H NMR', 'unit': '', 'kind': 'text'}]}, format='json').data
    e = c.post('/api/experiments/', {'project': project['id'], 'type': t['id'], 'title': 'EtOAc'}, format='json').data
    r = c.post('/api/datasets/', {'experiment': e['id'], 'file': upload_file('etoac.zip', zp.read_bytes())}, format='multipart')
    assert r.status_code == 201 and r.data['technique'] == 'nmr', r.data
    rows = c.get(f"/api/datasets/{r.data['id']}/results/?type={t['id']}").data
    assert rows[0]['values']['nmr'] == '¹H NMR (400 MHz, CDCl₃) ' + line


def test_a_jeol_file_says_how_to_export_it(tmp_path):
    from notebook import instruments
    p = tmp_path / 'x.jdf'
    p.write_bytes(b'JEOL.NMR' + b'\0' * 100)
    with pytest.raises(instruments.ReadError, match='JCAMP'):
        instruments.read_file(str(p), 'x.jdf')


def test_epsilon_from_the_absorbance_and_the_entry_concentration(grad):
    c, project, types = grad
    e = c.post('/api/experiments/', {'project': project['id'], 'type': 'spectroscopy', 'title': 'BX-1 abs'}, format='json').data
    p = c.patch(f"/api/experiments/{e['id']}/", {'conditions': {'concentration': '20 µM', 'settings': '1 cm cell'}}, format='json')
    assert p.status_code == 200, p.data
    rows = 'Wavelength (nm),Abs\n' + ''.join(f'{x},{0.5 * 2.718 ** (-((x - 480) / 25) ** 2) + 0.01:.4f}\n' for x in range(300, 700))
    r = c.post('/api/datasets/', {'experiment': e['id'], 'file': upload_file('BX1_water.csv', rows)}, format='multipart')
    v = c.get(f"/api/datasets/{r.data['id']}/results/?type={types['spectroscopy']['id']}").data[0]['values']
    assert v['lmax'] == pytest.approx(480, abs=1) and v['eps'] == pytest.approx(0.51 / 20e-6, rel=0.02) and v['solvent'] == 'water'


def test_plate_layouts_are_kept_for_the_project(grad):
    c, project, _ = grad
    r = c.post('/api/plate-layouts/', {'project': project['id'], 'name': 'MTT standard', 'form': {'blanks': 'A1-H1'}}, format='json')
    assert r.status_code == 201
    assert [x['name'] for x in c.get(f"/api/plate-layouts/?project={project['id']}").data] == ['MTT standard']
    assert c.delete(f"/api/plate-layouts/{r.data['id']}/").status_code == 204


def test_results_are_found_across_projects(grad):
    c, project, types = grad
    other = c.post('/api/projects/', {'code': 'EC2', 'name': 'More redox'}, format='json').data
    types2 = {t['key']: t for t in c.get(f"/api/types/?project={other['id']}").data}
    for proj, t, vals in ((project, types['assay'], [('A', 4.0), ('B', 40.0)]), (other, types2['assay'], [('C', 8.0)])):
        for name, ic in vals:
            assert c.post('/api/results/', {'project': proj['id'], 'type': t['id'], 'values': {'compound': name, 'ic50': ic}},
                          format='json').status_code == 201
    cols = {(x['label'], x['unit']): x for x in c.get('/api/results/columns/').data}
    assert cols[('IC50', 'µM')]['count'] == 3 and cols[('IC50', 'µM')]['kinds'] == ['Assay']
    found = c.get('/api/results/find/', {'label': 'IC50', 'unit': 'µM', 'max': '10'}).data
    assert [(x['others']['Compound'], x['value'], x['project']) for x in found] == [('A', 4.0, 'EC'), ('C', 8.0, 'EC2')]
    assert [x['value'] for x in c.get('/api/results/find/', {'label': 'ic50', 'q': 'b'}).data] == [40.0]
