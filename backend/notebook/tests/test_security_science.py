"""Login protection (limits, two-step codes), references by DOI, screening tables, similar spectra."""
import time

import pytest
from django.contrib.auth.models import User
from rest_framework.test import APIClient

from notebook import security, views_science
from notebook.models import Dataset, Experiment, LoginAttempt, Project
from notebook.textutil import plain_text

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
    return User.objects.create_user('ana', password='a-long-password-1', is_staff=True)


@pytest.fixture
def project(ana):
    r = client_for(ana).post('/api/projects/', {'code': 'ab', 'name': 'Betalains'}, format='json')
    assert r.status_code == 201, r.data
    return Project.objects.get(code='AB')


def login(username, password, code=None, ip='203.0.113.5'):
    data = {'username': username, 'password': password}
    if code:
        data['code'] = code
    return APIClient().post('/api/auth/login/', data, format='json', HTTP_X_FORWARDED_FOR=ip)      # as Caddy passes it


# ------------------------------------------------------------------------------------------------------ logins
def test_five_wrong_passwords_block_the_account_then_an_administrator_unblocks(ana):
    bruno = User.objects.create_user('bruno', password='a-long-password-2')
    for _ in range(5):
        assert login('bruno', 'wrong').status_code == 400
    r = login('bruno', 'a-long-password-2')                       # even the right password waits now
    assert r.status_code == 429 and 'minute' in r.data['detail']
    assert ana.notifications.filter(kind='login-blocked').count() == 1
    st = client_for(ana).get('/api/status/').data['logins']
    assert st['blocked'] == ['bruno'] and st['failed_24h'] == 5 and st['recent'][0]['reason'] == 'blocked'
    assert client_for(ana).get('/api/accounts/').data[1]['blocked'] > 0
    client_for(ana).post(f'/api/accounts/{bruno.id}/unblock/', {}, format='json')
    assert login('bruno', 'a-long-password-2').status_code == 200
    assert LoginAttempt.objects.filter(username='bruno', ok=True, reason='').count() == 1


def test_someone_elsewhere_cannot_lock_a_person_out(ana):
    for _ in range(6):
        login('ana', 'wrong', ip='198.51.100.66')
    assert login('ana', 'a-long-password-1', ip='198.51.100.66').status_code == 429     # the guesser is blocked
    assert login('ana', 'a-long-password-1', ip='203.0.113.5').status_code == 200       # Ana, elsewhere, is not
    for i in range(50):
        login('ana', 'wrong', ip=f'192.0.2.{i}')                                         # guessing from many addresses
    assert login('ana', 'a-long-password-1', ip='203.0.113.77').status_code == 429


def test_the_cloudflare_address_is_believed_only_from_the_tunnel(ana, monkeypatch):
    from notebook import security
    from notebook.models import LoginAttempt
    monkeypatch.setattr(security, '_tunnel_address', lambda: '172.18.0.9')
    APIClient().post('/api/auth/login/', {'username': 'x', 'password': 'y'}, format='json', HTTP_X_FORWARDED_FOR='192.168.1.50', HTTP_CF_CONNECTING_IP='1.2.3.4')
    APIClient().post('/api/auth/login/', {'username': 'x', 'password': 'y'}, format='json', HTTP_X_FORWARDED_FOR='172.18.0.9', HTTP_CF_CONNECTING_IP='1.2.3.4')
    assert list(LoginAttempt.objects.order_by('at').values_list('ip', flat=True)) == ['192.168.1.50', '1.2.3.4']


def test_many_wrong_tries_from_one_address_are_blocked_too(ana):
    for i in range(20):
        login(f'nobody{i}', 'x', ip='198.51.100.9')
    assert login('ana', 'a-long-password-1', ip='198.51.100.9').status_code == 429
    assert login('ana', 'a-long-password-1', ip='198.51.100.10').status_code == 200


def test_two_step_login_with_an_app_code_and_a_recovery_code(ana):
    c = APIClient()
    c.force_login(ana)
    secret = c.post('/api/auth/two-factor/', {}, format='json').data['secret']
    assert c.post('/api/auth/two-factor/', {'code': '000000'}, format='json').status_code == 400
    step = int(time.time() // 30)
    r = c.post('/api/auth/two-factor/', {'code': security.code_at(secret, step)}, format='json')
    assert r.status_code == 200 and len(r.data['recovery_codes']) == 10
    recovery = r.data['recovery_codes'][0]

    assert login('ana', 'a-long-password-1').data == {'two_factor': True}           # password right: code needed
    assert login('ana', 'a-long-password-1', '123456').status_code == 400
    # a code works once (the set-up used this step's code already)
    assert login('ana', 'a-long-password-1', security.code_at(secret, step)).status_code == 400
    assert login('ana', 'a-long-password-1', security.code_at(secret, step + 1)).status_code == 200
    assert login('ana', 'a-long-password-1', recovery.upper()).status_code == 200
    assert login('ana', 'a-long-password-1', recovery).status_code == 400               # used up
    assert c.get('/api/auth/two-factor/').data['recovery_left'] == 9
    assert c.delete('/api/auth/two-factor/', {'password': 'wrong'}, format='json').status_code == 400
    assert c.delete('/api/auth/two-factor/', {'password': 'a-long-password-1'}, format='json').data == {'enabled': False}
    assert 'user' in login('ana', 'a-long-password-1').data


def test_the_admin_site_logs_in_through_the_notebook():
    r = APIClient().get('/admin/login/?next=/admin/notebook/')
    assert r.status_code == 302 and r['Location'] == '/login?next=/admin/notebook/'
    r = APIClient().get('/admin/login/?next=https://evil.example/')
    assert r['Location'] == '/login?next=/admin/'


# -------------------------------------------------------------------------------------------------- references
CSL = {'type': 'journal-article', 'title': 'A betalain dye', 'container-title': 'Journal of the American Chemical Society',
       'container-title-short': 'J. Am. Chem. Soc.', 'volume': '143', 'issue': '2', 'page': '100-110',
       'issued': {'date-parts': [[2021, 3]]},
       'author': [{'family': 'Smith', 'given': 'John Adam'}, {'family': 'Lee', 'given': 'Kim'}, {'family': 'Silva', 'given': 'Ana'}]}


def test_references_by_doi_cited_in_entries_and_exported(ana, project, monkeypatch):
    monkeypatch.setattr(views_science, 'lookup', lambda doi: CSL)
    c = client_for(ana)
    r = c.post('/api/references/', {'project': project.id, 'doi': 'https://doi.org/10.1021/JACS.1c01234'}, format='json')
    assert r.status_code == 201, r.data
    assert r.data['doi'] == '10.1021/jacs.1c01234' and r.data['short'] == 'Smith et al. 2021'
    assert r.data['text'] == ('Smith, J. A.; Lee, K.; Silva, A. A betalain dye. J. Am. Chem. Soc. 2021, 143 (2), 100–110. '
                              'https://doi.org/10.1021/jacs.1c01234')
    assert c.post('/api/references/', {'project': project.id, 'doi': 'not a doi'}, format='json').status_code == 400

    e = c.post('/api/experiments/', {'project': project.id}, format='json').data
    body = {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [
        {'type': 'text', 'text': 'As reported '}, {'type': 'citation', 'attrs': {'doi': '10.1021/jacs.1c01234', 'label': 'Smith et al. 2021'}}]},
        {'type': 'solution', 'attrs': {'summary': '10 mM benzoic acid in MeCN, 25 mL: weigh 30.53 mg'}}]}
    c.patch(f'/api/experiments/{e["id"]}/', {'body': body, 'base_version': e['version']}, format='json')
    assert 'doi:10.1021/jacs.1c01234' in plain_text(body) and '[solution: 10 mM' in plain_text(body)
    ref = c.get(f'/api/references/?project={project.id}').data[0]
    assert [x['code'] for x in ref['cited_in']] == [e['code']]
    assert c.delete(f'/api/references/{ref["id"]}/').status_code == 400          # still cited
    bib = c.get(f'/api/references/export/?project={project.id}&as=bib').content.decode()
    assert '@article{Smith2021,' in bib and 'pages = {100--110}' in bib and 'author = {Smith, John Adam and Lee, Kim' in bib
    ris = c.get(f'/api/references/export/?project={project.id}&as=ris').content.decode()
    assert 'TY  - JOUR' in ris and 'DO  - 10.1021/jacs.1c01234' in ris


# ----------------------------------------------------------------------------------------------- screening tables
def test_a_screen_runs_a_cell_as_a_repeat_with_its_conditions(ana, project):
    c = client_for(ana)
    base = c.post('/api/experiments/', {'project': project.id}, format='json').data
    c.patch(f'/api/experiments/{base["id"]}/', {'title': 'Suzuki coupling', 'conditions': {'temperature': '80 °C', 'solvent': 'THF', 'outcome': 'worked'},
                                                 'base_version': base['version']}, format='json')
    s = c.post('/api/screens/', {'project': project.id, 'name': 'Catalyst screen', 'metric': 'yield', 'base': base['id'],
                                 'rows': {'factor': 'catalyst', 'levels': ['Pd(PPh3)4', 'Pd(OAc)2', ' ']},
                                 'cols': {'factor': 'solvent', 'levels': ['THF', 'DMF']},
                                 'entries': [{'experiment': base['id'], 'row': 'Pd(PPh3)4', 'col': 'THF'}]}, format='json')
    assert s.status_code == 201, s.data
    assert s.data['rows']['levels'] == ['Pd(PPh3)4', 'Pd(OAc)2']
    r = c.post(f'/api/screens/{s.data["id"]}/run/', {'row': 'Pd(OAc)2', 'col': 'DMF'}, format='json')
    assert r.status_code == 201, r.data
    new = Experiment.objects.get(pk=r.data['experiment']['id'])
    assert new.repeat_of_id == base['id'] and new.conditions['solvent'] == 'DMF' and new.conditions['temperature'] == '80 °C'
    assert new.conditions['notes'] == 'catalyst: Pd(OAc)2' and 'catalyst: Pd(OAc)2' in new.title
    assert 'outcome' not in new.conditions                       # a new run has not turned out yet
    assert r.data['screen']['entries'][-1] == {'experiment': new.id, 'row': 'Pd(OAc)2', 'col': 'DMF'}

    other = User.objects.create_user('carla', password='a-long-password-3')
    p2 = client_for(other).post('/api/projects/', {'code': 'zz', 'name': 'Other'}, format='json').data
    e2 = client_for(other).post('/api/experiments/', {'project': p2['id']}, format='json').data
    bad = c.patch(f'/api/screens/{s.data["id"]}/', {'entries': [{'experiment': e2['id'], 'row': 'a', 'col': 'b'}]}, format='json')
    assert bad.status_code in (400, 404)
    assert client_for(other).get(f'/api/screens/{s.data["id"]}/').status_code == 404


# ------------------------------------------------------------------------------------------------ similar spectra
def test_similar_spectra_finds_the_same_compound_in_another_sample(ana):
    from notebook.demo import make_demo_project
    make_demo_project(ana)
    make_demo_project(ana)                                        # two projects with the same UV spectrum
    uv = list(Dataset.objects.filter(technique='uv-vis', status=Dataset.PARSED).order_by('id'))
    assert len(uv) == 2
    r = client_for(ana).get(f'/api/datasets/{uv[0].id}/similar/').data
    assert r['matches'][0]['dataset'] == uv[1].id and r['matches'][0]['score'] > 0.999
    # the HPLC files keep the PDA spectrum of their main peak: compared as absorption spectra too
    assert all(m['technique'] in ('uv-vis', 'lc') for m in r['matches'])
    bruno = User.objects.create_user('bruno', password='a-long-password-2')
    assert client_for(bruno).get(f'/api/datasets/{uv[0].id}/similar/').status_code == 404


# ---------------------------------------------------------------------------------------------------------- outcome
def test_entries_are_found_by_how_they_turned_out(ana, project):
    c = client_for(ana)
    e = c.post('/api/experiments/', {'project': project.id}, format='json').data
    c.patch(f'/api/experiments/{e["id"]}/', {'title': 'Ester at 120', 'base_version': e['version'],
                                              'conditions': {'outcome': 'failed', 'outcome_reason': 'decomposition'}}, format='json')
    c.post('/api/experiments/', {'project': project.id}, format='json')
    assert [x['code'] for x in c.get('/api/search/?q=outcome:failed').data['entries']] == [e['code']]
    assert [x['code'] for x in c.get('/api/search/?q=reason:decomp ester').data['entries']] == [e['code']]
    assert c.get('/api/search/?q=outcome:worked').data['entries'] == []
    assert 'outcome:failed' in c.get('/api/search/?q=outcome:failed').data['filters']
