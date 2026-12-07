import { useEffect, useRef, useState } from 'react'
import type { ProjectItemRef } from '../domain/actions'

export type LoadRelatedMergeRequestCount = (base: string, target: ProjectItemRef) => Promise<number>

export function RelatedMergeRequestCount({ base, target: { projectId, iid }, load }: {
  base: string
  target: ProjectItemRef
  load: LoadRelatedMergeRequestCount
}) {
  const marker = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [count, setCount] = useState(0)

  useEffect(() => {
    const actions = marker.current?.parentElement
    if (!actions) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(actions)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let active = true
    void load(base, { projectId, iid }).then(value => { if (active) setCount(value) })
    return () => { active = false }
  }, [base, projectId, iid, load, visible])

  const label = count === 1 ? "1 MR relacionado" : count + " MRs relacionados"
  return <span ref={marker} className="related-mr-count" role={count ? "img" : undefined}
    aria-label={count ? label : undefined} title={count ? label : undefined}>{count > 0 && <>
    <svg aria-hidden="true"
    width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <circle cx="4" cy="3" r="1.5" /><circle cx="4" cy="13" r="1.5" /><circle cx="12" cy="3" r="1.5" />
    <path d="M4 4.5v7M12 4.5v1a4 4 0 0 1-4 4H4" />
    </svg>{count}
  </>}</span>
}
