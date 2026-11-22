"""
Personal access keys for the desktop programs: `Authorization: Key <key>`. A key acts as its user (same projects,
same rights); it is stored as SHA-256 only and can be revoked at any time.
"""
import datetime
import hashlib
import secrets

from django.utils import timezone
from rest_framework import authentication, exceptions

from .models import ApiKey


KEY_LIFE = datetime.timedelta(days=365)


def new_key(user, name):
    """Make a key; returns (ApiKey, the key itself, shown once)."""
    raw = 'lnk_' + secrets.token_urlsafe(32)
    k = ApiKey.objects.create(user=user, name=name[:80], prefix=raw[:8], key_hash=hashlib.sha256(raw.encode()).hexdigest(),
                              expires_at=timezone.now() + KEY_LIFE)
    return k, raw


class ApiKeyAuthentication(authentication.BaseAuthentication):
    keyword = 'Key'

    def authenticate(self, request):
        header = authentication.get_authorization_header(request).decode('latin-1').split()
        if len(header) != 2 or header[0] != self.keyword:
            return None
        k = ApiKey.objects.select_related('user').filter(key_hash=hashlib.sha256(header[1].encode()).hexdigest(),
                                                         revoked_at__isnull=True).first()
        if k is None or not k.user.is_active:
            raise exceptions.AuthenticationFailed('Unknown or revoked access key.')
        from .models import account_ended, supervised
        if supervised(k.user):                                          # made before the account became one
            raise exceptions.AuthenticationFailed('Undergraduate and visitor accounts do not use access keys.')
        if account_ended(k.user):
            raise exceptions.AuthenticationFailed('This account has reached its end date.')
        if k.expires_at and k.expires_at <= timezone.now():
            raise exceptions.AuthenticationFailed('This access key has expired: make a new one on the notebook (your account page).')
        ApiKey.objects.filter(pk=k.pk).update(last_used_at=timezone.now())
        return k.user, k

    def authenticate_header(self, request):
        return self.keyword
