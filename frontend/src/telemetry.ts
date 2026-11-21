// What the test phase needs to know, without anyone having to report it:
//   errors  a bug in the page (a script error, a failed promise) is sent to the server with the page it happened on;
//           administrators see them on the Status page
//   usage   how often each feature is used, counted per person and day (never what was written or opened)
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

function csrf() { return document.cookie.split('; ').find(c => c.startsWith('csrftoken='))?.split('=')[1] ?? '' }
function post(url: string, body: unknown) {
  return fetch(url, { method: 'POST', credentials: 'same-origin', keepalive: true,
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrf() }, body: JSON.stringify(body) }).catch(() => undefined)
}

// --------------------------------------------------------------------------------------------------------- errors
const sent = new Set<string>()
function report(message: string, stack = '') {
  // not ours: browser extensions, the harmless ResizeObserver warning, scripts of other sites
  if (!message || /ResizeObserver loop|extension:\/\/|^Script error\.?$/i.test(message + stack)) return
  const key = message + stack.split('\n')[1]
  if (sent.has(key) || sent.size > 20) return                            // once per page load, and not a flood
  sent.add(key)
  post('/api/errors/', { message: message.slice(0, 500), stack: stack.slice(0, 6000), page: location.pathname + location.search })
}

export function installErrorReporting() {
  addEventListener('error', e => report(e.message, e.error?.stack || `\n    at ${e.filename}:${e.lineno}:${e.colno}`))
  addEventListener('unhandledrejection', e => {
    const r = e.reason
    if (r?.name === 'ApiError' || r?.status) return                       // an answer of the server, shown to the person
    report(String(r?.message || r), r?.stack || '')
  })
}

// ---------------------------------------------------------------------------------------------------------- usage
let counts: Record<string, number> = {}
let timer = 0
function flush() {
  if (!Object.keys(counts).length) return
  const c = counts
  counts = {}
  post('/api/usage/', { counts: c })
}
/** Count one use of a feature ("timer start", "cite"); sent in batches. */
export function track(feature: string) {
  counts[feature] = (counts[feature] || 0) + 1
  clearTimeout(timer)
  timer = window.setTimeout(flush, 30_000)
}
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush() })

const PAGES: [RegExp, string][] = [
  [/^\/$/, 'projects'], [/^\/p\/\d+\/si/, 'si'], [/^\/e\/\d+\/bench/, 'bench'], [/^\/plan/, 'plan'], [/^\/compare-entries/, 'compare entries'],
  [/^\/library/, 'library'], [/^\/p\/\d+\/summary/, 'project summary'], [/^\/p\/\d+/, 'project'], [/^\/e\/\d+\/procedure/, 'final procedure'],
  [/^\/e\/\d+/, 'entry'], [/^\/s\/\d+\/label/, 'label'], [/^\/s\/\d+/, 'sample'], [/^\/labels/, 'labels sheet'], [/^\/compare/, 'compare'],
  [/^\/search/, 'search'], [/^\/calendar/, 'calendar'], [/^\/calibrations/, 'calibration'], [/^\/status/, 'status'], [/^\/keys/, 'your account'],
  [/^\/accounts/, 'accounts'], [/^\/feedback/, 'feedback'], [/^\/whats-new/, "what's new"],
]
/** Counts the pages people open (by kind: "page: entry", never which entry). */
export function usePageTracking(enabled: boolean) {
  const { pathname } = useLocation()
  useEffect(() => {
    if (!enabled) return
    const name = PAGES.find(([re]) => re.test(pathname))?.[1]
    if (name) track(`page: ${name}`)
  }, [pathname, enabled])
}
