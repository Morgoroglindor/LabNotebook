"""The people side of the lab: the supervision page (a PI's or postdoc's view of the people below them in their research
group), arrivals (a welcome) and departures (end-date reminders, handing projects over)."""
import datetime

from django.contrib.auth.models import User
from django.db.models import Count, Max, Q
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from .models import (ADMIN, CATEGORY_NAMES, MANAGERS, Experiment, Membership, Notification, Profile, Sample, audit, category_of,
                     group_of, manages_accounts, notify, rank, reads_all, supervised)
from .permissions import visible_projects

STALE_DAYS = 14          # a draft older than this and still unsigned is worth a word
RECENT_DAYS = 14


def supervisees(user):
    """The active people below someone in seniority, in their research group (everyone's, when in none)."""
    g = group_of(user)
    out = []
    for u in User.objects.filter(is_active=True, is_staff=False).exclude(pk=user.pk).select_related('profile').order_by('first_name', 'username'):
        if rank(u) < rank(user) and (g is None or group_of(u) == g):
            out.append(u)
    return out


@api_view(['GET'])
def supervision(request):
    """For PIs and postdocs: per person, what they did lately and what waits: entries of the last two weeks, signed
    entries waiting for approval, old drafts not signed, samples without data, their last activity, an end date coming."""
    if not reads_all(request.user):
        raise PermissionDenied('The supervision page is for PIs and postdocs.')
    projects = visible_projects(request.user)
    now = timezone.now()
    recent, stale = now - datetime.timedelta(days=RECENT_DAYS), now - datetime.timedelta(days=STALE_DAYS)
    people = []
    for u in supervisees(request.user):
        mine = Experiment.objects.filter(project__in=projects, created_by=u).select_related('project')
        waiting = mine.filter(signed_at__isnull=False, witnessed_at__isnull=True) if supervised(u) else mine.none()
        drafts = mine.filter(signed_at__isnull=True, created_at__lt=stale).order_by('created_at')
        samples = (Sample.objects.filter(project__in=projects, created_by=u).annotate(n=Count('datasets')).filter(n=0)
                   .select_related('project', 'experiment__project'))
        last = mine.aggregate(t=Max('updated_at'))['t']
        until = getattr(getattr(u, 'profile', None), 'until', None)
        ref = lambda e: dict(id=e.id, code=e.code, title=e.title, day=e.created_at)      # noqa: E731
        people.append(dict(
            id=u.id, name=u.get_full_name() or u.username, username=u.username, category=category_of(u),
            entries_recent=mine.filter(created_at__gte=recent).count(), entries=mine.count(),
            waiting=[ref(e) for e in waiting.order_by('signed_at')[:10]], waiting_count=waiting.count(),
            drafts=[ref(e) for e in drafts[:5]], drafts_count=drafts.count(),
            samples_without_data=[dict(id=s.id, code=s.code) for s in samples[:5]], samples_without_data_count=samples.count(),
            last_activity=last, last_login=u.last_login,
            until=until if until and until <= (now + datetime.timedelta(days=30)).date() else None))
    return Response(dict(people=people, recent_days=RECENT_DAYS, stale_days=STALE_DAYS))


# ------------------------------------------------------------------------------------------- arriving and leaving
def welcome(user, by):
    """A new account's first note in the 🔔: where to start (the guide's tutorial of their position)."""
    notify(user, by, 'welcome', f'Welcome to the lab notebook! As {CATEGORY_NAMES.get(category_of(user), "a member")}, '
                                f'start with the ❓ Guide: it opens on your tutorial. Then change your password (click your name).')


def managers_of(user):
    """Who looks after someone's account: the administrators, and the PIs and lab managers of their research group
    (of the whole lab, when they are in none)."""
    g = group_of(user)
    out = list(User.objects.filter(is_active=True, is_staff=True))
    for p in Profile.objects.filter(category__in=[c for c in MANAGERS if c != ADMIN], user__is_active=True).select_related('user'):
        if p.user_id != user.pk and (g is None or p.group_id in (None, g)):
            out.append(p.user)
    return out


_last_reminders = None


def remind_endings(force=False):
    """A week before an account's last day, tells the person and those who look after their account (once each).
    Run at most once an hour, when someone looks at their 🔔."""
    global _last_reminders
    now = timezone.now()
    if not force and _last_reminders and now - _last_reminders < datetime.timedelta(hours=1):
        return 0
    _last_reminders = now
    today = now.date()
    sent = 0
    for p in Profile.objects.filter(until__gte=today, until__lte=today + datetime.timedelta(days=7), user__is_active=True).select_related('user'):
        u, day = p.user, p.until.isoformat()
        if Notification.objects.filter(user=u, kind='ending', text__contains=day).exists():
            continue
        name = u.get_full_name() or u.username
        notify(u, None, 'ending', f'Your account ends after {day}: finish and sign your entries, and ask your PI or lab manager '
                                  f'if you need it longer.')
        for m in managers_of(u):
            notify(m, None, 'ending', f"{name}'s account ends after {day}: extend it on Accounts, or hand their projects over.")
        sent += 1
    return sent


def hand_over(request, leaver, to_username):
    """The projects someone owns get a new owner (a colleague taking over when they leave). Their entries stay theirs."""
    to = User.objects.filter(username=to_username, is_active=True).first()
    if to is None or to == leaver:
        raise ValidationError({'to': 'Choose an active account other than theirs.'})
    if supervised(to):
        raise ValidationError({'to': 'Undergraduates and visitors do not own projects: choose someone else.'})
    moved = []
    for m in Membership.objects.filter(user=leaver, role=Membership.OWNER).select_related('project'):
        mine, made = Membership.objects.get_or_create(project=m.project, user=to, defaults={'role': Membership.OWNER})
        if not made and mine.role != Membership.OWNER:
            mine.role = Membership.OWNER
            mine.save(update_fields=['role'])
        moved.append(m.project.code)
        audit(request.user, 'project handed over', project=m.project, **{'from': leaver.username, 'to': to.username})
        notify(to, request.user, 'handover', f'You are now an owner of {m.project.code} {m.project.name} '
                                             f'(handed over from {leaver.get_full_name() or leaver.username}).')
    return moved
