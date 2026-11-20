"""
The data of an uploaded file as its reader read it (numpy arrays + a little JSON), kept next to the raw file
(Dataset.derived, a compressed .npz) so the LC viewer and Xpectra pages can ask for any wavelength, time or scan
without reading the raw file again. It can always be made again from the raw file (load() does so when it is missing,
e.g. for files uploaded before it existed, or after a reader update with "Read again").
"""
import io
import json
import os
import shutil
import tempfile
import threading
from collections import OrderedDict

import numpy as np
from django.core.files.base import ContentFile

from . import instruments

_CACHE = OrderedDict()           # (dataset id, derived file name) -> (arrays, meta); a few recent files in memory
_CACHE_SIZE = 6
_LOCK = threading.Lock()


def save(ds, result):
    """Store result.arrays / result.meta as the dataset's derived file (the dataset must be saved, to have an id)."""
    if not result.arrays:
        return
    buf = io.BytesIO()
    np.savez_compressed(buf, __meta__=np.array(json.dumps(result.meta)), **result.arrays)
    if ds.derived:
        ds.derived.delete(save=False)
    ds.derived.save('data.npz', ContentFile(buf.getvalue()), save=False)
    ds.save(update_fields=['derived'])


def load(ds):
    """(arrays, meta) of a dataset, from memory, the derived file, or by reading the raw file again."""
    if not ds.derived or not ds.derived.storage.exists(ds.derived.name):
        rebuild(ds)
    key = (ds.pk, ds.derived.name)
    with _LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
    with ds.derived.open('rb') as f:
        z = np.load(io.BytesIO(f.read()), allow_pickle=False)
        arrays = {k: z[k] for k in z.files if k != '__meta__'}
        meta = json.loads(str(z['__meta__']))
    with _LOCK:
        _CACHE[key] = (arrays, meta)
        while len(_CACHE) > _CACHE_SIZE:
            _CACHE.popitem(last=False)
    return arrays, meta


def rebuild(ds):
    tmp = tempfile.mkdtemp(prefix='derive_')
    try:
        path = os.path.join(tmp, ds.original_name)
        with ds.file.open('rb') as src, open(path, 'wb') as out:
            shutil.copyfileobj(src, out)
        result = instruments.read_file(path, ds.original_name, 'lc' if ds.technique == 'lc' else 'auto')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    save(ds, result)
