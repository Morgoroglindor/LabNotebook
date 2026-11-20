"""python manage.py read_pending: read the uploads a restart left half-read (status 'being read')."""
from django.core.management.base import BaseCommand

from notebook.models import Dataset
from notebook.reading import read_stored


class Command(BaseCommand):
    help = 'Read instrument files left unread by a restart'

    def handle(self, *args, **options):
        pending = list(Dataset.objects.filter(status=Dataset.READING).values_list('pk', flat=True))
        for pk in pending:
            ds = read_stored(pk)
            self.stdout.write(f'{ds.original_name}: {ds.status}')
        self.stdout.write(f'{len(pending)} file(s) read')
