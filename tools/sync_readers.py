"""
sync_readers.py - copy the instrument readers from the desktop programs into the notebook backend.

    python tools/sync_readers.py            # copies from the sibling folders on the Desktop
    python tools/sync_readers.py --check    # only reports which copies differ from their originals

The readers are copied unchanged (the notebook adds their folder to sys.path, so their own imports keep working).
After fixing a reader in LC viewer or Xpectra, run this again, run the backend tests, and commit the copies.
The source folders can be moved with the environment variables LC_VIEWER_DIR and XPECTRA_DIR.
"""
import filecmp
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESKTOP = os.path.dirname(HERE)
OUT = os.path.join(HERE, 'backend', 'labcore')

SOURCES = {
    'lc': (os.environ.get('LC_VIEWER_DIR', os.path.join(DESKTOP, 'LC_viewer_project')),
           ['datasources.py', 'lcd_reader.py', 'bruker_baf.py', 'bruker_uv.py', 'bruker_yep.py', 'shimadzu_qgd.py',
            'pda_tools.py', 'peak_tools.py', 'advisor_core.py', 'formula.py', 'library.py']),
    'spectra': (os.environ.get('XPECTRA_DIR', os.path.join(DESKTOP, 'Xpectra_project')),
                ['cary_reader.py', 'other_formats.py', 'spectra.py', 'fitting.py']),
}


def write_origin(src_dir, dst_dir):
    """ORIGIN.txt: which program version and commit the copies come from (version.py is not copied: both programs
    have one, and the two would shadow each other on sys.path)."""
    version = '?'
    try:
        with open(os.path.join(src_dir, 'version.py'), encoding='utf-8') as f:
            m = re.search(r"__version__\s*=\s*['\"]([^'\"]+)", f.read())
            version = m.group(1) if m else '?'
    except OSError:
        pass
    try:
        commit = subprocess.run(['git', '-C', src_dir, 'log', '-1', '--format=%h %s'], capture_output=True, text=True,
                                check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        commit = '?'
    with open(os.path.join(dst_dir, 'ORIGIN.txt'), 'w', encoding='utf-8') as f:
        f.write(f'Copied by tools/sync_readers.py from {os.path.basename(src_dir)}\n'
                f'version {version}\ncommit {commit}\n'
                'Do not edit these copies: fix the reader in its program, then run the sync again.\n')


def main(check=False):
    differ = 0
    for sub, (src_dir, names) in SOURCES.items():
        if not os.path.isdir(src_dir):
            print(f'missing source folder: {src_dir}')
            differ += 1
            continue
        dst_dir = os.path.join(OUT, sub)
        os.makedirs(dst_dir, exist_ok=True)
        if not check:
            write_origin(src_dir, dst_dir)
        for n in names:
            src, dst = os.path.join(src_dir, n), os.path.join(dst_dir, n)
            same = os.path.exists(dst) and filecmp.cmp(src, dst, shallow=False)
            if same:
                continue
            differ += 1
            if check:
                print(f'differs: {sub}/{n}')
            else:
                shutil.copy2(src, dst)
                print(f'copied:  {sub}/{n}')
    if not differ:
        print('readers up to date')
    return 1 if (check and differ) else 0


if __name__ == '__main__':
    sys.exit(main('--check' in sys.argv))
