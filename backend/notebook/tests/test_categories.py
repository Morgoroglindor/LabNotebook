"""Categories of people, each able to do less than the one above: Admin > PI > Graduate > Undergraduate."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from notebook.auth import new_key
from notebook.models import Experiment, KnowledgeDoc, Notification, Profile, category_of, rank, set_category

User = get_user_model()
pytestmark = pytest.mark.django_db
PW = 'a-long-password-1'


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def person(name, category=None, staff=False):
    u = User.objects.create_user(name, password=PW, is_staff=staff)
    if category:
        set_category(u, category)
    return u


def client(u):
    c = APIClient()
    c.force_authenticate(u)
    return c


@pytest.fixture
def lab():
    admin = person('ada', staff=True)
    pi = person('paula', Profile.PI)
    grad = person('gil', Profile.GRADUATE)
    under = person('ugo', Profile.UNDERGRADUATE)
    g = client(grad)
    project = g.post('/api/projects/', {'code': 'gx', 'name': "Gil's project"}, format='json').data
    g.post(f"/api/projects/{project['id']}/members/", {'username': 'ugo', 'role': 'member'}, format='json')
    return admin, pi, grad, under, project


def test_the_order_and_who_is_what(lab):
    admin, pi, grad, under, _ = lab
    assert [category_of(u) for u in lab[:4]] == ['admin', 'pi', 'graduate', 'undergraduate']
    assert rank(admin) > rank(pi) > rank(grad) > rank(under)
    assert category_of(person('old')) == 'graduate'                        # an account from before categories
    assert client(under).get('/api/auth/me/').data['user']['category'] == 'undergraduate'


def test_a_pi_reads_every_project_and_writes_only_where_a_member(lab):
    _, pi, _, _, project = lab
    p = client(pi)
    assert [x['code'] for x in p.get('/api/projects/').data] == ['GX']
    assert p.get(f"/api/projects/{project['id']}/").data['my_role'] == 'viewer'
    assert p.post('/api/experiments/', {'project': project['id'], 'title': 'Not mine'}, format='json').status_code in (400, 403)
    stranger = person('sam')
    assert client(stranger).get('/api/projects/').data == []


def test_an_undergraduate_makes_no_projects_share_links_or_keys(lab):
    _, _, grad, under, project = lab
    u = client(under)
    assert u.post('/api/projects/', {'code': 'ux', 'name': 'Mine'}, format='json').status_code == 403
    assert u.post('/api/demo/', {}, format='json').status_code in (200, 201)          # practising is fine
    e = u.post('/api/experiments/', {'project': project['id'], 'title': 'First column'}, format='json').data
    assert u.post(f"/api/experiments/{e['id']}/share/", {'days': 7}, format='json').status_code == 403
    assert client(grad).post(f"/api/experiments/{e['id']}/share/", {'days': 7}, format='json').status_code == 201
    assert u.post('/api/keys/', {'name': 'HPLC PC'}, format='json').status_code == 403
    set_category(under, Profile.GRADUATE)
    _k, raw = new_key(under, 'old key')
    set_category(under, Profile.UNDERGRADUATE)                               # a key made before: stops working
    assert APIClient().get('/api/projects/', HTTP_AUTHORIZATION=f'Key {raw}').status_code in (401, 403)


def test_an_undergraduates_entry_is_done_once_approved(lab):
    _, pi, grad, under, project = lab
    u, g = client(under), client(grad)
    e = u.post('/api/experiments/', {'project': project['id'], 'title': 'Recrystallisation'}, format='json').data
    url = f"/api/experiments/{e['id']}"
    r = u.post(f'{url}/sign/', {'password': PW}, format='json')
    assert r.status_code == 200 and r.data['locked'] and r.data['status'] == 'ongoing'       # signed, not done yet
    assert Notification.objects.filter(user=grad, kind='witness').exists()                    # asked to approve
    other = person('uma', Profile.UNDERGRADUATE)
    client(grad).post(f"/api/projects/{project['id']}/members/", {'username': 'uma', 'role': 'member'}, format='json')
    assert client(other).post(f'{url}/witness/', {'password': PW}, format='json').status_code == 403   # not by a fellow student
    assert u.post(f'{url}/request_witness/', {'username': 'uma'}, format='json').status_code == 400
    r = client(pi).post(f'{url}/witness/', {'password': PW}, format='json')                   # a PI approves (not even a member)
    assert r.status_code == 200 and r.data['status'] == 'done'
    assert Experiment.objects.get(pk=e['id']).witnessed_by == pi
    # a graduate student's entry is done when signed, as before
    e2 = g.post('/api/experiments/', {'project': project['id'], 'title': 'Esterification'}, format='json').data
    assert g.post(f"/api/experiments/{e2['id']}/sign/", {'password': PW}, format='json').data['status'] == 'done'


def test_a_pi_manages_the_students_accounts_only(lab):
    admin, pi, grad, under, project = lab
    p = client(pi)
    listed = {a['username'] for a in p.get('/api/accounts/').data}
    assert listed == {'paula', 'gil', 'ugo'}                                  # not the administrators
    r = p.post('/api/accounts/', {'username': 'nina', 'first_name': 'Nina', 'category': 'undergraduate',
                                  'project': project['id'], 'role': 'member'}, format='json')
    assert r.status_code == 201 and r.data['category'] == 'undergraduate' and r.data['password']
    assert p.post('/api/accounts/', {'username': 'pete', 'category': 'pi'}, format='json').status_code == 400
    assert p.post('/api/accounts/', {'username': 'adam', 'is_staff': True, 'category': 'admin'}, format='json').status_code == 400
    assert p.post(f'/api/accounts/{grad.id}/reset_password/', {}, format='json').status_code == 200
    assert p.post(f'/api/accounts/{admin.id}/reset_password/', {}, format='json').status_code == 403
    assert p.patch(f'/api/accounts/{under.id}/', {'category': 'graduate'}, format='json').data['category'] == 'graduate'
    assert p.patch(f'/api/accounts/{under.id}/', {'is_active': False}, format='json').status_code == 403
    assert client(grad).get('/api/accounts/').status_code == 403
    # an administrator gives any category; Admin is the administrator flag
    a = client(admin)
    assert a.patch(f'/api/accounts/{grad.id}/', {'category': 'pi'}, format='json').data['category'] == 'pi'
    assert a.patch(f'/api/accounts/{pi.id}/', {'category': 'admin'}, format='json').data['is_staff'] is True
    r = a.patch(f'/api/accounts/{pi.id}/', {'category': 'graduate'}, format='json').data
    assert r['is_staff'] is False and r['category'] == 'graduate'


def test_a_pi_adds_library_documents(lab, monkeypatch):
    _, pi, grad, _, _ = lab
    monkeypatch.delenv('AI_ASSISTANT', raising=False)
    from django.core.files.uploadedfile import SimpleUploadedFile
    doc = {'file': SimpleUploadedFile('thesis.txt', b'Methyl benzoate was made.', content_type='text/plain'), 'title': 'Thesis'}
    assert client(grad).post('/api/knowledge/', doc, format='multipart').status_code == 403
    doc['file'].seek(0)
    assert client(pi).post('/api/knowledge/', doc, format='multipart').status_code == 201
    assert KnowledgeDoc.objects.count() == 1 and client(pi).get('/api/knowledge/settings/').data['admin'] is True


def test_the_other_positions(lab, monkeypatch):
    admin, pi, grad, under, project = lab
    postdoc = person('pia', Profile.POSTDOC)
    manager = person('mara', Profile.LAB_MANAGER)
    tech = person('teo', Profile.TECHNICIAN)
    visitor = person('vic', Profile.VISITOR)
    order = [admin, pi, manager, postdoc, grad, tech, under, visitor]
    assert [rank(u) for u in order] == sorted((rank(u) for u in order), reverse=True)
    # a postdoc reads every project and approves; manages no accounts
    assert [x['code'] for x in client(postdoc).get('/api/projects/').data] == ['GX']
    assert client(postdoc).get('/api/accounts/').status_code == 403
    u = client(under)
    e = u.post('/api/experiments/', {'project': project['id'], 'title': 'Column'}, format='json').data
    u.post(f"/api/experiments/{e['id']}/sign/", {'password': PW}, format='json')
    assert client(postdoc).post(f"/api/experiments/{e['id']}/witness/", {'password': PW}, format='json').data['status'] == 'done'
    # a lab manager looks after the accounts below and the library; reads only the projects they are in
    m = client(manager)
    assert client(manager).get('/api/projects/').data == []
    names = {a['username'] for a in m.get('/api/accounts/').data}
    assert {'pia', 'gil', 'teo', 'ugo', 'vic', 'mara'} == names                       # not the admin or the PI
    assert m.post('/api/accounts/', {'username': 'val', 'category': 'visitor', 'until': '2027-03-31'}, format='json').data['until'].isoformat() == '2027-03-31'
    assert m.post('/api/accounts/', {'username': 'lm2', 'category': 'lab_manager'}, format='json').status_code == 400
    assert m.post(f'/api/accounts/{pi.id}/reset_password/', {}, format='json').status_code == 403
    assert client(manager).get('/api/knowledge/settings/').data['admin'] is True
    # a technician has a graduate's rights: keys for the instrument PCs, projects
    assert client(tech).post('/api/keys/', {'name': 'HPLC PC'}, format='json').status_code == 201
    assert client(tech).post('/api/projects/', {'code': 'tx', 'name': 'Instruments'}, format='json').status_code == 201
    # a visitor is supervised like an undergraduate
    v = client(visitor)
    assert v.post('/api/projects/', {'code': 'vx', 'name': 'Mine'}, format='json').status_code == 403
    assert v.post('/api/keys/', {'name': 'laptop'}, format='json').status_code == 403


def test_an_account_stops_after_its_end_date(lab):
    import datetime
    visitor = person('vic', Profile.VISITOR)
    c = APIClient()
    csrf = c.get('/api/auth/me/').cookies['csrftoken'].value
    assert c.post('/api/auth/login/', {'username': 'vic', 'password': PW}, format='json', HTTP_X_CSRFTOKEN=csrf).status_code == 200
    assert c.get('/api/projects/').status_code == 200
    set_category(visitor, Profile.VISITOR, datetime.date.today() - datetime.timedelta(days=1))
    assert c.get('/api/projects/').status_code in (401, 403)                         # the open session ends
    csrf = c.get('/api/auth/me/').cookies['csrftoken'].value
    r = c.post('/api/auth/login/', {'username': 'vic', 'password': PW}, format='json', HTTP_X_CSRFTOKEN=csrf)
    assert r.status_code == 403 and 'end date' in r.data['detail']
    set_category(visitor, Profile.VISITOR, datetime.date.today())                    # the last day still counts
    assert c.post('/api/auth/login/', {'username': 'vic', 'password': PW}, format='json', HTTP_X_CSRFTOKEN=csrf).status_code == 200


def test_research_groups_keep_each_pis_reach_to_their_group(lab):
    admin, pi, grad, under, project = lab
    a = client(admin)
    lima = a.post('/api/groups/', {'name': 'Lima group'}, format='json').data
    costa = a.post('/api/groups/', {'name': 'Costa group'}, format='json').data
    assert client(grad).post('/api/groups/', {'name': 'Mine'}, format='json').status_code == 403
    a.patch(f'/api/accounts/{pi.id}/', {'group': lima['id']}, format='json')
    a.patch(f'/api/accounts/{grad.id}/', {'group': costa['id']}, format='json')
    assert client(pi).get('/api/projects/').data[0]['code'] == 'GX'              # in no group yet: the whole lab's
    a.post('/api/groups/project/', {'project': project['id'], 'group': costa['id']}, format='json')
    assert client(pi).get('/api/projects/').data == []                            # another group's project
    assert client(pi).get(f"/api/projects/{project['id']}/").status_code == 404
    other_pi = person('carla', Profile.PI)
    a.patch(f'/api/accounts/{other_pi.id}/', {'group': costa['id']}, format='json')
    assert [p['code'] for p in client(other_pi).get('/api/projects/').data] == ['GX']
    # a grouped PI manages their group's accounts only, and new accounts join their group
    p = client(pi)
    assert {x['username'] for x in p.get('/api/accounts/').data} == {'paula'}
    assert p.post(f'/api/accounts/{grad.id}/reset_password/', {}, format='json').status_code == 403
    new = p.post('/api/accounts/', {'username': 'leo', 'category': 'graduate'}, format='json').data
    assert new['group'] == lima['id'] and p.patch(f"/api/accounts/{new['id']}/", {'group': None}, format='json').status_code == 403
    # a project made by someone in a group is in that group
    grad = User.objects.get(pk=grad.id)                                           # (a request loads the account afresh)
    made = client(grad).post('/api/projects/', {'code': 'cx', 'name': 'Costa project'}, format='json').data
    assert made['group'] == costa['id'] and made['group_name'] == 'Costa group'
    assert [g['name'] for g in client(grad).get('/api/groups/').data] == ['Costa group', 'Lima group']


def test_the_supervision_page(lab):
    import datetime
    from django.utils import timezone
    _, pi, grad, under, project = lab
    postdoc = person('pia', Profile.POSTDOC)
    u = client(under)
    e = u.post('/api/experiments/', {'project': project['id'], 'title': 'Column'}, format='json').data
    u.post(f"/api/experiments/{e['id']}/sign/", {'password': PW}, format='json')
    old = client(grad).post('/api/experiments/', {'project': project['id'], 'title': 'Old draft'}, format='json').data
    Experiment.objects.filter(pk=old['id']).update(created_at=timezone.now() - datetime.timedelta(days=30))
    set_category(under, Profile.UNDERGRADUATE, datetime.date.today() + datetime.timedelta(days=10))
    r = client(pi).get('/api/supervision/').data
    by = {p['username']: p for p in r['people']}
    assert set(by) == {'pia', 'gil', 'ugo'}                                   # below the PI, not the admin
    assert by['ugo']['waiting_count'] == 1 and by['ugo']['waiting'][0]['title'] == 'Column' and by['ugo']['until']
    assert by['gil']['drafts_count'] == 1 and by['gil']['drafts'][0]['title'] == 'Old draft'
    assert {p['username'] for p in client(postdoc).get('/api/supervision/').data['people']} == {'gil', 'ugo'}   # below a postdoc
    assert client(grad).get('/api/supervision/').status_code == 403


def test_arriving_and_leaving(lab):
    import datetime
    from notebook.views_people import remind_endings
    admin, pi, grad, under, project = lab
    a = client(admin)
    new = a.post('/api/accounts/', {'username': 'vera', 'category': 'visitor',
                                    'until': (datetime.date.today() + datetime.timedelta(days=5)).isoformat()}, format='json').data
    vera = User.objects.get(pk=new['id'])
    assert Notification.objects.filter(user=vera, kind='welcome', text__contains='Visitor').exists()   # a welcome
    assert remind_endings(force=True) == 1 and remind_endings(force=True) == 0                         # once
    assert Notification.objects.filter(user=vera, kind='ending').exists()
    assert Notification.objects.filter(user=admin, kind='ending', text__contains='vera').exists()
    assert Notification.objects.filter(user=pi, kind='ending').exists()                                 # the PI looks after her account
    # grad leaves: their project goes to the PI
    r = a.post(f'/api/accounts/{grad.id}/hand_over/', {'to': 'paula'}, format='json')
    assert r.status_code == 200 and r.data['handed_over'] == ['GX']
    assert client(pi).get(f"/api/projects/{project['id']}/").data['my_role'] == 'owner'
    assert a.post(f'/api/accounts/{grad.id}/hand_over/', {'to': 'ugo'}, format='json').status_code == 400   # not to an undergraduate


def test_the_thesis_builder(lab):
    import io
    import docx
    from notebook.models import Reference
    _, _, grad, _, project = lab
    g = client(grad)
    a = g.post('/api/experiments/', {'project': project['id'], 'title': 'Esterification'}, format='json').data
    b = g.post('/api/experiments/', {'project': project['id'], 'title': 'Reduction'}, format='json').data
    Experiment.objects.filter(pk=a['id']).update(text='as reported (doi 10.1021/jacs.0c00001) the ester formed')
    Reference.objects.create(project_id=project['id'], doi='10.1021/jacs.0c00001', added_by=grad, csl={
        'title': 'A useful ester', 'author': [{'family': 'Smith', 'given': 'Jane'}], 'container-title': 'J. Am. Chem. Soc.',
        'issued': {'date-parts': [[2020]]}, 'volume': '142', 'page': '1-10'})
    body = {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'The acid was esterified.'}]}]}
    r = g.post('/api/thesis/', {'title': 'Esters and their reduction', 'author': 'Gil', 'degree': 'PhD thesis', 'year': '2027', 'chapters': [
        {'title': 'Esters', 'intro': 'Esters are useful.', 'entries': [{'experiment': a['id'], 'heading': 'Compound 1.1: methyl benzoate', 'body': body}]},
        {'title': 'Reductions', 'entries': [{'experiment': b['id'], 'heading': 'Compound 2.1: benzyl alcohol', 'body': body}]},
        {'title': 'Empty chapter', 'entries': []}]}, format='json')
    assert r.status_code == 200 and r['Content-Disposition'].endswith('Esters and their reduction.docx"')
    text = '\n'.join(p.text for p in docx.Document(io.BytesIO(r.content)).paragraphs)
    assert 'Esters and their reduction' in text and 'PhD thesis' in text
    assert '1. Esters' in text and '2. Reductions' in text and 'Empty chapter' not in text
    assert 'Compound 1.1: methyl benzoate' in text and 'The acid was esterified.' in text
    assert 'References' in text and 'Smith, J. A useful ester.' in text and 'https://doi.org/10.1021/jacs.0c00001' in text
    stranger = person('sam')
    assert client(stranger).post('/api/thesis/', {'chapters': [{'title': 'x', 'entries': [{'experiment': a['id']}]}]}, format='json').status_code == 400


def test_library_procedures_into_entries_and_group_libraries(lab):
    _, pi, grad, under, project = lab
    proc = {'title': 'Methyl benzoate (2a)', 'text': 'Benzoic acid (1.22 g) in MeOH was heated under reflux; 1.09 g, 81% yield.',
            'conditions': 'MeOH, H2SO4, reflux, 4 h', 'yield': '81 %', 'checked': True,
            'compounds': [{'name': 'benzoic acid', 'role': 'reactant'}, {'name': 'Methyl benzoate', 'role': 'product'}]}
    doc = KnowledgeDoc.objects.create(title='Old esters', kind='procedure', year=2019, text='…', uploaded_by=pi,
                                      extracted={'procedures': [proc]})
    g = client(grad)
    hits = g.get('/api/knowledge/procedures/?q=benzoate reflux').data
    assert hits[0]['title'] == 'Methyl benzoate (2a)' and hits[0]['doc']['id'] == doc.id
    quote = hits[0]['blocks'][0]
    assert quote['type'] == 'blockquote' and 'Benzoic acid (1.22 g)' in quote['content'][0]['content'][0]['text']
    assert 'From the library: Old esters (2019)' in hits[0]['blocks'][1]['content'][0]['text']
    # an entry with methyl benzoate as a sample is offered the procedure without words
    e = g.post('/api/experiments/', {'project': project['id'], 'title': 'Esterification'}, format='json').data
    g.post('/api/samples/', {'project': project['id'], 'experiment': e['id'], 'name': 'Methyl benzoate'}, format='json')
    assert [h['title'] for h in g.get(f"/api/knowledge/procedures/?experiment={e['id']}").data] == ['Methyl benzoate (2a)']
    # a new entry from it: the procedure quoted in its Procedure section
    r = g.post(f'/api/knowledge/{doc.id}/start/', {'procedure': 0, 'project': project['id']}, format='json')
    assert r.status_code == 201
    new = Experiment.objects.get(pk=r.data['entry'])
    assert new.title == 'Methyl benzoate (2a)' and 'Benzoic acid (1.22 g)' in new.text and 'From the library' in new.text
    kinds = [n['type'] for n in new.body['content']]
    assert kinds[kinds.index('blockquote') - 1] == 'heading'                               # right under Procedure and observations
    stranger = person('sam')
    assert client(stranger).post(f'/api/knowledge/{doc.id}/start/', {'procedure': 0, 'project': project['id']}, format='json').status_code == 400
    # a group's library: seen by its members, not by another group's
    from notebook.models import ResearchGroup
    meyer, other = ResearchGroup.objects.create(name='Meyer group'), ResearchGroup.objects.create(name='Other group')
    set_category(pi, Profile.PI, False, meyer)
    set_category(grad, Profile.GRADUATE, False, meyer)
    pi, grad = User.objects.get(pk=pi.id), User.objects.get(pk=grad.id)
    from django.core.files.uploadedfile import SimpleUploadedFile
    up = client(pi).post('/api/knowledge/', {'file': SimpleUploadedFile('sop.txt', b'Our SOP for columns.', content_type='text/plain'),
                                             'title': 'Group SOP', 'project': 'group'}, format='multipart')
    assert up.status_code == 201 and up.data['group_name'] == 'Meyer group'
    assert 'Group SOP' in [x['title'] for x in client(grad).get('/api/knowledge/').data]
    outsider = person('otto')
    set_category(outsider, Profile.GRADUATE, False, other)
    outsider = User.objects.get(pk=outsider.id)
    assert 'Group SOP' not in [x['title'] for x in client(outsider).get('/api/knowledge/').data]
    assert 'Old esters' in [x['title'] for x in client(outsider).get('/api/knowledge/').data]          # the whole lab's


def test_two_graduates_share_a_project_and_its_library(lab):
    _, pi, gil, under, project = lab
    gil = User.objects.get(pk=gil.pk)
    gaby = person('gaby', Profile.GRADUATE)
    g, b = client(gil), client(gaby)
    assert b.get(f"/api/projects/{project['id']}/").status_code == 404                     # not hers yet
    assert g.post(f"/api/projects/{project['id']}/members/", {'username': 'gaby', 'role': 'owner'}, format='json').status_code == 201
    assert b.get(f"/api/projects/{project['id']}/").data['my_role'] == 'owner'
    e1 = g.post('/api/experiments/', {'project': project['id'], 'title': 'Gil writes'}, format='json')
    e2 = b.post('/api/experiments/', {'project': project['id'], 'title': 'Gaby writes'}, format='json')
    assert e1.status_code == e2.status_code == 201
    # both add to the project's library; not to the whole lab's; the undergraduate member reads only
    from django.core.files.uploadedfile import SimpleUploadedFile
    up = lambda c, **extra: c.post('/api/knowledge/', {'file': SimpleUploadedFile('n.txt', b'Our column notes.', content_type='text/plain'),
                                                        'title': 'Notes', **extra}, format='multipart')
    doc = up(b, project=project['id'])
    assert doc.status_code == 201 and doc.data['project'] == project['id'] and doc.data['can_change']
    assert up(b).status_code == 403                                                      # the whole lab's library
    assert up(client(under), project=project['id']).status_code == 403                    # supervised: reads only
    assert b.get('/api/knowledge/settings/').data['adds'] and not client(under).get('/api/knowledge/settings/').data['adds']
    other = person('otto', Profile.GRADUATE)
    assert up(client(other), project=project['id']).status_code == 403                    # not in the project
    # the co-owner manages the project's documents; a member removes only her own
    assert g.delete(f"/api/knowledge/{doc.data['id']}/").status_code == 204


def test_a_project_shared_from_the_start(lab):
    _, pi, gil, under, _project = lab
    gaby = person('gaby', Profile.GRADUATE)
    p = client(gil).post('/api/projects/', {'code': 'SH', 'name': 'Shared', 'shared_with': ['gaby', 'ugo', 'nobody'],
                                            'shared_role': 'owner'}, format='json')
    assert p.status_code == 201
    roles = {m['user']['username']: m['role'] for m in client(gil).get(f"/api/projects/{p.data['id']}/members/").data}
    assert roles == {'gil': 'owner', 'gaby': 'owner', 'ugo': 'member'}          # an undergraduate is no co-owner
    assert client(gaby).post('/api/experiments/', {'project': p.data['id'], 'title': 'Mine too'}, format='json').status_code == 201
