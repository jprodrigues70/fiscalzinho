import { invoke } from '@tauri-apps/api/core'
import { matchingLabels } from '../domain/labels.ts'
import type { Issue, MergeRequest, WorkAuthor, WorkSnapshot } from '../domain/actions'
import type { Pipeline, PipelineJob } from '../domain/pipeline'

interface Account {
  id: number
  login: string
  avatar_url?: string
}

interface GitHubItem {
  id: number
  number: number
  title: string
  html_url: string
  created_at: string
  updated_at: string
  user: Account | null
  labels?: { name: string }[]
}

interface Pull extends GitHubItem {
  draft: boolean
  requested_reviewers?: Account[]
  head: { sha: string; ref: string }
}

interface RepositoryIssue extends GitHubItem {
  pull_request?: object
}

interface Run {
  id: number
  name: string
  status: string
  conclusion: string | null
  details_url?: string
  app?: { name: string } | null
}

interface CommitStatus {
  id: number
  context: string
  state: string
  target_url?: string
}

type Page = { data: unknown; next: boolean; etag?: string | null }
type GitHubRequest = (path: string, token?: string, etag?: string) => Promise<Page | { unchanged: true }>
const request: GitHubRequest = (path, token, etag) => invoke('github_request', { path, token, etag })

function author(account: Account): WorkAuthor {
  return { name: account.login, avatarUrl: account.avatar_url }
}

function workItem(item: GitHubItem, project: string, projectId: number) {
  return {
    provider: 'github' as const, id: item.id, iid: item.number, title: item.title,
    projectId, project, url: item.html_url, createdAt: item.created_at, updatedAt: item.updated_at,
    author: item.user ? author(item.user) : undefined,
  }
}

function runStatus(run: Run) {
  if (run.status === 'in_progress') return 'running'
  if (run.status !== 'completed') return 'pending'
  if (run.conclusion === 'cancelled') return 'canceled'
  if (run.conclusion === 'skipped') return 'skipped'
  if (run.conclusion === 'neutral') return 'neutral'
  if (run.conclusion === 'success') return 'success'
  if (run.conclusion === 'action_required') return 'manual'
  if (['failure', 'timed_out', 'startup_failure', 'stale'].includes(run.conclusion ?? '')) return 'failed'
  return 'pending'
}

function checkJobs(runs: Run[], statuses: CommitStatus[]): PipelineJob[] {
  const jobs: PipelineJob[] = runs.map(run => ({
    id: run.id, name: run.name, stage: run.app?.name ?? 'Checks', status: runStatus(run),
    url: run.details_url, allowFailure: false,
  }))
  const contexts = new Set<string>()
  // The statuses endpoint returns newest results first, including repeated contexts.
  for (const status of statuses) {
    if (contexts.has(status.context)) continue
    contexts.add(status.context)
    jobs.push({
      id: -status.id, name: status.context, stage: 'Status do commit', url: status.target_url,
      status: ['error', 'failure'].includes(status.state) ? 'failed' : status.state, allowFailure: false,
    })
  }
  return jobs
}

function overallStatus(jobs: PipelineJob[]) {
  for (const status of ['failed', 'running', 'pending', 'manual', 'canceled', 'success']) {
    if (jobs.some(job => job.status === status)) return status
  }
  return 'skipped'
}

export class GitHubClient {
  private pages = new Map<string, Page>()
  private repositories: string[]
  private token?: string
  private get: GitHubRequest
  private readonly followedLabels: string[]

  constructor(repositories: string[], token?: string, get: GitHubRequest = request, followedLabels: string[] = []) {
    this.repositories = repositories
    this.token = token
    this.get = get
    this.followedLabels = followedLabels
  }

  private async page(path: string) {
    const cached = this.pages.get(path)
    const response = await this.get(path, this.token, cached?.etag ?? undefined)
    if ('unchanged' in response) {
      if (!cached) throw new Error('O GitHub devolveu uma página sem conteúdo em cache.')
      return cached
    }
    this.pages.delete(path)
    if (response.etag) this.pages.set(path, response)
    if (this.pages.size > 1500) this.pages.delete(this.pages.keys().next().value!)
    return response
  }

  private async all<T>(path: string, select: (data: unknown) => T[] = data => data as T[]) {
    const items: T[] = []
    const separator = path.includes('?') ? '&' : '?'
    for (let page = 1; ; page++) {
      const response = await this.page(path + separator + 'per_page=100&page=' + page)
      items.push(...select(response.data))
      if (!response.next) return items
    }
  }

  async getCurrentUser() {
    return (await this.page('/user')).data as Account
  }

  async validate() {
    await this.getCurrentUser()
    for (const name of this.repositories) await this.page('/repos/' + name)
  }

  async snapshot(): Promise<WorkSnapshot> {
    const user = await this.getCurrentUser()
    const mergeRequests: MergeRequest[] = []
    const issues: Issue[] = []
    for (const name of this.repositories) {
      const endpoint = '/repos/' + name
      try {
        const [repository, pulls, foundIssues] = await Promise.all([
          this.page(endpoint),
          this.all<Pull>(endpoint + '/pulls?state=open'),
          this.all<RepositoryIssue>(endpoint + '/issues?state=open'),
        ])
        const { id, full_name: project } = repository.data as { id: number; full_name: string }
        const pullLabels = new Map(foundIssues.filter(item => item.pull_request).map(item => [item.number, item.labels]))
        issues.push(...foundIssues.filter(item => !item.pull_request)
          .map(issue => ({ ...workItem(issue, project, id), dueDate: null,
            followedLabels: matchingLabels(issue.labels?.map(label => label.name), this.followedLabels) })))
        for (let start = 0; start < pulls.length; start += 4) {
          mergeRequests.push(...await Promise.all(pulls.slice(start, start + 4)
            .map(pull => this.pull(pull, endpoint, project, id, user, pullLabels.get(pull.number)))))
        }
      } catch (error) {
        throw new Error(name + ' — ' + (error instanceof Error ? error.message : String(error)))
      }
    }
    return { username: user.login, issues, mergeRequests }
  }

  private async pull(pull: Pull, endpoint: string, project: string, projectId: number, user: Account, labels = pull.labels): Promise<MergeRequest> {
    const { sha, ref } = pull.head
    const commit = endpoint + '/commits/' + sha
    const [runs, statuses] = await Promise.all([
      this.all<Run>(commit + '/check-runs?filter=latest', data => (data as { check_runs: Run[] }).check_runs),
      this.all<CommitStatus>(commit + '/statuses'),
    ])
    const jobs = checkJobs(runs, statuses)
    const status = overallStatus(jobs)
    const url = pull.html_url.replace(/\/$/, '') + '/checks'
    const checks: Pipeline | undefined = jobs.length ? {
      provider: 'github', id: pull.id, projectId, branch: ref, sha, status, jobs, url,
    } : undefined
    const reviewers = pull.requested_reviewers ?? []
    return {
      ...workItem(pull, project, projectId),
      sourceBranch: ref,
      followedLabels: matchingLabels(labels?.map(label => label.name), this.followedLabels),
      draft: pull.draft, isMine: pull.user?.id === user.id,
      needsReview: reviewers.some(reviewer => reviewer.id === user.id),
      reviewers: reviewers.map(reviewer => ({ ...author(reviewer), id: reviewer.id })),
      changes: null, pipelineFailed: status === 'failed', pipelineStatus: checks?.status,
      pipelineId: pull.id, pipelineUrl: url, checks,
      checkSignature: JSON.stringify([sha, jobs.map(job => [job.id, job.status]).sort((a, b) => Number(a[0]) - Number(b[0]))]),
    }
  }
}
