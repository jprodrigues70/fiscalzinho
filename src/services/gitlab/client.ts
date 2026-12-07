import { invoke } from '@tauri-apps/api/core'
import { matchingLabels } from '../../domain/labels.ts'
import type { ProjectItemRef, Reviewer, WorkItem, WorkSnapshot } from '../../domain/actions'
import type { Pipeline } from '../../domain/pipeline'
import type { GitLabConnection } from '../../storage/settings'

interface User { id: number; username: string }
interface GitLabReviewer extends User { name?: string; avatar_url?: string | null }
interface GitLabItem {
  id: number
  iid: number
  project_id: number
  title: string
  web_url: string
  created_at: string
  updated_at?: string
  labels?: string[]
  references?: { full?: string }
  author?: { name?: string; username?: string; avatar_url?: string | null } | null
}
interface GitLabMR extends GitLabItem {
  draft?: boolean
  work_in_progress?: boolean
  detailed_merge_status?: string
  has_conflicts?: boolean
  blocking_discussions_resolved?: boolean
  head_pipeline?: GitLabPipeline | null
  reviewers?: GitLabReviewer[]
  state?: string
  source_branch?: string
  target_branch?: string
  target_project_id?: number
  merge_commit_sha?: string | null
  squash_commit_sha?: string | null
  sha?: string
  diff_refs?: { head_sha?: string }
}
interface GitLabPipeline {
  id: number
  project_id?: number
  status: string
  web_url?: string
  ref?: string
  sha?: string
}
interface BranchPipeline {
  id: number
  ref: string
  sha: string
  status: string
  source?: string
  web_url?: string
}
interface GitLabJob {
  id: number
  name: string
  stage: string
  status: string
  web_url?: string
  allow_failure: boolean
  downstream_pipeline?: { web_url?: string } | null
}
interface GitLabIssue extends GitLabItem { due_date?: string | null; state?: string }
interface ApiPage<T> { data: T; nextPage: number | null }

function hasMergeConflicts(mr: GitLabMR) {
  return mr.has_conflicts === true || mr.detailed_merge_status === 'conflict'
}

export function conflictCommentBody(username: string, text: string) {
  return '@' + username + ' ' + text
}

function toWorkItem(item: GitLabItem): WorkItem {
  const name = item.author?.name?.trim() || item.author?.username
  return {
    id: item.id, iid: item.iid, projectId: item.project_id, title: item.title, url: item.web_url,
    createdAt: item.created_at, updatedAt: item.updated_at,
    project: item.references?.full?.replace(/[!#]\d+$/, '') || 'Projeto ' + item.project_id,
    author: name ? { name, username: item.author?.username, avatarUrl: item.author?.avatar_url ?? undefined } : undefined,
  }
}

export class GitLabClient {
  private readonly settings: GitLabConnection
  private readonly token?: string

  constructor(settings: GitLabConnection, token?: string) {
    this.settings = settings
    this.token = token
  }

  private request<T>(path: string) {
    return invoke<ApiPage<T>>('gitlab_request', { base: this.settings.base, path, token: this.token })
  }

  private async get<T>(path: string) {
    return (await this.request<T>(path)).data
  }

  private async list<T>(path: string) {
    const items: T[] = []
    const separator = path.includes('?') ? '&' : '?'
    let page = 1
    while (true) {
      const result = await this.request<T[]>(path + separator + 'per_page=100&page=' + page)
      items.push(...result.data)
      if (result.nextPage && result.nextPage > page) page = result.nextPage
      else if (result.data.length === 100) page++
      else return items
    }
  }

  getCurrentUser() { return this.get<User>('/user') }
  async resolveScopeIds(kind: 'projects' | 'groups', entries: (number | string)[]) {
    const ids = await Promise.all(entries.map(async entry => {
      if (typeof entry === 'number') return entry
      const { id } = await this.get<{ id: number }>('/' + kind + '/' + encodeURIComponent(entry))
      return id
    }))
    return [...new Set(ids)]
  }
  getMergeRequestsForReview(user: User) {
    return this.list<GitLabMR>('/merge_requests?state=opened&scope=all&reviewer_id=' + user.id)
  }
  getMyMergeRequests() {
    return this.list<GitLabMR>('/merge_requests?state=opened&scope=created_by_me')
  }
  async getMyAssignedIssues(user: User) {
    try {
      return await this.list<GitLabIssue>('/issues?state=opened&scope=assigned_to_me')
    } catch (error) {
      if (String(error) !== 'GitLab retornou HTTP 400.') {
        throw error
      }
      return this.list<GitLabIssue>('/issues?state=opened&scope=all&assignee_id=' + user.id)
    }
  }
  async countRelatedMergeRequests({ projectId, iid }: ProjectItemRef) {
    const path = '/projects/' + projectId + '/issues/' + iid + '/related_merge_requests'
    const mergeRequests = await this.list<GitLabMR>(path)
    return mergeRequests.length
  }

  async getRelatedIssueDeadline({ projectId, iid }: ProjectItemRef) {
    const path = '/projects/' + projectId + '/merge_requests/' + iid
    const issues = await this.list<GitLabIssue>(path + '/related_issues').catch(error => {
      if (String(error) !== 'GitLab retornou HTTP 404.') throw error
      return this.list<GitLabIssue>(path + '/closes_issues')
    })
    let deadline: { iid: number; url: string; dueDate: string } | null = null
    for (const issue of issues) {
      if (issue.state !== 'opened' || !issue.project_id || !issue.iid) continue
      const detail = issue.due_date !== undefined ? issue
        : await this.get<GitLabIssue>('/projects/' + issue.project_id + '/issues/' + issue.iid)
          .catch(error => {
            if (!['GitLab retornou HTTP 403.', 'GitLab retornou HTTP 404.'].includes(String(error))) throw error
            return null
          })
      const dueDate = detail?.due_date
      if (detail?.state === 'opened' && detail.web_url && dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
        && (!deadline || dueDate < deadline.dueDate)) {
        deadline = { iid: detail.iid, url: detail.web_url, dueDate }
      }
    }
    return deadline
  }

  getPipelineStatus(mr: GitLabMR) { return mr.head_pipeline?.status ?? null }

  async getMergeOutcome({ projectId, iid }: ProjectItemRef) {
    const mr = await this.get<GitLabMR>('/projects/' + projectId + '/merge_requests/' + iid)
    return {
      merged: mr.state === 'merged',
      projectId: mr.target_project_id ?? mr.project_id,
      branch: mr.target_branch,
      sha: mr.merge_commit_sha || mr.squash_commit_sha || mr.diff_refs?.head_sha || mr.sha,
      url: mr.web_url,
    }
  }

  async getTargetPipeline(projectId: number, branch: string, sha: string) {
    const params = new URLSearchParams({ ref: branch, sha, order_by: 'id', sort: 'desc' })
    const pipelines = (await this.list<BranchPipeline>('/projects/' + projectId + '/pipelines?' + params))
      .filter(pipeline => pipeline.ref === branch && pipeline.sha === sha)
    const pipeline = pipelines.find(pipeline => pipeline.source === 'push') ?? pipelines[0]
    return pipeline ? { ...pipeline, url: pipeline.web_url } : null
  }

  closeIssue({ projectId, iid }: ProjectItemRef) {
    return invoke<void>('gitlab_close_issue', { base: this.settings.base, projectId, iid })
  }

  async commentOnConflict({ projectId, iid }: ProjectItemRef, username: string, text: string) {
    const mr = await this.get<GitLabMR>('/projects/' + projectId + '/merge_requests/' + iid)
    if (mr.state !== 'opened' || !hasMergeConflicts(mr))
      throw new Error('O GitLab não confirma um conflito neste MR aberto. Atualize a lista e tente novamente.')
    if (mr.author?.username !== username)
      throw new Error('O autor do MR mudou. Atualize a lista antes de comentar.')
    await invoke<void>('gitlab_create_mr_discussion', {
      base: this.settings.base, projectId, iid, body: conflictCommentBody(username, text),
    })
  }

  getMergeReadiness({ projectId, iid }: ProjectItemRef) {
    return invoke<string | null>('gitlab_merge_readiness', { base: this.settings.base, projectId, iid })
  }

  merge({ projectId, iid }: ProjectItemRef, expectedSha: string) {
    return invoke<void>('gitlab_merge', { base: this.settings.base, projectId, iid, expectedSha })
  }

  requestReview(mrUrl: string, iid: number, reviewerId: number) {
    const base = new URL(this.settings.base)
    const target = new URL(mrUrl)
    const prefix = base.pathname.replace(/\/$/, '') + '/'
    const suffix = '/-/merge_requests/' + iid
    const path = target.pathname.replace(/\/$/, '')
    if (target.origin !== base.origin || !path.startsWith(prefix) || !path.endsWith(suffix))
      throw new Error('O link do MR não corresponde à conexão GitLab.')
    const projectPath = decodeURIComponent(path.slice(prefix.length, -suffix.length))
    if (!projectPath.includes('/')) throw new Error('Não foi possível identificar o projeto deste MR.')
    return invoke<void>('gitlab_request_review', { base: this.settings.base, projectPath, iid, reviewerId })
  }

  async getPipeline({ projectId, iid }: ProjectItemRef): Promise<Pipeline | null> {
    const mr = await this.get<GitLabMR>('/projects/' + projectId + '/merge_requests/' + iid)
    const pipeline = mr.head_pipeline
    return pipeline ? this.withJobs(pipeline.project_id ?? projectId, pipeline) : null
  }

  async getPipelineById(projectId: number, id: number) {
    const pipeline = await this.get<GitLabPipeline>('/projects/' + projectId + '/pipelines/' + id)
    return this.withJobs(projectId, pipeline)
  }

  private async withJobs(projectId: number, pipeline: GitLabPipeline): Promise<Pipeline> {
    const path = '/projects/' + projectId + '/pipelines/' + pipeline.id
    const [jobs, triggers] = await Promise.all([
      this.list<GitLabJob>(path + '/jobs'),
      this.list<GitLabJob>(path + '/trigger_jobs').catch(error => {
        if (String(error) !== 'GitLab retornou HTTP 404.') throw error
        return this.list<GitLabJob>(path + '/bridges')
      }),
    ])
    return {
      id: pipeline.id, projectId, status: pipeline.status, url: pipeline.web_url, branch: pipeline.ref, sha: pipeline.sha,
      jobs: [...new Map([...jobs, ...triggers].map(job => [job.id, job])).values()].map(job => ({
        id: job.id, name: job.name, stage: job.stage, status: job.status,
        allowFailure: job.allow_failure, url: job.web_url ?? job.downstream_pipeline?.web_url,
      })),
    }
  }

  private async getItemsByLabel<T extends GitLabItem>(resource: 'merge_requests' | 'issues') {
    const labels = this.settings.followedLabels ?? []
    const items = await Promise.all(labels.map(label => {
      const filter = /^(none|no[ +]label)$/i.test(label) ? 'Any' : label
      const query = new URLSearchParams({ state: 'opened', scope: 'all', labels: filter })
      return this.list<T>('/' + resource + '?' + query)
    }))
    return items.flat().filter(item => matchingLabels(item.labels, labels).length > 0)
  }

  async snapshot(): Promise<WorkSnapshot> {
    const user = await this.getCurrentUser()
    const [mergeRequests, issues, groups] = await Promise.allSettled([
      Promise.all([this.getMergeRequestsForReview(user), this.getMyMergeRequests(), this.getItemsByLabel<GitLabMR>('merge_requests')]),
      Promise.all([this.getMyAssignedIssues(user), this.getItemsByLabel<GitLabIssue>('issues')]),
      Promise.all(this.settings.groupIds.map(id => this.list<{ id: number }>('/groups/' + id + '/projects?include_subgroups=true&with_shared=false'))),
    ] as const)
    if (groups.status === 'rejected') throw groups.reason
    const projectIds = new Set([...this.settings.projectIds, ...groups.value.flatMap(group => group.map(project => project.id))])
    const filtered = this.settings.projectIds.length + this.settings.groupIds.length > 0
    const inScope = (item: GitLabItem) => !filtered || projectIds.has(item.project_id)
    const failures: WorkSnapshot['failures'] = {}
    if (mergeRequests.status === 'rejected') failures.mergeRequests = String(mergeRequests.reason)
    if (issues.status === 'rejected') failures.issues = String(issues.reason)
    return {
      username: user.username, failures,
      mergeRequests: mergeRequests.status === 'fulfilled'
        ? await this.describeMergeRequests(user, ...mergeRequests.value, inScope) : [],
      issues: issues.status === 'fulfilled'
        ? [...new Map(issues.value.flat().filter(inScope).map(issue => [issue.id, issue])).values()]
          .map(issue => ({ ...toWorkItem(issue), dueDate: issue.due_date ?? null,
            followedLabels: matchingLabels(issue.labels, this.settings.followedLabels) })) : [],
    }
  }

  private async describeMergeRequests(user: User, reviews: GitLabMR[], authored: GitLabMR[], labeled: GitLabMR[], inScope: (item: GitLabItem) => boolean) {
    const mine = new Set(authored.map(mr => mr.id))
    const reviewIds = new Set(reviews.map(mr => mr.id))
    const candidates = [...new Map([...reviews, ...authored, ...labeled].filter(inScope).map(mr => [mr.id, mr])).values()]
    const mergeRequests: WorkSnapshot['mergeRequests'] = []
    for (let i = 0; i < candidates.length; i += 4) {
      const batch = await Promise.all(candidates.slice(i, i + 4).map(async mr => {
        const path = '/projects/' + mr.project_id + '/merge_requests/' + mr.iid
        const own = mine.has(mr.id)
        const details = await this.get<GitLabMR>(path).catch(() => mr)
        const draft = Boolean(details.draft ?? details.work_in_progress ?? mr.draft ?? mr.work_in_progress)
        const checkReview = reviewIds.has(mr.id) && !draft
        const approval = checkReview
          ? await this.get<{ approved_by: { user: User }[] }>(path + '/approvals').catch(() => null)
          : null
        const followedLabels = matchingLabels(details.labels ?? mr.labels, this.settings.followedLabels)
        if (!own && !reviewIds.has(mr.id) && !followedLabels.length) return null
        return {
          followedLabels,
          ...toWorkItem({ ...mr, ...details }), projectId: mr.project_id, draft, isMine: own,
          sourceBranch: details.source_branch ?? mr.source_branch,
          hasConflicts: hasMergeConflicts({ ...mr, ...details }),
          reviewers: (details.reviewers ?? mr.reviewers ?? []).map((reviewer): Reviewer => ({
            id: reviewer.id, name: reviewer.name?.trim() || reviewer.username, avatarUrl: reviewer.avatar_url ?? undefined,
          })),
          needsReview: Array.isArray(approval?.approved_by) && !approval.approved_by.some(entry => entry.user.id === user.id),
          reviewCheckFailed: checkReview && !Array.isArray(approval?.approved_by),
          changes: details.detailed_merge_status === 'requested_changes' && own ? 'requested' as const
            : own && details.blocking_discussions_resolved === false ? 'discussions' as const : null,
          pipelineFailed: (own || followedLabels.length > 0) && this.getPipelineStatus(details) === 'failed',
          pipelineStatus: this.getPipelineStatus(details),
          pipelineUrl: details.head_pipeline?.web_url,
          pipelineId: details.head_pipeline?.id,
          pipelineProjectId: details.head_pipeline?.project_id,
        }
      }))
      mergeRequests.push(...batch.filter(item => item !== null))
    }
    return mergeRequests
  }
}
