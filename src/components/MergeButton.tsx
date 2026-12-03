import { useEffect, useRef, useState } from 'react'
import type { ProjectItemRef } from '../domain/actions'

export type LoadMergeReadiness = (base: string, target: ProjectItemRef) => Promise<string | null>

export function MergeButton({ base, target, hasPendingWork, merging, load, onSelect }: {
  base: string
  target: ProjectItemRef
  hasPendingWork: boolean
  merging: boolean
  load: LoadMergeReadiness
  onSelect: (sha: string) => void
}) {
  const node = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [result, setResult] = useState<{ load: LoadMergeReadiness; sha: string | null }>()
  const { projectId, iid } = target

  useEffect(() => {
    if (!node.current || hasPendingWork) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(node.current)
    return () => observer.disconnect()
  }, [hasPendingWork])

  useEffect(() => {
    if (!visible || hasPendingWork) return
    let active = true
    void load(base, { projectId, iid }).then(
      sha => { if (active) setResult({ load, sha }) },
      () => { if (active) setResult({ load, sha: null }) },
    )
    return () => { active = false }
  }, [base, hasPendingWork, iid, load, projectId, visible])

  const sha = result?.load === load ? result.sha : null
  return <span ref={node} title="Merge" className="merge-control">
    <button type="button" className="icon merge-button" aria-label="Merge"
      disabled={merging || hasPendingWork || !sha} onClick={() => { if (sha) onSelect(sha) }}>✓</button>
  </span>
}
