"""
Reading uploaded instrument files. Small files are read while the upload waits; large ones (a 500 MB LC-MS folder
can take minutes) are read in a background thread, the dataset showing "being read" until then. Files left half-read
by a restart are read again by `python manage.py read_pending` (run when the server starts).
"""
import logging
import os
import shutil
import tempfile
import threading

from django.conf import settings
from django.db import close_old_connections

from . import derived, instruments
from .models import Dataset

log = logging.getLogger('notebook')


def read_now(ds, path, hint):
    """Read the file at path into the dataset (fields and derived data); returns the reader's result or None."""
    try:
        r = instruments.read_file(path, ds.original_name, hint)
    except instruments.ReadError as e:
        ds.status, ds.error, ds.summary, ds.preview, ds.reader = Dataset.FAILED, str(e)[:2000], {}, {}, ''
        return None
    except Exception as e:                                       # never lose an upload to a reader bug
        log.exception('reading %s', ds.original_name)
        ds.status, ds.error, ds.summary, ds.preview, ds.reader = Dataset.FAILED, f'{type(e).__name__}: {e}', {}, {}, ''
        return None
    ds.status, ds.error = Dataset.PARSED, ''
    ds.technique, ds.reader, ds.summary, ds.preview = r.technique, r.reader, r.summary, r.preview
    return r


def save_derived(ds, result):
    if result is None:
        return
    try:
        derived.save(ds, result)
    except Exception:                                            # the viewers rebuild it on demand
        log.exception('saving the data of %s', ds.original_name)


def read_stored(ds_id):
    """Read a dataset's stored raw file (background thread, or read_pending)."""
    ds = Dataset.objects.select_related('project', 'experiment__project', 'sample__project').get(pk=ds_id)
    tmp = tempfile.mkdtemp(prefix='read_')
    try:
        path = os.path.join(tmp, ds.original_name)
        with ds.file.open('rb') as src, open(path, 'wb') as out:
            shutil.copyfileobj(src, out)
        result = read_now(ds, path, ds.hint)
        ds.save()
        save_derived(ds, result)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return ds


def read_later(ds_id):
    """Read in a thread of this process; the upload returns at once."""
    def run():
        try:
            read_stored(ds_id)
        except Exception:
            log.exception('background reading of dataset %s', ds_id)
            Dataset.objects.filter(pk=ds_id, status=Dataset.READING).update(status=Dataset.FAILED, error='Reading failed: see the server log')
        finally:
            close_old_connections()
    threading.Thread(target=run, name=f'read-dataset-{ds_id}', daemon=True).start()


def in_background(size):
    return getattr(settings, 'READ_IN_BACKGROUND', True) and size > settings.BACKGROUND_READ_MB * 1024 * 1024
