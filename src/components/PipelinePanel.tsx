import { useEffect, useState } from 'react'
import type { ProjectItemRef } from '../domain/actions'
import { jobsByStage, type Pipeline, type PipelineJob } from '../domain/pipeline'
import { message, mock } from '../hooks/usePolling'
import { GitLabClient } from '../services/gitlab/client'
import { mockPipeline } from '../services/gitlab/mock'
import type { GitLabConnection } from '../storage/settings'
import { ErrorNotice } from './ErrorNotice'

const labels: Partial<Record<string, string>> = {
  success: 'Sucesso', failed: 'Falhou', running: 'Em execução', pending: 'Na fila',
  created: 'Criado', skipped: 'Ignorado', manual: 'Manual', scheduled: 'Agendado',
  canceled: 'Cancelado', canceling: 'Cancelando', preparing: 'Preparando', neutral: 'Neutro',
  waiting_for_resource: 'Aguardando recurso', waiting_for_callback: 'Aguardando resposta',
}
function statusInfo(status: string, allowFailure?: boolean) {
  const tolerated = status === 'failed' && allowFailure
  const tone = tolerated ? 'warning' : ['success', 'failed', 'running'].includes(status) ? status : 'idle'
  return { tone, label: tolerated ? 'Falha permitida' : labels[status] ?? status }
}

function Status({ status, allowFailure }: { status: string; allowFailure?: boolean }) {
  const { tone, label } = statusInfo(status, allowFailure)
  return <span className={'job-status job-status-' + tone}>
    {label}
  </span>
}

export function PipelineTrack({ jobs, selectedJob, onSelect, label = 'Status dos jobs do pipeline' }: {
  jobs: Pipeline['jobs']
  selectedJob?: number | null
  onSelect: (id: number) => void
  label?: string
}) {
  return <ol className="pipeline-track" aria-label={label}>
    {jobsByStage(jobs).flatMap(([, stageJobs]) => stageJobs.map(job => {
      const { tone, label } = statusInfo(job.status, job.allowFailure)
      const description = job.stage + ' / ' + job.name + ' · ' + label
      return <li key={job.id}>
        <button type="button" className={'job-indicator indicator-' + tone}
          aria-label={description} title={description}
          aria-pressed={selectedJob === undefined ? undefined : selectedJob === job.id}
          onClick={() => onSelect(job.id)} />
      </li>
    }))}
  </ol>
}

type Result = { pipeline: Pipeline | null } | { error: string }

export function PipelinePanel({ target, pipelineId, settings, initialPipeline, initialJob, onBack, onOpen, onInvestigate }: {
  target: ProjectItemRef
  pipelineId?: number
  settings: GitLabConnection | null
  initialPipeline?: Pipeline
  initialJob?: number
  onBack: () => void
  onOpen: (url: string) => void
  onInvestigate: (pipeline: Pipeline, job: PipelineJob) => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result | null>(() => initialPipeline ? { pipeline: initialPipeline } : null)
  const [selectedJob, setSelectedJob] = useState<number | null>(initialJob ?? null)
  const [errorDismissed, setErrorDismissed] = useState(false)
  const { projectId, iid } = target

  useEffect(() => {
    if (!attempt && initialPipeline) return
    let active = true
    async function load() {
      try {
        if (!mock && !settings) throw new Error('Configure o GitLab antes de consultar o pipeline.')
        const client = settings ? new GitLabClient(settings) : null
        const pipeline = mock ? mockPipeline(iid) : pipelineId
          ? await client!.getPipelineById(projectId, pipelineId)
          : await client!.getPipeline({ projectId, iid })
        if (active) setResult({ pipeline })
      } catch (error) {
        if (active) setResult({ error: message(error) })
      }
    }
    void load()
    return () => { active = false }
  }, [attempt, iid, initialPipeline, pipelineId, projectId, settings])

  useEffect(() => {
    if (selectedJob !== null) document.getElementById('job-' + selectedJob)?.scrollIntoView({ block: 'nearest' })
  }, [selectedJob])

  const pipeline = result && 'pipeline' in result ? result.pipeline : null
  const github = initialPipeline?.provider === 'github'
  const stages = pipeline ? jobsByStage(pipeline.jobs) : []
  return <>
    <div className="pipeline-toolbar">
      <button className="text-button" onClick={onBack}>← Voltar</button>
      {!github && <button className="icon" title="Atualizar pipeline" aria-label="Atualizar pipeline" disabled={!result}
        onClick={() => { setErrorDismissed(false); setSelectedJob(null); setResult(null); setAttempt(attempt + 1) }}>↻</button>}
    </div>
    <div className="page-heading"><h1>{github ? 'Checks' : 'Pipeline'} <span className="heading-context">{github ? 'PR #' : 'MR !'}{iid}</span></h1></div>
    <section className="content pipeline-content" aria-live="polite" aria-busy={!result}>
      {!result ? <div className="empty-state"><span className="empty-symbol spinner" aria-hidden="true" /><strong>Consultando o pipeline</strong></div>
        : 'error' in result ? !errorDismissed && <ErrorNotice message={result.error} onDismiss={() => setErrorDismissed(true)} />
        : !pipeline ? <p className="hint">O GitLab não retornou um pipeline visível para este MR.</p>
        : <>
          <div className="pipeline-summary">
            <div><strong>#{github ? iid : pipeline.id}</strong><div className="hint">{pipeline.jobs.length} {github ? pipeline.jobs.length === 1 ? 'check' : 'checks' : pipeline.jobs.length === 1 ? 'job' : 'jobs'}
              {pipeline.branch && ' · ' + pipeline.branch}</div></div>
            <Status status={pipeline.status} />
            {pipeline.url && <button onClick={() => onOpen(pipeline.url!)}>Abrir no {github ? 'GitHub' : 'GitLab'} ↗</button>}
          </div>
          {stages.length > 0 && <PipelineTrack jobs={pipeline.jobs} selectedJob={selectedJob} onSelect={setSelectedJob}
            label={github ? 'Status dos checks do PR' : undefined} />}
          {pipeline.jobs.length === 0 && <p className="hint">Nenhum job disponível neste pipeline.</p>}
          {stages.map(([stage, jobs]) => <section className="job-stage" key={stage}>
            <h2>{stage} <span>{jobs.length}</span></h2>
            <ul>{jobs.map(job => <li key={job.id} id={'job-' + job.id}
              className={selectedJob === job.id ? 'selected-job' : undefined}>
              <div className="job-row">
                {job.url
                  ? <button className="job-link" onClick={() => onOpen(job.url!)}>{job.name} ↗</button>
                  : <span>{job.name}</span>}
                <Status status={job.status} allowFailure={job.allowFailure} />
              </div>
              {job.status === 'failed' && <button type="button" className="notice-open investigate-job"
                aria-label={'Investigar ' + job.name + ' com Codex'}
                onClick={() => onInvestigate(pipeline, job)}>Investigar com Codex ↗</button>}
            </li>)}</ul>
          </section>)}
        </>}
    </section>
  </>
}
