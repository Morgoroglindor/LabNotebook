# Lab notebook

A web electronic lab notebook (ELN) for the research group, used in the browser after logging in. It ties together
the lab's own programs:

| Program | What the notebook uses from it |
|---|---|
| **LC viewer** | its readers (`.lcd`, `.qgd`, ANDI `.cdf`, mzML, OpenLab `.dx`, LabSolutions ASCII, CSV) and peak integration |
| **Xpectra** | its readers (Cary `.DSW/.BSW/.BSK`, Eclipse `.FBSW/.FDSW`, JASCO, JCAMP, SPC, OPUS, WDF, XRD, kinetics tables), λmax and peaks |
| **Kekulex** | its web drawing app (RDKit.js), embedded as the structure / reaction editor; drawings are Kekulex `.sed` JSON |

## What it does (phase 1)

- **Login** with accounts made by a lab administrator (`/admin/`). Projects have **owners**, **members** (read and write)
  and **viewers** (read only).
- **Projects → experiments** (`AB-001`, `AB-002` …) with a title, status, rich text notes and a **Kekulex drawing**.
  Every save is kept as a version (saves by the same person within 10 minutes are one version); old versions can be
  viewed and are never changed. If two people edit at once, the second save is refused instead of overwriting.
- **Samples**: `AB-001-1` for products of experiment AB-001 (made straight from a molecule in the drawing: SMILES and
  InChIKey come with it), `AB-S001` for samples of the project itself (bought, isolated, standards).
- **Instrument files** uploaded to a sample (vendor folders such as Agilent `.D` / Waters `.raw` as a `.zip`). The raw
  file is stored unchanged (with its SHA-256), the matching reader reads it, and the file **opens with the look of
  the program that reads it**:
  - **LC viewer page** (wine accent): wavelength slider beside the chromatogram (baseline-corrected, integrated peaks
    filled and labelled with their times, %B gradient on its own axis with the guide to the cursor), the UV-vis
    spectrum at the cursor with its maxima marked, the MS chromatogram and the mass spectrum at the cursor, the peak
    table. Click a chromatogram to move the cursor, the spectrum to change the wavelength.
  - **Xpectra page** (blue accent): the Spectra tree (series with their scans, tick boxes, colour squares, baselines
    hidden), the stored details of a scan, Overlay / Normalize / Stack, the solvent cutoff shaded, the λ cursor, the
    peak table, and a Kinetics tab (value at λ against time per series).
  The parsed data is kept next to the raw file (`Dataset.derived`, .npz) so these pages answer at once; it is rebuilt
  from the raw file whenever needed. A file no reader understands is still kept, with the reason.
- **Stoichiometry** under the drawing: Kekulex's grid (limiting reagent, equivalents, mass / volume / molarity / density /
  purity, expected mass, yield), computed with the same rules as Kekulex's `stoich.py`; reactants and products come
  from the reaction arrow. Stored with the experiment and its versions.
- **Structure search** per project (exact molecule or substructure, SMILES / SMARTS), with RDKit.js in the browser;
  matches drawn with the hit highlighted.
- **Light / dark / follow-system** theme (the ◐ button), as in the desktop programs.
- Search experiments by title, SMILES or InChIKey.

## Folders

```
backend/            Django + Django REST framework (Python 3.13)
  config/           settings (all server-specific values come from environment variables)
  notebook/         models, API, permissions, admin, tests
    instruments/    upload pipeline: picks LC viewer's or Xpectra's reader, makes summary + plot preview
  labcore/lc/       copies of LC viewer's readers      (tools/sync_readers.py; do not edit here)
  labcore/spectra/  copies of Xpectra's readers         (idem)
frontend/           React + TypeScript (Vite)
  src/pages/        projects, project, experiment, sample pages
  src/components/   rich text editor (TipTap), Kekulex frame, Plotly plots, dataset view
  public/kekulex/   copy of Kekulex's web app + bridge  (tools/sync_kekulex.mjs; do not edit here)
tools/              sync scripts, the Kekulex bridge
deploy/             Caddy (HTTPS + routing), web image, backup script
docker-compose.yml  the server: PostgreSQL + backend + Caddy
```

## Run it on this PC

Once:

```
cd backend
py -3.13 -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python manage.py migrate
.venv\Scripts\python manage.py createsuperuser
cd ..\frontend
npm install
```

Then, in two terminals:

```
backend\.venv\Scripts\python backend\manage.py runserver 127.0.0.1:8000
npm --prefix frontend run dev
```

Open http://localhost:5173. Locally the database is `backend/db.sqlite3` and uploads go to `backend/media/`.

Tests: `cd backend` then `.venv\Scripts\python -m pytest`. Set `NB_SAMPLES` to a folder of real instrument files
(searched recursively for `NeoBn_2.lcd`, an `.FBSW`, a `.BSK` …) to also run the real-file tests.
Type check of the browser app: `npm --prefix frontend run build`.

## When a reader or Kekulex changes

```
python tools/sync_readers.py          copies LC viewer / Xpectra readers into backend/labcore (--check: only compare)
node tools/sync_kekulex.mjs           copies Kekulex's web app into frontend/public/kekulex and adds the bridge
```

Run the tests, commit the copies. Files already uploaded can be read again from their page ("Read again"). Each
dataset records which reader version read it (`LC viewer 1.4.1 (fe5efe1)`).

## Put it on a cloud server

Any Linux VM with 2 GB+ RAM (Hetzner, DigitalOcean, AWS Lightsail …), Docker installed, a domain name pointing at it,
ports 80 and 443 open.

```
git clone <this repository> /opt/labnotebook && cd /opt/labnotebook
cp .env.example .env            # fill in DOMAIN, DJANGO_SECRET_KEY, POSTGRES_PASSWORD
docker compose up -d --build
docker compose exec backend python manage.py createsuperuser
```

Caddy gets the HTTPS certificate by itself. Then make accounts at `https://<domain>/admin/`.

### Trying the server setup on this PC

Docker Engine is installed in the Debian WSL distribution (no Docker Desktop). With a `.env` holding `DOMAIN=localhost`
plus the two secrets:

```
wsl -d Debian -u root --cd /mnt/c/Users/alexa/Desktop/LabNotebook_project -- docker compose up -d --build
wsl -d Debian -u root --cd /mnt/c/Users/alexa/Desktop/LabNotebook_project -- docker compose exec backend python manage.py createsuperuser
```

Then open https://localhost (Caddy makes its own test certificate there: the browser warns once). WSL stops Debian,
and Docker with it, when no Windows program is attached to it, so keep a terminal open on it while testing
(`wsl -d Debian`). Stop the stack with `docker compose down` (the data stays in the Docker volumes);
`docker compose down -v` also deletes the test data.

**Backups**: `deploy/backup.sh` every night from cron (database + uploaded files, 14 days kept), then copy `backups/`
off the server. Uploaded files can instead go to S3-compatible storage (`S3_*` in `.env`).

## Next steps

1. Reading large files in a background job instead of while the upload waits.
2. PDF export of an experiment (text, drawing, stoichiometry, plots), signing / locking finished entries.
3. Images and attachments inside the notes; experiment templates.
4. Overlaying runs of several files (several chromatograms, or spectra from several files) on one page.
5. NMR prediction and 3D from Kekulex (need RDKit with conformers on the server).
