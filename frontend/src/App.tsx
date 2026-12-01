import { useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './auth'
import { managesAccounts, readsAll } from './api'
import Bell from './components/Bell'
import FeedbackButton from './components/FeedbackButton'
import TimerTray from './components/TimerTray'
import ScanButton from './components/ScanButton'
import Shortcuts from './components/Shortcuts'
import FeedbackPage from './pages/FeedbackPage'
import ComparePage from './pages/ComparePage'
import ResultsSearchPage from './pages/ResultsSearchPage'
import SearchPage from './pages/SearchPage'
import CalibrationPage from './pages/CalibrationPage'
import KeysPage from './pages/KeysPage'
import AccountsPage from './pages/AccountsPage'
import LabelPage from './pages/LabelPage'
import StatusPage from './pages/StatusPage'
import SummaryPage from './pages/SummaryPage'
import ExperimentPage from './pages/ExperimentPage'
import LoginPage from './pages/LoginPage'
import ProcedurePage from './pages/ProcedurePage'
import ProjectPage from './pages/ProjectPage'
import ProjectsPage from './pages/ProjectsPage'
import SamplePage from './pages/SamplePage'
import CalendarPage from './pages/CalendarPage'
import SIPage from './pages/SIPage'
import CompareEntriesPage from './pages/CompareEntriesPage'
import PlanPage from './pages/PlanPage'
import BenchPage from './pages/BenchPage'
import LibraryPage from './pages/LibraryPage'
import GuidePage from './pages/GuidePage'
import SupervisionPage from './pages/SupervisionPage'
import ThesisPage from './pages/ThesisPage'
import SharedPage from './pages/SharedPage'
import { WhatsNewPage, WhatsNewPopup } from './whatsnew'
import { usePageTracking } from './telemetry'
import { cycleTheme, useThemeChoice } from './theme'

export function ThemeButton() {
  const choice = useThemeChoice()
  const label = { system: 'Theme: follow the system', light: 'Theme: light', dark: 'Theme: dark' }[choice]
  return <button className="icon" title={`${label} (click to change)`} onClick={cycleTheme}>{choice === 'system' ? '◐' : choice === 'light' ? '☀' : '☾'}</button>
}

export default function App() {
  const { user, ready, logout } = useAuth()
  const location = useLocation()
  usePageTracking(!!user)
  if (location.pathname.startsWith('/shared/')) return <Routes><Route path="/shared/:token" element={<SharedPage />} /></Routes>   // no login
  if (!ready) return <div className="center muted">Loading…</div>
  if (!user && location.pathname !== '/login') return <Navigate to="/login" replace state={{ from: location.pathname }} />
  const initials = user ? user.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase() : ''

  return (
    <div className="app">
      {user && (
        <header className="topbar">
          <Link to="/" className="brand"><img src="/icon.svg" alt="" className="logo-img" /><span className="brand-name">Lab notebook</span></Link>
          <SearchBox />
          <span className="spacer" />
          <TimerTray />
          <ScanButton />
          <Link to="/library" className="icon calendar-link" title="Library: the lab's past papers, theses and procedures" aria-label="Library">📚</Link>
          <Link to="/results" className="icon calendar-link" title="Results across projects: every IC50, E1/2, λmax … by value" aria-label="Results across projects">📊</Link>
          <Link to="/plan" className="icon calendar-link" title="Plan: the week's experiments" aria-label="Plan">🗂</Link>
          <Link to="/calendar" className="icon calendar-link" title="Calendar: the entries of each day" aria-label="Calendar">📅</Link>
          {readsAll(user) && <Link to="/supervision" className="icon calendar-link" title="Supervision: the people below you, and what waits for you" aria-label="Supervision">👥</Link>}
          <Link to="/guide" className="icon calendar-link" title="Guide: a tutorial for each level (viewer, member, project owner, administrator)" aria-label="Guide">❓</Link>
          <FeedbackButton />
          <Bell />
          {managesAccounts(user) && <Link to="/accounts" className="button ghost small" title={user.is_staff ? 'Make accounts, reset passwords' : 'The accounts of the positions below yours'}>Accounts</Link>}
          {user.is_staff && <Link to="/status" className="button ghost small status-link" title="Disk, database, backups">Status</Link>}
          <ThemeButton />
          <Link to="/keys" className="user" title="Your password, and access keys for LC viewer, Xpectra and Kekulex"><span className="avatar">{initials}</span><span className="user-name">{user.name}</span></Link>
          <button className="small ghost" onClick={logout} title="Log out"><span className="logout-text">Log out</span><span className="logout-icon" aria-hidden>⏻</span></button>
        </header>
      )}
      {user && <Shortcuts />}
      {user && <WhatsNewPopup />}
      <main>
        <Routes>
          <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/p/:id" element={<ProjectPage />} />
          <Route path="/e/:id" element={<ExperimentPage />} />
          <Route path="/e/:id/procedure" element={<ProcedurePage />} />
          <Route path="/s/:id" element={<SamplePage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/results" element={<ResultsSearchPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/p/:id/summary" element={<SummaryPage />} />
          <Route path="/s/:id/label" element={<LabelPage />} />
          <Route path="/labels" element={<LabelPage />} />
          <Route path="/calibrations/:id" element={<CalibrationPage />} />
          <Route path="/status" element={<StatusPage />} />
          <Route path="/keys" element={<KeysPage />} />
          <Route path="/accounts" element={<AccountsPage />} />
          <Route path="/feedback" element={<FeedbackPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/p/:id/si" element={<SIPage />} />
          <Route path="/compare-entries" element={<CompareEntriesPage />} />
          <Route path="/plan" element={<PlanPage />} />
          <Route path="/e/:id/bench" element={<BenchPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/whats-new" element={<WhatsNewPage />} />
          <Route path="/guide" element={<GuidePage />} />
          <Route path="/supervision" element={<SupervisionPage />} />
          <Route path="/thesis" element={<ThesisPage />} />
          <Route path="*" element={<div className="center">Page not found. <Link to="/">Projects</Link></div>} />
        </Routes>
      </main>
    </div>
  )
}

function SearchBox() {
  const navigate = useNavigate()
  const location = useLocation()
  const [q, setQ] = useState(location.pathname === '/search' ? new URLSearchParams(location.search).get('q') || '' : '')
  return (
    <form className="topsearch" onSubmit={e => { e.preventDefault(); if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`) }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search entries, samples, data…  (/ to search, Ctrl+K to jump)" aria-label="Search" />
    </form>
  )
}
