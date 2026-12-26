import { useEffect, useMemo, useState } from "react"
import { LARGE_TEXT } from "@/components/tools/shared/text-source"
import { IocCollector, extractIndicators, inSlices, type Indicator } from "@/lib/ioc"

const NONE: Indicator[] = []

// typed text is read at once; a pasted log is read in slices so the page keeps responding
export function useIndicators(text: string): { items: Indicator[]; progress: number | null } {
  const large = text.length > LARGE_TEXT
  const typed = useMemo(() => (large ? NONE : extractIndicators(text)), [text, large])
  const [read, setRead] = useState<{ text: string; items: Indicator[] } | null>(null)
  const [share, setShare] = useState({ text: "", value: 0 })

  useEffect(() => {
    if (!large) return
    const controller = new AbortController()
    const collector = new IocCollector()
    void inSlices(text, (chunk) => collector.add(chunk), {
      signal: controller.signal,
      onProgress: (value) => setShare({ text, value }),
    }).then((finished) => {
      if (finished) setRead({ text, items: collector.finish() })
    })
    return () => controller.abort()
  }, [text, large])

  if (!large) return { items: typed, progress: null }
  if (read?.text === text) return { items: read.items, progress: null }
  return { items: NONE, progress: share.text === text ? share.value : 0 }
}
