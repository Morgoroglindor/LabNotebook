// Dictation: speak instead of typing (gloves on). It uses the browser's own speech recognition, which sends the audio
// to the browser maker's service (Google for Chrome and Edge on Android, Apple for Safari), so it is off until each
// person turns it on (Your account). Nothing is sent to or kept by the notebook.
import { useEffect, useRef, useState } from 'react'

const KEY = 'nb-dictation'
export const dictationSupported = () => typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
export const dictationOn = () => localStorage.getItem(KEY) === 'on'
export const setDictation = (on: boolean) => (on ? localStorage.setItem(KEY, 'on') : localStorage.removeItem(KEY))

/** Start / stop listening; each finished phrase goes to onText. */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const rec = useRef<any>(null)
  const cb = useRef(onText)
  cb.current = onText
  useEffect(() => () => rec.current?.stop(), [])
  function toggle() {
    if (listening) { rec.current?.stop(); return }
    const R = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    const r = new R()
    r.lang = navigator.language || 'en-US'
    r.continuous = true
    r.interimResults = false
    r.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) cb.current(e.results[i][0].transcript.trim())
    }
    r.onend = () => setListening(false)
    r.onerror = () => setListening(false)
    rec.current = r
    r.start()
    setListening(true)
  }
  return { listening, toggle, available: dictationSupported() && dictationOn() }
}
