// The guide: a tutorial for each level of the notebook. First the positions in the lab, in order of seniority (Admin >
// PI > Lab manager > Postdoc > Graduate > Technician > Undergraduate > Visitor); then the roles in a project (owner,
// member, viewer); and, for administrators, the server. Step by step, with the names of the buttons as they are on the pages. It opens on the
// reader's own category; ?level= picks another. Keep it in step with the README when a feature changes.
import { type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { useTitle } from '../identity'

type Step = ReactNode | { node: ReactNode; skip: string[] }
interface Lesson { title: string; steps: Step[]; tip?: ReactNode }
interface Level { id: string; name: string; who: string; lessons: Lesson[]; group: 'category' | 'project' | 'server'; staffOnly?: boolean }

/** A step left out of the tutorials of these levels (an undergraduate makes no share links or access keys). */
const notFor = (node: ReactNode, ...skip: string[]) => ({ node, skip })
const isSkip = (s: Step): s is { node: ReactNode; skip: string[] } => typeof s === 'object' && s !== null && 'skip' in s

const k = (keys: string) => <kbd>{keys}</kbd>

const VIEWER: Level = {
    group: 'project', id: 'viewer', name: 'Viewer', who: 'You can read a project (its entries, samples and data) but not change it: a supervisor, a collaborator, a student following a project.',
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
}

const MEMBER: Level = {
    group: 'project', id: 'member', name: 'Member', who: 'You work in a project: you write entries, add samples and data, and sign your work.',
    lessons: [
      { title: 'Start: a demo project to try things on', steps: [
        <>On the home page, <b>Try a demo project</b> gives you a project of your own with a finished esterification (drawing, amounts, an HPLC run, a
          UV-vis spectrum). Change anything there: it is yours and not real data.</>,
        <>Do the first steps of the <b>Viewer</b> guide too (your password, two-step login).</>,
      ], tip: <>Everything you do is kept in the history and the audit trail: that is what makes the notebook a lab notebook, so no need to be afraid of mistakes, only to cross them out.</> },
      { title: 'A reaction from start to finish', steps: [
        <>In the project: <b>＋ New entry for today</b> (or <b>from a template…</b>, or <b>Start</b> on a card of the 🗂 Plan). The page is dated today; the title can change later, the day never does.</>,
        <>Kekulex in the notebook works as the desktop program with a mouse and keyboard: point at an atom and type <b>o</b>, <b>n</b>, <b>Shift+C</b> (Cl)…, at a bond <b>2</b> or <b>w</b>; <b>Ctrl+Z</b>, <b>Ctrl+C / V</b> (a SMILES or MOL from anywhere too), right-click for a menu, <b>?</b> for all the keys. Its ☰ menu: Check structure, Add missing charges, Rotate, Scale, Align, Arrange as reaction scheme, atom numbers, the journal styles.</>,
        <>Draw the reaction with Kekulex in the entry. Below it the <b>stoichiometry</b> fills in from the arrow: pick the limiting reagent, type amounts; equivalents, expected mass and green metrics follow. Fill in the <b>conditions</b> (temperature, time, solvent, atmosphere).</>,
        <>Write in the sections. In the editor: 📎 files, 📷 photo, ⏱ timer ("Reflux 3 h"), ☑ checklist, ⚗ solution calculator, ❞ cite a DOI. To correct, cross out (never erase). It saves as you go; {k('Ctrl+S')} saves at once, and with no connection it is kept on this device and sent later.</>,
        <>Continuing on another day: add a 📅 date stamp where the new day's work starts (the page offers one).</>,
        <>Make the product a <b>sample</b> (from the molecule in the drawing: its code is the entry's code with -1, -2 …). Note where it is kept; 🏷 <b>Label</b> prints a vial label with a QR code.</>,
        <>Add the result: the yield in the stoichiometry, the <b>outcome</b> next to the status (worked / partly / failed, and why: a failed reaction is then found before someone runs it again).</>,
        <>📄 <b>Final procedure</b> drafts the journal-style text (scheme, reagents table, amounts, yield, data) to edit and export as Word or PDF.</>,
        <>When it is finished: <b>Sign</b> with your password. The page closes; ask a colleague to <b>witness</b> it (an undergraduate's entry is <b>approved</b> instead: see Undergraduate). Later notes go in addenda. ↻ <b>Repeat</b> starts a new page with the same drawing, amounts and plan.</>,
      ] },
      { title: 'Instrument data', steps: [
        <>Data belongs to its entry: drop the files on the entry's <b>Data</b> section (a fluorescence spectrum, a voltammogram, a plate reader's export, an Agilent .D or Waters .raw folder as a .zip). Say which sample was measured if you like; it is not needed. The raw file is kept unchanged with its SHA-256, read for you, and opens right there.</>,
        <>On the project's <b>Data</b>, a kind's tab has <b>⤒ Upload … data</b>: the files go to an entry of that kind, or to a new one made for them.</>,
        <>A file open in an entry offers its row for the <b>Results</b>: a spectrum's λmax (and solvent, from the file name), a voltammogram's Epa, Epc, E1/2 and scan rate, a chromatogram's main peak: <b>＋ Add to the results</b>.</>,
        <>Cyclic voltammograms (CH Instruments, Gamry .DTA, BioLogic .mpt, Autolab, any Potential / Current table) are read: the second cycle gives Epa, Epc, E1/2 and ΔEp.</>,
        <>NMR: zip the Bruker experiment folder (e.g. <code>10/</code>, processed in TopSpin) or export JCAMP-DX (MestReNova, Delta). ¹H spectra give the SI line (shift, multiplicity, J, integral); <b>⧉ Copy for the SI</b>. Check the multiplets against the structure: overlapping signals are written as m.</>,
        <><b>∑ Calculations</b> appear under an entry's files when they apply: potentials vs Fc/Fc⁺ (pick the ferrocene run) and vs SHE (from the reference electrode in the conditions); with runs at several scan rates, ip against √v and the diffusion coefficient; with two fluorescence spectra, the relative quantum yield against a standard. ε is filled in the results when the conditions give the concentration.</>,
        <>Plates: <b>Keep this layout…</b> saves it for the project's next plates. A kinetic plate (reads over time) is fitted on each well's initial rate, final read or area under the curve.</>,
        <>📊 in the top bar: <b>Results across projects</b>, one column (IC50, E1/2, λmax …) over every project you see, by value.</>,
        <>A plot's toolbar has two more buttons: a figure for a paper as SVG or PNG (600 dpi), 8.5 cm wide, in one style.</>,
        <>A plate reader's export (Excel or text): say which wells are blanks and controls, which rows hold which compound, and the doses (highest, dilution); <b>∿ Fit the dose-response curves</b> gives each compound's IC50, Hill slope and R². Click a well to leave it out. The IC50s go to the results with one click.</>,
        notFor(<>From LC viewer or Xpectra: <b>File → Send to the lab notebook…</b> sends the open file to the sample whose code is in its name (BT-001-1_run3.lcd → BT-001-1). The first time it asks for the notebook's address and an <b>access key</b>: make one in Your account (click your name) → Access keys; it is shown once.</>, 'undergraduate'),
        notFor(<>Kekulex: <b>Send the drawing to the lab notebook…</b> puts a drawing into an entry. ↗ <b>Open in LC viewer / Xpectra</b> on a file opens it in the desktop program.</>, 'undergraduate'),
        <>On the sample page: <b>Characterisation</b> writes the paragraph for your thesis or SI from its data (MS found vs calculated, HPLC, λmax).</>,
        'Several HPLC runs of one reaction: the entry shows reaction monitoring (area % over time, and when it stopped changing).',
      ] },
      { title: 'At the bench', steps: [
        <>📱 <b>Bench</b> on an entry: big buttons for a phone with gloves on: the timers, the checklist, a photo, a quick note with the time.</>,
        'Timers count down in the top bar on any page and ring when done; ticks of a checklist record their time.',
        <>Dictation (🎤) can be turned on in Your account: the browser's speech recognition sends the sound to its maker (Google, Apple), so only for what may leave the lab.</>,
      ] },
      { title: 'Kinds of experiment', steps: [
        <>Every entry is a kind of experiment: <b>⚗ Synthesis</b>, <b>🧫 Assay</b>, <b>📈 Spectroscopy</b>, <b>⚡ Electrochemistry</b>, <b>📓 General</b>, or one your lab or project added. Pick it beside <b>＋ New entry for today</b>; an entry's kind can be changed in its header until it is signed.</>,
        <>The kind decides the page: a synthesis has its reaction drawn and its stoichiometry; an assay its conditions and a <b>Results</b> table (compound, cell line, IC50 …); a new entry starts with the kind's headings.</>,
        <>The project's <b>Data</b> has a tab for each kind: its results table (sort by a column, <b>⤓ Export as CSV</b>) and the files of its entries. Owners add tabs (<b>＋ Add a tab</b>): one of the lab's kinds, or a new one with its own sections, headings and columns (EPR: g-value, linewidth …). PIs and lab managers make kinds for the whole lab.</>,
        'Results of a signed entry are locked with it; every row added, changed or removed is in the audit trail.',
      ] },
      { title: 'Procedures from the library', steps: [
        <>On an entry, <b>📚 Procedures from the library</b> (beside the page) lists the library's procedures about its compounds; or type a compound or a reaction and <b>Find</b>. Open one and <b>Insert</b>: it goes where your cursor is, quoted, with the document it comes from. When its compounds have structures, <b>Insert, with the reaction and its table</b> also draws the reaction in Kekulex (reagents above the arrow, conditions below) and fills the stoichiometry table with the amounts the text gives; check them, they are read from the text.</>,
        <>In the 📚 <Link to="/library">Library</Link>, under a document's procedures: <b>＋ New entry from this</b> starts a page of today in the project you choose, with the procedure quoted in its Procedure section (and its reaction and table, when its compounds have structures), to repeat or adapt it.</>,
        'A procedure marked ⚠ was listed by the AI but not found in the document: check it in the original before you rely on it.',
        <>A compound whose name is not systematic (betalamic acid, BeetBlue, "3a") has no structure until the lab gives it one: under <b>⌬ Structures</b> in the Library, PIs and lab managers type its SMILES or a systematic name, or <b>✎ Draw in Kekulex</b> (a drawing from the desktop Kekulex: Edit → Copy as SMILES, then paste), once, and every procedure naming it can be drawn. <b>＋ Add a compound</b> gives a name of your own (a compound no document names yet) its structure; <b>✎ Change</b> corrects a known one. A product without a structure is written by its name after the arrow.</>,
        <>Suggestions wait there to be checked: structures <b>read from a paper's figures</b> (⌬ Read structures from its figures, on servers with the structure reader), each shown beside the drawing it was read from and checked against the formula or HRMS the paper gives; or found in <b>PubChem</b> by name (when the server allows it). Accept only what you recognise.</>,
      ] },
      { title: 'Working together', steps: [
        <>Comment on an entry and @mention someone: they get a 🔔. <b>Your week</b> on the home page lists drafts to finish, witness requests and mentions.</>,
        <>⇄ <b>Compare</b> puts two entries side by side; the side of an entry shows when <b>the lab has done this before</b> (same product or a similar reaction).</>,
        notFor(<>🔗 <b>Share</b> on an entry: a read-only link for someone without an account, for 1 to 90 days; <b>Stop</b> ends it at once. Only that entry is shown.</>, 'undergraduate'),
        <>💬 in the top bar: tell the administrators what is odd, missing or nice. They answer through your 🔔.</>,
      ] },
    ],
}

const OWNER: Level = {
    group: 'project', id: 'owner', name: 'Project owner', who: 'You run a project (the student or postdoc who leads it, or the supervisor): you add people, set it up and follow it.',
    lessons: [
      { title: 'Set up a project', steps: [
        <><b>＋ New project</b> on the home page: a code (it starts every entry and sample code, e.g. BT) and a name. You are its owner.</>,
        <>Rename it or write its description on the project page (the code stays: it is in every entry).</>,
        <><b>Members</b> tab: add people by user name as <b>owner</b>, <b>member</b> (reads and writes) or <b>viewer</b> (reads only); two graduate students can own one project together. When you make a project, <b>Shared with</b> adds them at once. Someone without an account: ask a lab administrator.</>,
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
}

const ADMIN: Level = {
    group: 'category', id: 'admin', name: 'Admin', who: 'The top category: you look after the notebook for the lab (accounts and categories, the library, and that everything is well). Administrators are owners of every project.',
    lessons: [
      { title: 'Accounts', steps: [
        <><Link to="/accounts">Accounts</Link> (top bar) → make an account: name, user name, its <b>position</b> (Admin, PI, Lab manager, Postdoc, Graduate, Technician, Undergraduate, Visitor), a <b>last day</b> for a visitor, and optionally a project and role to put them in, or a demo project to try things on.</>,
        <>Change someone's position on their row (a student who graduated, a new PI) and their end date. The tutorials of each position say what it may do.</>,
        'You get a first password and a ready-to-send message (address, user name, password). Send it in a private message; they change the password at the first login.',
        <>Forgotten password: <b>New password</b>. Lost phone for two-step login: reset it there. Someone blocked after wrong passwords (5 for an account in 15 minutes): <b>Unblock</b>.</>,
        <>Someone leaving: <b>Hand over</b> the projects they own to a colleague, then <b>deactivate</b> them (their entries and signatures stay). A week before an account's last day, you and they get a 🔔. Every change is in the audit trail.</>,
        <>A new account gets a welcome in its 🔔 pointing to its tutorial here.</>,
      ], tip: 'Give each person their own account: signatures and the audit trail are only worth something when nobody shares a password.' },
      { title: 'Research groups (when several share the notebook)', steps: [
        <>On <Link to="/accounts">Accounts</Link>, <b>Research groups</b>: make one per group ("Lima group"), then choose each project's group there and each person's group on their row.</>,
        'A PI or postdoc in a group then reads that group\'s projects (and those in no group); a PI or lab manager in a group looks after that group\'s accounts, and the accounts they make join it. New projects join their maker\'s group.',
        'Without groups the whole lab is one, as before. Removing a group keeps its people and projects, in no group.',
      ] },
      { title: 'Check that all is well', steps: [
        <><Link to="/status">Status</Link> (top bar): disk space, database size, the last backups, files that could not be read, the current tester link (with Copy).</>,
        <><b>Logins</b>: who logged in, from where, and the wrong tries. <b>Files unchanged?</b> re-reads every stored file and checks it against the SHA-256 recorded when it came in.</>,
        <><b>Errors in browsers</b>: errors on people's pages, with the page they were on; <b>Fixed</b> hides one until it comes back. <b>What is used</b>: how often each page and tool is opened (counts only, never what was written).</>,
        <><Link to="/feedback">Feedback</Link>: what people sent with 💬; <b>Mark done</b> (with a note) tells the sender.</>,
      ] },
      { title: 'The library', steps: [
        <>📚 <Link to="/library">Library</Link> → <b>＋ Add a document</b>: a paper, thesis chapter, procedure or notes (PDF, Word, text, or a scan or photo of pages), for the whole lab, your research group (its group library) or one project's members.</>,
        'Its text is read: whole paragraphs, tables and two-column pages in order. Scans are read by OCR in the background ("reading the scanned pages…"); such documents say so: their numbers deserve a check against the original.',
        <>With the AI assistant on, tick <b>Let the AI read it</b>: it lists the document's procedures with their yields and compounds (a few minutes for a long SI). Procedures marked ⚠ "not found in the document" may be mixed up: check them.</>,
        <>A PDF with some scanned pages among its text: <b>🔍 Read scanned pages</b> on it.</>,
        'Entries then show the documents they relate to (the same compound, or their words), and ✦ Ask answers from the library.',
      ] },
      { title: 'After an update', steps: [
        <>Everyone sees a short <Link to="/whats-new">What's new</Link> note once. Point testers to it, and to this guide (❓ in the top bar).</>,
      ] },
    ],
}

const SERVER: Level = {
    group: 'server', id: 'server', name: 'The server', staffOnly: true,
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
}

const SUPERVISION: Lesson = { title: 'The supervision page', steps: [
  <>👥 <Link to="/supervision">Supervision</Link> (top bar): one card per person below you in your group: entries of the last two weeks, entries to <b>approve</b>, drafts not signed after two weeks, samples without data, their last activity, and an end date coming.</>,
  <>Tick <b>only those with something waiting</b> for a quick look before the group meeting; each entry and sample is a link.</>,
] }

const THESIS: Lesson = { title: 'Your thesis', steps: [
  <>🎓 <Link to="/thesis">Thesis</Link> (home page): your entries with a reaction, from all your projects. Choose a chapter next to each; order them; name each compound.</>,
  'Fill in the title page (title, degree, institution, year) and how compounds are numbered: per chapter (1.1, 1.2 …) or through the thesis (1, 2, 3 …).',
  <>⤓ <b>Word</b>: the title page, each chapter with its opening text and each compound's scheme, reagents table, procedure and characterisation (as on its final-procedure page: edit it there first), and the references cited in those entries.</>,
  'The plan is kept in this browser while you work on it, so you can come back to it.',
] }

const PI: Level = {
  group: 'category', id: 'pi', name: 'PI', who: 'Below Admin: a principal investigator, who leads the group. You read every project of the lab, approve the students\' work, look after the accounts of the positions below yours and add to the library.',
  lessons: [
    { title: 'What a PI can do', steps: [
      <>You read <b>every project</b> of the lab (as a viewer where you are not a member): the home page lists them all. To write in one, have its owner add you, or make your own with <b>＋ New project</b>.</>,
      <>You <b>witness and approve</b> entries in any project: an undergraduate's signed entry counts as done once you (or a graduate student or an administrator) approve it. The 🔔 tells you when one is waiting.</>,
      <><Link to="/accounts">Accounts</Link> (top bar) shows the accounts of the positions below yours (Postdoc, Graduate, Technician, Undergraduate, Visitor): make new ones (with a first password to hand over and a project to join), give a <b>New password</b>, reset two-step login, <b>Unblock</b>, change someone's position among those, and give a visitor a last day. Administrators, PIs, lab managers and deactivating are for the lab administrators.</>,
      <>📚 <Link to="/library">Library</Link> → <b>＋ Add a document</b>: the group's papers, theses and old procedures, and let the AI read them (see the Admin tutorial, <i>The library</i>).</>,
      <>Someone leaving: <b>Hand over</b> (on Accounts) gives the projects they own to a colleague; a week before a visitor's last day you get a 🔔.</>,
    ] },
    SUPERVISION,
    ...OWNER.lessons.slice(1),
  ],
}

const GRADUATE: Level = {
  group: 'category', id: 'graduate', name: 'Graduate', who: 'Below Postdoc: a graduate student (master\'s or PhD). You run your own projects, do the daily work, and approve the entries of the undergraduates and visitors in your projects.',
  lessons: [
    { title: 'What a graduate student can do', steps: [
      <>Everything of the daily work below, and your own projects: <b>＋ New project</b> on the home page (see Project owner for setting one up and adding people). Working on a project with another graduate student: pick them under <b>Shared with</b> when you make it (as co-owners or members), or add them later on its <b>Members</b> tab.</>,
      <>Add papers, theses and procedures to the library of a project you write in: 📚 <Link to="/library">Library</Link> → <b>＋ Add a document</b>; its members see them, and you can read them again or remove them. The whole lab's library is kept by PIs and lab managers.</>,
      <>Approve the entries of the undergraduates and visitors in your projects: on their signed entry, <b>✅ Approve this entry</b> with your password (🔔 tells you when one is waiting). Until then it shows "awaiting approval".</>,
      <>Share links for people outside the notebook, and access keys for the desktop programs.</>,
    ] },
    ...MEMBER.lessons,
    THESIS,
  ],
}

const UNDERGRADUATE: Level = {
  group: 'category', id: 'undergraduate', name: 'Undergraduate', who: 'Below Technician: an undergraduate (a research or final-year student). You work in the projects your PI or a graduate student adds you to; your signed entries are approved by one of them.',
  lessons: [
    { title: 'What is different for you', steps: [
      <>You work in the projects a PI or a graduate student adds you to; you do not make projects (but <b>Try a demo project</b> on the home page is yours to practise on).</>,
      <>When an entry is finished, <b>Sign</b> it as usual: the graduate students and PIs of the project are told, and it shows "awaiting approval" until one of them <b>approves</b> it. Then it counts as done.</>,
      <>No share links for people outside the notebook, and no access keys: upload your instrument files on the entry's Data (or ask your graduate student to send them from LC viewer or Xpectra).</>,
    ], tip: 'Ask early: your graduate student or PI can read your entries at any time, and comments (@name) reach them.' },
    ...MEMBER.lessons.map(l => ({ ...l, steps: l.steps.filter(s => !(isSkip(s) && s.skip.includes('undergraduate'))) })),
  ],
}

const LAB_MANAGER: Level = {
  group: 'category', id: 'lab_manager', name: 'Lab manager', who: 'Below PI: you run the lab day to day: the people\'s accounts, the library, the instruments and what is kept where. You read the projects you are a member of.',
  lessons: [
    { title: 'What a lab manager can do', steps: [
      <><Link to="/accounts">Accounts</Link> (top bar): the accounts of the positions below yours (Postdoc, Graduate, Technician, Undergraduate, Visitor), as a PI does: new accounts with a first password to hand over, <b>New password</b>, two-step reset, <b>Unblock</b>, positions among those, and a <b>last day</b> for visitors (the account stops logging in after it).</>,
      <>📚 <Link to="/library">Library</Link>: add the lab's documents (SOPs, safety sheets, old theses, scans) and let the AI read them (see the Admin tutorial, <i>The library</i>).</>,
      <>Unlike a PI you read only the projects you are in: ask a project's owner to add you (a viewer is enough to follow it).</>,
      <>Your own work and projects as a graduate student's (see Graduate): projects, keys for the instrument PCs, share links.</>,
    ], tip: 'Give visitors an end date when you make their account: nobody has to remember to close it.' },
    ...OWNER.lessons.slice(0, 1),
  ],
}

const POSTDOC: Level = {
  group: 'category', id: 'postdoc', name: 'Postdoc', who: 'Below Lab manager: a postdoctoral researcher. You do research like a graduate student, read every project of the lab and approve the students\' entries; accounts stay with the PI and the lab manager.',
  lessons: [
    { title: 'What a postdoc can do', steps: [
      <>You read <b>every project</b> of the lab (as a viewer where you are not a member), to help the students: the home page lists them all.</>,
      <>You <b>approve</b> undergraduates' and visitors' signed entries in any project: <b>✅ Approve this entry</b> with your password. The 🔔 tells you when one is waiting.</>,
      <>Your own projects, keys for the desktop programs and share links, as a graduate student.</>,
    ] },
    SUPERVISION,
    ...MEMBER.lessons.slice(1),
    ...OWNER.lessons.slice(1),
  ],
}

const TECHNICIAN: Level = {
  group: 'category', id: 'technician', name: 'Technician', who: 'Below Graduate: you run the instruments and the lab\'s routine work. Your rights are a graduate student\'s; the position shows who looks after the instruments.',
  lessons: [
    { title: 'Instruments and the notebook', steps: [
      <>Make an <b>access key</b> for each instrument PC (click your name → Your account → Access keys) and enter it in LC viewer or Xpectra: <b>File → Send to the lab notebook…</b> then sends each run to the sample in its file name (BT-001-1_run3.lcd → BT-001-1).</>,
      <>Write each HPLC method once in a project's <b>HPLC methods</b> tab (column, eluents, gradient, flow, detection), so every run names its method.</>,
      <>Calibration curves (a project's <b>Data</b> tab): standards, the fit with R², and the unknowns' concentrations.</>,
      <>🏷 Labels for the samples you measure, and 📷 in the top bar on a phone to open a sample from its label.</>,
    ] },
    ...MEMBER.lessons.slice(1),
  ],
}

const VISITOR: Level = {
  group: 'category', id: 'visitor', name: 'Visitor', who: 'Below Undergraduate: a visiting researcher or an outside collaborator. You work in the projects you are added to, like an undergraduate, and your account may have a last day.',
  lessons: [
    { title: 'What is different for you', steps: [
      <>You work in the projects you are added to; you do not make projects (but <b>Try a demo project</b> on the home page is yours to practise on).</>,
      <>Your signed entries are <b>approved</b> by a graduate student, a postdoc or a PI of the project, as an undergraduate's: until then they show "awaiting approval".</>,
      <>No share links and no access keys: upload files on the entry's Data.</>,
      <>Your account may have a <b>last day</b> (the lab manager or PI sets it): after it you can no longer log in. Your entries stay in the notebook.</>,
    ] },
    ...UNDERGRADUATE.lessons.slice(1),
  ],
}

// the positions in order of seniority; then the roles in a project; then the server
const LEVELS: Level[] = [ADMIN, PI, LAB_MANAGER, POSTDOC, GRADUATE, TECHNICIAN, UNDERGRADUATE, VISITOR, OWNER, MEMBER, VIEWER, SERVER]

export default function GuidePage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  useTitle('Guide')
  const levels = LEVELS.filter(l => !l.staffOnly || user?.is_staff)
  const id = params.get('level') || user?.category || 'graduate'
  const level = levels.find(l => l.id === id) || GRADUATE
  const tab = (l: Level) => <button key={l.id} role="tab" aria-selected={l.id === level.id} className={`tab${l.id === level.id ? ' active' : ''}`}
    onClick={() => setParams({ level: l.id })}>{l.name}{l.id === user?.category && <span className="muted small"> (you)</span>}</button>
  return (
    <div className="page guide">
      <div className="page-head"><h1>Guide</h1><span className="muted small">a tutorial for each level: pick yours</span></div>
      <nav className="tabs guide-tabs" role="tablist" aria-label="Levels">
        <span className="muted small guide-group">Position</span>{levels.filter(l => l.group === 'category').map(tab)}
        <span className="muted small guide-group">In a project</span>{levels.filter(l => l.group === 'project').map(tab)}
        {levels.some(l => l.group === 'server') && <span className="muted small guide-group">Running it</span>}{levels.filter(l => l.group === 'server').map(tab)}
      </nav>
      <p className="note">{level.who}</p>
      {level.lessons.map((lesson, i) => (
        <section key={lesson.title} className="card guide-lesson">
          <h2>{i + 1}. {lesson.title}</h2>
          <ol>{lesson.steps.map((s, j) => <li key={j}>{isSkip(s) ? s.node : s}</li>)}</ol>
          {lesson.tip && <p className="muted small">💡 {lesson.tip}</p>}
        </section>
      ))}
      <p className="muted small">Something not clear, or missing here? 💬 in the top bar tells the administrators. What changed lately: <Link to="/whats-new">What's new</Link>.</p>
    </div>
  )
}
