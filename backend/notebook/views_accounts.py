"""Accounts, run from the notebook itself (no need for the /admin site): lab administrators make accounts, with a
first password to hand over and optionally a project to join; deactivate them when someone leaves (their entries and
signatures stay theirs); and reset forgotten passwords. Everyone can change their own password.
A PI or a lab manager manages the positions below them (Postdoc, Graduate, Technician, Undergraduate, Visitor): makes
those accounts, sees and changes only those, resets their passwords, two-step login and blocks, and sets end dates;
making administrators, PIs and lab managers, and deactivating, stay with administrators.
Every change is in the audit trail."""
import re
import secrets

from django.contrib.auth import update_session_auth_hash
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework import viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from . import security
from django.utils import timezone

from .models import (ADMIN, CATEGORY_NAMES, MANAGED, ORDER, ApiKey, Membership, Profile, Project, ResearchGroup, TwoFactor,
                     audit, category_of, group_of, manages_accounts, set_category)

USERNAME = re.compile(r'^[\w.@+-]{2,150}$')
_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'            # no 0/o, 1/l/i: easy to read out or type from a note


def first_password():
    """A password to hand over (read out, or on paper): three groups of four, e.g. 'k7pm-x3vt-q9ha'."""
    return '-'.join(''.join(secrets.choice(_ALPHABET) for _ in range(4)) for _ in range(3))


def _require_admin(request, pi=False):
    """A lab administrator (or, with pi=True, a PI or lab manager: for the accounts below them)."""
    if request.auth is not None:                         # an access key (desktop programs) does not manage accounts
        raise PermissionDenied('Manage accounts on the notebook page, logged in.')
    if not request.user.is_staff and not (pi and manages_accounts(request.user)):
        raise PermissionDenied('For lab administrators' + (', PIs and lab managers.' if pi else '.'))


def _target(request, pk):
    """The account an administrator changes. A superuser (full rights, the Django admin site) is changed only by a
    superuser, so a lab administrator cannot take it over by resetting its password or two-step login; a PI or lab
    manager changes only the accounts below them."""
    u = User.objects.filter(pk=pk).first()
    if u is None:
        raise ValidationError({'detail': 'No such account.'})
    if u.is_superuser and not request.user.is_superuser:
        raise PermissionDenied("Only a superuser changes a superuser's account.")
    if not request.user.is_staff and (category_of(u) not in MANAGED or not _same_group(request.user, u)):
        raise PermissionDenied("PIs and lab managers change the accounts below them in their group; ask a lab administrator for this one.")
    return u


def _same_group(manager, u):
    """A PI or lab manager in a research group looks after that group's people only (all, when in none)."""
    g = group_of(manager)
    return g is None or group_of(u) == g


def _group(value):
    """A research group sent by id (or empty: none)."""
    if value in (None, '', 0, '0'):
        return None
    g = ResearchGroup.objects.filter(pk=value).first()
    if g is None:
        raise ValidationError({'group': 'No such research group.'})
    return g


def _category(request, value):
    """A position one may give: an administrator any (Admin is the administrator flag), a PI or lab manager those below."""
    allowed = list(ORDER) if request.user.is_staff else [c for c in ORDER if c in MANAGED]
    if value not in allowed:
        raise ValidationError({'category': 'One of: ' + ', '.join(CATEGORY_NAMES[c] for c in allowed) + '.'})
    return value


def _revoke_keys(u, why):
    """After an administrator resets someone's login, their access keys stop too (they may be why it was reset)."""
    n = ApiKey.objects.filter(user=u, revoked_at__isnull=True).update(revoked_at=timezone.now())
    return {'keys_revoked': n} if n else {}


def account(u):
    return dict(id=u.id, username=u.username, first_name=u.first_name, last_name=u.last_name, email=u.email,
                name=u.get_full_name() or u.username, is_staff=u.is_staff, is_active=u.is_active, is_superuser=u.is_superuser,
                category=category_of(u), until=getattr(getattr(u, 'profile', None), 'until', None), group=group_of(u),
                last_login=u.last_login, date_joined=u.date_joined, two_factor=security.is_on(u),
                blocked=security.blocked_anywhere(u.username),
                projects=[dict(id=m.project_id, code=m.project.code, role=m.role)
                          for m in u.memberships.select_related('project').order_by('project__code')])


class AccountViewSet(viewsets.ViewSet):
    """/api/accounts/: list, create, change (names, e-mail, administrator, active), reset_password."""

    def list(self, request):
        _require_admin(request, pi=True)
        users = User.objects.select_related('profile').prefetch_related('memberships__project').order_by('-is_active', 'username')
        if not request.user.is_staff:                             # a PI or lab manager: those below (and themselves)
            users = [u for u in users if (category_of(u) in MANAGED and _same_group(request.user, u)) or u == request.user]
        return Response([account(u) for u in users])

    def create(self, request):
        _require_admin(request, pi=True)
        d = request.data
        category = _category(request, d.get('category') or (ADMIN if d.get('is_staff') else Profile.GRADUATE))
        username = (d.get('username') or '').strip()
        if not USERNAME.match(username):
            raise ValidationError({'username': 'Use 2 or more letters, digits or . @ + - _ (no spaces).'})
        if User.objects.filter(username__iexact=username).exists():
            raise ValidationError({'username': f'“{username}” is taken.'})
        project, role = None, d.get('role') or Membership.MEMBER
        if d.get('project'):
            project = Project.objects.filter(pk=d['project']).first()
            if project is None:
                raise ValidationError({'project': 'No such project.'})
            if role not in dict(Membership.ROLES):
                raise ValidationError({'role': 'Owner, member or viewer.'})
        password = first_password()
        with transaction.atomic():
            u = User.objects.create_user(username, email=(d.get('email') or '').strip(), password=password,
                                         first_name=(d.get('first_name') or '').strip()[:150],
                                         last_name=(d.get('last_name') or '').strip()[:150],
                                         is_staff=category == ADMIN)
            group = _group(d.get('group')) if request.user.is_staff else group_of(request.user)   # a manager's own group
            set_category(u, Profile.GRADUATE if category == ADMIN else category, _until(d), group)
            if project:
                Membership.objects.create(project=project, user=u, role=role)
            audit(request.user, 'account created', project=project, username=username, name=u.get_full_name(),
                  administrator=u.is_staff, category=category, **({'role': role} if project else {}))
        from .views_people import welcome
        welcome(u, request.user)
        demo = None
        if d.get('demo'):
            from .demo import make_demo_project
            demo = make_demo_project(u)[0].code
        return Response({**account(u), 'password': password, 'demo': demo}, status=201)

    def partial_update(self, request, pk=None):
        _require_admin(request, pi=True)
        u = _target(request, pk)
        d, changes = dict(request.data), {}
        if not request.user.is_staff and ('is_active' in d or 'is_staff' in d):
            raise PermissionDenied('Deactivating accounts and making administrators is for lab administrators.')
        if 'group' in d:                                          # the research group: administrators only
            if not request.user.is_staff:
                raise PermissionDenied('Research groups are set by the lab administrators.')
            g = _group(d.pop('group'))
            old = group_of(u)
            if (g.pk if g else None) != old:
                profile = getattr(u, 'profile', None)
                set_category(u, profile.category if profile else Profile.GRADUATE, False, g)
                changes['group'] = [old, g.pk if g else None]
        if 'until' in d:                                          # the end date (a visitor's last day), or none
            until = _until(d)
            old = getattr(getattr(u, 'profile', None), 'until', None)
            if until != old:
                set_category(u, category_of(u) if not u.is_staff else getattr(getattr(u, 'profile', None), 'category', Profile.GRADUATE), until)
                changes['until'] = [str(old) if old else None, str(until) if until else None]
        if 'category' in d:                                       # Admin is the administrator flag; the others the profile
            category = _category(request, d.pop('category'))
            if category == ADMIN:
                d['is_staff'] = True
            else:
                if u.is_staff and u != request.user:
                    d['is_staff'] = False
                elif u.is_staff:
                    raise ValidationError({'detail': 'You cannot remove your own administrator rights.'})
                if category_of(u) != category or u.is_staff:
                    old = category_of(u)
                    set_category(u, category)
                    if old != ADMIN and old != category:
                        changes['category'] = [old, category]
        if u == request.user and (d.get('is_active') is False or d.get('is_staff') is False):
            raise ValidationError({'detail': 'You cannot deactivate your own account or remove your own administrator rights.'})
        for f in ('first_name', 'last_name', 'email'):
            if f in d and (d[f] or '').strip() != getattr(u, f):
                changes[f] = [getattr(u, f), (d[f] or '').strip()[:150]]
                setattr(u, f, changes[f][1])
        for f in ('is_active', 'is_staff'):
            if f in d and bool(d[f]) != getattr(u, f):
                changes[f] = [getattr(u, f), bool(d[f])]
                setattr(u, f, bool(d[f]))
        if changes:
            u.save()
            action_name = ('account deactivated' if changes.get('is_active') == [True, False] else
                           'account reactivated' if changes.get('is_active') == [False, True] else 'account changed')
            audit(request.user, action_name, username=u.username, changes=changes)
        return Response(account(u))

    @action(detail=True, methods=['post'])
    def reset_password(self, request, pk=None):
        _require_admin(request, pi=True)
        u = _target(request, pk)
        password = first_password()
        u.set_password(password)
        u.save()
        audit(request.user, 'password reset', username=u.username, **_revoke_keys(u, 'password reset'))
        return Response({**account(u), 'password': password})

    @action(detail=True, methods=['post'])
    def hand_over(self, request, pk=None):
        """{to: username}: the projects this person owns get a new owner (they are leaving)."""
        _require_admin(request, pi=True)
        u = _target(request, pk)
        from .views_people import hand_over
        moved = hand_over(request, u, (request.data.get('to') or '').strip())
        return Response({**account(u), 'handed_over': moved})

    @action(detail=True, methods=['post'])
    def reset_two_factor(self, request, pk=None):
        """Turns off someone's two-step login (a lost phone, no recovery codes left): they log in with the password."""
        _require_admin(request, pi=True)
        u = _target(request, pk)
        TwoFactor.objects.filter(user=u).delete()
        audit(request.user, 'two-step login reset', username=u.username, **_revoke_keys(u, 'two-step reset'))
        return Response(account(u))

    @action(detail=True, methods=['post'])
    def unblock(self, request, pk=None):
        """Lets someone try to log in again at once after too many wrong tries."""
        _require_admin(request, pi=True)
        u = _target(request, pk)
        security.unblock(request, u.username)
        return Response(account(u))


def _until(d):
    """The end date sent ('2027-03-31', or empty for none)."""
    import datetime
    v = (d.get('until') or '') if isinstance(d.get('until'), (str, type(None))) else str(d.get('until'))
    if not v:
        return None
    try:
        return datetime.date.fromisoformat(v)
    except ValueError:
        raise ValidationError({'until': 'A date as YYYY-MM-DD.'})


@api_view(['POST'])
def change_password(request):
    """Your own password: the old one, then the new one (Django's rules: 8+ characters, not common, not like your name)."""
    if request.auth is not None:
        raise PermissionDenied('Change your password on the notebook page, logged in.')
    u = request.user
    if not u.check_password(request.data.get('old_password') or ''):
        raise ValidationError({'old_password': 'That is not your current password.'})
    new = request.data.get('new_password') or ''
    try:
        validate_password(new, u)
    except DjangoValidationError as e:
        raise ValidationError({'new_password': ' '.join(e.messages)})
    u.set_password(new)
    u.save()
    update_session_auth_hash(request, u)                  # stay logged in on this browser
    audit(u, 'password changed', username=u.username)
    return Response({'ok': True})


class GroupViewSet(viewsets.ViewSet):
    """/api/groups/: the research groups with their people and projects. Everyone logged in sees the list; lab
    administrators make, rename and remove groups and put projects in them (people: on their account)."""

    def _data(self, g):
        return dict(id=g.id, name=g.name, people=g.people.filter(user__is_active=True).count(),
                    projects=[dict(id=p.id, code=p.code, name=p.name) for p in g.projects.order_by('code')])

    def list(self, request):
        return Response([self._data(g) for g in ResearchGroup.objects.prefetch_related('projects')])

    def create(self, request):
        _require_admin(request)
        name = (request.data.get('name') or '').strip()[:120]
        if not name:
            raise ValidationError({'name': 'Give the group a name (e.g. "Lima group").'})
        if ResearchGroup.objects.filter(name__iexact=name).exists():
            raise ValidationError({'name': f'“{name}” exists already.'})
        g = ResearchGroup.objects.create(name=name)
        audit(request.user, 'research group made', name=name)
        return Response(self._data(g), status=201)

    def partial_update(self, request, pk=None):
        _require_admin(request)
        g = ResearchGroup.objects.filter(pk=pk).first()
        if g is None:
            raise ValidationError({'detail': 'No such group.'})
        name = (request.data.get('name') or '').strip()[:120]
        if name and name != g.name:
            audit(request.user, 'research group renamed', changes={'name': [g.name, name]})
            g.name = name
            g.save()
        return Response(self._data(g))

    def destroy(self, request, pk=None):
        """The group goes; its people and projects stay, in no group (the whole lab)."""
        _require_admin(request)
        g = ResearchGroup.objects.filter(pk=pk).first()
        if g is None:
            raise ValidationError({'detail': 'No such group.'})
        audit(request.user, 'research group removed', name=g.name)
        g.delete()
        return Response(status=204)

    @action(detail=False, methods=['post'])
    def project(self, request):
        """{project, group}: puts a project in a group (or in none, group empty)."""
        _require_admin(request)
        p = Project.objects.filter(pk=request.data.get('project')).first()
        if p is None:
            raise ValidationError({'project': 'No such project.'})
        g = _group(request.data.get('group'))
        old = p.group.name if p.group else None
        p.group = g
        p.save(update_fields=['group'])
        audit(request.user, 'project moved to a research group', project=p, changes={'group': [old, g.name if g else None]})
        return Response({'project': p.id, 'group': g.id if g else None})
