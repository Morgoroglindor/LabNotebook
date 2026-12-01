"""
instruments - read an uploaded instrument file with the readers of LC viewer and Xpectra (copied into labcore/).

    result = instruments.read_file(path, original_name, hint='auto')
    result.technique, result.reader, result.summary, result.preview

hint: 'auto' (by the file), 'lc' (chromatography), 'spectrum', 'cv' (a potential sweep) or 'plate' (a plate reader). Raises ReadError with a message for the user when no
reader can read the file; the upload is then kept as a stored file (status 'failed') so nothing is lost.
"""
import os
import sys
import zipfile
from dataclasses import dataclass, field

LABCORE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'labcore')
for _sub in ('lc', 'spectra'):                    # the readers import each other by plain module name
    _p = os.path.join(LABCORE, _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)


class ReadError(Exception):
    pass


@dataclass
class Result:
    technique: str
    reader: str
    summary: dict = field(default_factory=dict)
    preview: dict = field(default_factory=dict)
    arrays: dict = field(default_factory=dict)      # numpy arrays for the interactive viewers (saved as .npz)
    meta: dict = field(default_factory=dict)        # JSON-able details that go with them


LC_EXT = ('.lcd', '.qgd', '.cdf', '.mzml')                       # only LC viewer reads these
SPECTRA_EXT = ('.dsw', '.bsw', '.bsk', '.fbsw', '.fdsw', '.jws', '.spc', '.spa', '.jdx', '.jcamp', '.xrdml', '.ras',
               '.rasx', '.uxd', '.brml', '.wdf', '.sp', '.xlsx')  # only Xpectra reads these
SHARED_EXT = ('.csv', '.txt', '.tsv', '.dat', '.asc', '.dx')     # both could: decided by the content
# .dx is an Agilent OpenLab file for LC viewer but a JCAMP-DX spectrum for Xpectra: both are tried.


def origin(sub):
    """'LC viewer 1.4.1 (fe5efe1)' from the ORIGIN.txt written by tools/sync_readers.py."""
    try:
        with open(os.path.join(LABCORE, sub, 'ORIGIN.txt'), encoding='utf-8') as f:
            lines = f.read().splitlines()
        version = lines[1].split(' ', 1)[1]
        commit = lines[2].split(' ')[1]
        return f'{version} ({commit})'
    except (OSError, IndexError):
        return '?'


FOLDER_EXT = ('.d', '.raw')                                      # vendor data folders: uploaded as a .zip
MAX_UNZIPPED = 8 * 1024 ** 3


def _unzip(path):
    """Extract a .zip next to it, refusing names that leave the folder and archives that unpack to more than 8 GB."""
    out = os.path.join(os.path.dirname(path), 'unzipped')
    with zipfile.ZipFile(path) as z:
        if sum(i.file_size for i in z.infolist()) > MAX_UNZIPPED:
            raise ReadError('The zip unpacks to more than 8 GB')
        root = os.path.realpath(out)
        for i in z.infolist():
            target = os.path.realpath(os.path.join(out, i.filename))
            if not target.startswith(root + os.sep) and target != root:
                raise ReadError(f'Unsafe name in the zip: {i.filename}')
        z.extractall(out)
    return out


def _zip_target(folder):
    """The data inside an unzipped upload: a Bruker NMR experiment (acqus and pdata), a vendor folder (.D / .raw / .d)
    if there is one, else its only file."""
    from .nmr import find_bruker
    bruker = find_bruker(folder)
    if bruker:
        return bruker
    for dirpath, dirnames, _files in os.walk(folder):
        for d in sorted(dirnames):
            if d.lower().endswith(FOLDER_EXT):
                return os.path.join(dirpath, d)
    files = [os.path.join(dp, f) for dp, _dn, fs in os.walk(folder) for f in fs if not f.startswith('.')]
    if len(files) == 1:
        return files[0]
    raise ReadError('The zip holds no .D / .raw / .d data folder and more than one file: upload the files one by one')


def read_file(path, original_name, hint='auto'):
    from . import electrochem, lc, nmr, plate, spectra           # numpy / scipy load on the first upload only
    ext = os.path.splitext(original_name)[1].lower()
    if ext == '.zip':
        if not zipfile.is_zipfile(path):
            raise ReadError('Not a valid zip file')
        target = _zip_target(_unzip(path))
        name = os.path.basename(os.path.normpath(target))
        if os.path.isdir(target):
            if nmr.is_bruker(target):
                return nmr.read_bruker(target, name)
            return lc.read(target, name)
        return read_file(target, name, hint)
    tries = []
    if ext == '.jdf':
        raise ReadError('JEOL .jdf files are not read: export the processed spectrum from Delta as JCAMP-DX (.jdx)')
    if hint == 'nmr':
        tries = [nmr.read_jcamp]
    elif hint == 'auto' and ext in ('.jdx', '.dx', '.jcamp') and nmr.is_jcamp_nmr(path):
        tries = [nmr.read_jcamp]
    elif hint == 'cv':
        tries = [electrochem.read]
    elif hint == 'plate':
        tries = [plate.read]
    elif hint not in ('lc', 'spectrum') and (ext in electrochem.EC_EXT or (ext in SHARED_EXT and electrochem.claims(path, ext))):
        tries = [electrochem.read, spectra.read, lc.read]
    elif hint not in ('lc', 'spectrum') and plate.claims(path, ext):
        tries = [plate.read, spectra.read, lc.read]
    elif hint == 'lc':
        tries = [lc.read]
    elif hint == 'spectrum':
        tries = [spectra.read]
    elif ext in LC_EXT:
        tries = [lc.read]
    elif ext in SPECTRA_EXT:
        tries = [spectra.read]
    elif ext in SHARED_EXT:
        tries = [lc.read, spectra.read] if lc.claims(path, ext) else [spectra.read, lc.read]
    else:
        tries = [spectra.read, lc.read]                          # OPUS files end in .0, .1 ...; other names: try both
    errors = []
    for fn in tries:
        try:
            return fn(path, original_name)
        except ReadError as e:
            errors.append(str(e))
        except Exception as e:                                   # a reader failing on an odd file: report, keep going
            errors.append(f'{type(e).__name__}: {e}')
    raise ReadError(' / '.join(errors) or 'No reader for this file type')
