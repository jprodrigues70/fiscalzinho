import { useEffect, useRef, useState } from 'react'
import type { ProjectItemRef } from '../domain/actions'
import type { Pipeline } from '../domain/pipeline'
import { PipelineTrack } from './PipelinePanel'

export type LoadPipeline = (base: string, target: ProjectItemRef) => Promise<Pipeline | null>

export function InlinePipeline({ base, target, load, onSelect }: {
  base: string
  target: ProjectItemRef
  load: LoadPipeline
  onSelect: (pipeline: Pipeline, id: number) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [result, setResult] = useState<Pipeline | null | 'error' | undefined>(undefined)
  const { projectId, iid } = target

  useEffect(() => {
    const node = container.current
    if (!node) return
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let active = true
    void load(base, { projectId, iid }).then(
      pipeline => { if (active) setResult(pipeline) },
      () => { if (active) setResult('error') },
    )
    return () => { active = false }
  }, [base, iid, load, projectId, visible])

  return <div className="inline-pipeline" ref={container}>
    {result === undefined ? <span className="hint">Carregando jobs…</span>
      : result === 'error' ? <span className="hint">Jobs indisponíveis</span>
      : !result ? <span className="hint">Sem pipeline visível</span>
      : !result.jobs.length ? <span className="hint">Pipeline sem jobs</span>
      : <PipelineTrack jobs={result.jobs} onSelect={id => onSelect(result, id)} />}
  </div>
}
