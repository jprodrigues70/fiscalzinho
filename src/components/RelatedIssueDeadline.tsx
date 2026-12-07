import { useEffect, useRef, useState } from 'react'
import type { ProjectItemRef } from '../domain/actions'

interface Deadline { iid: number; url: string; dueDate: string }
export type LoadRelatedIssueDeadline = (base: string, target: ProjectItemRef) => Promise<Deadline | null>

const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' })

export function RelatedIssueDeadline({ base, target: { projectId, iid }, load, onOpenLink }: {
  base: string
  target: ProjectItemRef
  load: LoadRelatedIssueDeadline
  onOpenLink: (url: string) => Promise<void>
}) {
  const marker = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [deadline, setDeadline] = useState<Deadline | null>(null)

  useEffect(() => {
    const node = marker.current
    if (!node) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let active = true
    void load(base, { projectId, iid }).then(value => { if (active) setDeadline(value) })
    return () => { active = false }
  }, [base, projectId, iid, load, visible])

  return <div ref={marker}>
    {deadline && <button type="button" className="text-button hint" onClick={() => void onOpenLink(deadline.url)}>
      Issue #{deadline.iid} · prazo: <time dateTime={deadline.dueDate}>{dateFormat.format(new Date(deadline.dueDate))}</time>
    </button>}
  </div>
}
