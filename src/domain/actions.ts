export type ActionType = 'review_required' | 'changes_requested' | 'pipeline_failed'
  | 'issue_overdue' | 'issue_due_soon' | 'mr_open' | 'issue_open'

export type ActionSection = 'my_merge_requests' | 'other_merge_requests' | 'issues'

export interface WorkAuthor {
  name: string
  avatarUrl?: string
  username?: string
}

export interface Reviewer extends WorkAuthor {
  id: number
}

export interface ActionItem {
  id: string
  type: ActionType
  section: ActionSection
  reference: string
  title: string
  project: string
  url: string
  reason: string
  severity: 'attention' | 'critical' | 'neutral'
  waitingSince: string | null
  actionOwner: string
  mergeRequest?: MergeRequestInfo
  issue?: ProjectItemRef
  author?: WorkAuthor
}

export type SourcedActionItem = ActionItem & { sourceBase: string }

export interface ProjectItemRef {
  projectId: number
  iid: number
}

export interface MergeRequestInfo extends ProjectItemRef {
  draft: boolean
  hasConflicts?: boolean
  reviewers: Reviewer[]
}

export interface WorkItem {
  id: number
  iid: number
  projectId: number
  title: string
  project: string
  url: string
  createdAt: string
  updatedAt?: string
  author?: WorkAuthor
}

export interface MergeRequest extends WorkItem {
  reviewers?: Reviewer[]
  isMine: boolean
  draft: boolean
  hasConflicts?: boolean
  needsReview: boolean
  reviewCheckFailed?: boolean
  changes: 'requested' | 'discussions' | null
  pipelineFailed: boolean
  pipelineStatus?: string | null
  pipelineUrl?: string
  pipelineId?: number
  pipelineProjectId?: number
}

export interface Issue extends WorkItem {
  dueDate: string | null
}

export interface WorkSnapshot {
  username: string
  mergeRequests: MergeRequest[]
  issues: Issue[]
}
