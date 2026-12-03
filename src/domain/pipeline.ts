export interface PipelineJob {
  id: number
  name: string
  stage: string
  status: string
  url?: string
  allowFailure: boolean
}

export interface Pipeline {
  provider?: 'github'
  id: number
  projectId?: number
  status: string
  branch?: string
  sha?: string
  url?: string
  jobs: PipelineJob[]
}

export interface PipelineReference {
  base: string
  projectId: number
  id: number
  mrIid: number
  mrUrl: string
}

export function jobsByStage(jobs: PipelineJob[]) {
  const stages = new Map<string, PipelineJob[]>()
  for (const job of [...jobs].sort((a, b) => a.id - b.id)) {
    const group = stages.get(job.stage)
    if (group) group.push(job)
    else stages.set(job.stage, [job])
  }
  return [...stages]
}
