"""Logging in safely on a notebook that is reachable from the internet:
  - every try is recorded (LoginAttempt); 5 wrong ones for an account, or 20 from one address, within 15 minutes
    block further tries until 15 minutes after the first of them; a correct login, or an administrator, unblocks
  - two-step login (optional, per person): after the password, a code from an authenticator app (Google
    Authenticator, Microsoft Authenticator, Aegis ...), or one of 10 single-use recovery codes
  - the /admin site logs in through the notebook's own login, so the same limits and codes apply there
"""
import base64
import datetime
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from django.contrib.auth import authenticate, login
from django.contrib.auth.models import User
from django.shortcuts import redirect
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import LoginAttempt, TwoFactor, audit, notify

WINDOW = datetime.timedelta(minutes=15)
MAX_PER_ACCOUNT = 5
MAX_PER_ADDRESS = 20
_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'


# ------------------------------------------------------------------------------------------------------ TOTP codes
def new_secret():
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip('=')


def code_at(secret, step):
    key = base64.b32decode(secret + '=' * (-len(secret) % 8))
    h = hmac.new(key, struct.pack('>Q', step), hashlib.sha1).digest()
    o = h[-1] & 15
    return f'{(struct.unpack(">I", h[o:o + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}'


def _norm(code):
    return ''.join(ch for ch in str(code or '').lower() if ch.isalnum())


def check_code(tf, code):
    """'app' for a current app code (30 s steps, one step of clock difference allowed, each code once), 'recovery'
    for an unused recovery code (then used up), else None."""
    c = _norm(code)
    if len(c) == 6 and c.isdigit():
        now = int(time.time() // 30)
        for step in (now - 1, now, now + 1):
            if step > tf.last_step and hmac.compare_digest(code_at(tf.secret, step), c):
                tf.last_step = step
                tf.save(update_fields=['last_step'])
                return 'app'
        return None
    h = hashlib.sha256(c.encode()).hexdigest()
    if h in tf.recovery:
        tf.recovery = [x for x in tf.recovery if x != h]
        tf.save(update_fields=['recovery'])
        return 'recovery'
    return None


def recovery_codes():
    return ['-'.join(''.join(secrets.choice(_ALPHABET) for _ in range(4)) for _ in range(2)) for _ in range(10)]


def is_on(user):
    tf = TwoFactor.objects.filter(user=user).first()
    return bool(tf and tf.enabled_at)


# ----------------------------------------------------------------------------------------------------- the limits
def client_ip(request):
    """The visitor's address: from Cloudflare (the tester link), else Caddy's X-Forwarded-For, else the connection."""
    m = request.META
    return (m.get('HTTP_CF_CONNECTING_IP') or (m.get('HTTP_X_FORWARDED_FOR') or '').split(',')[0].strip()
            or m.get('REMOTE_ADDR') or '')[:64]


def _failures(**where):
    """Wrong tries within the window; for an account, only those after its last success (or unblock)."""
    q = LoginAttempt.objects.filter(at__gte=timezone.now() - WINDOW, **where)
    if 'username__iexact' in where:
        last_ok = q.filter(ok=True).order_by('-at').values_list('at', flat=True).first()
        if last_ok:
            q = q.filter(at__gt=last_ok)
    return q.filter(ok=False).exclude(reason='blocked')


def blocked_minutes(username, ip=''):
    """Minutes until tries are allowed again (0: allowed now)."""
    checks = [(_failures(username__iexact=username), MAX_PER_ACCOUNT)]
    if ip:
        checks.append((_failures(ip=ip), MAX_PER_ADDRESS))
    for fails, limit in checks:
        if fails.count() >= limit:
            start = fails.order_by('at')[0].at
            return max(1, int(((start + WINDOW) - timezone.now()).total_seconds() // 60) + 1)
    return 0


def record(request, username, ok, reason='', user=None):
    return LoginAttempt.objects.create(username=username[:150], user=user, ok=ok, reason=reason, ip=client_ip(request),
                                       user_agent=request.META.get('HTTP_USER_AGENT', '')[:300])


def _warn_if_now_blocked(username):
    if _failures(username__iexact=username).count() == MAX_PER_ACCOUNT:
        known = User.objects.filter(username__iexact=username).exists()
        for admin in User.objects.filter(is_staff=True, is_active=True):
            notify(admin, None, 'login-blocked',
                   f'Logins for “{username}”{"" if known else " (no such account)"} blocked for 15 minutes after '
                   f'{MAX_PER_ACCOUNT} wrong tries. See Status.')


# ------------------------------------------------------------------------------------------------------- the views
@api_view(['POST'])
@permission_classes([AllowAny])
def login_view(request):
    """{username, password[, code]} -> {user}; {two_factor: true} when the password is right and a code is needed."""
    from .serializers import UserSerializer
    username = (request.data.get('username') or '').strip()
    wait = blocked_minutes(username, client_ip(request))
    if wait:
        record(request, username, False, 'blocked')
        return Response({'detail': f'Too many wrong tries. Try again in {wait} minute{"s" if wait > 1 else ""}, '
                                   'or ask a lab administrator to unblock the account.'},
                        status=status.HTTP_429_TOO_MANY_REQUESTS)
    user = authenticate(request, username=username, password=request.data.get('password', ''))
    if user is None:
        record(request, username, False, 'password')
        _warn_if_now_blocked(username)
        return Response({'detail': 'Wrong user name or password.'}, status=status.HTTP_400_BAD_REQUEST)
    tf = TwoFactor.objects.filter(user=user, enabled_at__isnull=False).first()
    if tf is not None:
        code = request.data.get('code')
        if not code:
            return Response({'two_factor': True})                  # the password was right: now the code
        how = check_code(tf, code)
        if how is None:
            record(request, username, False, 'code', user)
            _warn_if_now_blocked(username)
            return Response({'detail': 'Wrong or expired code.', 'two_factor': True}, status=status.HTTP_400_BAD_REQUEST)
        if how == 'recovery':
            audit(user, 'recovery code used', left=len(tf.recovery))
    login(request, user)
    record(request, username, True, '', user)
    audit(user, 'login')
    return Response({'user': UserSerializer(user).data})


@api_view(['GET', 'POST', 'DELETE'])
def two_factor(request):
    """Your own two-step login. GET: is it on. POST {}: start setting it up (a new secret, shown as a QR code).
    POST {code}: confirm with a code from the app; returns the 10 recovery codes (shown once). DELETE {password}: off."""
    if request.auth is not None:
        raise PermissionDenied('Change two-step login on the notebook page, logged in.')
    u = request.user
    tf = TwoFactor.objects.filter(user=u).first()
    if request.method == 'GET':
        on = bool(tf and tf.enabled_at)
        return Response(dict(enabled=on, enabled_at=tf.enabled_at if on else None, recovery_left=len(tf.recovery) if on else 0))
    if request.method == 'DELETE':
        if not u.check_password(request.data.get('password') or ''):
            raise ValidationError({'password': 'Wrong password.'})
        TwoFactor.objects.filter(user=u).delete()
        audit(u, 'two-step login off')
        return Response(dict(enabled=False))
    code = request.data.get('code')
    if not code:                                                   # start, or start again before confirming
        if tf and tf.enabled_at:
            raise ValidationError({'detail': 'Two-step login is already on. Turn it off first to move it to another phone.'})
        secret = new_secret()
        TwoFactor.objects.update_or_create(user=u, defaults=dict(secret=secret, enabled_at=None, recovery=[], last_step=0))
        issuer = 'Lab notebook'
        uri = f'otpauth://totp/{quote(issuer)}:{quote(u.username)}?secret={secret}&issuer={quote(issuer)}&digits=6&period=30'
        return Response(dict(secret=secret, uri=uri))
    if tf is None or tf.enabled_at:
        raise ValidationError({'detail': 'Start the set-up first.'})
    if check_code(tf, code) != 'app':
        raise ValidationError({'code': "That code does not match: use the newest code, and check the phone's clock."})
    codes = recovery_codes()
    tf.recovery = [hashlib.sha256(_norm(c).encode()).hexdigest() for c in codes]
    tf.enabled_at = timezone.now()
    tf.save()
    audit(u, 'two-step login on')
    return Response(dict(enabled=True, recovery_codes=codes))


def browser(ua):
    """'Chrome · Android' from a user agent."""
    ua = ua or ''
    name = next((n for k, n in (('Edg/', 'Edge'), ('OPR/', 'Opera'), ('Firefox/', 'Firefox'), ('Chrome/', 'Chrome'),
                                ('Safari/', 'Safari'), ('python', 'Program')) if k in ua), 'Other' if ua else '')
    system = next((n for k, n in (('Android', 'Android'), ('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Windows', 'Windows'),
                                  ('Mac OS', 'Mac'), ('Linux', 'Linux')) if k in ua), '')
    return ' · '.join(x for x in (name, system) if x)


def logins_for_status(limit=50):
    """For the Status page: the latest tries, wrong ones in the last day, accounts blocked now."""
    names = set(LoginAttempt.objects.filter(at__gte=timezone.now() - WINDOW, ok=False).values_list('username', flat=True))
    return dict(
        failed_24h=LoginAttempt.objects.filter(at__gte=timezone.now() - datetime.timedelta(days=1), ok=False).exclude(reason='blocked').count(),
        blocked=sorted(n for n in names if blocked_minutes(n)),
        recent=[dict(at=a.at, username=a.username, ok=a.ok, reason=a.reason, ip=a.ip, browser=browser(a.user_agent))
                for a in LoginAttempt.objects.all()[:limit]])


def unblock(request, username):
    LoginAttempt.objects.create(username=username, ok=True, reason='unblocked', ip=client_ip(request),
                                user_agent=f'unblocked by {request.user.username}')
    audit(request.user, 'login unblocked', username=username)


def admin_login(request, extra_context=None):
    """The /admin site's login page: the notebook's own (limits and two-step codes), then back to /admin."""
    nxt = request.GET.get('next') or '/admin/'
    if not nxt.startswith('/'):
        nxt = '/admin/'
    if request.user.is_authenticated and request.user.is_staff:
        return redirect(nxt)
    return redirect('/login?next=' + quote(nxt))
