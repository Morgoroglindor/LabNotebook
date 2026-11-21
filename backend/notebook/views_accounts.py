"""Accounts, run from the notebook itself (no need for the /admin site): lab administrators make accounts, with a
first password to hand over and optionally a project to join; deactivate them when someone leaves (their entries and
signatures stay theirs); and reset forgotten passwords. Everyone can change their own password.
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

from .models import ApiKey, Membership, Project, TwoFactor, audit

USERNAME = re.compile(r'^[\w.@+-]{2,150}$')
_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'            # no 0/o, 1/l/i: easy to read out or type from a note


def first_password():
    """A password to hand over (read out, or on paper): three groups of four, e.g. 'k7pm-x3vt-q9ha'."""
    return '-'.join(''.join(secrets.choice(_ALPHABET) for _ in range(4)) for _ in range(3))


def _require_admin(request):
    if not request.user.is_staff:
        raise PermissionDenied('For lab administrators.')
    if request.auth is not None:                         # an access key (desktop programs) does not manage accounts
        raise PermissionDenied('Manage accounts on the notebook page, logged in.')


def _target(request, pk):
    """The account an administrator changes. A superuser (full rights, the Django admin site) is changed only by a
    superuser, so a lab administrator cannot take it over by resetting its password or two-step login."""
    u = User.objects.filter(pk=pk).first()
    if u is None:
        raise ValidationError({'detail': 'No such account.'})
    if u.is_superuser and not request.user.is_superuser:
        raise PermissionDenied("Only a superuser changes a superuser's account.")
    return u


def _revoke_keys(u, why):
    """After an administrator resets someone's login, their access keys stop too (they may be why it was reset)."""
    n = ApiKey.objects.filter(user=u, revoked_at__isnull=True).update(revoked_at=timezone.now())
    return {'keys_revoked': n} if n else {}


def account(u):
    return dict(id=u.id, username=u.username, first_name=u.first_name, last_name=u.last_name, email=u.email,
                name=u.get_full_name() or u.username, is_staff=u.is_staff, is_active=u.is_active, is_superuser=u.is_superuser,
                last_login=u.last_login, date_joined=u.date_joined, two_factor=security.is_on(u),
                blocked=security.blocked_anywhere(u.username),
                projects=[dict(id=m.project_id, code=m.project.code, role=m.role)
                          for m in u.memberships.select_related('project').order_by('project__code')])


class AccountViewSet(viewsets.ViewSet):
    """/api/accounts/: list, create, change (names, e-mail, administrator, active), reset_password."""

    def list(self, request):
        _require_admin(request)
        users = User.objects.prefetch_related('memberships__project').order_by('-is_active', 'username')
        return Response([account(u) for u in users])

    def create(self, request):
        _require_admin(request)
        d = request.data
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
                                         is_staff=bool(d.get('is_staff')))
            if project:
                Membership.objects.create(project=project, user=u, role=role)
            audit(request.user, 'account created', project=project, username=username, name=u.get_full_name(),
                  administrator=u.is_staff, **({'role': role} if project else {}))
        demo = None
        if d.get('demo'):
            from .demo import make_demo_project
            demo = make_demo_project(u)[0].code
        return Response({**account(u), 'password': password, 'demo': demo}, status=201)

    def partial_update(self, request, pk=None):
        _require_admin(request)
        u = _target(request, pk)
        d, changes = request.data, {}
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
        _require_admin(request)
        u = _target(request, pk)
        password = first_password()
        u.set_password(password)
        u.save()
        audit(request.user, 'password reset', username=u.username, **_revoke_keys(u, 'password reset'))
        return Response({**account(u), 'password': password})

    @action(detail=True, methods=['post'])
    def reset_two_factor(self, request, pk=None):
        """Turns off someone's two-step login (a lost phone, no recovery codes left): they log in with the password."""
        _require_admin(request)
        u = _target(request, pk)
        TwoFactor.objects.filter(user=u).delete()
        audit(request.user, 'two-step login reset', username=u.username, **_revoke_keys(u, 'two-step reset'))
        return Response(account(u))

    @action(detail=True, methods=['post'])
    def unblock(self, request, pk=None):
        """Lets someone try to log in again at once after too many wrong tries."""
        _require_admin(request)
        u = User.objects.filter(pk=pk).first()
        if u is None:
            raise ValidationError({'detail': 'No such account.'})
        security.unblock(request, u.username)
        return Response(account(u))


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
