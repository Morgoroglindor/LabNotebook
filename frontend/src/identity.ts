// The notebook's name in the browser tab: "BT-001 Methyl ester … · Lab notebook".
import { useEffect } from 'react'

export const APP_NAME = 'Lab notebook'

export function useTitle(...parts: (string | null | undefined | false)[]) {
  const text = parts.filter(Boolean).join(' · ')
  useEffect(() => {
    document.title = text ? `${text} · ${APP_NAME}` : APP_NAME
  }, [text])
}
