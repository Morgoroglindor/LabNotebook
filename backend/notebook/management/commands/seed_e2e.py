"""python manage.py seed_e2e: the users of the browser tests (frontend/e2e), with the password in E2E_PASSWORD.
Only for the throwaway test database the tests start; refuses to run against anything else."""
import os

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = 'Create the users of the browser tests (test database only)'

    def handle(self, *args, **options):
        name = str(settings.DATABASES['default'].get('NAME', ''))
        if 'e2e' not in name:
            raise CommandError(f'Not the browser-test database ({name}): refusing to add test users.')
        pw = os.environ.get('E2E_PASSWORD')
        if not pw:
            raise CommandError('Set E2E_PASSWORD.')
        User = get_user_model()
        for username, first, last, staff in (('ana', 'Ana', 'Lima', True), ('bruno', 'Bruno', 'Costa', False)):
            u, _ = User.objects.get_or_create(username=username, defaults=dict(first_name=first, last_name=last, is_staff=staff))
            u.set_password(pw)
            u.save()
        self.stdout.write('browser-test users ready')
