"""Experiment types (synthesis, assay, spectroscopy …) and their results tables: the notebook for any experiment."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from notebook.models import AuditEvent, Experiment, ExperimentType, Profile, set_category

User = get_user_model()
pytestmark = pytest.mark.django_db
PW = 'a-long-password-1'


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def person(name, category):
    u = User.objects.create_user(name, password=PW)
    set_category(u, category)
    return User.objects.get(pk=u.pk)


def client(u):
    c = APIClient()
    c.force_authenticate(u)
    return c


@pytest.fixture
def lab():
    pi, grad, other = person('paula', Profile.PI), person('gil', Profile.GRADUATE), person('gaby', Profile.GRADUATE)
    g = client(grad)
    project = g.post('/api/projects/', {'code': 'BX', 'name': 'Betaxanthins', 'shared_with': ['gaby'], 'shared_role': 'member'},
                     format='json').data
    return pi, grad, other, project


def test_every_lab_starts_with_types_and_an_entry_is_a_synthesis_unless_it_says(lab):
    pi, grad, _, project = lab
    g = client(grad)
    types = {t['key']: t for t in g.get(f"/api/types/?project={project['id']}").data}
    assert {'synthesis', 'assay', 'spectroscopy', 'electrochemistry', 'general'} <= set(types)
    assert 'drawing' in types['synthesis']['sections'] and 'drawing' not in types['assay']['sections']
    e = g.post('/api/experiments/', {'project': project['id']}, format='json').data
    assert e['type_detail']['key'] == 'synthesis'
    a = g.post('/api/experiments/', {'project': project['id'], 'type': 'assay', 'title': 'MTT, HepG2'}, format='json').data
    assert a['type_name'] == 'Assay' and a['type_detail']['columns'][0]['label'] == 'Compound'
    headings = [n['content'][0]['text'] for n in a['body']['content'] if n['type'] == 'heading']
    assert headings == ['Aim', 'Cells, targets and reagents', 'Procedure', 'Results', 'Conclusion']
    # its type changed (while unsigned), and the change is in the audit trail
    r = g.patch(f"/api/experiments/{e['id']}/", {'type': types['spectroscopy']['id']}, format='json')
    assert r.status_code == 200 and r.data['type_name'] == 'Spectroscopy'
    assert AuditEvent.objects.filter(action='type changed', experiment_id=e['id']).exists()
    # a repeat keeps it
    rep = g.post(f"/api/experiments/{a['id']}/repeat/", {}, format='json')
    assert Experiment.objects.get(pk=rep.data['id']).type.key == 'assay'


def test_who_adds_types_and_tabs(lab):
    pi, grad, member, project = lab
    epr = {'name': 'EPR', 'icon': '🧲', 'sections': ['samples', 'results'], 'headings': ['Aim', 'Settings', 'Results'],
           'columns': [{'label': 'g-value', 'kind': 'number'}, {'label': 'Linewidth', 'unit': 'G', 'kind': 'number'}],
           'project': project['id']}
    assert client(member).post('/api/types/', epr, format='json').status_code == 403          # a member: not an owner
    t = client(grad).post('/api/types/', epr, format='json')                                 # the project's owner
    assert t.status_code == 201 and [c['key'] for c in t.data['columns']] == ['g_value', 'linewidth']
    bad = client(grad).post('/api/types/', {**epr, 'sections': ['plates']}, format='json')
    assert bad.status_code == 400
    lab_wide = {**epr, 'name': 'Zebrafish toxicity', 'project': None}
    assert client(grad).post('/api/types/', lab_wide, format='json').status_code == 403      # the lab's: PIs and managers
    z = client(pi).post('/api/types/', lab_wide, format='json')
    assert z.status_code == 201
    tabs = {d['name']: d['tab'] for d in client(grad).get(f"/api/types/?project={project['id']}").data}
    assert tabs['EPR'] and not tabs['Zebrafish toxicity']
    assert client(grad).post(f"/api/types/{z.data['id']}/tab/", {'project': project['id'], 'show': True}, format='json').data['tab']
    assert client(member).post(f"/api/types/{z.data['id']}/tab/", {'project': project['id']}, format='json').status_code == 403
    # another project's own type is not offered here, nor accepted for an entry
    other = client(member).post('/api/projects/', {'code': 'OT', 'name': 'Other'}, format='json').data
    mine = client(member).post('/api/types/', {**epr, 'name': 'Secret', 'project': other['id']}, format='json').data
    assert 'Secret' not in [d['name'] for d in client(grad).get(f"/api/types/?project={project['id']}").data]
    r = client(grad).post('/api/experiments/', {'project': project['id'], 'type': mine['id']}, format='json')
    assert r.status_code in (400, 404)


def test_a_results_table(lab):
    pi, grad, member, project = lab
    g = client(grad)
    assay = ExperimentType.objects.get(key='assay', project=None)
    e = g.post('/api/experiments/', {'project': project['id'], 'type': 'assay'}, format='json').data
    s = g.post('/api/samples/', {'project': project['id'], 'experiment': e['id'], 'name': 'Ala-Bx'}, format='json').data
    row = g.post('/api/results/', {'project': project['id'], 'type': assay.id, 'experiment': e['id'], 'sample': s['id'],
                                   'values': {'compound': 'Ala-Bx', 'ic50': '12,5', 'unknown': 3}}, format='json')
    assert row.status_code == 201 and row.data['values'] == {'compound': 'Ala-Bx', 'ic50': 12.5}     # numbers read, extras dropped
    assert g.post('/api/results/', {'project': project['id'], 'type': assay.id, 'values': {'ic50': 'high'}}, format='json').status_code == 400
    assert client(member).patch(f"/api/results/{row.data['id']}/", {'values': {'compound': 'Ala-Bx', 'ic50': 11}}, format='json').status_code == 200
    rows = g.get(f"/api/results/?project={project['id']}&type={assay.id}").data
    assert len(rows) == 1 and rows[0]['values']['ic50'] == 11 and rows[0]['experiment_code'] == e['code']
    csv = g.get(f"/api/results/export/?project={project['id']}&type={assay.id}")
    assert csv.status_code == 200 and 'IC50 (µM)' in csv.content.decode() and 'Ala-Bx' in csv.content.decode()
    outsider = person('otto', Profile.GRADUATE)
    assert client(outsider).get(f"/api/results/?project={project['id']}&type={assay.id}").data == []
    # signed: its rows are locked
    Experiment.objects.filter(pk=e['id']).update(signed_at='2026-11-23T10:00:00Z', signed_by_id=grad.id)
    assert g.patch(f"/api/results/{row.data['id']}/", {'values': {'ic50': 1}}, format='json').status_code == 403
    assert g.delete(f"/api/results/{row.data['id']}/").status_code == 403
    assert g.post('/api/results/', {'project': project['id'], 'type': assay.id, 'experiment': e['id'], 'values': {}}, format='json').status_code == 403


def fluorescence_csv(name='emission.csv'):
    import io
    rows = '\n'.join(f'{x},{100 * 2.718281828 ** (-((x - 520) / 15) ** 2):.4f}' for x in range(450, 650))
    f = io.BytesIO(('Wavelength (nm),Intensity\n' + rows).encode())
    f.name = name
    return f


def test_data_belongs_to_an_entry_with_or_without_a_sample(lab):
    from notebook.models import Dataset
    _, grad, other, project = lab
    g = client(grad)
    e = g.post('/api/experiments/', {'project': project['id'], 'type': 'spectroscopy', 'title': 'Emission of BX-1'}, format='json').data
    # straight to the entry: no sample needed
    r = g.post('/api/datasets/', {'experiment': e['id'], 'file': fluorescence_csv(), 'hint': 'spectrum'}, format='multipart')
    assert r.status_code == 201, r.data
    assert r.data['experiment'] == e['id'] and r.data['sample'] is None and r.data['label'] == e['code']
    assert r.data['project'] == project['id'] and r.data['status'] == 'parsed', r.data['error']
    d = Dataset.objects.get(pk=r.data['id'])
    assert f"/{e['code']}/" in d.file.name and AuditEvent.objects.filter(dataset=d, experiment_id=e['id']).exists()
    # with the sample measured said too
    s = g.post('/api/samples/', {'project': project['id'], 'experiment': e['id'], 'name': 'BX-1 in water'}, format='json').data
    r2 = g.post('/api/datasets/', {'experiment': e['id'], 'sample': s['id'], 'file': fluorescence_csv('b.csv')}, format='multipart')
    assert r2.status_code == 201 and r2.data['sample'] == s['id'] and r2.data['experiment'] == e['id']
    # a sample alone still works: its entry follows
    r3 = g.post('/api/datasets/', {'sample': s['id'], 'file': fluorescence_csv('c.csv')}, format='multipart')
    assert r3.status_code == 201 and r3.data['experiment'] == e['id']
    # the entry lists all three; the project too; the archive of the entry has them
    assert len(g.get(f"/api/datasets/?experiment={e['id']}").data) == 3
    assert len(g.get(f"/api/datasets/?project={project['id']}").data) == 3
    assert g.get(f"/api/datasets/{r.data['id']}/download/").status_code == 200
    # nothing to upload to, or not one's own entry
    assert g.post('/api/datasets/', {'file': fluorescence_csv()}, format='multipart').status_code == 400
    stranger = person('sam', Profile.GRADUATE)
    assert client(stranger).post('/api/datasets/', {'experiment': e['id'], 'file': fluorescence_csv()}, format='multipart').status_code == 400
