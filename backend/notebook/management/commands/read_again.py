"""python manage.py read_again [--technique uv-vis] [--failed] [--dry-run]: read stored instrument files again with
the readers the notebook has now (after a sync brought a reader fix). Each file whose reading changed is in the audit
trail ('data file read again', by this command). The raw files are not touched."""
from django.core.management.base import BaseCommand

from notebook.models import Dataset, audit
from notebook.reading import read_stored


class Command(BaseCommand):
    help = 'Read stored instrument files again with the current readers'

    def add_arguments(self, parser):
        parser.add_argument('--technique', help='only files read as this technique (uv-vis, lc, ...)')
        parser.add_argument('--failed', action='store_true', help='only files no reader could read')
        parser.add_argument('--dry-run', action='store_true', help='say which files, read none')

    def handle(self, *args, technique=None, failed=False, dry_run=False, **options):
        qs = Dataset.objects.exclude(status=Dataset.READING).order_by('pk')
        if technique:
            qs = qs.filter(technique=technique)
        if failed:
            qs = qs.filter(status=Dataset.FAILED)
        changed = 0
        files = list(qs.values_list('pk', 'original_name', 'technique', 'reader', 'status'))
        for pk, name, before_t, before_r, before_s in files:
            if dry_run:
                self.stdout.write(f'{name}: {before_t} / {before_s}')
                continue
            ds = read_stored(pk)
            if (ds.technique, ds.reader, ds.status) != (before_t, before_r, before_s):
                changed += 1
                audit(None, 'data file read again', dataset=ds, name=name, by='read_again',
                      **{'from': f'{before_t} / {before_r} / {before_s}', 'to': f'{ds.technique} / {ds.reader} / {ds.status}'})
            self.stdout.write(f'{name}: {before_t} -> {ds.technique} ({ds.status})')
        self.stdout.write(f'{len(files)} file(s){"" if dry_run else f" read again, {changed} changed"}')
