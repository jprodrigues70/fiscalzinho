export const defaultReviewTemplate = [
  'Revise as alterações do merge request !{{mr_iid}} no GitLab:',
  '{{mr_url}}',
  '',
  'Compare o diff com a branch de destino. Priorize bugs, regressões e lacunas de testes. ' +
    'Para cada achado, indique a gravidade, o impacto e o arquivo e a linha, quando disponíveis.',
  'Faça apenas a revisão. Se o diff não estiver acessível, peça que eu o forneça.',
].join('\n')

function codexLink(webUrl: string, kind: 'merge_requests' | 'issues', buildPrompt: (url: string, iid: string) => string) {
  const resource = new URL(webUrl)
  const match = resource.pathname.match(/^(\/.+)\/-\/(merge_requests|issues)\/(\d+)\/?$/)
  if (!match || match[2] !== kind || !['https:', 'http:'].includes(resource.protocol) || resource.username || resource.password)
    throw new Error('O link do GitLab é inválido.')

  resource.search = ''
  resource.hash = ''
  const [, projectPath, , iid] = match
  const link = new URL('codex://threads/new')
  link.searchParams.set('prompt', buildPrompt(resource.href, iid))
  link.searchParams.set('originUrl', resource.origin + projectPath + '.git')
  return link.href
}

export function codexReviewLink(webUrl: string, template = defaultReviewTemplate): string {
  return codexLink(webUrl, 'merge_requests', (url, iid) => {
    const text = (template.trim() || defaultReviewTemplate).replace(/\{\{(mr_url|mr_iid)\}\}/g,
      (_, name) => name === 'mr_url' ? url : iid)
    return text.includes(url) ? text : text + '\n\n' + url
  })
}

export function codexIssueLink(webUrl: string): string {
  return codexLink(webUrl, 'issues', (url, iid) => [
    'Implemente a solução para a issue #' + iid + ' no GitLab:',
    url,
    '',
    'Leia a descrição e os critérios de aceite. Inspecione o repositório, implemente a solução e execute os testes pertinentes.',
    'Se a issue não estiver acessível, peça que eu forneça a descrição antes de alterar o código.',
  ].join('\n'))
}

interface FailedJobContext {
  mrUrl: string
  pipelineId: number
  pipelineUrl?: string
  branch?: string
  sha?: string
  jobId: number
  jobName: string
  jobStage: string
  jobUrl?: string
}

function cleanLink(value?: string) {
  try {
    if (!value) return undefined
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return undefined
  }
}

export function codexJobLink(context: FailedJobContext): string {
  return codexLink(context.mrUrl, 'merge_requests', (mr, iid) => {
    const job = cleanLink(context.jobUrl)
    const pipeline = cleanLink(context.pipelineUrl)
    return [
      'Investigue a falha deste job no GitLab e identifique a causa provável.',
      'MR !' + iid + ': ' + mr,
      'Pipeline #' + context.pipelineId + (pipeline ? ': ' + pipeline : ''),
      'Job #' + context.jobId + ' · ' + context.jobStage + ' / ' + context.jobName + (job ? ': ' + job : ''),
      context.branch ? 'Branch: ' + context.branch : '',
      context.sha ? 'Commit: ' + context.sha : '',
      '',
      'Use o log do job e a configuração de CI do commit indicado. Aponte o primeiro erro relevante, a causa provável e como confirmar a correção. ' +
        'Se o log estiver inacessível, peça somente o trecho necessário sem credenciais. Faça apenas o diagnóstico.',
    ].filter(Boolean).join('\n')
  })
}
