"""python manage.py read_pending: read the uploads a restart left half-read (status 'being read'); library documents
whose OCR a restart stopped are put back, to be read again from the library page (a long OCR would hold up the start)."""
from django.core.management.base import BaseCommand

from notebook.models import Dataset, KnowledgeDoc
from notebook.reading import read_stored


class Command(BaseCommand):
    help = 'Read instrument files left unread by a restart'

    def handle(self, *args, **options):
        pending = list(Dataset.objects.filter(status=Dataset.READING).values_list('pk', flat=True))
        for pk in pending:
            ds = read_stored(pk)
            self.stdout.write(f'{ds.original_name}: {ds.status}')
        self.stdout.write(f'{len(pending)} file(s) read')
        stopped = 0
        for doc in KnowledgeDoc.objects.filter(status__in=['reading', 'analysing']):
            ocr = doc.status == 'reading'
            doc.status = 'read' if doc.text.strip() else 'stored'
            doc.error = (f'The server restarted while {"the scanned pages" if ocr else "the AI"} read it: press '
                         f'{"🔍 Read scanned pages" if ocr else "✦ Let the AI read it"} again.')
            doc.save(update_fields=['status', 'error'])
            stopped += 1
        if stopped:
            self.stdout.write(f'{stopped} library document(s) put back after a restart')
