import { apiDownload, apiRequest, getApiBaseUrl } from './api'
import { getAccessToken } from './auth'

const BASE = '/api/v1/bid-gen'

export type TreeEntry = {
  name: string
  logical_path: string
  depth: number
  suffix: string
  size: number
  children: TreeEntry[]
}

export type TenderFile = {
  name: string
  logicalPath: string
  chain: string[]
  depth: number
  suffix: string
  size: number
  role: string
  roleLabel: string
  note: string
}

export type TenderLot = {
  category: string
  lotCode: string
  lotName: string
  unit: string
  quantity: string
  packageRange: string
  weights: string[]
  scoringCategory?: string
  performanceRequirement: string
  awardRule: string
}

export type ScoreSource = { block: number; table: number; row: number; cells: string[] }
export type ScoreGroup = {
  volume: TenderCriterion['volume']
  total?: number
  sourcePath: string
  source: ScoreSource
  method?: string
  condition?: string
  conditionSource?: ScoreSource
}

export type TenderCriterion = {
  criterionId: string
  volume: 'business' | 'technical' | 'comprehensive'
  details?: {
    clause: string
    method: 'overall' | 'fixed' | 'individual' | 'qualitative'
    fixedScore?: number
    sources: ScoreSource[]
  } | null
  category: string
  group: string
  factor: string
  minScore: number | null
  maxScore: number | null
  rule: string
  sourcePath?: string
}

export type FormatItem = {
  details?: {
    sourcePath: string
    chapter: string
    originalNumber: string
    bodyTitle: string
    bodyBlock: number | null
    notice?: { text: string; block: number } | null
    basis: string
    mode: 'draft' | 'original'
    applicability: 'excluded' | 'conditional' | 'required'
    hasTable?: boolean
    preview?: string[]
    attachments?: string[]
    targets?: { id: string; factor: string; rule: string; anchor: string; addTitle: boolean }[]
  } | null
  volume: string
  number: string
  title: string
  level: number
  required: boolean
  hasFormat: boolean
  notApplicable: boolean
  port: string
  submissionMode?: '' | 'tool_generated' | 'conditional_deviation'
}

export type TechSpec = {
  fixedId: string
  fileName: string
  model: string
  conductor: string
  coreSection: string
  voltage: string
  parameterCount: number
}

export type TenderInfo = {
  projectName: string
  tenderNo: string
  packageNo: string
  purchasers: string[]
  agency: string
  bidDeadline: string
  validityDays: number
  validityEnd: string
  publishDate: string
  bidBondRequired: boolean
  consortiumAllowed: boolean
  lots: TenderLot[]
  criteria: TenderCriterion[]
  scoreGroups?: ScoreGroup[]
  vetoConditions?: { sourcePath: string; block: number; endBlock: number; rule: string }[]
  scoringWeights?: Record<string, { technical: number; business: number; price: number }>
  formatItems: FormatItem[]
  techSpecs: TechSpec[]
  files: TenderFile[]
  warnings: string[]
  qualificationCount: number
  clauseCount: number
}

export type OutlineNode = {
  key: string
  title: string
  heading: string
  level: number
  source: string
  notApplicable: boolean
  criteria: string[]
  charCount: number | null
  pendingCount: number
  placeholderCount: number
  children: OutlineNode[]
}

export type ScoreStatus = 'full' | 'partial' | 'missing' | 'manual' | 'external'

export type ScoreCheckItem = {
  criterionId: string
  volume: 'business' | 'technical'
  category: string
  group: string
  factor: string
  minScore: number | null
  maxScore: number | null
  rule: string
  sourcePath?: string
  deduction: boolean
  status: ScoreStatus
  statusLabel: string
  estimatedScore: number | null
  basis: string
  sections: { key: string; heading: string }[]
  pendingCount: number
  placeholderCount: number
  advice: string[]
}

export type ScoreCheckVolume = {
  volume: string
  label: string
  total: number
  counts: Record<ScoreStatus, number>
  maxScore: number
  estimatedScore: number
  estimatedCount?: number
  unestimated: number
  externalMaxScore: number
}

export type ScoreCheck = {
  checkedAt: string
  items: ScoreCheckItem[]
  volumes: ScoreCheckVolume[]
  coverage: number
  expiredCertificates: string[]
  readBack: boolean
  available?: boolean
  passed: boolean
}

export type CertificateStatus = 'valid' | 'expiring' | 'expired' | 'insufficient' | 'unknown'

export type CertificateCheckItem = {
  id: string
  category: string
  categoryLabel: string
  name: string
  required: boolean
  validTo: string
  perpetual: boolean
  hasFile: boolean
  status: CertificateStatus
  statusLabel: string
  message: string
  daysLeft: number | null
}

export type CertificateCheck = {
  checkedAt: string
  bidDeadline: string
  validityEnd: string
  items: CertificateCheckItem[]
  missing: { category: string; categoryLabel: string }[]
  summary: Record<CertificateStatus, number>
  passed: boolean
}

export type ReviewItem = {
  section: string
  spec: string
  fixedId: string
  number: string
  name: string
  required: string
  value: string
  basis: string
  basisLabel: string
}

export type OutputFile = {
  key: string
  label: string
  name: string
  size: number
  estimatedPages: number | null
}

export type GenerateResult = {
  generatedAt: string
  contentDigest?: string
  files: OutputFile[]
  outline: OutlineNode[]
  scoreCheck: ScoreCheck
  certificateCheck: CertificateCheck
  pending: { section: string; hint: string }[]
  reviewItems: ReviewItem[]
  /** 废标风险自查（高 / 中 / 低） */
  riskCheck?: { level: '高' | '中' | '低'; item: string; detail: string; suggestion: string }[]
  /** 招标文件分析 */
  analysis?: {
    basics: { label: string; value: string }[]
    qualifications: string[]
    scoreGroups: { group: string; maxScore: number }[]
    vetoClauses: string[]
    materials: { item: string; attachments: string[] }[]
  }
  coverage?: { factor: string; aspects: string[]; added: string[] }[]
  stats: {
    estimatedPages: number
    charCount: number
    sectionCount: number
    maxDepth: number
    tableCount: number
    placeholderCount: number
    pendingCount: number
    reviewCount: number
    pendingValueCount: number
  }
}

export type FusionField = {
  key: string; label: string; display: string; row: number; col: number
  ref: string; origin: string; default: string; value: string; kind: string; required: boolean
}
export type FusionGrid = {
  key: string; title: string; source: string; block: number; boxed?: boolean; branches?: number
  header: number; fields: FusionField[]; options: { name: string; values: Record<string, string> }[]
}
export type FusionInput = {
  tenderNo?: string
  tenderer?: string
  formValues?: Record<string, string>
  applicability?: Record<string, string>
  additionalProofs?: Record<string, string[]>
  blindReviewed?: boolean
  responses?: Record<string, string>
  projectName: string; lotCodes: string[]; packageNo: string; signDate: string
  deadline: string; price: string; versions: Record<string, string>; bindings: Record<string, string>
}

export type FusionCheck = {
  group: string; message: string; target: string; severity: 'block' | 'required' | 'confirm' | 'warning'
}
export type InternalDraft = {
  version: string; generatedAt: string; unresolved: number
  files: { name: string; label: string; size: number; sha256: string }[]
}
export type FusionManifest = {
  checks?: FusionCheck[]
  canDraft?: boolean
  templates?: { source: string; chapter: string; firstBlock: number; tables: number; sections: number; textboxes: number }[]
  conditions?: { key: string; source: string; title: string; block: number }[]
  forms?: FusionGrid[]
  drafts?: Record<string, string>
  corpusSuggestions?: Record<string, { source: string; section: string; text: string }>
  blind?: boolean
  status: 'ready' | 'warning' | 'blocked'; bidderName: string; packageNo: string; token: string; issues: string[]; warnings: string[]
  choices: { group: string; paths: string[]; selected: string; fixed: boolean; citedBy: string[] }[]
  anchors: { key: string; source: string; title: string; category?: string; drawing?: string; suggested?: string; options: { id: string; name: string; fileName: string; reason?: string; origin?: string }[] }[]
}

export type BidTask = {
  mode?: 'fusion'
  internalDraft?: InternalDraft | null
  fusionInput?: FusionInput
  fusionManifest?: FusionManifest
  id: string
  recordId?: string | null
  workflowStatus?: string | null
  workflowLocked?: boolean
  versionConfirmed?: boolean
  archiveName: string
  status: 'parsed' | 'generated'
  createdAt: string
  updatedAt: string
  tree: TreeEntry[]
  selection: { lotCodes: string[]; packageNo: string; signDate: string }
  tender: TenderInfo
  result: GenerateResult | Pick<GenerateResult, 'generatedAt' | 'contentDigest' | 'files'> | null
}

export type BidTaskSummary = {
  id: string
  workflowLocked?: boolean
  workflowStatus?: string | null
  archiveName: string
  projectName: string
  tenderNo: string
  status: 'parsed' | 'generated'
  createdAt: string
  updatedAt: string
  estimatedPages: number | null
}

export type Certificate = {
  id: string
  category: string
  name: string
  number: string
  issuer: string
  validFrom: string
  validTo: string
  perpetual: boolean
  fileName: string
  storedFile: string
  libraryDocumentId?: string
  librarySource?: string
}

export type NamedRow = Record<string, string>

export type CompanyProfile = {
  company: Record<string, string>
  legalRep: Record<string, string>
  techLead: Record<string, string>
  agent: Record<string, string>
  staff: Record<string, string>
  service: Record<string, string>
  declarations: Record<string, boolean>
  shareholders: NamedRow[]
  finance: NamedRow[]
  equipment: NamedRow[]
  testEquipment: NamedRow[]
  performances: NamedRow[]
  patents: NamedRow[]
  standards: NamedRow[]
  awards: NamedRow[]
  systems: string[]
  certificates: Certificate[]
}

export type CertificateCategory = { key: string; label: string; required: boolean }

export type LibraryMatch = {
  documentCount: number
  matchedCount: number
  pendingCount: number
  groups: Record<'base' | 'people' | 'capability' | 'certificates', number>
  sources: Record<string, { documentId: string; name: string; title: string }[]>
  warnings: string[]
  /** 资料库识别值与当前资料不同的字段；owner 非空表示该资料的企业主体与投标人不一致 */
  suggestions?: Record<string, LibrarySuggestion[]>
}

export type LibrarySuggestion = { value: string; documentId: string; name: string; title: string; owner: string }

function request<T>(path: string, method = 'GET', body?: unknown) {
  return apiRequest<T>(BASE + path, { method, body, token: getAccessToken() })
}

export const listBidTasks = (fusion = false) => request<BidTaskSummary[]>(fusion ? '/tasks?fusion=true' : '/tasks')

export const fetchBidTask = (id: string) => request<BidTask>(`/tasks/${id}`)

export const fetchBidRecordReview = (recordId: string) => request<BidTask>(`/records/${recordId}/review`)

export const confirmBidVersion = (id: string, generatedAt: string, contentDigest = '') =>
  request<{ status: string }>(`/tasks/${id}/confirm`, 'POST', { generatedAt, contentDigest })

export const deleteBidTask = (id: string) => request<{ id: string }>(`/tasks/${id}`, 'DELETE')

export type CorpusSummary = {
  sources: { id: string; name: string; sectionCount: number; importedAt: string }[]
  sectionCount: number
}

export const fetchCorpus = () => request<CorpusSummary>('/corpus')

export function importCorpusFile(file: File) {
  const form = new FormData()
  form.append('file', file)
  return request<CorpusSummary>('/corpus', 'POST', form)
}

export const deleteCorpusSource = (id: string) => request<CorpusSummary>(`/corpus/${id}`, 'DELETE')

export function uploadTenderArchive(file: File) {
  const form = new FormData()
  form.append('file', file)
  return request<BidTask>('/tasks?fusion=true', 'POST', form)
}

export const generateFusionDraft = (id: string, input: FusionInput) =>
  request<{ draft: InternalDraft; manifest: FusionManifest }>(`/tasks/${id}/fusion/drafts`, 'POST', input)

export function uploadFusionDrawing(id: string, kind: string, file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<{ id: string }>(`/tasks/${id}/fusion/drawings/${encodeURIComponent(kind)}`, 'POST', body)
}

export const preflightFusion = (id: string, input: FusionInput) =>
  request<FusionManifest>(`/tasks/${id}/fusion/preflight`, 'POST', input)

export const generateFusion = (id: string, input: FusionInput, confirmation: string) =>
  request<BidTask>(`/tasks/${id}/fusion/generate`, 'POST', { ...input, confirmation })

export function generateBid(
  id: string,
  selection: { lotCodes: string[]; packageNo: string; signDate: string; includeScoreIndex: boolean },
) {
  return request<BidTask>(`/tasks/${id}/generate`, 'POST', selection)
}

function bidFileSource(taskId: string, recordId?: string, draft?: string) {
  if (draft) return `tasks/${taskId}/fusion/drafts/${draft}`
  return recordId ? `records/${recordId}` : `tasks/${taskId}`
}

type RecordVersion = Pick<GenerateResult, 'generatedAt' | 'contentDigest'>

function versionQuery(version?: RecordVersion) {
  if (!version) return ''
  return '?' + new URLSearchParams({ generatedAt: version.generatedAt, contentDigest: version.contentDigest ?? '' })
}

function requestBidFile(path: string, signal?: AbortSignal) {
  const token = getAccessToken()
  return fetch(getApiBaseUrl() + path, {
    signal,
    headers: token ? { Authorization: `Bearer ${token}`, 'X-Access-Token': token } : {},
  })
}

function fileError(status: number) {
  if (status === 409) return new Error('标书版本已更新，请重新打开任务后核对。')
  if (status === 422) return new Error('文件校验失败，请重新核对正式版本。')
  if (status === 401 || status === 403) return new Error('无法访问标书，请检查登录状态和文件权限。')
  return new Error('文件读取失败，请重新生成后再试')
}

export function downloadBidFile(taskId: string, fileName: string, recordId?: string, draft?: string, version?: RecordVersion) {
  const source = bidFileSource(taskId, recordId, draft)
  return apiDownload(`${BASE}/${source}/files/${encodeURIComponent(fileName)}${versionQuery(version)}`, {
    token: getAccessToken(),
    fallbackName: fileName,
  })
}

async function pdfBlob(response: Response): Promise<Blob> {
  if (!response.ok) throw fileError(response.status)
  if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/pdf') {
    throw new Error('PDF 预览不可用')
  }
  const blob = await response.blob()
  if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('PDF 预览文件无效')
  return blob
}

export type FusionPdfSource =
  | { taskId: string; file: string; draft: string }
  | { recordId: string; file: string; version: RecordVersion }

export type FusionPdfDocument = {
  source: FusionPdfSource
  index: {
    pageCount: number
    outline: { title: string; level: number; page: number }[]
    issues: { target: string; message: string; severity: string; page: number | null }[]
    issuesAvailable: boolean
  }
}

function previewPath(source: FusionPdfSource, suffix: string, size?: 'thumb' | 'page') {
  const base = 'recordId' in source ? `records/${source.recordId}` : bidFileSource(source.taskId, undefined, source.draft)
  let query = 'version' in source ? versionQuery(source.version) : ''
  if (size) query += (query ? '&' : '?') + 'size=' + size
  return `${BASE}/${base}/files/${encodeURIComponent(source.file)}/preview${suffix}${query}`
}

export async function openFusionPdf(source: FusionPdfSource, signal: AbortSignal): Promise<FusionPdfDocument | null> {
  const response = await requestBidFile(previewPath(source, '/index'), signal)
  if (response.status === 503) return null
  if (!response.ok) throw fileError(response.status)
  const { code, msg, data } = await response.json()
  if (code !== 0 || !Number.isInteger(data?.pageCount) || data.pageCount < 1) {
    throw new Error(msg || 'PDF 索引不可用')
  }
  return { source, index: data }
}

export async function fetchFusionPage(source: FusionPdfSource, page: number, size: 'thumb' | 'page' | 'full', signal: AbortSignal) {
  const path = size === 'full' ? previewPath(source, '.pdf') : previewPath(source, `/pages/${page}`, size)
  const response = await requestBidFile(path, signal)
  if (response.status === 503) return null
  if (size !== 'thumb') return pdfBlob(response)
  if (!response.ok) throw fileError(response.status)
  const blob = await response.blob()
  if (blob.type !== 'image/png' || !blob.size) throw new Error('缩略图不可用')
  return blob
}

export async function fetchFusionDraftPdf(taskId: string, fileName: string, version: string) {
  const source = bidFileSource(taskId, undefined, version)
  return pdfBlob(await requestBidFile(`${BASE}/${source}/files/${encodeURIComponent(fileName)}/preview.pdf`))
}

export async function fetchFusionRecordPdf(recordId: string, fileName: string, version: RecordVersion) {
  const path = `${BASE}/records/${recordId}/files/${encodeURIComponent(fileName)}/preview.pdf${versionQuery(version)}`
  const response = await requestBidFile(path)
  if (response.status === 503) return null
  return pdfBlob(response)
}

/** 预览用：拿到 Word 文件的二进制，交给 docx-preview 渲染 */
export async function fetchBidFileBlob(taskId: string, fileName: string, recordId?: string, draft?: string, version?: RecordVersion): Promise<Blob> {
  const source = bidFileSource(taskId, recordId, draft)
  const response = await requestBidFile(`${BASE}/${source}/files/${encodeURIComponent(fileName)}${versionQuery(version)}`)
  if (!response.ok) throw fileError(response.status)
  return response.blob()
}

export const fetchCompanyProfile = () =>
  request<{ profile: CompanyProfile; certificateCategories: CertificateCategory[]; libraryMatch: LibraryMatch }>('/profile')

export const saveCompanyProfile = (profile: CompanyProfile) =>
  request<{ profile: CompanyProfile }>('/profile', 'PUT', profile)

export function uploadCertificateFile(certificateId: string, file: File) {
  const form = new FormData()
  form.append('file', file)
  return request<{ profile: CompanyProfile; recognized: Partial<Certificate> | null }>(
    `/profile/certificates/${certificateId}/file`,
    'POST',
    form,
  )
}

export const checkCertificates = (taskId = '') =>
  request<CertificateCheck>('/profile/certificate-check', 'POST', { taskId })
