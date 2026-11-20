"""The API as the browser app uses it: login, projects and roles, experiments with versions, samples, uploads."""
import io

import numpy as np
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from notebook.models import Dataset, Experiment, Membership, Project

User = get_user_model()
pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def ana():
    return User.objects.create_user('ana', password='a-long-password-1')


@pytest.fixture
def bruno():
    return User.objects.create_user('bruno', password='a-long-password-2')


@pytest.fixture
def project(ana):
    c = client_for(ana)
    r = c.post('/api/projects/', {'code': 'ab', 'name': 'Betalains'}, format='json')
    assert r.status_code == 201, r.data
    return Project.objects.get(code='AB')


def spectrum_csv():
    wl = np.arange(300.0, 701.0, 1.0)
    a = 0.8 * np.exp(-((wl - 480) / 25) ** 2) + 0.02
    rows = '\n'.join(f'{w:.1f},{v:.5f}' for w, v in zip(wl, a))
    f = io.BytesIO(f'Wavelength (nm),Abs\n{rows}\n'.encode())
    f.name = 'betanin_pH7.csv'
    return f


def test_login_me_logout(ana):
    c = APIClient(enforce_csrf_checks=True)
    assert c.get('/api/auth/me/').data == {'user': None}
    assert 'csrftoken' in c.cookies
    token = c.cookies['csrftoken'].value
    r = c.post('/api/auth/login/', {'username': 'ana', 'password': 'wrong'}, format='json', HTTP_X_CSRFTOKEN=token)
    assert r.status_code == 400
    r = c.post('/api/auth/login/', {'username': 'ana', 'password': 'a-long-password-1'}, format='json',
               HTTP_X_CSRFTOKEN=token)
    assert r.status_code == 200 and r.data['user']['username'] == 'ana'
    assert c.get('/api/projects/').status_code == 200


def test_anonymous_is_refused():
    assert APIClient().get('/api/projects/').status_code == 403


def test_project_creator_is_owner_and_others_do_not_see_it(project, ana, bruno):
    assert project.role_of(ana) == Membership.OWNER
    assert client_for(bruno).get('/api/projects/').data == []
    assert client_for(bruno).get(f'/api/projects/{project.id}/').status_code == 404


def test_viewer_reads_but_cannot_write(project, ana, bruno):
    r = client_for(ana).post(f'/api/projects/{project.id}/members/', {'username': 'bruno', 'role': 'viewer'}, format='json')
    assert r.status_code == 201
    b = client_for(bruno)
    assert len(b.get('/api/projects/').data) == 1
    r = b.post('/api/experiments/', {'project': project.id, 'title': 'Not allowed'}, format='json')
    assert r.status_code == 403


def test_experiment_numbers_codes_and_versions(project, ana):
    c = client_for(ana)
    e1 = c.post('/api/experiments/', {'project': project.id, 'title': 'Betanin extraction'}, format='json').data
    e2 = c.post('/api/experiments/', {'project': project.id, 'title': 'Second'}, format='json').data
    assert (e1['code'], e2['code']) == ('AB-001', 'AB-002')
    assert e1['version'] == 1
    body = {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'Beets, 50 g'}]}]}
    r = c.patch(f'/api/experiments/{e1["id"]}/', {'body': body, 'base_version': 1}, format='json')
    assert r.status_code == 200
    assert r.data['version'] == 1                     # same person within minutes: folded into the same version
    exp = Experiment.objects.get(pk=e1['id'])
    v = exp.versions.get(version=1)
    v.saved_at = v.saved_at.replace(year=2000)
    v.save()
    r = c.patch(f'/api/experiments/{e1["id"]}/', {'title': 'Betanin extraction (MeOH)', 'base_version': 1}, format='json')
    assert r.data['version'] == 2
    versions = c.get(f'/api/experiments/{e1["id"]}/versions/').data
    assert [v['version'] for v in versions] == [2, 1]
    old = c.get(f'/api/experiments/{e1["id"]}/versions/?version=1').data
    assert old['title'] == 'Betanin extraction' and old['body'] == body


def test_conflict_when_someone_else_saved(project, ana, bruno):
    client_for(ana).post(f'/api/projects/{project.id}/members/', {'username': 'bruno', 'role': 'member'}, format='json')
    e = client_for(ana).post('/api/experiments/', {'project': project.id, 'title': 'Shared'}, format='json').data
    exp = Experiment.objects.get(pk=e['id'])
    exp.snapshot(bruno)                                # bruno saved version 2
    r = client_for(ana).patch(f'/api/experiments/{e["id"]}/', {'title': 'Mine', 'base_version': 1}, format='json')
    assert r.status_code == 409
    assert r.data['current']['version'] == 2


def test_sample_codes(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Synthesis'}, format='json').data
    s1 = c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'crude'}, format='json').data
    s2 = c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'pure'}, format='json').data
    s3 = c.post('/api/samples/', {'project': project.id, 'name': 'betanin standard'}, format='json').data
    assert (s1['code'], s2['code'], s3['code']) == ('AB-001-1', 'AB-001-2', 'AB-S001')


def test_upload_spectrum_reads_lambda_max(project, ana):
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'betanin'}, format='json').data
    r = c.post('/api/datasets/', {'sample': s['id'], 'file': spectrum_csv()}, format='multipart')
    assert r.status_code == 201, r.data
    assert r.data['status'] == 'parsed', r.data['error']
    assert r.data['technique'] == 'uv-vis'
    assert r.data['reader'].startswith('Xpectra')
    assert abs(r.data['summary']['traces'][0]['lambda_max'] - 480) < 1
    plot = r.data['preview']['plots'][0]
    assert len(plot['traces'][0]['x']) == 401
    raw = c.get(f'/api/datasets/{r.data["id"]}/download/')
    assert raw.status_code == 200 and b''.join(raw.streaming_content).startswith(b'Wavelength (nm),Abs')


def test_unreadable_upload_is_kept(project, ana):
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'x'}, format='json').data
    f = io.BytesIO(b'\x00\x01 not an instrument file')
    f.name = 'photo.xyz'
    r = c.post('/api/datasets/', {'sample': s['id'], 'file': f}, format='multipart')
    assert r.status_code == 201
    assert r.data['status'] == 'failed' and r.data['error']
    assert Dataset.objects.get(pk=r.data['id']).file.read() == b'\x00\x01 not an instrument file'


def test_cannot_upload_to_someone_elses_sample(project, ana, bruno):
    s = client_for(ana).post('/api/samples/', {'project': project.id, 'name': 'x'}, format='json').data
    r = client_for(bruno).post('/api/datasets/', {'sample': s['id'], 'file': spectrum_csv()}, format='multipart')
    assert r.status_code == 400


def lc_csv():
    """A two-peak chromatogram as a plain time / signal table (LC viewer's ASCII reader)."""
    t = np.linspace(0, 10, 1201)
    y = 50 * np.exp(-((t - 3) / 0.08) ** 2) + 20 * np.exp(-((t - 6) / 0.1) ** 2) + np.random.default_rng(1).normal(0, .05, t.size)
    f = io.BytesIO(('Time (min),Absorbance (mAU)\n' + '\n'.join(f'{a:.5f},{b:.5f}' for a, b in zip(t, y)) + '\n').encode())
    f.name = 'run1.csv'
    return f


def upload(c, sample_id, f, hint='auto'):
    r = c.post('/api/datasets/', {'sample': sample_id, 'file': f, 'hint': hint}, format='multipart')
    assert r.status_code == 201, r.data
    return r.data


def test_lc_viewer_endpoints(project, ana):
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'crude'}, format='json').data
    d = upload(c, s['id'], lc_csv(), 'lc')
    assert d['status'] == 'parsed' and d['technique'] == 'lc', d['error']
    assert Dataset.objects.get(pk=d['id']).derived                     # the data for the viewer was stored
    v = c.get(f'/api/datasets/{d["id"]}/lc/').data
    assert [round(p['rt'], 1) for p in v['chromatogram']['peaks']] == [3.0, 6.0]
    assert v['chromatogram']['main_peak']['rt'] == pytest.approx(3.0, abs=.02)
    assert len(v['chromatogram']['peaks'][0]['fill']['x']) > 5        # the filled area of each peak
    r = c.get(f'/api/datasets/{d["id"]}/lc/at/?t=6').data
    assert r['spectrum'] is None and r['ms'] is None                   # a single channel: no spectrum, no MS


def test_spectra_endpoint_and_derived_rebuilt(project, ana):
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'betanin'}, format='json').data
    d = upload(c, s['id'], spectrum_csv())
    ds = Dataset.objects.get(pk=d['id'])
    ds.derived.delete()                                                 # e.g. uploaded before the viewers existed
    v = c.get(f'/api/datasets/{d["id"]}/spectra/').data
    t = v['traces'][0]
    assert abs(t['lambda_max'] - 480) < 1 and len(t['x']) == 401 and t['blank'] is False
    assert c.get(f'/api/datasets/{d["id"]}/lc/').status_code == 400   # not a chromatogram


def test_zip_with_one_file_and_unsafe_zip(project, ana):
    import zipfile
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'x'}, format='json').data
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('export/betanin_pH7.csv', spectrum_csv().getvalue())
    buf.seek(0); buf.name = 'spectra.zip'
    d = upload(c, s['id'], buf)
    assert d['status'] == 'parsed' and d['technique'] == 'uv-vis', d['error']
    bad = io.BytesIO()
    with zipfile.ZipFile(bad, 'w') as z:
        z.writestr('../../evil.csv', 'x')
    bad.seek(0); bad.name = 'evil.zip'
    d = upload(c, s['id'], bad)
    assert d['status'] == 'failed' and 'Unsafe' in d['error']


def test_stoichiometry_is_kept_in_versions(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Esterification'}, format='json').data
    grid = {'LFQSCWFLJHTTHZ-UHFFFAOYSA-N': {'mass': 0.25, 'limiting': True}}
    r = c.patch(f'/api/experiments/{e["id"]}/', {'stoich': grid, 'base_version': 1}, format='json')
    assert r.data['stoich'] == grid
    assert c.get(f'/api/experiments/{e["id"]}/versions/?version=1').data['stoich'] == grid


def test_structures_for_search(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Synthesis'}, format='json').data
    c.patch(f'/api/experiments/{e["id"]}/', {'smiles': 'CCO.c1ccccc1', 'base_version': 1}, format='json')
    c.post('/api/samples/', {'project': project.id, 'name': 'std', 'smiles': 'CC(=O)O'}, format='json')
    got = {(h['kind'], h['smiles']) for h in c.get(f'/api/projects/{project.id}/structures/').data}
    assert got == {('experiment', 'CCO'), ('experiment', 'c1ccccc1'), ('sample', 'CC(=O)O')}
