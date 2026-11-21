"""Browser error reports, usage counts, the file integrity check, the calendar, read-only share links, checklists."""
import datetime

import pytest
from django.contrib.auth.models import User
from django.core.files.storage import default_storage
from django.utils import timezone
from rest_framework.test import APIClient

from notebook.models import Attachment, ClientError, Dataset, Experiment, Membership, ShareLink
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
    return User.objects.create_user('ana', password='a-long-password-1', is_staff=True, first_name='Ana')


@pytest.fixture
def demo(ana):
    from notebook.demo import make_demo_project
    project, _data = make_demo_project(ana)
    return project, list(Experiment.objects.filter(project=project).order_by('number'))


def test_browser_errors_are_counted_once_and_listed_for_administrators(ana):
    bruno = User.objects.create_user('bruno', password='a-long-password-2')
    assert APIClient().post('/api/errors/', {'message': 'x'}, format='json').status_code == 403     # logged-in people only
    anon = client_for(bruno)
    err = {'message': "TypeError: x is undefined", 'stack': 'TypeError: x is undefined\n    at f (http://h/assets/index-abc.js:1:200)', 'page': '/e/3'}
    assert anon.post('/api/errors/', err, format='json').status_code == 204
    assert client_for(ana).post('/api/errors/', {**err, 'stack': err['stack'].replace(':1:200', ':1:999')}, format='json').status_code == 204
    assert ClientError.objects.count() == 1
    e = client_for(ana).get('/api/errors/').data[0]
    assert e['count'] == 2 and e['users'] == ['bruno', 'ana'] and e['page'] == '/e/3'
    assert anon.get('/api/errors/').status_code == 403
    client_for(ana).post(f'/api/errors/{e["id"]}/fixed/')
    assert client_for(ana).get('/api/errors/').data == []
    anon.post('/api/errors/', err, format='json')                      # it came back
    assert client_for(ana).get('/api/errors/').data[0]['count'] == 3


def test_usage_counts_features_not_content(ana):
    bruno = User.objects.create_user('bruno', password='a-long-password-2')
    client_for(ana).post('/api/usage/', {'counts': {'page: entry': 3, 'timer start': 1, 'BAD<script>': 5, 'cite': 'x', 'made up': 9}}, format='json')
    client_for(bruno).post('/api/usage/', {'counts': {'page: entry': 2}}, format='json')
    client_for(ana).post('/api/usage/', {'counts': {'page: entry': 1}}, format='json')
    r = client_for(ana).get('/api/usage/?days=7').data
    assert r['people'] == 2
    assert r['features'][0] == {'feature': 'page: entry', 'uses': 6, 'people': 2}
    assert [f['feature'] for f in r['features']] == ['page: entry', 'timer start']
    assert client_for(bruno).get('/api/usage/').status_code == 403


def test_integrity_check_finds_a_changed_and_a_missing_file(ana, demo):
    c = client_for(ana)
    r = c.post('/api/integrity/').data
    assert r['checked'] >= 2 and r['problems'] == []
    d = Dataset.objects.filter(technique='uv-vis').first()
    with default_storage.open(d.file.name, 'wb') as f:
        f.write(b'tampered')
    lc = Dataset.objects.filter(technique='lc').first()
    default_storage.delete(lc.file.name)
    r = c.post('/api/integrity/').data
    assert sorted((p['id'], p['problem']) for p in r['problems']) == sorted([(d.id, 'changed since it was stored'), (lc.id, 'missing')])
    assert c.get('/api/integrity/').data[0]['problems'] == r['problems']


def test_calendar_lists_the_month_of_visible_entries(ana, demo):
    project, entries = demo
    month = timezone.localdate().strftime('%Y-%m')
    r = client_for(ana).get(f'/api/calendar/?month={month}').data
    assert {e['code'] for e in r['entries']} == {e.code for e in entries} and r['entries'][0]['author']['name'] == 'Ana'
    assert client_for(ana).get('/api/calendar/?month=2001-01').data['entries'] == []
    stranger = User.objects.create_user('carla', password='a-long-password-3')
    assert client_for(stranger).get(f'/api/calendar/?month={month}').data['entries'] == []


def test_a_share_link_shows_one_entry_read_only_until_stopped_or_expired(ana, demo):
    project, (exp, *_rest) = demo
    png = Attachment.objects.create(experiment=exp, original_name='tlc.png', content_type='image/png', size=4, sha256='x',
                                    file=default_storage.save('attachments/t/tlc.png', __import__('io').BytesIO(b'\x89PNG')), uploaded_by=ana)
    exp.body = {'type': 'doc', 'content': [
        {'type': 'paragraph', 'content': [{'type': 'text', 'text': 'Reflux <b>3 h</b>'}]},
        {'type': 'fileEmbed', 'attrs': {'id': png.id, 'name': 'tlc.png', 'contentType': 'image/png'}},
        {'type': 'taskList', 'content': [{'type': 'taskItem', 'attrs': {'checked': True, 'checkedAt': '2026-11-20T10:32:00Z', 'by': '<i>Ana</i>'},
                                          'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'add the acid'}]}]}]}]}
    exp.save()
    c = client_for(ana)
    made = c.post(f'/api/experiments/{exp.id}/share/', {'days': 7, 'note': 'Prof. Souza'}, format='json')
    assert made.status_code == 201
    token = made.data['token']
    anon = APIClient()
    r = anon.get(f'/api/shared/{token}/')
    assert r.status_code == 200 and r.data['code'] == exp.code and r.data['author'] == 'Ana'
    assert 'Reflux &lt;b&gt;3 h&lt;/b&gt;' in r.data['html'] and '&lt;i&gt;Ana&lt;/i&gt;' in r.data['html']    # escaped
    assert f'/api/shared/{token}/files/{png.id}/' in r.data['html']
    assert r.data['samples'][0]['results']
    assert anon.get(f'/api/shared/{token}/files/{png.id}/').status_code == 200
    other = Attachment.objects.exclude(experiment=exp).first()
    if other:
        assert anon.get(f'/api/shared/{token}/files/{other.id}/').status_code == 404
    assert anon.get('/api/shared/shr_wrong/').status_code == 404
    assert anon.get(f'/api/experiments/{exp.id}/').status_code == 403          # the rest of the notebook stays closed
    links = c.get(f'/api/experiments/{exp.id}/shares/').data
    assert links[0]['views'] == 1 and links[0]['note'] == 'Prof. Souza' and links[0]['active']
    assert 'token' not in links[0]

    viewer = User.objects.create_user('vera', password='a-long-password-4')
    Membership.objects.create(project=project, user=viewer, role=Membership.VIEWER)
    assert client_for(viewer).post(f'/api/experiments/{exp.id}/share/', {}, format='json').status_code == 403

    c.post(f'/api/shares/{links[0]["id"]}/revoke/')
    assert anon.get(f'/api/shared/{token}/').status_code == 404
    token2 = c.post(f'/api/experiments/{exp.id}/share/', {'days': 1}, format='json').data['token']
    ShareLink.objects.filter(revoked_at__isnull=True).update(expires_at=timezone.now() - datetime.timedelta(minutes=1))
    assert anon.get(f'/api/shared/{token2}/').status_code == 404


def test_checklist_steps_keep_when_they_were_ticked():
    doc = {'type': 'doc', 'content': [{'type': 'taskList', 'content': [
        {'type': 'taskItem', 'attrs': {'checked': True, 'checkedAt': '2026-11-20T10:32:11Z', 'by': 'Ana'},
         'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'add the acid'}]}]},
        {'type': 'taskItem', 'attrs': {'checked': False}, 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'heat'}]}]}]}]}
    assert plain_text(doc).splitlines() == ['[x] add the acid (2026-11-20 10:32 UTC, Ana)', '[ ] heat']
    assert Experiment  # (imported for the share test)


def test_a_repeat_keeps_the_checklist_unticked():
    from notebook.textutil import strip_for_repeat
    doc = {'type': 'doc', 'content': [{'type': 'taskList', 'content': [
        {'type': 'taskItem', 'attrs': {'checked': True, 'checkedAt': '2026-11-20T10:32:11Z', 'by': 'Ana'},
         'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': 'add the acid'}]}]}]}]}
    item = strip_for_repeat(doc)['content'][0]['content'][0]
    assert item['attrs'] == {'checked': False, 'checkedAt': None, 'by': ''} and item['content'][0]['content'][0]['text'] == 'add the acid'
