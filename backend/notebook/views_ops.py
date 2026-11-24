"""Running the notebook during the test phase and beyond:

    POST /errors/                      an error in someone's browser (sent by the page; anonymous allowed, deduplicated)
    GET  /errors/  POST /errors/<id>/fixed/          for administrators (Status page)
    POST /usage/  {counts: {feature: n}}            how often features were used (counts only, never content)
    GET  /usage/?days=30                            for administrators
    POST /integrity/   GET /integrity/              check every stored file against its recorded SHA-256
    GET  /calendar/?month=2026-11                   entries of the visible projects by day
    POST /experiments/<id>/share/ {days, note}      a read-only link for someone without an account (shown once)
    GET  /experiments/<id>/shares/   POST /shares/<id>/revoke/
    GET  /shared/<token>/   GET /shared/<token>/files/<attachment id>/        what the link shows (no login)
"""
import datetime
import hashlib
import re
import secrets
import time

from django.core.files.storage import default_storage
from django.db.models import F, Sum
from django.http import Http404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from .models import (Attachment, ClientError, Dataset, Experiment, IntegrityCheck, ShareLink, UsageCount, audit)
from .permissions import can_write, visible_projects


def _admin(request):
    if not request.user.is_staff:
        raise PermissionDenied('For lab administrators.')


# ----------------------------------------------------------------------------------------------- browser errors
class ErrorThrottle(UserRateThrottle):
    rate = '120/hour'

MAX_OPEN_ERRORS = 300                      # more distinct open errors are not stored (a flood, not bugs)


@api_view(['GET', 'POST'])
@throttle_classes([ErrorThrottle])
def errors(request):
    if request.method == 'GET':
        _admin(request)
        show_fixed = request.query_params.get('all')
        qs = ClientError.objects.all() if show_fixed else ClientError.objects.filter(fixed_at__isnull=True)
        return Response([dict(id=e.id, message=e.message, stack=e.stack[:3000], page=e.page, count=e.count, users=e.users,
                              browser=_browser(e.user_agent), first_seen=e.first_seen, last_seen=e.last_seen, fixed_at=e.fixed_at)
                         for e in qs[:100]])
    d = request.data
    message = str(d.get('message') or '')[:500].strip()
    if not message:
        raise ValidationError({'message': 'Required.'})
    stack = str(d.get('stack') or '')[:6000]
    where = next((line.strip() for line in stack.splitlines()[1:] if line.strip()), '')
    where = re.sub(r'\?t=\d+|:\d+:\d+\)?$', '', where)                     # the same bug, whichever build or line
    key = hashlib.sha256(f'{message}|{where}'.encode()).hexdigest()
    name = request.user.username
    e = ClientError.objects.filter(key=key).first()
    if e is None and ClientError.objects.filter(fixed_at__isnull=True).count() >= MAX_OPEN_ERRORS:
        return Response(status=status.HTTP_204_NO_CONTENT)
    if e is None:
        ClientError.objects.create(key=key, message=message, stack=stack, page=str(d.get('page') or '')[:300],
                                   user_agent=request.META.get('HTTP_USER_AGENT', '')[:300], users=[name],
                                   user=request.user)
    else:
        e.count = F('count') + 1
        e.page = str(d.get('page') or e.page)[:300]
        if name not in e.users and len(e.users) < 30:
            e.users = [*e.users, name]
        if e.fixed_at:                                                     # it came back
            e.fixed_at = None
        e.save()
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(['POST'])
def error_fixed(request, pk):
    _admin(request)
    if not ClientError.objects.filter(pk=pk).update(fixed_at=timezone.now()):
        raise NotFound()
    return Response(status=status.HTTP_204_NO_CONTENT)


def _browser(ua):
    from .security import browser
    return browser(ua)


# ------------------------------------------------------------------------------------------------------ usage
# what the page counts (telemetry.ts): its pages, and these tools; anything else is ignored
PAGES = {'projects', 'project summary', 'project', 'final procedure', 'entry', 'label', 'sample', 'labels sheet', 'compare',
         'search', 'calendar', 'calibration', 'status', 'your account', 'accounts', 'feedback', "what's new",
         'si', 'plan', 'bench', 'compare entries', 'library'}
TOOLS = {'checklist', 'solution', 'cite', 'timer insert', 'timer start', 'scan', 'similar spectra', 'screening run',
         'photo mark-up', 'characterisation copy', 'labels print (sheet)', 'label print', 'outcome', 'share link',
         'si export', 'monitoring', 'plan start', 'bench mode', 'dictation', 'library ask', 'library analyse'}
KNOWN = TOOLS | {f'page: {p}' for p in PAGES}


@api_view(['GET', 'POST'])
def usage(request):
    if request.method == 'POST':
        if request.auth is not None:                       # the desktop programs' keys are not people browsing
            return Response(status=status.HTTP_204_NO_CONTENT)
        today = timezone.localdate()
        for feature, n in list((request.data.get('counts') or {}).items())[:60]:
            try:
                n = max(0, min(500, int(n)))
            except (TypeError, ValueError):
                continue
            if not n or feature not in KNOWN:
                continue
            row, _ = UsageCount.objects.get_or_create(day=today, feature=feature, user=request.user)
            UsageCount.objects.filter(pk=row.pk).update(n=F('n') + n)
        return Response(status=status.HTTP_204_NO_CONTENT)
    _admin(request)
    days = max(1, min(365, int(request.query_params.get('days') or 30)))
    since = timezone.localdate() - datetime.timedelta(days=days - 1)
    qs = UsageCount.objects.filter(day__gte=since)
    features = {}
    for row in qs.values('feature', 'user').annotate(total=Sum('n')):
        f = features.setdefault(row['feature'], dict(feature=row['feature'], uses=0, people=0))
        f['uses'] += row['total']
        f['people'] += 1
    per_day = {}
    for row in qs.values('day').annotate(total=Sum('n')):
        per_day[row['day'].isoformat()] = row['total']
    return Response(dict(days=days, people=qs.values('user').distinct().count(),
                         features=sorted(features.values(), key=lambda f: -f['uses']), per_day=per_day))


# ----------------------------------------------------------------------------------------------------- integrity
def _sha256(name):
    h = hashlib.sha256()
    with default_storage.open(name, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def run_integrity_check(user):
    """Every data file, entry file and signed archive, hashed again and compared with what was recorded."""
    start, checked, size, problems = time.monotonic(), 0, 0, []
    items = ([('data', d.id, d.original_name, d.file.name, d.sha256, d.label) for d in Dataset.objects.select_related('project', 'experiment', 'sample__project', 'sample__experiment__project')]
             + [('file', a.id, a.original_name, a.file.name, a.sha256, a.experiment.code) for a in Attachment.objects.select_related('experiment__project')]
             + [('archive', e.id, f'{e.code} signed archive', e.archive.name, e.archive_sha256, e.code)
                for e in Experiment.objects.exclude(archive='').select_related('project')])
    for kind, pk, name, path, recorded, code in items:
        if not path:
            continue
        try:
            if not default_storage.exists(path):
                problems.append(dict(kind=kind, id=pk, name=name, code=code, problem='missing'))
                continue
            size += default_storage.size(path)
            if recorded and _sha256(path) != recorded:
                problems.append(dict(kind=kind, id=pk, name=name, code=code, problem='changed since it was stored'))
        except OSError as err:
            problems.append(dict(kind=kind, id=pk, name=name, code=code, problem=f'could not be read ({err})'))
        checked += 1
    c = IntegrityCheck.objects.create(by=user, checked=checked, size=size, seconds=round(time.monotonic() - start, 2), problems=problems)
    audit(user, 'integrity check', checked=checked, problems=len(problems))
    return c


def _check(c):
    return dict(at=c.at, by=c.by.get_full_name() or c.by.username if c.by else '', checked=c.checked, size=c.size,
                seconds=c.seconds, problems=c.problems)


@api_view(['GET', 'POST'])
def integrity(request):
    _admin(request)
    if request.method == 'POST':
        return Response(_check(run_integrity_check(request.user)))
    return Response([_check(c) for c in IntegrityCheck.objects.select_related('by')[:10]])


# ------------------------------------------------------------------------------------------------------ calendar
@api_view(['GET'])
def calendar(request):
    m = re.fullmatch(r'(\d{4})-(\d{2})', request.query_params.get('month') or '')
    today = timezone.localdate()
    year, month = (int(m.group(1)), int(m.group(2))) if m else (today.year, today.month)
    if not 1 <= month <= 12:
        raise ValidationError({'month': 'YYYY-MM'})
    first = datetime.date(year, month, 1)
    after = datetime.date(year + (month == 12), month % 12 + 1, 1)
    qs = Experiment.objects.filter(project__in=visible_projects(request.user), created_at__date__gte=first,
                                   created_at__date__lt=after).select_related('project', 'created_by').order_by('created_at')
    if request.query_params.get('project'):
        qs = qs.filter(project_id=request.query_params['project'])
    return Response(dict(month=f'{year:04d}-{month:02d}', entries=[
        dict(id=e.id, code=e.code, title=e.title, status=e.status, project=e.project_id, project_code=e.project.code,
             day=timezone.localtime(e.created_at).date().isoformat(), signed=bool(e.signed_at),
             outcome=(e.conditions or {}).get('outcome', ''),
             author=dict(id=e.created_by_id, name=e.created_by.get_full_name() or e.created_by.username)) for e in qs]))


# ---------------------------------------------------------------------------------------------------- share links
def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _link(s):
    return dict(id=s.id, prefix=s.prefix, note=s.note, created_by=s.created_by.get_full_name() or s.created_by.username,
                created_at=s.created_at, expires_at=s.expires_at, revoked_at=s.revoked_at, views=s.views,
                last_viewed_at=s.last_viewed_at, active=s.revoked_at is None and s.expires_at > timezone.now())


def _entry_for(request, pk):
    e = Experiment.objects.filter(pk=pk, project__in=visible_projects(request.user)).select_related('project').first()
    if e is None:
        raise NotFound()
    return e


@api_view(['POST'])
def share(request, pk):
    if request.auth is not None:
        raise PermissionDenied('Make share links on the notebook page, logged in.')
    e = _entry_for(request, pk)
    if not can_write(request.user, e.project):
        raise PermissionDenied('Only members who write in the project can share its entries.')
    from .models import supervised
    if supervised(request.user):
        raise PermissionDenied('Undergraduates and visitors do not make share links: ask a graduate student or a PI of the project.')
    try:
        days = int(request.data.get('days') or 7)
    except (TypeError, ValueError):
        days = 7
    days = max(1, min(90, days))
    token = 'shr_' + secrets.token_urlsafe(24)
    s = ShareLink.objects.create(experiment=e, token_hash=_hash(token), prefix=token[:8], note=str(request.data.get('note') or '')[:120],
                                 created_by=request.user, expires_at=timezone.now() + datetime.timedelta(days=days))
    audit(request.user, 'share link made', experiment=e, days=days, note=s.note)
    return Response({**_link(s), 'token': token}, status=status.HTTP_201_CREATED)


@api_view(['GET'])
def shares(request, pk):
    e = _entry_for(request, pk)
    return Response([_link(s) for s in e.share_links.select_related('created_by')])


@api_view(['POST'])
def revoke_share(request, pk):
    s = ShareLink.objects.filter(pk=pk, experiment__project__in=visible_projects(request.user)).select_related('experiment__project').first()
    if s is None:
        raise NotFound()
    if not can_write(request.user, s.experiment.project):
        raise PermissionDenied('Only members who write in the project can stop its share links.')
    if s.revoked_at is None:
        s.revoked_at = timezone.now()
        s.save(update_fields=['revoked_at'])
        audit(request.user, 'share link stopped', experiment=s.experiment, note=s.note)
    return Response(_link(s))


def _live_link(token):
    s = ShareLink.objects.filter(token_hash=_hash(token or '')).select_related('experiment__project', 'experiment__created_by').first()
    if s is None or s.revoked_at is not None or s.expires_at <= timezone.now():
        raise NotFound('This link does not exist, has expired or was stopped.')
    return s


@api_view(['GET'])
@permission_classes([AllowAny])
def shared(request, token):
    from . import archive
    from .views_lab import _key_results
    s = _live_link(token)
    e = s.experiment
    files = {('attachment', a.id): f'/api/shared/{token}/files/{a.id}/' for a in e.attachments.all()}
    ShareLink.objects.filter(pk=s.pk).update(views=F('views') + 1, last_viewed_at=timezone.now())
    who = lambda u: (u.get_full_name() or u.username) if u else None              # noqa: E731
    return Response(dict(
        code=e.code, title=e.title, project=e.project.name, status=e.status, author=who(e.created_by),
        created_at=e.created_at, updated_at=e.updated_at, version=e.version,
        signed_by=who(e.signed_by), signed_at=e.signed_at, witnessed_by=who(e.witnessed_by), witnessed_at=e.witnessed_at,
        conditions={k: v for k, v in (e.conditions or {}).items() if v}, molecules=e.molecules,
        html=archive._html(e.body or {}, files),
        samples=[dict(code=x.code, name=x.name, smiles=x.smiles, appearance=x.appearance, results=_key_results(x))
                 for x in e.samples.prefetch_related('datasets')],
        shared_by=who(s.created_by), expires_at=s.expires_at))


@api_view(['GET'])
@permission_classes([AllowAny])
def shared_file(request, token, attachment):
    s = _live_link(token)
    a = Attachment.objects.filter(pk=attachment, experiment=s.experiment).first()
    if a is None:
        raise Http404()
    from .files import serve
    r = serve(a.file, a.original_name, svg_inline=True)            # pictures shown; anything else downloads, never runs
    r['Cache-Control'] = 'private, max-age=3600'
    return r
