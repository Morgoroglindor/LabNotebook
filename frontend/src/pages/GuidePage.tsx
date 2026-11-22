// The guide: a tutorial for each level of the notebook (viewer, member, project owner, lab administrator, and, for
// administrators, the server). Step by step, with the names of the buttons as they are on the pages. It opens on the
// reader's own level; ?level= picks another. Keep it in step with the README when a feature changes.
import { type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { useTitle } from '../identity'

interface Lesson { title: string; steps: ReactNode[]; tip?: ReactNode }
interface Level { id: string; name: string; who: string; lessons: Lesson[]; staffOnly?: boolean }

const k = (keys: string) => <kbd>{keys}</kbd>

const LEVELS: Level[] = [
  {
    id: 'viewer', name: 'Viewer', who: 'You can read a project (its entries, samples and data) but not change it: a supervisor, a collaborator, a student following a project.',
    lessons: [
      { title: 'Log in and make the account yours', steps: [
        'Log in with the user name and first password an administrator gave you.',
        <>Click your name (top right) → <b>Your account</b>: choose your own password. Turn on <b>two-step login</b> there too (a 6-digit code from an
          authenticator app after the password); keep its recovery codes somewhere safe.</>,
        <>Pick a look: ◐ in the top bar switches light / dark, and <b>Colours</b> in Your account has 20 palettes.</>,
      ] },
      { title: 'Find what you are looking for', steps: [
        <>The home page lists your projects; a project's <b>Notebook</b> tab lists its entries by month and day.</>,
        <>{k('Ctrl+K')} jumps to any code (BT-001, BT-001-1), title, sample or file. {k('?')} lists all the shortcuts.</>,
        <>The search box (top bar) also understands results: <code>purity&gt;95</code>, <code>rt:21.1</code>, <code>lmax:480</code>, <code>outcome:failed</code>.</>,
        <>📅 <b>Calendar</b> shows the entries of each day; 🗂 <b>Plan</b> the week's planned experiments.</>,
      ] },
      { title: 'Read an entry', steps: [
        'An entry is a page of the notebook: its day, author, page number, the sections (Aim … Conclusion), the drawing, stoichiometry and conditions.',
        'The outline beside the page jumps to its headings, dates, files and data.',
        <><b>History</b> shows every saved version; compare any two, word by word. Nothing is ever erased: corrections are crossed out.</>,
        'A signed entry is closed: its signature, its witness and the SHA-256 of its archive are at the bottom; later notes come as dated addenda.',
      ] },
      { title: 'Look at the data', steps: [
        'Open a sample (its code, e.g. BT-001-1): its files open with the look of the program that reads them (LC viewer for HPLC, Xpectra for spectra).',
        <>Tick several files on a sample, or in the project's <b>Data</b> tab, and <b>Compare</b>: chromatograms or spectra overlaid.</>,
        <><b>≈ Similar</b> on a file finds spectra of the same shape in your projects.</>,
        <>On a phone, 📷 in the top bar scans a vial label's QR code and opens the sample.</>,
      ] },
      { title: 'The lab\'s library', steps: [
        <>📚 <Link to="/library">Library</Link> holds the lab's past papers, theses and procedures; search them by compound, reaction or author.</>,
        'When the AI assistant is on, ✦ Ask answers a question from the documents, citing them. Check its answer in the document it cites.',
      ] },
    ],
  },
  {
    id: 'member', name: 'Member', who: 'You work in a project: you write entries, add samples and data, and sign your work.',
    lessons: [
      { title: 'Start: a demo project to try things on', steps: [
        <>On the home page, <b>Try a demo project</b> gives you a project of your own with a finished esterification (drawing, amounts, an HPLC run, a
          UV-vis spectrum). Change anything there: it is yours and not real data.</>,
        <>Do the first steps of the <b>Viewer</b> guide too (your password, two-step login).</>,
      ], tip: <>Everything you do is kept in the history and the audit trail: that is what makes the notebook a lab notebook, so no need to be afraid of mistakes, only to cross them out.</> },
      { title: 'A reaction from start to finish', steps: [
        <>In the project: <b>＋ New entry for today</b> (or <b>from a template…</b>, or <b>Start</b> on a card of the 🗂 Plan). The page is dated today; the title can change later, the day never does.</>,
        <>Draw the reaction with Kekulex in the entry. Below it the <b>stoichiometry</b> fills in from the arrow: pick the limiting reagent, type amounts; equivalents, expected mass and green metrics follow. Fill in the <b>conditions</b> (temperature, time, solvent, atmosphere).</>,
        <>Write in the sections. In the editor: 📎 files, 📷 photo, ⏱ timer ("Reflux 3 h"), ☑ checklist, ⚗ solution calculator, ❞ cite a DOI. To correct, cross out (never erase). It saves as you go; {k('Ctrl+S')} saves at once, and with no connection it is kept on this device and sent later.</>,
        <>Continuing on another day: add a 📅 date stamp where the new day's work starts (the page offers one).</>,
        <>Make the product a <b>sample</b> (from the molecule in the drawing: its code is the entry's code with -1, -2 …). Note where it is kept; 🏷 <b>Label</b> prints a vial label with a QR code.</>,
        <>Add the result: the yield in the stoichiometry, the <b>outcome</b> next to the status (worked / partly / failed, and why: a failed reaction is then found before someone runs it again).</>,
        <>📄 <b>Final procedure</b> drafts the journal-style text (scheme, reagents table, amounts, yield, data) to edit and export as Word or PDF.</>,
        <>When it is finished: <b>Sign</b> with your password. The page closes; ask a colleague to <b>witness</b> it. Later notes go in addenda. ↻ <b>Repeat</b> starts a new page with the same drawing, amounts and plan.</>,
      ] },
      { title: 'Instrument data', steps: [
        <>On the sample page, upload the instrument file (an Agilent .D or Waters .raw folder as a .zip). The raw file is kept unchanged with its SHA-256 and read for you.</>,
        <>From LC viewer or Xpectra: <b>File → Send to the lab notebook…</b> sends the open file to the sample whose code is in its name (BT-001-1_run3.lcd → BT-001-1). The first time it asks for the notebook's address and an <b>access key</b>: make one in Your account (click your name) → Access keys; it is shown once.</>,
        <>Kekulex: <b>Send the drawing to the lab notebook…</b> puts a drawing into an entry. ↗ <b>Open in LC viewer / Xpectra</b> on a file opens it in the desktop program.</>,
        <>On the sample page: <b>Characterisation</b> writes the paragraph for your thesis or SI from its data (MS found vs calculated, HPLC, λmax).</>,
        'Several HPLC runs of one reaction: the entry shows reaction monitoring (area % over time, and when it stopped changing).',
      ] },
      { title: 'At the bench', steps: [
        <>📱 <b>Bench</b> on an entry: big buttons for a phone with gloves on: the timers, the checklist, a photo, a quick note with the time.</>,
        'Timers count down in the top bar on any page and ring when done; ticks of a checklist record their time.',
        <>Dictation (🎤) can be turned on in Your account: the browser's speech recognition sends the sound to its maker (Google, Apple), so only for what may leave the lab.</>,
      ] },
      { title: 'Working together', steps: [
        <>Comment on an entry and @mention someone: they get a 🔔. <b>Your week</b> on the home page lists drafts to finish, witness requests and mentions.</>,
        <>⇄ <b>Compare</b> puts two entries side by side; the side of an entry shows when <b>the lab has done this before</b> (same product or a similar reaction).</>,
        <>🔗 <b>Share</b> on an entry: a read-only link for someone without an account, for 1 to 90 days; <b>Stop</b> ends it at once. Only that entry is shown.</>,
        <>💬 in the top bar: tell the administrators what is odd, missing or nice. They answer through your 🔔.</>,
      ] },
    ],
  },
  {
    id: 'owner', name: 'Project owner', who: 'You run a project (the student or postdoc who leads it, or the supervisor): you add people, set it up and follow it.',
    lessons: [
      { title: 'Set up a project', steps: [
        <><b>＋ New project</b> on the home page: a code (it starts every entry and sample code, e.g. BT) and a name. You are its owner.</>,
        <>Rename it or write its description on the project page (the code stays: it is in every entry).</>,
        <><b>Members</b> tab: add people by user name as <b>owner</b>, <b>member</b> (reads and writes) or <b>viewer</b> (reads only). Someone without an account: ask a lab administrator.</>,
        <><b>Templates</b> tab, or "save as template" on an entry: the project's usual entries (a standard workup, a method).</>,
        <><b>HPLC methods</b> tab: write each method once (column, eluents, gradient, flow, detection); runs then pick it, and comparing runs of different methods warns.</>,
      ] },
      { title: 'Follow the work', steps: [
        <><b>Dashboard</b>: entries per week per person, yields over time, what is still open and what is done but unsigned.</>,
        <><b>Reactions</b>: every reaction with scale, conditions, yield and purity, sortable; its <b>summary</b> makes the weekly group-meeting summary by person, printable.</>,
        <><b>Route</b>: the project's compounds connected through its entries, each step with its best yield, and the overall yield.</>,
        <><b>Screening</b>: an optimisation as a grid (catalyst × solvent …), each cell coloured by its yield; <b>Run</b> on an empty cell makes the entry.</>,
        'Witness the signed entries of your members when they ask (🔔).',
      ] },
      { title: 'Write it up', steps: [
        <>📑 <b>SI</b> on the project: pick entries, order and number the compounds, and get the Supporting Information as one Word file (scheme, reagents, procedure, characterisation of each).</>,
        <><b>References</b>: every DOI cited in the project's entries, in ACS style, exported as BibTeX or RIS.</>,
        <><b>Structure search</b>: find an exact molecule or a substructure among the project's drawings.</>,
      ] },
    ],
  },
  {
    id: 'admin', name: 'Lab administrator', who: 'You look after the notebook for the lab: accounts, the library, and that everything is well. Administrators are owners of every project.',
    lessons: [
      { title: 'Accounts', steps: [
        <><Link to="/accounts">Accounts</Link> (top bar) → make an account: name, user name, and optionally a project and role to put them in, or a demo project to try things on.</>,
        'You get a first password and a ready-to-send message (address, user name, password). Send it in a private message; they change the password at the first login.',
        <>Forgotten password: <b>New password</b>. Lost phone for two-step login: reset it there. Someone blocked after wrong passwords (5 for an account in 15 minutes): <b>Unblock</b>.</>,
        <>Someone who left: <b>deactivate</b> (their entries and signatures stay). Make or remove other administrators there too; every change is in the audit trail.</>,
      ], tip: 'Give each person their own account: signatures and the audit trail are only worth something when nobody shares a password.' },
      { title: 'Check that all is well', steps: [
        <><Link to="/status">Status</Link> (top bar): disk space, database size, the last backups, files that could not be read, the current tester link (with Copy).</>,
        <><b>Logins</b>: who logged in, from where, and the wrong tries. <b>Files unchanged?</b> re-reads every stored file and checks it against the SHA-256 recorded when it came in.</>,
        <><b>Errors in browsers</b>: errors on people's pages, with the page they were on; <b>Fixed</b> hides one until it comes back. <b>What is used</b>: how often each page and tool is opened (counts only, never what was written).</>,
        <><Link to="/feedback">Feedback</Link>: what people sent with 💬; <b>Mark done</b> (with a note) tells the sender.</>,
      ] },
      { title: 'The library', steps: [
        <>📚 <Link to="/library">Library</Link> → <b>＋ Add a document</b>: a paper, thesis chapter, procedure or notes (PDF, Word, text, or a scan or photo of pages), for the whole lab or one project's members.</>,
        'Its text is read: whole paragraphs, tables and two-column pages in order. Scans are read by OCR in the background ("reading the scanned pages…"); such documents say so: their numbers deserve a check against the original.',
        <>With the AI assistant on, tick <b>Let the AI read it</b>: it lists the document's procedures with their yields and compounds (a few minutes for a long SI). Procedures marked ⚠ "not found in the document" may be mixed up: check them.</>,
        <>A PDF with some scanned pages among its text: <b>🔍 Read scanned pages</b> on it.</>,
        'Entries then show the documents they relate to (the same compound, or their words), and ✦ Ask answers from the library.',
      ] },
      { title: 'After an update', steps: [
        <>Everyone sees a short <Link to="/whats-new">What's new</Link> note once. Point testers to it, and to this guide (❓ in the top bar).</>,
      ] },
    ],
  },
  {
    id: 'server', name: 'The server', staffOnly: true,
    who: 'For whoever runs the machine the notebook is on (now this PC: Docker in WSL Debian, the tester link by a Cloudflare tunnel). The README has every detail.',
    lessons: [
      { title: 'Keep it running', steps: [
        <>It starts with Windows (scheduled task "Lab notebook (start with Windows)"): Debian, the notebook, and the tester link, checked every 2 minutes. The PC must stay on and awake.</>,
        <>The link changes after the PC restarts: the new one is on <Link to="/status">Status</Link>, in <code>tester-link.txt</code> in the project folder, and in a Windows notification.</>,
        <>By hand: <code>powershell -ExecutionPolicy Bypass -File tools\lan\tunnel.ps1</code> starts it and prints the link; <code>tools\lan\tunnel-stop.ps1</code> closes the link.</>,
      ] },
      { title: 'Update it after a change', steps: [
        <>In Debian (WSL), in the project folder: <code>docker compose build backend web</code>, then <code>docker compose up -d backend web</code>. The database changes are applied as it starts; the tester link stays.</>,
        <>Add a <b>What's new</b> note with each update (<code>frontend/src/whatsnew.tsx</code>).</>,
      ] },
      { title: 'Backups', steps: [
        <><code>deploy/backup.sh</code> every night (database and uploaded files, 14 days kept); copy <code>backups/</code> off the machine. Status shows the last ones.</>,
        'Try a restore once in a while: a backup only counts when it has been restored.',
      ] },
      { title: 'The AI assistant', steps: [
        <>In the server's <code>.env</code>: <code>AI_ASSISTANT=on</code>. <code>AI_PROVIDER=local</code> runs Qwen3 14B on the graphics card (free, nothing leaves the machine); <code>anthropic</code> uses Claude through Anthropic's API instead (needs a key; documents are sent to Anthropic).</>,
        <>The local model's setup (once): the README, <i>The AI assistant</i>. OCR of scans needs nothing more: Tesseract is in the server image.</>,
        'Keep .env private: it holds the secret key and any API key.',
      ] },
    ],
  },
]

export default function GuidePage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  useTitle('Guide')
  const levels = LEVELS.filter(l => !l.staffOnly || user?.is_staff)
  const id = params.get('level') || (user?.is_staff ? 'admin' : 'member')
  const level = levels.find(l => l.id === id) || levels[1]
  return (
    <div className="page guide">
      <div className="page-head"><h1>Guide</h1><span className="muted small">a tutorial for each level: pick yours</span></div>
      <nav className="tabs" role="tablist">
        {levels.map(l => <button key={l.id} role="tab" aria-selected={l.id === level.id} className={`tab${l.id === level.id ? ' active' : ''}`}
          onClick={() => setParams({ level: l.id })}>{l.name}</button>)}
      </nav>
      <p className="note">{level.who}{level.id !== 'viewer' && level.id !== 'server' && ' Everything of the levels before applies too.'}</p>
      {level.lessons.map((lesson, i) => (
        <section key={lesson.title} className="card guide-lesson">
          <h2>{i + 1}. {lesson.title}</h2>
          <ol>{lesson.steps.map((s, j) => <li key={j}>{s}</li>)}</ol>
          {lesson.tip && <p className="muted small">💡 {lesson.tip}</p>}
        </section>
      ))}
      <p className="muted small">Something not clear, or missing here? 💬 in the top bar tells the administrators. What changed lately: <Link to="/whats-new">What's new</Link>.</p>
    </div>
  )
}
