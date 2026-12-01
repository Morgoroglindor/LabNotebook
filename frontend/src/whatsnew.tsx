// "What's new": a short note after each update, so testers know what to try. Newest first; add an entry with each
// update (the id only grows). Someone sees the notes newer than the last one they closed, once.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTitle } from './identity'

export interface Release { id: number; date: string; title: string; items: string[] }

export const RELEASES: Release[] = [
  { id: 20, date: '2026-11-26', title: 'NMR, calculations and figures for papers', items: [
    '🧲 NMR spectra are read: a Bruker experiment folder as a .zip (processed in TopSpin) or a JCAMP-DX export. ¹H gives the line for the SI — δ 4.12 (q, J = 7.1 Hz, 2H) … — with the solvent named, not counted; the characterisation paragraph takes it.',
    '∑ Calculations under an entry’s files: potentials vs Fc/Fc⁺ and vs SHE, a scan-rate series with the diffusion coefficient (Randles–Ševčík), the relative quantum yield against a standard; ε from the absorbance and the entry’s concentration goes to the results.',
    '🧫 Plate layouts are kept for the next plates, and kinetic plates (a read every minute) are fitted on the initial rate, the final read or the area.',
    '📊 Results across projects (top bar): every IC50 below 10 µM, every E1/2 between 0.2 and 0.4 V …, with their entries, as CSV.',
    '📄 Every plot’s toolbar saves a figure for a paper: SVG or PNG at 600 dpi, one journal column wide, black on white.',
  ] },
  { id: 19, date: '2026-11-25', title: 'Results from the data: voltammograms, plates, spectra', items: [
    '⚡ Cyclic voltammograms are read (CH Instruments, Gamry .DTA, BioLogic .mpt, Autolab, any Potential / Current table): Epa, Epc, E1/2, ΔEp and the scan rate.',
    '🧫 Plate reader exports (Excel or text, 6 to 384 wells): lay out blanks, controls, compounds and doses in a few fields, and the dose-response curves give each compound’s IC50.',
    '＋ A file in an entry offers its row for the results table — λmax and solvent of a spectrum, E1/2 of a voltammogram, the IC50s of a plate — added with one click.',
    'Each kind of experiment notes its own conditions: an assay its cells, doses and readout; electrochemistry its electrolyte and electrodes. Owners set them in “Edit this kind”.',
  ] },
  { id: 18, date: '2026-11-24', title: 'Data belongs to the entry', items: [
    '📈 Drop instrument files straight on an entry: its new Data section keeps them, reads them and opens them there. No sample needed (say which one was measured, if you like).',
    '⤒ A kind’s tab on the project’s Data uploads to an entry of that kind, or a new one made for the files.',
    'A plain CSV whose column says Intensity, Emission, counts or CPS is read as fluorescence (λmax at its maximum).',
  ] },
  { id: 17, date: '2026-11-24', title: 'Kinds of experiment: not only syntheses', items: [
    '🧫 Each entry is a kind of experiment — Synthesis, Assay, Spectroscopy, Electrochemistry, General, or your own — and has that kind’s sections: an assay has no reaction drawing, but a results table.',
    '📊 The project’s Data has a tab for each kind: its results (IC50, λmax, E1/2 …, sortable, exported as CSV) and its entries’ files. Owners add tabs and new kinds with their own columns.',
    'Reactions, Route and Structure search show in projects that have syntheses.',
  ] },
  { id: 16, date: '2026-11-23', title: 'Kekulex in the notebook works like the desktop program', items: [
    '⌨ Point at an atom and type o, n, Shift+C (Cl) …; at a bond 1, 2, 3, w, h or a ring size: the desktop’s hotkeys. Ctrl+Z, Ctrl+C / V (SMILES and MOL from anywhere), Ctrl+A, Delete, arrow keys; ? lists them all.',
    '🖱 Right-click for the menu of what is under the mouse; double-click an atom to type its label; what the mouse points at is highlighted.',
    '☰ Check structure, Add missing charges, Rotate, Scale, Align, Arrange as reaction scheme, atom numbers, and the journal styles (ACS, RSC, Wiley, Nature, slides).',
  ] },
  { id: 15, date: '2026-11-23', title: 'Projects shared from the start; project libraries for everyone in them', items: [
    '＋ New project → Shared with: two graduate students (or more) in one project from the start, as co-owners or members.',
    '⌬ Structures: draw a compound in Kekulex right there (✎ Draw in Kekulex), add a compound of your own, or change a known one.',
    '📚 Graduate students, postdocs and technicians add papers and procedures to the library of a project they write in; the whole lab’s library stays with PIs and lab managers.',
  ] },
  { id: 14, date: '2026-11-23', title: 'Structures for every name in the library', items: [
    '⌬ Structures in the Library: give a compound whose name is not systematic (betalamic acid, BeetBlue) its structure once, and every procedure naming it can draw its reaction.',
    'Suggestions to check: structures read from a paper’s figures (a product checked against its HRMS, or against what its reactants make) or found in PubChem, each accepted or turned down by a PI or lab manager.',
    'Portuguese and Spanish names are read too (anilina, ácido p-toluenosulfônico, acetato de etila), and a thesis’s table of HRMS formulas checks the structures read from its figures.',
    'A product without a structure is written by its name after the arrow; the reaction’s time or temperature is taken from the procedure’s text when its conditions leave it out.',
  ] },
  { id: 13, date: '2026-11-23', title: 'A library procedure brings its reaction', items: [
    '⚗ Inserting a procedure from the library (or starting an entry from one) now also draws its reaction in Kekulex — reactants, the arrow with reagents and conditions, products — when its compounds have structures.',
    'The stoichiometry table below is filled with the amounts the procedure gives (masses, moles, volumes, equivalents, the product’s mass), so the yield is worked out at once.',
    'On the arrow, formulas have real subscripts, as Kekulex’s desktop program draws them (H₂SO₄, Pd(PPh₃)₄), and conditions written as a sentence become what a chemist writes there: "100 °C, 12 h, Ar".',
  ] },
  { id: 12, date: '2026-11-22', title: 'Procedures from the library into your entries; a faster reader', items: [
    '📚 On an entry: procedures from the library about its compounds (or found by words), inserted into your text with where they come from.',
    'In the Library: ＋ New entry from this starts a page of today with the procedure quoted. Group libraries: documents for your research group only.',
    'PDFs are read about ten times faster (a 100-page SI in under a second), and Word files keep their headings and tables in place.',
  ] },
  { id: 11, date: '2026-11-22', title: 'Research groups, supervision, thesis builder', items: [
    '🎓 Thesis on the home page: your entries in chapters, as one Word file with a title page, each compound’s procedure and characterisation, and the references.',
    '👥 Supervision (PIs and postdocs): what each person below you did lately and what waits for you.',
    'Research groups for labs that share the notebook; Hand over for someone leaving; a reminder a week before an account’s last day.',
  ] },
  { id: 10, date: '2026-11-22', title: 'More positions: lab manager, postdoc, technician, visitor', items: [
    'Lab managers look after the accounts below theirs and the library; postdocs read every project and approve students’ entries; technicians have a graduate student’s rights.',
    'Visitors work like undergraduates (their entries are approved), and their account can have a last day, after which it stops logging in.',
  ] },
  { id: 9, date: '2026-11-22', title: 'Categories: Admin, PI, Graduate, Undergraduate', items: [
    'Each account has a category, each able to do less than the one above. Everyone starts as Graduate: what you could do before.',
    'PIs read every project, approve entries, look after the students’ accounts and add to the library. Undergraduates’ signed entries count as done once a graduate student or PI approves them.',
    '❓ Guide: a tutorial for each category.',
  ] },
  { id: 8, date: '2026-11-22', title: 'A guide for each level', items: [
    '❓ in the top bar: a step-by-step tutorial for viewers, members, project owners and lab administrators. It opens on yours.',
  ] },
  { id: 7, date: '2026-11-21', title: 'Scanned documents in the library', items: [
    '🔍 Scans and photos of pages (old theses, printed procedures) are read by OCR on the lab’s server, in English and Portuguese, then searched and read by the AI like any document.',
    'A PDF with scanned pages among its text: 🔍 Read scanned pages. Documents read by OCR say so: check their amounts and yields against the original.',
  ] },
  { id: 6, date: '2026-11-21', title: 'Colours, and a library assistant on the lab’s own server', items: [
    '🎨 Colours in Your account: 20 palettes for the notebook, each with a light and a dark version.',
    '📚 Library: the AI assistant now runs on the lab’s server (nothing leaves it). It reads PDFs with their paragraphs, tables and two-column pages in order, checks each procedure and yield against the document (⚠ marks what it could not find), and answers questions from the right passages.',
    '⏱ Reading is faster: a 10-page paper in about a minute, a long SI in a few, a question in about 20 seconds.',
    '⌬ Compounds named systematically in a document get their exact structure, so entries with the same compound link to it.',
  ] },
  { id: 5, date: '2026-11-21', title: 'SI builder, plan board, bench mode, the lab library', items: [
    '📑 SI on a project: pick entries, number the compounds, get the Supporting Information as one Word file.',
    '🗂 Plan in the top bar: the week’s experiments as cards; Start one and it becomes the day’s entry with the plan in it.',
    '📱 Bench on an entry: big buttons for timers, checklist, photo and a quick note (🎤 dictation can be turned on in Your account).',
    'On an entry: green metrics under the stoichiometry, reaction monitoring when it has several HPLC runs, ⇄ Compare with another entry, and "the lab has done this before".',
    'Samples: "made from" and ＋ Sample made from this (fractions, recrystallisations). Projects: an HPLC methods tab; pick the method on each run.',
    '📚 Library: the lab’s past papers, theses and procedures; entries show the documents they relate to.',
  ] },
  { id: 4, date: '2026-11-21', title: 'Route maps, checklists, calendar, share links', items: [
    'Route tab in a project: how its compounds connect through the entries, with each step\'s yield and the overall yield.',
    '☑ Checklist in the editor: steps you tick at the bench, each with the time it was ticked.',
    '📅 Calendar in the top bar: the entries of a month, by day and person.',
    'Share (on an entry): a read-only link for someone without an account, for 1 to 90 days, which you can stop at any time.',
  ] },
  { id: 3, date: '2026-11-20', title: 'Screening tables, references, safer logins', items: [
    'Screening tab: lay out an optimisation (catalyst × solvent …) and see the yield of each run as a heat map; "Run" makes the next entry.',
    '❞ Cite in the editor: a DOI becomes "(Smith et al. 2021)"; the References tab keeps the list (BibTeX / RIS).',
    'Outcome next to an entry\'s status: worked / partly / failed, and why. Search outcome:failed.',
    '⚗ Solution in the editor: what to weigh or pipette; ✎ mark up on photos: arrows, circles, text.',
    '≈ Similar on a spectrum: the spectra of your projects with the same shape.',
    'Characterisation on the sample page, ready for the thesis or SI.',
    'Two-step login (Your account), and accounts are blocked for a while after 5 wrong passwords.',
  ] },
  { id: 2, date: '2026-11-19', title: 'Timers, dashboard, keyboard', items: [
    '⏱ Timer in the editor ("Reflux 3 h"): counts down, rings, and records when it ran.',
    'Dashboard tab in a project; Ctrl+K jumps to any code; ? lists the keys.',
    'Changes are kept on the device when the connection drops, and sent when it is back.',
  ] },
]
export const LATEST = RELEASES[0].id
const KEY = 'nb-whats-new-seen'

/** The notes since the last one this person closed (on this device); a newcomer sees only the latest. */
export function WhatsNewPopup() {
  const seen = Number(localStorage.getItem(KEY) || 0)
  const [open, setOpen] = useState(seen < LATEST)
  if (!open) return null
  const shown = RELEASES.filter(r => r.id > seen).slice(0, seen ? 3 : 1)
  const close = () => { localStorage.setItem(KEY, String(LATEST)); setOpen(false) }
  return (
    <div className="overlay" onClick={close}>
      <div className="card overlay-box whats-new" onClick={e => e.stopPropagation()} role="dialog" aria-label="What's new">
        <h2 className="rule-title">What's new</h2>
        {shown.map(r => <Notes key={r.id} r={r} />)}
        <p className="muted small">Something odd or missing? 💬 in the top bar sends it to the administrators.</p>
        <div><button className="primary" onClick={close} autoFocus>Got it</button> <Link className="button ghost" to="/whats-new" onClick={close}>All updates</Link></div>
      </div>
    </div>
  )
}

function Notes({ r }: { r: Release }) {
  return (
    <section className="release">
      <h3>{r.title} <span className="muted small">· {new Date(r.date + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</span></h3>
      <ul>{r.items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </section>
  )
}

export function WhatsNewPage() {
  useTitle("What's new")
  return <div className="page"><div className="page-head"><h1>What's new</h1></div>{RELEASES.map(r => <Notes key={r.id} r={r} />)}</div>
}
