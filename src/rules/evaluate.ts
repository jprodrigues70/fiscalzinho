import type { ActionItem, ActionSection, ActionType, MergeRequest, MergeRequestInfo, WorkItem, WorkSnapshot } from '../domain/actions'

const DAY = 86_400_000

export function evaluate(snapshot: WorkSnapshot, now = new Date(), includeOpen = false): ActionItem[] {
  const items: ActionItem[] = []
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())

  function add(item: WorkItem & Pick<MergeRequest, 'checks'>, section: ActionSection, reference: string, type: ActionType, reason: string, waitingSince: string | null, mergeRequest?: MergeRequestInfo) {
    items.push({
      id: type + ':' + item.id, type, section, reference, title: item.title, project: item.project,
      url: item.url, reason, waitingSince, mergeRequest, author: item.author, actionOwner: snapshot.username,
      ...(item.followedLabels?.length && { followedLabels: item.followedLabels }),
      issue: section === 'issues' ? { projectId: item.projectId, iid: item.iid } : undefined,
      ...(item.provider && { provider: item.provider, checks: item.checks }),
      severity: type === 'pipeline_failed' || type === 'issue_overdue' ? 'critical'
        : type === 'mr_open' || type === 'issue_open' ? 'neutral' : 'attention',
    })
  }

  for (const mr of snapshot.mergeRequests) {
    const reference = (mr.provider === 'github' ? 'PR #' : 'MR !') + mr.iid
    const section = mr.isMine ? 'my_merge_requests' : 'other_merge_requests'
    const target = {
      projectId: mr.projectId, iid: mr.iid, draft: mr.draft, reviewers: mr.reviewers ?? [],
      ...(mr.sourceBranch && { sourceBranch: mr.sourceBranch }),
      ...(mr.hasConflicts && { hasConflicts: true }),
    }
    const previousCount = items.length
    if (!mr.draft && (mr.needsReview || mr.reviewCheckFailed))
      add(mr, section, reference, 'review_required',
        mr.reviewCheckFailed ? 'Status da revisão indisponível' : 'Aguardando sua revisão', mr.createdAt, target)
    if (mr.changes)
      add(mr, section, reference, 'changes_requested', mr.changes === 'requested' ? 'Mudanças solicitadas na revisão' : 'Discussões bloqueando o merge', null, target)
    if (mr.pipelineFailed)
      add(mr, section, reference, 'pipeline_failed', mr.provider === 'github' ? 'Há checks com falha' : 'O último pipeline falhou', null, target)
    if (includeOpen && items.length === previousCount)
      add(mr, section, reference, 'mr_open', mr.hasConflicts ? 'Aguardando resolução do conflito'
        : mr.draft ? 'Em rascunho' : 'Sem pendências', null, target)
  }

  for (const issue of snapshot.issues) {
    const days = issue.dueDate ? (Date.parse(issue.dueDate) - today) / DAY : Infinity
    const reference = 'Issue #' + issue.iid
    if (days < 0) add(issue, 'issues', reference, 'issue_overdue', 'Vencida há ' + -days + ' d', issue.dueDate)
    else if (days <= 3) add(issue, 'issues', reference, 'issue_due_soon', days === 0 ? 'Vence hoje' : 'Vence em ' + days + ' d', null)
    else if (includeOpen) add(issue, 'issues', reference, 'issue_open', 'Em aberto', null)
  }

  return items.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'))
}
