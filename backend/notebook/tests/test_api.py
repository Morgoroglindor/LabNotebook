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
    assert r.data['version'] == 2                      # every save is a version of its own
    r = c.patch(f'/api/experiments/{e1["id"]}/', {'title': 'Betanin extraction (MeOH)', 'base_version': 2}, format='json')
    assert r.data['version'] == 3
    r = c.patch(f'/api/experiments/{e1["id"]}/', {'title': 'Betanin extraction (MeOH)', 'base_version': 3}, format='json')
    assert r.data['version'] == 3                      # nothing changed: no new version
    versions = c.get(f'/api/experiments/{e1["id"]}/versions/').data
    assert [(v['version'], v['changes']) for v in versions] == [(3, ['title']), (2, ['body']), (1, [])]
    old = c.get(f'/api/experiments/{e1["id"]}/versions/?version=2').data
    assert old['title'] == 'Betanin extraction' and old['body'] == body


def test_new_entry_is_of_its_day_with_the_notebook_sections(project, ana):
    from django.utils import timezone
    e = client_for(ana).post('/api/experiments/', {'project': project.id}, format='json').data
    assert e['title'] == f'Experiment of {timezone.localdate():%d %b %Y}'.lstrip('0')
    heads = [n['content'][0]['text'] for n in e['body']['content'] if n['type'] == 'heading']
    assert heads == ['Aim', 'Materials and methods', 'Procedure and observations', 'Results', 'Conclusion']


def test_history_records_every_change_with_from_and_to(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'First title'}, format='json').data
    c.patch(f'/api/experiments/{e["id"]}/', {'title': 'Second title', 'status': 'ongoing', 'base_version': 1}, format='json')
    s = c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'crude'}, format='json').data
    c.patch(f'/api/samples/{s["id"]}/', {'name': 'crude, dried'}, format='json')
    upload(c, s['id'], spectrum_csv())
    h = c.get(f'/api/experiments/{e["id"]}/history/').data
    got = [(x['action'], x['detail'].get('from'), x['detail'].get('to')) for x in reversed(h)]
    assert got == [('entry created', None, None), ('title changed', 'First title', 'Second title'),
                   ('status changed', 'draft', 'ongoing'), ('sample created', None, None),
                   ('sample name changed', 'crude', 'crude, dried'), ('data file uploaded', None, None)]
    assert h[0]['sample_code'] == 'AB-001-1' and h[0]['user']['username'] == 'ana'
    assert {x['version'] for x in h if x['action'].endswith('changed') and x['sample'] is None} == {2}


def test_audit_events_can_not_be_changed_or_deleted(project, ana):
    from notebook.models import AuditEvent
    client_for(ana).post('/api/experiments/', {'project': project.id}, format='json')
    ev = AuditEvent.objects.first()
    ev.action = 'forged'
    with pytest.raises(ValueError):
        ev.save()
    with pytest.raises(ValueError):
        ev.delete()


def test_sign_locks_the_entry_then_witness_and_addenda(project, ana, bruno):
    c, b = client_for(ana), client_for(bruno)
    c.post(f'/api/projects/{project.id}/members/', {'username': 'bruno', 'role': 'member'}, format='json')
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'To sign'}, format='json').data
    url = f'/api/experiments/{e["id"]}'
    assert b.post(f'{url}/sign/', {'password': 'a-long-password-2'}, format='json').status_code == 403   # not the author
    assert c.post(f'{url}/sign/', {'password': 'wrong'}, format='json').status_code == 400
    r = c.post(f'{url}/sign/', {'password': 'a-long-password-1'}, format='json')
    assert r.status_code == 200 and r.data['locked'] and r.data['status'] == 'done'
    assert c.patch(f'{url}/', {'title': 'changed after signing'}, format='json').status_code == 403
    assert c.post(f'{url}/witness/', {'password': 'a-long-password-1'}, format='json').status_code == 403  # the author
    r = b.post(f'{url}/witness/', {'password': 'a-long-password-2'}, format='json')
    assert r.status_code == 200 and r.data['witnessed_by']['username'] == 'bruno'
    note = {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'Yield re-weighed: 182 mg'}]}]}
    assert c.post(f'{url}/addenda/', {'body': note}, format='json').status_code == 201
    got = c.get(f'{url}/').data
    assert got['title'] == 'To sign' and len(got['addenda']) == 1 and got['addenda'][0]['author']['username'] == 'ana'
    actions = [x['action'] for x in c.get(f'{url}/history/').data]
    assert actions[:4] == ['addendum added', 'witnessed', 'archive made', 'signed']


def test_attachment_in_the_text_is_traced(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'TLC'}, format='json').data
    f = io.BytesIO(b'\x89PNG\r\n\x1a\n fake image')
    f.name = 'tlc_plate.png'
    a = c.post('/api/attachments/', {'experiment': e['id'], 'file': f}, format='multipart').data
    assert a['original_name'] == 'tlc_plate.png' and a['is_image']
    body = {'type': 'doc', 'content': [{'type': 'fileEmbed', 'attrs': {'id': a['id']}}]}
    c.patch(f'/api/experiments/{e["id"]}/', {'body': body, 'base_version': 1}, format='json')
    c.patch(f'/api/experiments/{e["id"]}/', {'body': {'type': 'doc', 'content': []}, 'base_version': 2}, format='json')
    actions = [x['action'] for x in reversed(c.get(f'/api/experiments/{e["id"]}/history/').data)]
    assert actions == ['entry created', 'file attached', 'text edited', 'file placed in text', 'text edited',
                       'file taken out of text']
    r = c.get(f'/api/attachments/{a["id"]}/download/')
    assert r.status_code == 200 and 'inline' in r['Content-Disposition']   # images show in the page
    assert c.get(f'/api/experiments/{e["id"]}/').data['attachments'][0]['id'] == a['id']   # the file itself stays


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
    assert c.get(f'/api/experiments/{e["id"]}/versions/?version=2').data['stoich'] == grid


def test_structures_for_search(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Synthesis'}, format='json').data
    c.patch(f'/api/experiments/{e["id"]}/', {'smiles': 'CCO.c1ccccc1', 'base_version': 1}, format='json')
    c.post('/api/samples/', {'project': project.id, 'name': 'std', 'smiles': 'CC(=O)O'}, format='json')
    got = {(h['kind'], h['smiles']) for h in c.get(f'/api/projects/{project.id}/structures/').data}
    assert got == {('experiment', 'CCO'), ('experiment', 'c1ccccc1'), ('sample', 'CC(=O)O')}


def test_procedure_is_versioned_and_exports_to_word(project, ana):
    import zipfile
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Esterification'}, format='json').data
    proc = {'type': 'doc', 'content': [
        {'type': 'paragraph', 'content': [{'type': 'text', 'text': 'The acid (250 mg) in MeOH with H'},
                                          {'type': 'text', 'text': '2', 'marks': [{'type': 'subscript'}]},
                                          {'type': 'text', 'text': 'SO'}, {'type': 'text', 'text': '4', 'marks': [{'type': 'subscript'}]},
                                          {'type': 'text', 'text': ' wrong amount', 'marks': [{'type': 'strike'}]},
                                          {'type': 'text', 'text': ' was refluxed for 4 h.'}]}]}
    r = c.patch(f'/api/experiments/{e["id"]}/', {'procedure': proc, 'base_version': 1}, format='json')
    assert r.data['version'] == 2 and r.data['procedure'] == proc
    assert c.get(f'/api/experiments/{e["id"]}/history/').data[0]['action'] == 'procedure edited'
    r = c.post(f'/api/experiments/{e["id"]}/export/', {'title': 'Methyl ester', 'body': proc, 'source': 'From AB-001 v2',
               'reagents': [{'name': 'C9H9NO4', 'mw': '195.17', 'amount': '250 mg', 'moles': '1.28 mmol', 'equiv': '1.0'}]},
               format='json')
    assert r.status_code == 200 and r['Content-Disposition'].endswith('.docx"')
    xml = zipfile.ZipFile(io.BytesIO(r.content)).read('word/document.xml').decode()
    assert 'Methyl ester' in xml and 'was refluxed for 4 h.' in xml and '1.28 mmol' in xml
    assert 'wrong amount' not in xml                          # crossed-out text stays in the notebook only
    assert xml.count('w:vertAlign w:val="subscript"') >= 4    # H2SO4 and C9H9NO4
    assert c.get(f'/api/experiments/{e["id"]}/history/').data[0]['action'] == 'procedure exported'


def _text(t):
    return {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': t}]}]}


def test_repeat_copies_the_plan_and_links_back(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Esterification'}, format='json').data
    body = {'type': 'doc', 'content': [
        {'type': 'dateStamp', 'attrs': {'date': '2026-11-18T10:00:00Z', 'author': 'Ana'}},
        {'type': 'paragraph', 'content': [{'type': 'text', 'text': 'Reflux 4 h'}, {'type': 'text', 'text': ' 2 h', 'marks': [{'type': 'strike'}]}]},
        {'type': 'fileEmbed', 'attrs': {'id': 99, 'name': 'tlc.png'}}]}
    mols = [{'inchikey': 'ACID-KEY', 'smiles': 'OC=O', 'formula': 'CH2O2', 'role': 'reactant'},
            {'inchikey': 'ESTER-KEY', 'smiles': 'COC=O', 'formula': 'C2H4O2', 'role': 'product'}]
    c.patch(f'/api/experiments/{e["id"]}/', {'body': body, 'molecules': mols, 'inchikeys': 'ACID-KEY ESTER-KEY',
            'stoich': {'ACID-KEY': {'mass': 0.25}}, 'base_version': 1}, format='json')
    r = c.post(f'/api/experiments/{e["id"]}/repeat/', {}, format='json')
    assert r.status_code == 201
    new = r.data
    assert new['title'] == 'Repeat of Esterification' and new['repeat_of'] == e['id'] and new['stoich'] == {'ACID-KEY': {'mass': 0.25}}
    kinds = [n['type'] for n in new['body']['content']]
    assert kinds == ['paragraph', 'paragraph']                                  # no date stamp, no file of the first run
    assert new['body']['content'][1]['content'] == [{'type': 'text', 'text': 'Reflux 4 h'}]    # crossed-out text dropped
    rel = c.get(f'/api/experiments/{e["id"]}/related/').data
    assert [x['code'] for x in rel['repeats']] == [new['code']]
    assert [x['code'] for x in rel['links_in']] == [new['code']]              # the repeat's text names AB-001: a link


def test_codes_in_text_link_and_resolve(project, ana):
    c = client_for(ana)
    e1 = c.post('/api/experiments/', {'project': project.id, 'title': 'First'}, format='json').data
    s = c.post('/api/samples/', {'project': project.id, 'experiment': e1['id'], 'name': 'crude'}, format='json').data
    e2 = c.post('/api/experiments/', {'project': project.id, 'title': 'Second'}, format='json').data
    c.patch(f'/api/experiments/{e2["id"]}/', {'body': _text('Started from AB-001-1 (made in AB-001); not XAB-001, nor AB-0019.'),
                                              'base_version': 1}, format='json')
    rel = c.get(f'/api/experiments/{e2["id"]}/related/').data
    assert sorted(link['code'] for link in rel['links_out']) == ['AB-001', 'AB-001-1']
    assert c.get('/api/resolve/?code=AB-001-1').data == {'kind': 'sample', 'id': s['id'], 'code': 'AB-001-1', 'title': 'crude'}
    assert c.get('/api/resolve/?code=AB-007').status_code == 404


def test_lineage_where_a_compound_was_made_and_used(project, ana):
    c = client_for(ana)
    make = c.post('/api/experiments/', {'project': project.id, 'title': 'Make the ester'}, format='json').data
    use = c.post('/api/experiments/', {'project': project.id, 'title': 'Use the ester'}, format='json').data
    c.patch(f'/api/experiments/{make["id"]}/', {'molecules': [{'inchikey': 'ESTER-KEY', 'formula': 'C2H4O2', 'role': 'product'}],
                                                'inchikeys': 'ESTER-KEY', 'base_version': 1}, format='json')
    c.patch(f'/api/experiments/{use["id"]}/', {'molecules': [{'inchikey': 'ESTER-KEY', 'formula': 'C2H4O2', 'role': 'reactant'}],
                                               'inchikeys': 'ESTER-KEY', 'base_version': 1}, format='json')
    comp = c.get(f'/api/experiments/{use["id"]}/related/').data['compounds'][0]
    assert comp['role'] == 'reactant' and [x['code'] for x in comp['made_in']] == ['AB-001'] and comp['used_in'] == []


def test_templates_start_new_entries(project, ana, bruno):
    c = client_for(ana)
    t = c.post('/api/templates/', {'name': 'HPLC purity check', 'project': project.id, 'body': _text('Column: C18; gradient 5-95 % B')}, format='json').data
    lab = c.post('/api/templates/', {'name': 'Recrystallisation', 'body': _text('Solvent:')}, format='json').data
    assert {x['name'] for x in c.get(f'/api/templates/?project={project.id}').data} == {'HPLC purity check', 'Recrystallisation'}
    e = c.post('/api/experiments/', {'project': project.id, 'template': t['id']}, format='json').data
    assert e['body'] == _text('Column: C18; gradient 5-95 % B')
    assert [x['name'] for x in client_for(bruno).get('/api/templates/').data] == ['Recrystallisation']   # lab-wide only
    assert lab['project'] is None


def test_comments_and_notifications(project, ana, bruno):
    a, b = client_for(ana), client_for(bruno)
    a.post(f'/api/projects/{project.id}/members/', {'username': 'bruno', 'role': 'member'}, format='json')
    e = a.post('/api/experiments/', {'project': project.id, 'title': 'Check me'}, format='json').data
    r = b.post(f'/api/experiments/{e["id"]}/comments/', {'body': 'Which column did you use?'}, format='json')
    assert r.status_code == 201
    n = a.get('/api/notifications/').data
    assert n['unread'] == 1 and 'Which column' in n['items'][0]['text'] and n['items'][0]['experiment'] == e['id']
    a.post(f'/api/experiments/{e["id"]}/comments/', {'resolve': r.data['id']}, format='json')
    assert a.get(f'/api/experiments/{e["id"]}/comments/').data[0]['resolved_by']['username'] == 'ana'
    a.post('/api/notifications/read/', {}, format='json')
    assert a.get('/api/notifications/').data['unread'] == 0
    a.post(f'/api/experiments/{e["id"]}/sign/', {'password': 'a-long-password-1'}, format='json')
    assert a.post(f'/api/experiments/{e["id"]}/request_witness/', {'username': 'bruno'}, format='json').status_code == 204
    assert b.get('/api/notifications/').data['items'][0]['kind'] == 'witness'


def test_search_words_and_results(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Betanin extraction'}, format='json').data
    c.patch(f'/api/experiments/{e["id"]}/', {'body': _text('Beetroot juice filtered through Celite.'), 'base_version': 1}, format='json')
    s = c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'juice'}, format='json').data
    upload(c, s['id'], spectrum_csv())
    upload(c, s['id'], lc_csv(), 'lc')
    r = c.get('/api/search/?q=celite').data
    assert [x['code'] for x in r['entries']] == ['AB-001'] and 'Celite' in r['entries'][0]['snippet']
    assert [x['name'] for x in c.get('/api/search/?q=lmax:480').data['data']] == ['betanin_pH7.csv']
    assert c.get('/api/search/?q=lmax:400').data['data'] == []
    assert [x['name'] for x in c.get('/api/search/?q=purity>50').data['data']] == ['run1.csv']
    assert c.get('/api/search/?q=purity>90').data['data'] == []


def test_signing_makes_a_checkable_archive(project, ana):
    import hashlib
    import zipfile
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Archive me'}, format='json').data
    s = c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'x'}, format='json').data
    d = upload(c, s['id'], spectrum_csv())
    r = c.post(f'/api/experiments/{e["id"]}/sign/', {'password': 'a-long-password-1'}, format='json')
    digest = r.data['archive_sha256']
    raw = b''.join(c.get(f'/api/experiments/{e["id"]}/archive/').streaming_content)
    assert hashlib.sha256(raw).hexdigest() == digest
    z = zipfile.ZipFile(io.BytesIO(raw))
    names = set(z.namelist())
    assert {'entry.html', 'entry.json', 'MANIFEST.txt', f'files/data/AB-001-1/{d["id"]}-betanin_pH7.csv'} <= names
    manifest = z.read('MANIFEST.txt').decode()
    assert hashlib.sha256(z.read('entry.json')).hexdigest() in manifest and d['sha256'] in manifest
    assert 'Archive me' in z.read('entry.html').decode()


def test_large_upload_is_read_in_the_background(project, ana, settings, monkeypatch):
    from notebook import reading
    started = []
    monkeypatch.setattr(reading, 'read_later', lambda pk: started.append(pk))
    settings.BACKGROUND_READ_MB = 0                      # every file counts as large here
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'x'}, format='json').data
    d = upload(c, s['id'], spectrum_csv())
    assert d['status'] == 'reading' and started == [d['id']]
    reading.read_stored(d['id'])                         # what the thread does
    assert c.get(f'/api/datasets/{d["id"]}/').data['status'] == 'parsed'


def test_restore_brings_back_an_older_version_without_erasing(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Draw'}, format='json').data
    drawing = {'atoms': [[1, 0, 0, 'C']], 'bonds': []}
    c.patch(f'/api/experiments/{e["id"]}/', {'drawing': drawing, 'base_version': 1}, format='json')          # v2
    c.patch(f'/api/experiments/{e["id"]}/', {'drawing': {'atoms': [], 'bonds': []}, 'base_version': 2}, format='json')  # v3: emptied
    r = c.post(f'/api/experiments/{e["id"]}/restore/', {'version': 2}, format='json')
    assert r.status_code == 200 and r.data['drawing'] == drawing and r.data['version'] == 4
    assert c.get(f'/api/experiments/{e["id"]}/versions/?version=3').data['drawing'] == {'atoms': [], 'bonds': []}   # still there
    ev = c.get(f'/api/experiments/{e["id"]}/history/').data[0]
    assert ev['action'] == 'restored' and ev['detail']['restored_from'] == 2 and ev['detail']['fields'] == ['drawing']


def lc_csv_scaled(scale, name):
    t = np.linspace(0, 10, 1201)
    y = scale * 50 * np.exp(-((t - 3) / 0.08) ** 2) + 20 * np.exp(-((t - 6) / 0.1) ** 2) + np.random.default_rng(2).normal(0, .05, t.size)
    f = io.BytesIO(('Time (min),Absorbance (mAU)\n' + '\n'.join(f'{a:.5f},{b:.5f}' for a, b in zip(t, y)) + '\n').encode())
    f.name = name
    return f


def test_access_key_uploads_by_the_code_in_the_file_name(project, ana):
    from rest_framework.test import APIClient
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Run'}, format='json').data
    c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'crude'}, format='json')
    k = c.post('/api/keys/', {'name': 'HPLC PC'}, format='json').data
    assert k['key'].startswith('lnk_') and k['prefix'] == k['key'][:8]
    desk = APIClient()
    desk.credentials(HTTP_AUTHORIZATION=f'Key {k["key"]}')
    r = desk.post('/api/upload/', {'file': lc_csv_scaled(1, 'AB-001-1_run2.csv'), 'hint': 'lc', 'program': 'LC viewer'}, format='multipart')
    assert r.status_code == 201, r.data
    assert r.data['sample_code'] == 'AB-001-1' and r.data['status'] == 'parsed' and r.data['url'].startswith('/s/')
    r = desk.post('/api/upload/', {'file': lc_csv_scaled(1, 'AB-001_run.csv')}, format='multipart')
    assert r.status_code == 400 and 'AB-001-1' in str(r.data)                     # an entry code: names its samples
    assert desk.post('/api/keys/', {'name': 'x'}, format='json').status_code == 403   # keys do not make keys
    c.post(f'/api/keys/{k["id"]}/revoke/', {}, format='json')
    assert desk.get('/api/projects/').status_code in (401, 403)
    assert c.get('/api/keys/').data[0]['revoked_at'] is not None


def test_week_lists_what_waits_for_me(project, ana, bruno):
    a, b = client_for(ana), client_for(bruno)
    a.post(f'/api/projects/{project.id}/members/', {'username': 'bruno', 'role': 'member'}, format='json')
    open_e = a.post('/api/experiments/', {'project': project.id, 'title': 'Still going'}, format='json').data
    done = a.post('/api/experiments/', {'project': project.id, 'title': 'Finished'}, format='json').data
    a.patch(f'/api/experiments/{done["id"]}/', {'status': 'done', 'base_version': 1}, format='json')
    b.post(f'/api/experiments/{open_e["id"]}/comments/', {'body': 'Why 4 h?'}, format='json')
    w = a.get('/api/week/').data
    assert [x['code'] for x in w['open']] == ['AB-001'] and [x['code'] for x in w['to_sign']] == ['AB-002']
    assert w['comments'][0]['body'] == 'Why 4 h?'
    a.post(f'/api/experiments/{done["id"]}/sign/', {'password': 'a-long-password-1'}, format='json')
    a.post(f'/api/experiments/{done["id"]}/request_witness/', {'username': 'bruno'}, format='json')
    assert [x['code'] for x in b.get('/api/week/').data['witness']] == ['AB-002']


def test_reactions_of_a_project_with_conditions_and_results(project, ana):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id, 'title': 'Ester'}, format='json').data
    cond = {'temperature': '65 °C', 'time': '4 h', 'solvent': 'MeOH', 'atmosphere': 'N2'}
    r = c.patch(f'/api/experiments/{e["id"]}/', {'conditions': cond, 'base_version': 1}, format='json')
    assert r.data['version'] == 2 and c.get(f'/api/experiments/{e["id"]}/history/').data[0]['action'] == 'conditions edited'
    s = c.post('/api/samples/', {'project': project.id, 'experiment': e['id'], 'name': 'pure', 'location': 'freezer 2, box B'}, format='json').data
    assert s['location'] == 'freezer 2, box B'
    upload(c, s['id'], lc_csv(), 'lc')
    rx = c.get(f'/api/projects/{project.id}/reactions/').data[0]
    assert rx['conditions'] == cond and rx['samples'][0]['results'][0]['kind'] == 'hplc'
    assert rx['samples'][0]['results'][0]['rt'] == pytest.approx(3.0, abs=.02)


def test_calibration_line_and_unknowns(project, ana):
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'standards'}, format='json').data
    std = [upload(c, s['id'], lc_csv_scaled(k, f'std{k}.csv'), 'lc') for k in (0.5, 1.0, 2.0)]
    unk = upload(c, s['id'], lc_csv_scaled(1.5, 'unknown.csv'), 'lc')
    cal = c.post('/api/calibrations/', {'project': project.id, 'name': 'Peak at 3 min', 'kind': 'lc', 'nm': 254, 'rt': 3.0,
                                        'unit': 'mg/mL', 'standards': [{'dataset': d['id'], 'conc': k} for d, k in zip(std, (0.5, 1.0, 2.0))],
                                        'unknowns': [{'dataset': unk['id'], 'dilution': 2}]}, format='json').data
    r = c.get(f'/api/calibrations/{cal["id"]}/result/').data
    assert r['fit']['r2'] > 0.999 and r['fit']['n'] == 3
    u = [row for row in r['rows'] if row['role'] == 'unknown'][0]
    assert u['conc'] == pytest.approx(3.0, rel=0.03)                 # 1.5 mg/mL measured, diluted 2x


def test_compound_library_from_a_peak(project, ana):
    c = client_for(ana)
    s = c.post('/api/samples/', {'project': project.id, 'name': 'x'}, format='json').data
    d = upload(c, s['id'], lc_csv(), 'lc')
    r = c.post('/api/compounds/', {'dataset': d['id'], 'nm': 254, 'rt': 6.0, 'name': 'Second peak'}, format='json')
    assert r.status_code == 201 and r.data['entry']['rt'] == pytest.approx(6.0, abs=.02)
    assert [x['name'] for x in c.get(f'/api/compounds/?project={project.id}').data] == ['Second peak']


def test_status_is_for_administrators(project, ana, bruno):
    assert client_for(bruno).get('/api/status/').status_code == 403
    ana.is_staff = True
    ana.save()
    r = client_for(ana).get('/api/status/').data
    assert r['disk']['free'] > 0 and r['counts']['projects'] >= 1 and r['database']['size'] >= 0   # (the test database lives in memory)


def test_status_shows_the_testers_link(project, ana, monkeypatch):
    ana.is_staff = True
    ana.save()
    monkeypatch.setenv('TUNNEL_ORIGIN', 'https://some-words.trycloudflare.com')
    monkeypatch.setenv('LAN_ADDRESS', '127.0.0.1')                   # the default: not shown
    r = client_for(ana).get('/api/status/').data
    assert r['addresses'][0] == dict(kind='tunnel', url='https://some-words.trycloudflare.com', label='Link for testers (any network)')
    assert 'lan' not in [a['kind'] for a in r['addresses']]


def test_status_shows_the_fixed_address_once(project, ana, monkeypatch):
    ana.is_staff = True
    ana.save()
    monkeypatch.setenv('PUBLIC_HOST', 'labnotebook.tail1234.ts.net')
    monkeypatch.setenv('TUNNEL_ORIGIN', 'https://labnotebook.tail1234.ts.net')      # tunnel.ps1 writes both
    r = client_for(ana).get('/api/status/').data
    urls = [a['url'] for a in r['addresses']]
    assert r['addresses'][0] == dict(kind='public', url='https://labnotebook.tail1234.ts.net', label='Fixed link (any network)')
    assert urls.count('https://labnotebook.tail1234.ts.net') == 1


def test_administrators_make_accounts_and_reset_passwords(project, ana, bruno):
    assert client_for(bruno).post('/api/accounts/', {'username': 'carla'}, format='json').status_code == 403
    ana.is_staff = True
    ana.save()
    c = client_for(ana)
    r = c.post('/api/accounts/', {'username': 'carla', 'first_name': 'Carla', 'last_name': 'Dias', 'email': 'c@lab.org',
                                  'project': project.id, 'role': 'viewer'}, format='json')
    assert r.status_code == 201 and r.data['projects'] == [{'id': project.id, 'code': project.code, 'role': 'viewer'}]
    first = r.data['password']
    assert len(first) == 14
    carla = APIClient()
    assert carla.post('/api/auth/login/', {'username': 'carla', 'password': first}, format='json').status_code == 200
    assert c.post('/api/accounts/', {'username': 'Carla'}, format='json').status_code == 400          # taken
    assert c.post('/api/accounts/', {'username': 'two words'}, format='json').status_code == 400
    # she changes it; Django's rules apply
    assert carla.post('/api/auth/password/', {'old_password': first, 'new_password': 'carla'}, format='json').status_code == 400
    assert carla.post('/api/auth/password/', {'old_password': 'wrong', 'new_password': 'Tyrosine-betalain-42'}, format='json').status_code == 400
    assert carla.post('/api/auth/password/', {'old_password': first, 'new_password': 'Tyrosine-betalain-42'}, format='json').status_code == 200
    assert carla.get('/api/auth/me/').data['user']['username'] == 'carla'                              # still logged in
    # forgotten: reset gives a new first password
    uid = r.data['id']
    again = c.post(f'/api/accounts/{uid}/reset_password/', {}, format='json').data['password']
    assert APIClient().post('/api/auth/login/', {'username': 'carla', 'password': again}, format='json').status_code == 200
    # she leaves: deactivated, can no longer log in; you cannot deactivate yourself
    assert c.patch(f'/api/accounts/{uid}/', {'is_active': False}, format='json').data['is_active'] is False
    assert APIClient().post('/api/auth/login/', {'username': 'carla', 'password': again}, format='json').status_code == 400
    assert c.patch(f'/api/accounts/{ana.id}/', {'is_active': False}, format='json').status_code == 400
    names = [a['username'] for a in c.get('/api/accounts/').data]
    assert {'ana', 'bruno', 'carla'} <= set(names)
    from notebook.models import AuditEvent
    assert {'account created', 'password changed', 'password reset', 'account deactivated'} <= set(AuditEvent.objects.values_list('action', flat=True))


def test_feedback_reaches_the_administrators(ana, bruno):
    ana.is_staff = True
    ana.save()
    b = client_for(bruno)
    assert b.post('/api/feedback/', {'text': ' '}, format='json').status_code == 400
    f = b.post('/api/feedback/', {'text': 'The label is cut off on my phone', 'page': '/s/1/label', 'screen': '375×812'}, format='json').data
    assert f['page'] == '/s/1/label' and f['user']['username'] == 'bruno'
    a = client_for(ana)
    assert a.get('/api/notifications/').data['items'][0]['kind'] == 'feedback'
    assert [x['text'] for x in a.get('/api/feedback/').data] == ['The label is cut off on my phone']
    assert b.post(f'/api/feedback/{f["id"]}/done/', {}, format='json').status_code == 403
    done = a.post(f'/api/feedback/{f["id"]}/done/', {'note': 'Fixed in the next version'}, format='json').data
    assert done['done_at'] and done['note'] == 'Fixed in the next version'
    assert b.get('/api/notifications/').data['items'][0]['kind'] == 'feedback-done'


def test_demo_project_has_a_filled_entry_and_readable_data(ana):
    r = client_for(ana).post('/api/demo/', {}, format='json')
    assert r.status_code == 201 and r.data['code'] == 'DEMO'
    p = Project.objects.get(code='DEMO')
    exps = list(p.experiments.order_by('number'))
    assert [e.status for e in exps] == ['done', 'draft'] and exps[1].repeat_of_id == exps[0].id
    assert exps[0].drawing['atoms'] and exps[0].conditions['solvent'] == 'MeOH'
    ds = {d.original_name: d for d in Dataset.objects.filter(sample__project=p)}
    hplc = ds['DEMO-001-1_hplc.txt']
    uv = ds['DEMO-001-1_uv_MeCN.csv']
    assert hplc.status == 'parsed' and hplc.technique == 'lc', hplc.error
    assert uv.status == 'parsed', uv.error
    c = client_for(ana)
    chrom = c.get(f'/api/datasets/{hplc.id}/lc/chromatogram/?nm=254').data
    main = max(chrom['peaks'], key=lambda q: q['area'])
    assert abs(main['rt'] - 9.6) < 0.05 and main['purity'] > 990
    assert client_for(ana).post('/api/demo/', {}, format='json').data['code'] == 'DEMO2'
