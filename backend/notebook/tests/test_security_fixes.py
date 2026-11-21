"""The security review of November 2026: each finding, closed. Every test fails if the weakness comes back."""
import datetime
import io
import zipfile

import pytest
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APIClient

from notebook.auth import new_key
from notebook.models import ApiKey, Dataset, Experiment, Membership, Project, Sample, Template

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def media(tmp_path, settings):
    settings.MEDIA_ROOT = tmp_path / 'media'


def c_for(u):
    c = APIClient()
    c.force_authenticate(u)
    return c


@pytest.fixture
def world():
    """Ana owns a demo project (with data files); Eve owns project EV and is in none of Ana's."""
    from notebook.demo import make_demo_project
    ana = User.objects.create_user('ana', password='a-long-password-1')
    eve = User.objects.create_user('eve', password='a-long-password-2')
    ab, _ = make_demo_project(ana)
    ev = Project.objects.create(code='EV', name='Eve', created_by=eve)
    Membership.objects.create(project=ev, user=eve, role=Membership.OWNER)
    return ana, eve, ab, ev


def attach(user, exp, name, content, ctype):
    return c_for(user).post('/api/attachments/', {'experiment': exp.id, 'file': SimpleUploadedFile(name, content, content_type=ctype)},
                            format='multipart').data


# ------------------------------------------------------------------------------------- 2. files never run as pages
def test_files_open_in_the_browser_only_when_they_are_pictures(world):
    ana, *_ = world
    e = Experiment.objects.filter(created_by=ana).first()
    png = attach(ana, e, 'tlc.png', b'\x89PNG\r\n\x1a\n' + b'0' * 20, 'image/png')
    fake = attach(ana, e, 'x.png', b'<script>alert(1)</script>', 'image/png')            # says png, is not
    page = attach(ana, e, 'x.html', b'<script>alert(1)</script>', 'text/html')
    svg = attach(ana, e, 'x.svg', b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'image/svg+xml')
    c = c_for(ana)
    r = c.get(f'/api/attachments/{png["id"]}/download/')
    assert r['Content-Type'] == 'image/png' and r['Content-Disposition'].startswith('inline')
    for a in (fake, page):
        r = c.get(f'/api/attachments/{a["id"]}/download/')
        assert r['Content-Type'] == 'application/octet-stream' and r['Content-Disposition'].startswith('attachment')
    r = c.get(f'/api/attachments/{svg["id"]}/download/')                                    # shown as a picture, scripts off
    assert r['Content-Type'] == 'image/svg+xml' and 'sandbox' in r['Content-Security-Policy'] and "default-src 'none'" in r['Content-Security-Policy']
    token = c.post(f'/api/experiments/{e.id}/share/', {}, format='json').data['token']
    r = APIClient().get(f'/api/shared/{token}/files/{page["id"]}/')
    assert r['Content-Disposition'].startswith('attachment') and 'sandbox' in r['Content-Security-Policy']
    d = Dataset.objects.filter(sample__project__experiments=e).first()
    assert c.get(f'/api/datasets/{d.id}/download/')['Content-Disposition'].startswith('attachment')


# ------------------------------------------------------------------------- 3. the superuser stays the superuser's
def test_a_lab_admin_cannot_take_over_a_superuser():
    root = User.objects.create_superuser('admin', password='a-long-password-9')
    lab = User.objects.create_user('carla', password='a-long-password-3', is_staff=True)
    c = c_for(lab)
    assert c.post(f'/api/accounts/{root.id}/reset_password/', {}, format='json').status_code == 403
    assert c.post(f'/api/accounts/{root.id}/reset_two_factor/', {}, format='json').status_code == 403
    assert c.patch(f'/api/accounts/{root.id}/', {'is_active': False}, format='json').status_code == 403
    other = User.objects.create_user('dani', password='a-long-password-4')
    assert c.post(f'/api/accounts/{other.id}/reset_password/', {}, format='json').status_code == 200   # others as before
    assert c_for(root).post(f'/api/accounts/{lab.id}/reset_password/', {}, format='json').status_code == 200


def test_a_reset_by_an_administrator_stops_the_access_keys():
    lab = User.objects.create_user('carla', password='a-long-password-3', is_staff=True)
    dani = User.objects.create_user('dani', password='a-long-password-4')
    _k, raw = new_key(dani, 'laptop')
    key = APIClient()
    key.credentials(HTTP_AUTHORIZATION=f'Key {raw}')
    assert key.get('/api/projects/').status_code == 200
    c_for(lab).post(f'/api/accounts/{dani.id}/reset_password/', {}, format='json')
    assert key.get('/api/projects/').status_code in (401, 403)


def test_access_keys_expire_after_a_year():
    dani = User.objects.create_user('dani', password='a-long-password-4')
    k, raw = new_key(dani, 'laptop')
    assert k.expires_at.date() == (timezone.now() + datetime.timedelta(days=365)).date()
    ApiKey.objects.filter(pk=k.pk).update(expires_at=timezone.now() - datetime.timedelta(seconds=1))
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f'Key {raw}')
    r = c.get('/api/projects/')
    assert r.status_code in (401, 403) and 'expired' in r.data['detail']


# ----------------------------------------------------------------------------- 5. the admin site only shows records
def test_the_admin_site_cannot_change_notebook_records(world):
    ana, *_ = world
    root = User.objects.create_superuser('admin', password='a-long-password-9')
    e = Experiment.objects.filter(created_by=ana).first()
    c = APIClient()
    c.force_login(root)
    assert c.get(f'/admin/notebook/experiment/{e.id}/change/').status_code == 200            # viewing still works
    before = e.title
    c.post(f'/admin/notebook/experiment/{e.id}/change/', {'title': 'changed by hand', 'status': 'done'})
    e.refresh_from_db()
    assert e.title == before
    assert c.get('/admin/notebook/experiment/add/').status_code == 403
    assert c.post(f'/admin/notebook/dataset/{Dataset.objects.first().id}/delete/', {'post': 'yes'}).status_code == 403


# ------------------------------------------------------------------------------- 4. nothing of other projects shows
def test_a_calibration_cannot_read_another_projects_file(world):
    ana, eve, ab, ev = world
    ds = Dataset.objects.get(sample__project=ab, technique='uv-vis')
    r = c_for(eve).post('/api/calibrations/', {'project': ev.id, 'name': 'x', 'kind': 'uv', 'nm': 229,
                                                'standards': [{'dataset': ds.id, 'conc': 1}]}, format='json')
    assert r.status_code == 400


def test_repeat_of_cannot_point_at_another_projects_entry(world):
    ana, eve, ab, ev = world
    foreign = Experiment.objects.filter(project=ab).first()
    mine = c_for(eve).post('/api/experiments/', {'project': ev.id}, format='json').data
    c_for(eve).patch(f'/api/experiments/{mine["id"]}/', {'repeat_of': foreign.id, 'base_version': mine['version']}, format='json')
    assert Experiment.objects.get(pk=mine['id']).repeat_of_id is None
    assert c_for(eve).get(f'/api/experiments/{mine["id"]}/related/').data['repeat_of'] is None


def test_a_code_in_the_text_shows_nothing_of_another_project(world):
    ana, eve, ab, ev = world
    foreign = Experiment.objects.filter(project=ab).first()
    mine = c_for(eve).post('/api/experiments/', {'project': ev.id}, format='json').data
    body = {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': f'see {foreign.code}'}]}]}
    c_for(eve).patch(f'/api/experiments/{mine["id"]}/', {'body': body, 'base_version': mine['version']}, format='json')
    link = c_for(eve).get(f'/api/experiments/{mine["id"]}/related/').data['links_out'][0]
    assert link == {'code': foreign.code, 'entry': None, 'sample': None}


def test_lab_admins_see_only_the_projects_they_are_in(world):
    ana, eve, ab, ev = world
    lab = User.objects.create_user('carla', password='a-long-password-3', is_staff=True)
    c = c_for(lab)
    assert c.get('/api/projects/').data == []
    assert {p['code'] for p in c.get('/api/projects/?all=1').data} == {ab.code, 'EV'}            # names, for Accounts
    assert c.get('/api/search/?q=benzoic').data['entries'] == []
    assert c.get(f'/api/calendar/?month={timezone.localdate():%Y-%m}').data['entries'] == []
    assert c_for(eve).get('/api/projects/?all=1').data == [{**c_for(eve).get('/api/projects/').data[0]}]   # not for others


# -------------------------------------------------------------------------------------------- 7. write rights hold
def test_viewers_cannot_add_files_through_the_desktop_route(world):
    ana, eve, ab, ev = world
    Membership.objects.create(project=ab, user=eve, role=Membership.VIEWER)
    s = Sample.objects.filter(project=ab).first()
    f = SimpleUploadedFile(f'{s.code}_x.csv', b'Wavelength,Abs\n300,0.1\n301,0.2\n', content_type='text/csv')
    assert c_for(eve).post('/api/upload/', {'file': f}, format='multipart').status_code == 403


def test_a_template_stays_in_its_project(world):
    ana, eve, ab, ev = world
    t = c_for(eve).post('/api/templates/', {'name': 't', 'project': ev.id, 'body': {}}, format='json').data
    c_for(eve).patch(f'/api/templates/{t["id"]}/', {'project': ab.id, 'name': 't2'}, format='json')
    t = Template.objects.get(pk=t['id'])
    assert t.project_id == ev.id and t.name == 't2'


# --------------------------------------------------------------------------------- 9, 13, 15. smaller openings
def test_the_admin_login_never_sends_to_another_site():
    staff = User.objects.create_user('carla', password='a-long-password-3', is_staff=True)
    c = APIClient()
    c.force_login(staff)
    for bad in ('//evil.example/', 'https://evil.example/', '/\\evil.example'):
        assert c.get('/admin/login/', {'next': bad})['Location'] == '/admin/'
    assert c.get('/admin/login/', {'next': '/admin/auth/user/'})['Location'] == '/admin/auth/user/'


def test_my_week_with_a_bad_number_is_a_clear_error(world):
    ana, *_ = world
    assert c_for(ana).get('/api/week/?days=abc').status_code == 400


def test_signed_archive_names_cannot_leave_their_folder(world):
    ana, *_ = world
    e = Experiment.objects.filter(created_by=ana, signed_at__isnull=True).first()
    attach(ana, e, 'safe.txt', b'hello', 'text/plain')
    from notebook.models import Attachment
    Attachment.objects.filter(experiment=e).update(original_name='..\\..\\evil.bat')
    from notebook import archive
    archive.build(e)
    e.refresh_from_db()
    with e.archive.open('rb') as f, zipfile.ZipFile(io.BytesIO(f.read())) as z:
        names = z.namelist()
    assert not any('\\' in n or '..' in n.split('/') for n in names) and any(n.endswith('_.._evil.bat') for n in names)
