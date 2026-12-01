# Lab notebook

A web electronic lab notebook (ELN) for the research group, used in the browser after logging in. It ties together
the lab's own programs:

| Program | What the notebook uses from it |
|---|---|
| **LC viewer** | its readers (`.lcd`, `.qgd`, ANDI `.cdf`, mzML, OpenLab `.dx`, LabSolutions ASCII, CSV) and peak integration |
| **Xpectra** | its readers (Cary `.DSW/.BSW/.BSK`, Eclipse `.FBSW/.FDSW`, JASCO, JCAMP, SPC, OPUS, WDF, XRD, kinetics tables), λmax and peaks |
| **Kekulex** | its web drawing app (RDKit.js), embedded as the structure / reaction editor; drawings are Kekulex `.sed` JSON |

## What it does (phase 1)

- **Login** with accounts made by a lab administrator (Accounts page). Projects have **owners**, **members** (read and write)
  and **viewers** (read only).
- **Positions** in the lab, in order of seniority: **Admin** > **PI** > **Lab manager** > **Postdoc** > **Graduate** >
  **Technician** > **Undergraduate** > **Visitor**. On top of the project roles, by right:
  - read every project: PI, Postdoc (as viewers where not members);
  - manage accounts: Admin (all); PI and Lab manager the positions below them (new accounts, passwords, two-step,
    blocks, end dates); making admins, PIs and lab managers and deactivating stay with admins;
  - the library: Admin, PI, Lab manager add documents;
  - supervised: Undergraduate and Visitor make no projects, share links or access keys, and a signed entry counts as
    done once someone not supervised approves it (the project's members are told).
  Graduate is the default and what every account could do before; Technician has the same rights. Any account can
  have a **last day** (meant for visitors): after it the account cannot log in, its session ends and its keys stop.
  Set on the Accounts page; the rules are in `backend/notebook/models.py` (Profile). The ❓ Guide has a tutorial for
  each position and project role.
- **Research groups** (Accounts, administrators): when several groups share the notebook, each person and project is
  in one; a PI or postdoc in a group reads that group's projects (and those in no group), a PI or lab manager in a
  group looks after that group's accounts (and those they make join it); new projects join their maker's group.
  Without groups the whole lab is one.
- **Supervision** (👥 in the top bar, PIs and postdocs): a card per person below you in your group: entries of the
  last two weeks, entries to approve, drafts not signed after two weeks, samples without data, last activity, an end
  date coming.
- **Arriving and leaving**: a new account gets a welcome in its 🔔 pointing to its tutorial; a week before an
  account's last day the person and those who look after their account get a 🔔 (checked at most once an hour, when
  someone opens their 🔔); **Hand over** (Accounts) makes a colleague owner of the projects someone owns, before they
  are deactivated.
- **Thesis** (🎓 on the home page): your entries with a reaction from all your projects, put into chapters and
  ordered, compounds numbered per chapter (1.1, 1.2) or through the thesis; one Word file with a title page, each
  chapter's opening text and its compounds' schemes, reagents, procedures and characterisation, and the references
  cited in those entries (ACS style, numbered as first cited). The plan is kept in the browser.
- **Projects → entries** laid out as **pages of a lab notebook**: "＋ New entry for today" opens a page dated today
  ("Experiment of 19 Nov 2026", page number, author) with the usual sections (Aim, Materials and methods, Procedure
  and observations, Results, Conclusion). The **title can change at any time; the day never does**. The project's
  Notebook tab lists the pages by month and day.
- **The text** (rich text, tables, sub/superscript, ~~crossing out~~ for corrections instead of erasing) can hold
  **files in the middle of it** (📎, or paste / drop: images show in the page, other files as cards), **live cards of
  instrument data** from the entry's samples (📈, opening in LC viewer / Xpectra) and **date stamps** (📅) where the work
  of a new day starts — the page offers one when an entry is continued on a later day. An outline of headings, dates,
  files and data sits beside the page.
- **Trace of every change**: every save is a version of its own (never changed or deleted), and an append-only audit
  trail records every action — entry created, renamed (from → to), status, text / drawing / stoichiometry edited,
  files attached, placed in or taken out of the text, samples, uploads, re-reads, notes, signatures, members. The
  history panel compares any version with the one before, word by word. Files are never deleted. If two people edit
  at once, the second save is refused instead of overwriting.
- **Final procedure** of a synthesis (📄 on the entry): the reaction scheme drawn by Kekulex, a reagents table from
  the stoichiometry, and a journal-style text drafted from the entry (amounts as "250 mg, 1.28 mmol, 1.0 equiv", the
  steps of the Procedure section without crossed-out text, the yield, HPLC / MS / UV-vis from the samples' files),
  edited on the page and saved with the entry. Exported as **Word (.docx)**, **PDF** (print) or **text**; each export
  is recorded in the history.
- **Repeat** an entry (↻): a new page of today with the same drawing, amounts and plan, linked to the original.
  **Codes written in the text** (BT-001, BT-001-1, BT-S002) are links (Ctrl+click). The **Connections** card shows
  repeats, links in and out, and where each drawn compound was made or used elsewhere (by InChIKey).
- **Compare data**: tick files on a sample page or in the project's Data tab → chromatograms overlaid at one wavelength
  (raw / normalized / stacked, main peaks side by side) or spectra overlaid.
- **Templates** of the lab or of a project ("from a template…" next to New entry; "save as template" on an entry).
- **Search** (top bar) over entries, samples, files and results: `purity>95`, `rt:21.1`, `lmax:480`, `em:594`.
- **Comments** on entries, **@mentions**, **requests to witness**, and a 🔔 for them.
- **Signed archive**: signing makes a zip of the page (HTML + JSON), its scheme, files and raw data with a SHA-256
  manifest; the zip's SHA-256 is shown on the page. **Bring back** any older version from the history (it becomes the
  next version; nothing is erased).
- Large uploads (over 25 MB, `BACKGROUND_READ_MB`) are read in the background; `manage.py read_pending` finishes
  any a restart interrupted (the Docker image runs it at start).
- 📷 **Photo** in the editor: on a phone or tablet the camera opens.
- Project owners **rename** a project and edit its description in place (the code stays: it is in every entry code).
- **Signing**: the author signs a finished entry with their password, which closes the page (no more edits); another
  member can witness it, also with their password. Later notes go in dated, signed **addenda** below the page.
- **Samples**: `AB-001-1` for products of experiment AB-001 (made straight from a molecule in the drawing: SMILES and
  InChIKey come with it), `AB-S001` for samples of the project itself (bought, isolated, standards).
- **Instrument files** belong to an entry (its Data section; the sample measured is optional: `Dataset.experiment`,
  `Dataset.sample`), uploaded there, on a kind's Data tab, or on a sample's page (vendor folders such as Agilent `.D` /
  Waters `.raw` as a `.zip`). The raw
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

### With the desktop programs and around the bench

- **Access keys** (click your name in the top bar): a key per computer or program, shown once, revocable, with
  "last used". The desktop programs send it as `Authorization: Key lnk_…`; a key cannot make more keys.
- **Send to the lab notebook…** in the File menu of LC viewer and Xpectra uploads the open file(s) to the sample whose
  code is in the file or folder name (`BT-001-1_run3.lcd` → sample BT-001-1; asks when there is none). Kekulex's
  "Send the drawing to the lab notebook…" puts the drawing, with its molecules and reaction roles, into an entry.
  The first time, each program asks for the notebook's address and a key (stored in the user's settings).
  The shared client is `tools/desktop/notebook_client.py`; copy it into each program's folder when it changes.
  API: `POST /api/upload/` (file + optional `code`).
- **↗ Open in LC viewer / Xpectra** on a data file: an `lcviewer://` / `xpectra://` link that the installed program
  handles (it downloads the raw file with its key into `%TEMP%\LabNotebook\` and opens it). The two installers register
  these links, so the programs must be reinstalled from the new installers once.
- **Reaction conditions** (temperature, time, solvent, atmosphere, scale, other) under the drawing, versioned with the
  entry; the project's **Reactions** tab is a sortable table of every reaction: product, scale, conditions, yield,
  HPLC purity and RT, λmax, with links to the entries.
- **Weekly summary** (Reactions tab → "summary"): the period's entries grouped by person, with aims, results and
  conclusions; printable for the group meeting. **Your week** on the home page: drafts to finish, witness requests,
  mentions, samples without data.
- **Sample storage**: where it is kept, amount left, appearance. **🏷 Label** prints vial labels (50×25 mm or
  70×37 mm) with a QR code to the sample's page, so a phone at the bench opens it.
- **Calibration curves** (Data tab): standards with their concentrations, measured as the LC peak area at a time and
  wavelength or the absorbance at a wavelength; linear fit (or through zero) with R², and the unknowns' concentrations
  (× dilution), flagged when outside the standards.
- **Kinetics fits** on the Xpectra page's Kinetics tab, with Xpectra's own fitting code: first order (with or without
  offset), two exponentials, second order, zero order, A → B → C; parameters ± standard errors, half-lives, fit curves.
- **Compound library and peak purity** on the LC viewer page: a PDA purity per peak (1000 = same spectrum across the
  peak, below 990 flagged), and "＋ library" names a peak (its time, UV spectrum and m/z) for the project; later runs
  get that peak named, using LC viewer's library matching.
- **Status** (staff, top bar): disk space, database size, last backups, files that failed or are still being read.
- **Accounts** (staff, top bar): make an account (optionally straight into a project as owner / member / viewer) with
  a first password to hand over (a ready-to-send message: address, user name, password); "New password" when one is
  forgotten; deactivate people who left (their entries and signatures stay); make or remove administrators. Everyone
  changes their own password by clicking their name. All of it is in the audit trail. `/admin/` is still there.
- **Phones and tablets**: every page fits a phone screen (wide tables scroll sideways); at the bench a phone opens a
  sample from its label's QR code and adds photos (📷) to an entry.
- **Feedback** (💬 in the top bar): testers write what is odd, missing or nice; it goes to the administrators' 🔔 with
  the page, browser and screen size. The Feedback page (from Accounts / Status) lists them; "Mark done" (with a note)
  tells the sender.
- **Demo project**: "Try a demo project" on the home page (or a tick when an administrator makes an account) gives a
  project of one's own (DEMO, DEMO2, …) with a finished esterification (drawing, stoichiometry, conditions, a timer),
  a sample with an HPLC-PDA run and a UV-vis spectrum, and a planned repeat. The instrument files are generated
  (`backend/notebook/demo.py`), not real data.
- **Timers** (⏱ in the editor: "Reflux 3 h", "Stir 45 min"): a block in the text with Start / Stop; it counts down in
  the entry and in the top bar on any page, rings and notifies when done, and records when it ran and who started it
  (in the history, search and signed archive). A repeat keeps the timer, not its run.
- **Dashboard** (project tab): entries, samples without data, average yield, people active; entries per week per
  person; yields over time; what is still open (oldest first) and done-but-unsigned entries.
- **Keyboard**: `Ctrl+K` jumps to any code, title, sample, file or project; `/` search; `n` new entry on a project;
  `Ctrl+S` save; `Ctrl+Enter` save and back to the project; `?` lists them.
- **Offline drafts**: unsaved changes are also kept in the browser until the server has them. With no connection the
  entry says "Offline · kept on this device" and sends them when it is back; changes left in a closed tab are restored
  and saved when the entry is opened again (or, if someone saved since, offered: use mine / discard mine).
- **Login protection**: every login try is recorded; 5 wrong ones for an account (or 20 from one address) within 15
  minutes block it for the rest of those 15 minutes and tell the administrators (Accounts: Unblock). **Two-step login**
  (Your account › Set it up): after the password, a 6-digit code from an authenticator app, or one of 10 single-use
  recovery codes; administrators can reset it for a lost phone. The Status page lists recent logins (who, from where,
  browser) and the wrong tries. The /admin site logs in through the same page.
- **Labels and scanning**: a sheet of vial labels for many samples (Samples tab: tick them, 🏷 Print labels); 📷 in the
  top bar on phones scans a label's QR code and opens the sample (where the browser cannot read QR codes, e.g. iPhone,
  the phone's camera app opens the link).
- **Characterisation** (sample page): the paragraph for a thesis or SI from the sample's data and structure —
  appearance, MS found vs calculated ([M+H]⁺, [M+Na]⁺, [M−H]⁻), HPLC tR and area %, λmax — copied as text or for Word
  (with sub/superscripts). The final procedure uses the same code.
- **Screening tables** (project tab): two factors (catalyst × solvent …) with their levels; each cell shows the yield
  or HPLC purity of its entries as a heat map. "Run" on an empty cell makes the entry (a repeat of the base entry with
  the cell's conditions); "Fill from conditions" places entries already run.
- **Similar spectra** (≈ Similar on a data file): the spectra in your projects with the same shape (correlation on a
  1 nm grid, whatever the concentration) — UV-vis files and the PDA spectra of HPLC main peaks; fluorescence with
  fluorescence.
- **Outcome** of an entry (next to its status): worked / partly / failed, with why; shown in the reaction table and
  searchable (`outcome:failed`, `reason:decomposition`), so a failed reaction is found before it is run again.
- **References** (❞ Cite in the editor; References tab): a DOI becomes "(Smith et al. 2021)" in the text and an
  ACS-style reference in the project's list, with the entries citing it; export as BibTeX or RIS. The details come from
  doi.org (only the DOI is sent).
- **Solution calculator** (⚗ Solution in the editor): make a solution (mass to weigh from concentration, volume and
  molar mass) or dilute a stock (volume to take and solvent to add), kept in the text with its numbers.
- **Photo mark-up** (✎ mark up under an image in the text): arrows, circles, lines and text on a photo; saved as a new
  image in its place, the original stays in the entry's files and history.
- **Route map** (project tab): the project's compounds connected through its entries (A → B → C, matched by InChIKey
  from the Kekulex drawings), each step with its entries and best yield, and the overall yield of each end product
  along its longest route. Small co-reactants (MeOH, water …) can be hidden.
- **Checklists** (☑ Checklist in the editor): steps ticked at the bench; each tick records its time and who ticked it
  (shown next to the step, in search and in the signed archive). A repeat keeps the steps, unticked.
- **Calendar** (📅 in the top bar): the entries of a month by day, coloured by person; click a day for its entries.
- **Share links** (🔗 Share on an entry): a read-only link for someone without an account, for 1–90 days, with a note
  of who it is for and how often it was opened; "Stop" ends it at once. The link shows that entry only (text,
  images, conditions, its samples' key results), not the instrument files or anything else of the notebook. Only the
  link's SHA-256 is stored.
- **What's new** (`frontend/src/whatsnew.tsx`): after an update, each person sees a short note of what changed, once;
  all notes at /whats-new. Add an entry there with each update.
- **For administrators on Status**: *Files unchanged?* re-reads every data file, entry file and signed archive and
  compares it with the SHA-256 recorded when it was stored (missing or changed files are listed); *Errors in
  browsers*: errors in people's pages, sent automatically with the page they were on (counted, not repeated; "Fixed"
  hides one until it comes back); *What is used*: how often each page and tool is opened, per person and day — counts
  only, never what was written.
- **Supporting Information** (📑 SI on a project): pick entries, order and number the compounds, get one Word file with
  each one's scheme, reagents table, procedure and characterisation (its saved final procedure, else the draft).
- **Reaction monitoring** (on an entry with several HPLC runs of its samples): peaks matched across the runs by
  retention time (± 0.15 min), area % against time, the times and peak names editable; says when the composition
  stopped changing (no peak moved by more than 2 % between the last two runs).
- **Green metrics** (under the stoichiometry): atom economy, E-factor and PMI of the reagents (solvents and work-up are
  not in the table, so not included).
- **The lab has done this before** (side of an entry): earlier entries of your projects with the same product or a
  similar reaction (InChIKey skeletons, then Morgan fingerprints with RDKit), with conditions, yield and outcome.
- **Compare entries** (⇄ Compare): two entries side by side, differences highlighted; their data in one overlay.
- **Sample family** (sample page): "made from" and ＋ Sample made from this (fractions, recrystallisations), shown as a tree.
- **HPLC methods** (project tab): column, eluents, gradient, flow, detection written once and picked on each run;
  comparing runs of different methods warns.
- **Plan board** (🗂 in the top bar): the week's experiments as cards per person (ideas, days, the weekend); Start
  makes the day's entry (a repeat, or the usual sections) with the plan written in.
- **Bench mode** (📱 Bench on an entry): big buttons for a phone at the bench, gloves on: its timers, checklist, a
  photo, a quick note with the time. **Dictation** (🎤, off until turned on in Your account): the browser's own speech
  recognition, which sends the sound to its maker (Google, Apple); the notebook only gets the text.
- **Results from the data**: a file in an entry offers its row for the kind's results table (`datasets/<id>/results/?type=`,
  `notebook/from_data.py`; columns matched by key or label). Voltammograms are read by `instruments/electrochem.py`
  (CH Instruments, Gamry, BioLogic, Autolab, plain tables: Epa, Epc, E1/2, ΔEp, scan rate); plate reader exports by
  `instruments/plate.py` (grids or well lists, 6–384 wells) with a four-parameter logistic fit per compound
  (`POST datasets/<id>/plate/` {layout}). `python manage.py read_again [--technique uv-vis]` reads stored files again
  after a reader fix. Each kind lists its own condition fields (`ExperimentType.conditions`).
- **NMR** (`instruments/nmr.py`): Bruker experiments (zip of the folder; processed `pdata/1/1r`) and NMR JCAMP-DX; ¹H
  multiplets (lines within 20 Hz), J, integrals scaled to whole protons, solvent residuals named; the SI line in
  `summary.text`. JEOL `.jdf` is refused with how to export JCAMP.
- **Calculations** (`frontend/src/components/Calculations.tsx`): potentials vs Fc/Fc⁺ and SHE, Randles–Ševčík from a
  scan-rate series, relative quantum yield; ε in `from_data.py` from the entry's concentration and path length.
- **Plates**: kept layouts (`PlateLayout`, `plate-layouts/`); kinetic plates (`summary.kinetics`) fitted on slope, final
  read or AUC (`layout.measure`, `layout.window`).
- **Results across projects**: `results/columns/`, `results/find/`, page `/results`.
- **Figures for papers** (`frontend/src/figure.ts`): every plot's toolbar exports SVG / 600-dpi PNG in one style.
- **Fixed public address** (optional): a named Cloudflare tunnel (`named-tunnel` service, profile `named`) run with
  `TUNNEL_TOKEN`, serving `PUBLIC_HOST` through Caddy's internal `http://web:8081`; `tools/lan/tunnel.ps1` uses it
  instead of a quick link when `.env` has both. Without a domain: Tailscale Funnel (`funnel` service, profile
  `funnel`, `deploy/tailscale-serve.json`): with `TS_AUTHKEY` in `.env`, `tunnel.ps1` starts it, asks Tailscale for
  the address (`labnotebook.<tailnet>.ts.net`) and writes it as `PUBLIC_HOST` and `TUNNEL_ORIGIN` (so `autostart.ps1`
  watches it). Needs, in Tailscale's admin console: HTTPS certificates on (DNS page) and Funnel allowed (Access controls).
- **Kinds of experiment**: every entry is a Synthesis (reaction drawn in Kekulex, stoichiometry, conditions), an
  Assay, a Spectroscopy or Electrochemistry measurement, General, or a kind the lab (PIs, lab managers) or a project
  (its owners) added. The kind decides the entry's sections, the headings it starts with and the columns of its results
  table (`ExperimentType`; rows are `ResultRow`, locked with a signed entry and audited). The project's **Data** has a
  tab per kind with its results (sortable, CSV) and its entries' files; Reactions, Route and Structure search show where
  the project has syntheses. API: `types/`, `results/`, `results/export/`.
- **Library** (📚 in the top bar): the lab's past papers, theses, procedures and notes, added by PIs, lab managers
  and administrators (and, to a project's own library, by the graduate students, postdocs and technicians who write in
  that project) (PDF, Word, text or scans; for the whole lab, one research group — its group library — or one
  project's members). A procedure read from a document goes into the notebook: **＋ New entry from this** (a page of
  today with the procedure quoted in its Procedure section, and where it comes from), or, on an entry, **📚
  Procedures from the library** (those about its compounds, or found by words), inserted where the cursor is. When its
  compounds have structures (OPSIN reads systematic names), the reaction is drawn in Kekulex too — reactants, the arrow
  with the reagents above and the conditions below, products — and the stoichiometry table is filled with the amounts
  the text gives (mass, moles, volume, equivalents, the product's mass); an entry that already has a drawing asks
  first. Portuguese and Spanish names are put into English for OPSIN by rule ("ácido p-toluenosulfônico" ->
  p-toluenesulfonic acid; a translation OPSIN cannot parse gives nothing). A compound whose name OPSIN cannot read (betalamic acid, BeetBlue, "3a") gets its structure under **⌬
  Structures** in the Library: PIs and lab managers give it once (a SMILES or a systematic name) and every procedure
  naming it, in any document, has it. Two optional helpers make suggestions there, to be accepted or not: the
  **structure reader** (`structures/`, MolScribe on the CPU, `docker compose --profile structures up -d --build` and
  `STRUCTURE_READER_URL=http://structures:8010` in .env; about 2 GB; `tools/lan/tunnel.ps1` starts it when .env names
  it) reads the structures drawn in a PDF's figures (**⌬ Read structures from its figures** on a document, about 30 s
  for a paper) and pairs each with the name printed nearest to it, or the label or abbreviation the paper defines for
  it ("betalamic acid (HBt)", "OxiBeet (3)"; OCR for figures that are pictures); catalysts and solvents are not looked
  for, and a drawing that is already another compound of the paper is not taken for a second one. Drawings in a row
  with no names beside them are paired with the names their caption lists in the same order ("Figura 6. … de Pyr-Bx,
  Ala-Bx, Phe-Bx …"), but only where a formula confirms it. A reading is checked against a formula the text prints
  after the name (an HRMS table: "| Ala-Bx | C12H15N2O6+ |"), a product's HRMS, or, without one, what its reactants
  make (less water); one that contradicts it is dropped, and the Library marks each suggestion "✓ formula agrees" or
  "⚠ not checked" (compare those with the drawing shown beside them). Tested on the BeetBlue and OxiBeet papers (all
  three structures right) and a betaxanthin thesis (eight confirmed, one unchecked misreading); a
  drawn ion or salt is stored as the neutral compound (BeetBlue's iminium, OxiBeet·HCl as its nitrone). Its own
  checks: `docker compose exec structures python test_app.py`. And a **PubChem** look-up by name
  (`PUBCHEM_LOOKUP=on`; only the name is sent, to the NIH). Their text is
  read and searched; an entry shows the
  documents it relates to (the same compound, or its words). See *The AI assistant* below for having a model read them.
- **Automatic checks**: `.github/workflows/checks.yml` runs the backend tests, the type check / build and the browser
  tests on GitHub at every push.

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
Browser tests (in the installed Microsoft Edge, against a throwaway database and new random test passwords each run):
`cd frontend` then `npx playwright test`.

## When a reader or Kekulex changes

```
python tools/sync_readers.py          copies LC viewer / Xpectra readers into backend/labcore (--check: only compare)
node tools/sync_kekulex.mjs           copies Kekulex's web app into frontend/public/kekulex and adds the bridge
```

The icon (a notebook page with a flask and an orange bookmark, on the notebook's graphite, in the family of the LC viewer / Xpectra / Kekulex icons)
is drawn by `tools/make_icon.py` (Pillow; LC viewer's .venv has it) into `frontend/public` (SVG, PNGs, favicon.ico,
web-app manifest).

Run the tests, commit the copies. Files already uploaded can be read again from their page ("Read again"). Each
dataset records which reader version read it (`LC viewer 1.4.1 (fe5efe1)`).

## Put it on a cloud server (a permanent address)

1. **Rent a server**: any Linux VM with 2 GB+ RAM, Ubuntu 24.04 (Hetzner CX22 about €4/month, DigitalOcean, AWS
   Lightsail …). When creating it, add your SSH public key (make one on this PC with `ssh-keygen -t ed25519`; the
   public key is `%USERPROFILE%\.ssh\id_ed25519.pub`). Note its IP address.
2. **Send the notebook there** from this PC (commit first: what is committed is sent):

   ```
   powershell -ExecutionPolicy Bypass -File tools\deploy\send_to_server.ps1 -Server root@<IP> -WithData
   ```

   `-WithData` brings this PC's Docker notebook (accounts, projects, entries, files, history); leave it out to start
   empty, then make the first account with the command it prints. The server installs Docker, writes `.env` with new
   random secrets, starts everything, opens only ports 22/80/443, and backs up every night at 03:00.
3. **Open `https://<IP>.sslip.io`**: sslip.io is a free name that points at the IP, so Caddy gets a real certificate
   without buying a domain. With your own domain, point its DNS A record at the server and add `-Domain <name>`.

Run step 2 again (without `-WithData`) to update the server to the latest commit; its data stays. Testers keep the same
link, and the PC can be off. Copy the server's `backups/` elsewhere from time to time (e.g. with rclone to Google
Drive), since a backup on the same disk does not survive losing the server.

By hand instead: copy the repository to `/opt/labnotebook`, then `sh deploy/server-setup.sh [domain]` as root.

### Free: Oracle Cloud "Always Free"

1. Sign up at cloud.oracle.com (a card is asked for identity, not charged on Always Free). The **home region** is
   chosen at sign-up and cannot be changed: take the one nearest the lab (e.g. Brazil East, São Paulo).
2. **Compute → Instances → Create instance**: image *Canonical Ubuntu 24.04* (not "Minimal"), shape
   *Ampere → VM.Standard.A1.Flex* with 2 OCPUs and 12 GB (free up to 4 OCPUs / 24 GB in total), "Assign a public IPv4
   address" on, and under *Add SSH keys* paste your `id_ed25519.pub`. If it says "Out of capacity", try another
   availability domain or again later.
3. **Open the web ports in the cloud's own firewall**: the instance's subnet → *Security Lists* → *Default security
   list* → *Add Ingress Rules*: source `0.0.0.0/0`, TCP, destination ports `80,443`; and one more for UDP `443`.
   (The setup script opens them on the server itself.)
4. Send the notebook as above, with the user `ubuntu`: `-Server ubuntu@<IP>`.

Oracle may reclaim Always Free instances that stay nearly idle for 7 days; upgrading the account to "Pay As You Go"
avoids that and still costs nothing while you stay within the Always Free limits.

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

### Letting others test it from this PC (same network, no outside service)

People on the same Wi-Fi or router can open the notebook running here in Docker. As administrator:

```
powershell -ExecutionPolicy Bypass -File tools\lan\share.ps1
```

It writes this PC's address into `.env` (`LAN_ADDRESS`), starts the stack, forwards ports 80/443 from that address to
Debian (where Docker runs), adds a firewall rule "Lab notebook (LAN test)" for the local network only, and keeps Debian
running. It prints the address to send, e.g. `https://192.168.1.71`. Testers' browsers warn once about the
certificate (Caddy makes it on this PC): "Advanced" → "Continue". Make each tester an account on the Accounts page.
`tools\lan\unshare.ps1` undoes the forward, the rule and the keep-alive. Run `share.ps1` again after the PC gets a new
address or restarts. The PC must stay on and awake. Networks that keep devices apart (many university and guest
Wi-Fis, eduroam) block this; a home or lab router does not.

### Letting someone on another network test it from this PC (a temporary public link)

This PC's internet connection is behind the provider's CGNAT (no public address of its own), so nothing from outside
can reach it directly and router port forwarding cannot work. A Cloudflare quick tunnel gets around that: free, no
account, nothing installed on Windows (it is the `tunnel` container in `docker-compose.yml`, profile `tunnel`), no
administrator rights, and a real certificate (no browser warning):

```
powershell -ExecutionPolicy Bypass -File tools\lan\tunnel.ps1
```

It starts the stack and the tunnel, reads the link from the tunnel's log (`https://<words>.trycloudflare.com`), writes
it into `.env` (`TUNNEL_ORIGIN`, so logins and saves through it are accepted) and prints it. Running it again while
the link works only prints the same link; a **new link** comes (and the old one stops working) after the PC restarted,
after `tools\lan\tunnel-stop.ps1`, or with `tunnel.ps1 -New`. `tools\lan\tunnel-stop.ps1` closes it. While it runs anyone with the link reaches the login page: make each
tester their own account, and close the link when testing is over. Uploads through the link are limited to 100 MB per
file (Cloudflare). The PC must stay on and awake. The current link is on the **Status** page (with a Copy button).

**Start it with Windows** (no terminal or Claude session needed):

```
powershell -ExecutionPolicy Bypass -File tools\lan\autostart-on.ps1
```

It adds a scheduled task "Lab notebook (start with Windows)" (no administrator rights) that runs `tools\lan\autostart.ps1`
hidden at each log-in: it starts Debian and the notebook, checks the tester link every 2 minutes and opens a new one
when it is gone (after a restart of the PC or of Docker). When the link changes, a Windows notification shows it and it
is written to `tester-link.txt` in the project folder. After `tunnel-stop.ps1` it leaves the link closed. Log:
`%LOCALAPPDATA%\LabNotebook\autostart.log`. Undo with `tools\lan\autostart-off.ps1`. The local-network sharing of
`share.ps1` is not restarted by it: run `share.ps1` again after a restart of the PC (Debian's address changes).

**Backups**: `deploy/backup.sh` every night from cron (database + uploaded files, 14 days kept), then copy `backups/`
off the server. Uploaded files can instead go to S3-compatible storage (`S3_*` in `.env`).

## The AI assistant (optional)

A model can read the library's documents and answer questions about them: for each document it writes a summary and
lists the procedures it describes, with their conditions, yields and compounds (with a SMILES only when the document
makes the structure certain; the browser turns those into InChIKeys, so entries making the same compound are linked
to the document). "✦ Ask" answers a question from the library's passages most related to it and lists the documents
it used. It is **off** until an administrator sets `AI_ASSISTANT=on` in the server's `.env`. Two ways to run it:

**On the server itself (`AI_PROVIDER=local`, the default): free, nothing leaves the machine.** An open model, Qwen3
14B (`LOCAL_MODEL=qwen3:14b`), runs in the `ollama` service on the NVIDIA graphics card (12 GB holds it; this PC's
RTX 5070 Ti does). A long document is read in parts (below); a 10-page paper takes about a minute, a 100-page SI five to
eight minutes, a question about 20 seconds. One-time setup on a machine with Docker in WSL (done on this PC):

```
# in Debian (WSL), as root: NVIDIA's container toolkit, and the card described to Docker (CDI)
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg
curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' > /etc/apt/sources.list.d/nvidia-container-toolkit.list
apt-get update && apt-get install -y nvidia-container-toolkit
nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml
# then, in the project folder: start the service and download the model once (9.3 GB)
docker compose --profile ai up -d ollama
docker compose exec ollama ollama pull qwen3:14b
```

`tunnel.ps1` starts the service with the notebook when `AI_ASSISTANT=on`. A cloud server without a graphics card
cannot run it usefully (a 14B model on a CPU takes many minutes per answer): there, use Claude, or leave the AI off.
How the library reads a document:

- **Markdown first**, by the notebook's own reader (`backend/notebook/pdf_markdown.py`): it takes each character's
  position, size, weight and font from the PDF (by pdfium, Chrome's PDF engine, through pypdfium2; pdfminer.six is the
  fallback, `READER=pdfminer`) and rebuilds paragraphs whole (a PDF stores lines),
  headings, tables, and two-column pages in reading order; it leaves out running heads, footers, page numbers and the
  atom labels of drawn schemes, and mends words broken at line ends while keeping the hyphens of chemical names
  ("tetrahydro-2H-" + "thiopyran"); sub- and superscripts stay in their word ("NTf2−", "1H"), and text drawn
  inside figures (scheme labels, a spectrum's peaks) is left out unless it reads like prose. About 0.1 s for a
  10-page paper, under 1 s for a 100-page SI (pdfminer took 10–15 s); on nine test PDFs the two readers give the same
  words (99.7–100 %). Word files are read in their order, with headings marked and tables in place.
- **Scans** (old theses, printed procedures, photos of pages): pages that are pictures with no text are read by OCR,
  with Tesseract (Apache licence, in the Docker image; English and Portuguese, `OCR_LANGUAGES=eng+por`). Each page is
  drawn by pypdfium2 (BSD/Apache), Tesseract gives its words with their positions, and they go through the same layout
  as above; chemistry's usual misreadings are corrected ("CDCls" → CDCl3, "'H NMR" → 1H NMR, "MgSO," → MgSO4) and the
  labels of drawn structures left out. A scanned upload is answered at once and read in the background (a page takes
  about half a second); a PDF that is mostly text is not OCR'd (an SI's spectra are pictures too), but
  "🔍 Read scanned pages" reads its scanned pages on request. Measured on pages turned into 200-dpi scans of six
  documents (ACS, Beilstein, Org. Synth., two Portuguese Química Nova articles): 96–99 % of the words and 90–98 % of the
  numbers come back (68 % in a paper full of formulas, whose subscripts and superscripts are small on a scan). The
  library says which documents were OCR'd: check their amounts and yields against the original.
- **Procedures**: the model reads the text without the characterisation paragraphs (NMR, HRMS, IR, Rf, m.p.), the
  reference list, notes and discussion, in parts of 12,000 characters. For each part it lists the start of each
  procedure's heading, its conditions and what it uses; the notebook finds that heading in the text and copies the
  procedure from there (text, title, product and yield come from the document, not from the model). Where paragraphs
  that look like procedures are left after what the model listed (it stops early in a dense part), the part is read
  again from there. A procedure whose heading cannot be found is shown as "⚠ not found in the document"; section
  titles, tables and figure captions are left out. Compound names become structures by OPSIN (systematic names only;
  "Pd/C" or "azepine 8" get none), so entries with the same compound link to the document by structure.
- **Questions**: the passages are chosen by a search that weighs rare words and compound labels ("2n", "(9)",
  "GP-3") and prefers the document the question is about, as many as fit the model's window with its thinking; the
  model thinks, then answers with citations.

Speed: writing is most of the time (the model writes about 20–30 words a second on this laptop's card, less when it
is hot), so it writes as little as it can: compact JSON, the heading's start rather than all of it, no product (the
heading names it). `LOCAL_PARALLEL=2` reads two parts at once; it pays only on a card with memory to spare (on this
12 GB card the model then no longer fits and is slower).

Measured on seven documents (three ACS SIs of 60–101 pages, two Beilstein J. Org. Chem. SIs, a two-column BJOC
article, an Organic Syntheses procedure) and 19 questions with answers checked in the PDFs:

| | before | now |
| --- | --- | --- |
| Questions answered right | 13/13 (ACS SIs only) | 18/19 (the miss gave the yield but not the mass) |
| Time per question | about 40 s | about 20 s |
| ACS SI 1 (flow benzotriazinones) | 36 procedures, ~7 min | 34 found in the text, 6 min |
| ACS SI 2 (azahomocubanes) | 24, ~8 min | 24, 5½ min |
| ACS SI 3 (iron alkylation) | 58 (with section titles among them), ~16 min | 57, 41 of its 42 numbered compounds, 10 min |
| BJOC SI, Org. Synth., BJOC article | | 9 procedures, 1 general procedure, the main procedure (56 % yield); 1–2 min each |

Without grounding, the model copied names and yields between similar entries; it is never asked for structures.
Before this, question prompts were longer than the model's window and Ollama cut their start (the instructions); the
passages are now sized to fit.

Licences: pdfminer.six and OPSIN are MIT, Tesseract Apache-2.0, pypdfium2 BSD/Apache; pypdf (BSD) reads the text of a PDF the
Markdown reader cannot lay out. No Ghostscript (AGPL): pages are drawn by pypdfium2.

**Claude, through Anthropic's API (`AI_PROVIDER=anthropic`, with `ANTHROPIC_API_KEY=sk-ant-...`):** Anthropic's model
`claude-opus-5-5`, which reads a whole PDF at once (figures and tables too) and is more reliable, but:

- **Data**: the documents it reads, and those used for a question, are sent to Anthropic's API. Under Anthropic's
  commercial terms, API data is not used to train its models (check the terms of the account the key belongs to).
  Keep out documents the lab may not share with an outside service.
- **Cost**: billed per use ($4 per million tokens read, $20 per million written): roughly 10–30 US cents per 20-page
  paper, and from a few cents to about a dollar per question.
- If the model declines a request, the API retries it on another model (`fallbacks: "default"`).

Either way, each reading and question is in the history (who, which document, which model), and what the model lists
is an AI's reading: procedures show the text they came from, answers the documents they used.

## Security

What protects the notebook (reviewed in November 2026; `backend/notebook/tests/test_security_fixes.py` fails if one
of the fixed openings comes back):

- **Who sees what**: everything belongs to a project; only its members read it (viewers), write in it (members) or
  manage it (owners). Lab administrators manage accounts and the server: they see the projects' names (to add people)
  but not their contents unless they are members. Nothing of another project shows through links, calibrations,
  "repeat of", search, the calendar or similar spectra.
- **Logins**: every try recorded (Status). Wrong passwords block that account from that address after 5, an address
  after 20 for any account, an account from everywhere after 50 (15 minutes; administrators are told and can
  unblock). Two-step login with an authenticator app. The address of a tester-link visitor comes from Cloudflare, and
  that header is believed only from the tunnel's container. The /admin site logs in through the same page.
- **Superusers** (made with `createsuperuser`) are changed only by superusers: a lab administrator cannot reset their
  password or two-step login. The /admin site shows the notebook's records read-only (every change goes through the
  notebook, with its versions and history).
- **Access keys** (desktop programs): stored as SHA-256 only, a year each, revoked by their owner, and stopped when an
  administrator resets the owner's password or two-step login. The programs send the key only to the notebook they
  were set up with: an `lcviewer://` / `xpectra://` link naming another server is refused (`notebook_client.py`), and
  they accept only https:// addresses (http:// for this PC).
- **Files**: kept as uploaded, never run. A file opens in the browser only when its first bytes show a picture or a
  PDF (not what the uploader's browser called it); anything else downloads; every file is sent with a
  Content-Security-Policy that forbids scripts (an SVG shows as a picture, its scripts do not run).
- **The pages**: a Content-Security-Policy (`deploy/Caddyfile`) allows scripts from the notebook itself only and
  connections to it and PubChem; pages cannot be shown inside another site (clickjacking). The browser tests run the
  built app with the same policy and fail if it blocks anything. HTTPS everywhere, secure cookies, CSRF protection,
  HSTS, no server details in errors (DEBUG off).
- **Share links**: read-only, one entry, 1–90 days, stoppable; only their SHA-256 is stored.
- **Server**: only Caddy's ports 80/443 are published; the database is reachable only by the backend; the backend
  runs as an unprivileged user; uploaded zips cannot write outside their folder or unpack beyond 8 GB.

## Next steps

1. Chemical inventory (bottles, locations, linked to the stoichiometry).
2. NMR: its own program first, then its reader and page here, like LC viewer and Xpectra.
3. Export of a whole project (entries, samples and data) for a thesis or a paper's supporting information.
