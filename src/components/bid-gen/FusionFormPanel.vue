<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import FusionDraftPreview from '@/components/bid-gen/FusionDraftPreview.vue'
import { generateFusionDraft, uploadFusionDrawing, type FusionCheck, type InternalDraft, preflightFusion, generateFusion, type BidTask, type FusionGrid, type FusionField, type FusionInput, type FusionManifest } from '@/lib/bid-gen-api'

const props = defineProps<{ task: BidTask; lotCodes: string[]; packageNo: string; signDate: string; busy?: boolean }>()
const emit = defineEmits<{ navigate: [target: string] }>()
const saved = props.task.fusionInput
const projectName = ref(saved?.projectName || props.task.tender.projectName)
const deadline = ref((saved?.deadline || props.task.tender.bidDeadline).replace(' ', 'T').slice(0, 16))
const deadlinePassed = computed(() => !!deadline.value && Date.parse(deadline.value) < Date.now())
const price = ref(saved?.price || '')
const tenderNo = ref(saved?.tenderNo || props.task.tender.tenderNo || '')
const tenderer = ref(saved?.tenderer || props.task.tender.purchasers?.join('、') || '')
const formValues = ref<Record<string, string>>({ ...saved?.formValues })
const applicability = ref<Record<string, string>>({ ...saved?.applicability })
const additionalProofs = ref<Record<string, string[]>>({ ...saved?.additionalProofs })
const blindReviewed = ref(false)
const activeRows = ref<Record<string, number>>({})
const versions = ref({ ...saved?.versions })
const bindings = ref({ ...saved?.bindings })
const responses = ref<Record<string, string>>({ ...saved?.responses })
const sections = computed(() => (props.task.tender.formatItems ?? []).flatMap(item => {
  const detail = item.details
  if (!detail?.targets?.length || item.notApplicable) return []
  const filled = detail.targets.filter(target => responses.value[target.id]?.trim()).length
  return [{ title: detail.bodyTitle, source: detail.sourcePath, targets: detail.targets, filled }]
}))
const plan = ref<FusionManifest | null>(props.task.fusionManifest || null)
const verified = ref('')
const input = computed<FusionInput>(() => ({
  tenderNo: tenderNo.value, tenderer: tenderer.value, formValues: { ...formValues.value },
  applicability: { ...applicability.value }, additionalProofs: { ...additionalProofs.value },
  blindReviewed: blindReviewed.value,
  projectName: projectName.value, deadline: deadline.value, price: price.value,
  lotCodes: [...props.lotCodes], packageNo: props.packageNo, signDate: props.signDate,
  versions: { ...versions.value }, bindings: { ...bindings.value }, responses: { ...responses.value },
}))
watch(() => JSON.stringify({ ...input.value, blindReviewed: undefined }), () => {
  blindReviewed.value = false
}, { flush: 'sync' })
const fingerprint = computed(() => JSON.stringify(input.value))
watch(fingerprint, () => { verified.value = '' }, { flush: 'sync' })

const checkedInput = ref<FusionInput | null>(null)
const profileChanged = ref(false)
const uploading = ref(false)
const uploadError = ref('')
const draft = ref<InternalDraft | null>(props.task.internalDraft ?? null)
const showPreview = ref(false)
const draftFingerprint = ref('')
const recommendedProofs = computed(() => (plan.value?.anchors ?? []).flatMap(anchor => {
  if (!checkedInput.value || profileChanged.value || deadline.value !== checkedInput.value.deadline
      || props.signDate !== checkedInput.value.signDate || taskScopeChanged.value) return []
  if (anchor.drawing || !anchor.suggested || bindings.value[anchor.key] || additionalProofs.value[anchor.key]?.length) return []
  const option = anchor.options.find(item => item.id === anchor.suggested && !item.reason)
  return option ? [{ key: anchor.key, category: anchor.category, title: anchor.title, option }] : []
}))
const currentDraft = computed(() => draftFingerprint.value === fingerprint.value && !profileChanged.value)
const dirty = computed(() => profileChanged.value || (!!checkedInput.value && JSON.stringify(checkedInput.value) !== fingerprint.value))
const taskScopeChanged = computed(() => props.packageNo !== checkedInput.value?.packageNo ||
  JSON.stringify(props.lotCodes) !== JSON.stringify(checkedInput.value?.lotCodes))
const corpusOptions = computed(() => {
  const options: NonNullable<FusionManifest['corpusSuggestions']> = {}
  const savedInput = checkedInput.value
  const suggestions = plan.value?.corpusSuggestions
  if (!savedInput || !suggestions || plan.value?.blind || props.task.workflowLocked || profileChanged.value) return options
  // 可连续采用不同评分点，其他输入变化后必须重新核对。
  const scope = (value: FusionInput) => JSON.stringify({ ...value, responses: undefined })
  if (scope(savedInput) !== scope(input.value)) return options
  for (const section of sections.value) {
    for (const { id, anchor } of section.targets) {
      const candidate = suggestions[id]
      if (anchor && candidate?.text && !responses.value[id]) options[id] = candidate
    }
  }
  return options
})
function adoptCorpus(id: string) {
  const candidate = corpusOptions.value[id]
  if (candidate && !props.busy) responses.value[id] = candidate.text
}
const outdated = computed(() => !!checkedInput.value && plan.value?.canDraft === undefined)
const canDraft = computed(() => !outdated.value && (!plan.value || dirty.value || plan.value.canDraft !== false))
const targetId = (target: string) => 'fusion-' + encodeURIComponent(target)
let revision = 0
function invalidate() {
  revision++
  draftFingerprint.value = ''
  verified.value = ''
  blindReviewed.value = false
  profileChanged.value = true
}
function valueAt(target: string, data: FusionInput) {
  const key = target.slice(target.indexOf(':') + 1)
  switch (target.split(':')[0]) {
    case 'condition': return data.applicability?.[key]
    case 'field': return data.formValues?.[key]
    case 'response': return data.responses?.[key]
    case 'version': return data.versions[key]
    case 'proof': return data.bindings[key] && [data.bindings[key], data.additionalProofs?.[key]]
    case 'blind': return data.blindReviewed
    default: return data[target as keyof FusionInput]
  }
}
const labels = { block: '阻止出件', required: '待补充', confirm: '待确认', warning: '提醒', edited: '已修改，待复核' }
const groups = computed(() => {
  const items: FusionCheck[] = [...(plan.value?.checks ?? [
    ...(plan.value?.issues || []).map(message => ({ message, group: '核对结果', target: '', severity: 'block' as const })),
    ...(plan.value?.warnings || []).map(message => ({ message, group: '提醒事项', target: '', severity: 'warning' as const })),
  ])]
  if (plan.value?.blind && !blindReviewed.value && !items.some(i => i.target === 'blind')) {
    items.push({ group: '暗标复核', severity: 'confirm', target: 'blind', message: '请复核当前技术暗标的图纸和身份信息' })
  }
  const result = new Map<string, { name: string; severity: keyof typeof labels; items: FusionCheck[] }>()
  for (const item of items) {
    const current = valueAt(item.target, input.value)
    const edited = checkedInput.value && current && JSON.stringify(current) !== JSON.stringify(valueAt(item.target, checkedInput.value))
    const severity = edited ? 'edited' : item.severity
    const name = item.group
    const id = severity + name
    if (!result.has(id)) result.set(id, { name, severity, items: [] })
    result.get(id)!.items.push(item)
  }
  const order = Object.keys(labels)
  return [...result.values()].sort((a,b) => order.indexOf(a.severity) - order.indexOf(b.severity))
})
const pendingCount = computed(() => groups.value.reduce((n, g) => n + (['edited','warning'].includes(g.severity) ? 0 : g.items.length), 0))
const status = computed(() => {
  if (outdated.value) return '后端未加载草稿接口，请重启后重新核对'
  if (verified.value) return '复核通过，可正式生成'
  if (!plan.value) return '请先核对本包原件'
  if (!canDraft.value) return '原件或结构异常，暂不能出件'
  if (dirty.value) return '已修改，请重新核对'
  return pendingCount.value ? pendingCount.value + ' 项待处理，补齐并核对后可正式生成' : '请核对后正式生成'
})
async function jump(target: string) {
  if (['profile','certificates','packageNo','lotCodes','signDate'].includes(target)) {
    emit('navigate', target)
    return
  }
  if (target !== 'checks') showPreview.value = false
  if (target.startsWith('field:')) {
    for (const grid of plan.value?.forms || []) {
      const field = grid.fields.find(f => 'field:' + f.key === target)
      if (field) activeRows.value[grid.key] = field.row
    }
  }
  await nextTick()
  if (typeof document === 'undefined') return
  const el = document.getElementById(targetId(target))
  if (!el) return
  for (let parent: HTMLElement | null = el; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true
  }
  el.scrollIntoView({ block: target === 'checks' ? 'start' : 'center' })
  if (target === 'checks') return
  const control = el.matches('input,textarea,select') ? el : el.querySelector<HTMLElement>('input:not([readonly]),textarea,select,summary')
  control?.focus({ preventScroll: true })
}

function rows(grid: FusionGrid) {
  return [...new Set(grid.fields.map(f => f.row))]
}
function selectedRow(grid: FusionGrid) {
  return activeRows.value[grid.key] ?? rows(grid)[0]
}
function shownFields(grid: FusionGrid) {
  return grid.header ? grid.fields.filter(f => f.row === selectedRow(grid)) : grid.fields
}
// 仅在本项目内复用明确填写的姓名，不按企业职务猜测项目经理。
const projectPeople = computed(() => {
  const names = new Set<string>()
  for (const grid of plan.value?.forms ?? []) {
    if (!['项目管理机构组成表', '主要项目管理人员简历表', '项目经理简历表', '正文填报栏'].includes(grid.title)) continue
    for (const field of grid.fields) {
      if (field.label !== '项目经理姓名' && (field.label !== '姓名' || grid.title === '正文填报栏')) continue
      const name = formValues.value[field.key]?.trim()
      if (name) names.add(name)
    }
  }
  return [...names]
})
function currentValue(field: FusionField) {
  return field.ref ? field.value : (formValues.value[field.key] ?? field.default)
}
function importRow(grid: FusionGrid, select: HTMLSelectElement) {
  if (select.value === '') return
  const option = grid.options[Number(select.value)]
  if (option) {
    for (const f of shownFields(grid)) {
      if (!f.ref && option.values[f.label] && !currentValue(f)) formValues.value[f.key] = option.values[f.label]
    }
  }
  select.value = ''
}
function readProofs(key: string, select: HTMLSelectElement) {
  additionalProofs.value[key] = Array.from(select.selectedOptions, opt => opt.value)
}
async function check() {
  const before = fingerprint.value
  const start = revision
  verified.value = ''
  const next = await preflightFusion(props.task.id, input.value)
  if (before !== fingerprint.value || start !== revision) throw new Error('核对期间资料已变化，请重新核对')
  plan.value = next
  checkedInput.value = JSON.parse(before)
  profileChanged.value = false
  if (next.status !== 'blocked' && next.canDraft !== false) verified.value = next.token
  if (!next.canDraft) showPreview.value = false
}
async function generateDraft() {
  if (!plan.value || dirty.value || plan.value.canDraft === undefined) {
    await check()
  }
  if (!plan.value?.canDraft || dirty.value) return jump('checks')
  const before = fingerprint.value
  const start = revision
  const result = await generateFusionDraft(props.task.id, input.value)
  if (fingerprint.value !== before || start !== revision) throw new Error('生成期间资料已变化，已保存的草稿对应修改前的数据')
  if (result.manifest.status === 'blocked') verified.value = ''
  draft.value = result.draft
  draftFingerprint.value = before
  plan.value = result.manifest
  checkedInput.value = JSON.parse(before)
  showPreview.value = true
  await jump('checks')
}
async function uploadDrawing(key: string, kind: string, control: HTMLInputElement) {
  const file = control.files?.[0]
  if (!file || uploading.value) return
  uploading.value = true
  uploadError.value = ''
  try {
    const data = await uploadFusionDrawing(props.task.id, kind, file)
    bindings.value[key] = data.id
    delete additionalProofs.value[key]
    const changed = profileChanged.value
    await check()
    profileChanged.value = changed
    verified.value = ''
  } catch (e) {
    uploadError.value = e instanceof Error ? e.message : '图纸上传失败'
  } finally {
    control.value = ''
    uploading.value = false
  }
}
async function generate() {
  if (!verified.value) throw new Error('请先核对本包原件、报价和证明材料')
  try {
    return await generateFusion(props.task.id, input.value, verified.value)
  } finally {
    verified.value = ''
  }
}
defineExpose({ check, generate, verified, generateDraft, canDraft, status, uploading, invalidate,
  hasDraft: computed(() => !!draft.value),
  showChecks: () => jump('checks'),
  showDraft: () => { showPreview.value = !!draft.value && !!plan.value?.canDraft },
})
</script>

<template>
  <div id="fusion-checks" class="grid scroll-mt-4 items-start gap-4 text-sm xl:grid-cols-[minmax(0,1fr)_minmax(320px,32%)]">
    <aside class="min-w-0 rounded-lg border bg-card p-4 xl:sticky xl:top-3 xl:col-start-2 xl:row-start-1 xl:max-h-[73vh] xl:overflow-y-auto">
      <h3 class="font-medium">正式生成前检查</h3>
      <p aria-live="polite" class="mb-3 mt-1 text-xs" :class="verified ? 'text-emerald-700' : 'text-amber-700'">{{ status }}</p>
      <p v-if="deadlinePassed" class="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-800">填报的投标截止时间已过，请核实是否有延期公告。</p>
      <p v-if="!canDraft && !outdated" role="alert" class="mb-2 text-xs text-red-700">请先处理下方原件问题，再重新核对。原件检查通过后才能生成草稿。</p>
      <details v-if="recommendedProofs.length" class="border-t py-2">
        <summary class="cursor-pointer text-primary">可绑定的证件（{{ recommendedProofs.length }}）</summary>
        <p class="my-2 text-xs text-muted-foreground">请逐项核实投标主体和有效期，绑定后重新核对。</p>
        <div v-for="proof in recommendedProofs" :key="proof.key" class="mb-2 rounded bg-muted/50 p-2 text-xs">
          <button type="button" class="block break-all text-left text-primary underline" :disabled="busy || uploading" @click="jump('proof:' + proof.key)">{{ proof.category }} · {{ proof.option.fileName }}</button>
          <p class="my-1 break-all">{{ proof.title }}</p>
          <button type="button" class="rounded border bg-card px-2 py-1" :disabled="busy || uploading || task.workflowLocked" @click="bindings[proof.key] = proof.option.id">已核实，绑定此证件</button>
        </div>
      </details>
      <details v-for="group in groups" :key="group.severity + group.name" :open="group.severity === 'block'" class="border-t py-2">
        <summary class="cursor-pointer">
          <span class="float-right tabular-nums">{{ group.items.length }}</span>
          {{ group.name }}
          <span class="ml-1 text-xs" :class="group.severity === 'block' ? 'text-red-700' : ['edited','warning'].includes(group.severity) ? 'text-muted-foreground' : 'text-amber-700'">{{ labels[group.severity] }}</span>
        </summary>
        <ul class="mt-2 space-y-2 break-all text-xs">
          <li v-for="(item, i) in group.items" :key="i" class="rounded bg-muted/50 p-2">
            <button v-if="item.target" type="button" class="mr-1 font-medium text-primary underline" :disabled="busy || uploading" @click="jump(item.target)">定位</button>
            {{ group.severity === 'edited' ? '上次核对 · ' : '' }}{{ item.message }}
          </li>
        </ul>
      </details>
    </aside>
    <div class="min-w-0 xl:col-start-1 xl:row-start-1">
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <button v-if="draft && canDraft" type="button" :aria-pressed="showPreview" class="rounded-md border px-3 py-1.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground" @click="showPreview = true">{{ currentDraft ? '预览草稿' : '上次草稿' }}</button>
        <button type="button" :aria-pressed="!showPreview" class="rounded-md border px-3 py-1.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground" @click="showPreview = false">项目与原表填报</button>
        <span v-if="draft && !currentDraft && canDraft" class="text-xs text-amber-700">上次草稿可能与当前填报不同，请更新预览。</span>
      </div>
      <FusionDraftPreview v-if="draft && showPreview && canDraft" :draft="draft" :task-id="task.id"
        :editable="currentDraft && !busy && !uploading && !task.workflowLocked" @locate="jump" />
  <fieldset v-show="!showPreview || !canDraft" id="fusion-forms" class="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4" :disabled="task.workflowLocked || busy || uploading">
    <legend class="px-1 font-medium">本包原件与填报确认</legend>
    <div class="grid gap-3 md:grid-cols-3">
      <label>项目名称<input id="fusion-projectName" v-model="projectName" class="block w-full rounded border p-2"></label>
      <label>投标截止时间<input id="fusion-deadline" v-model="deadline" type="datetime-local" class="block w-full rounded border p-2"></label>
      <label>招标编号<input id="fusion-tenderNo" v-model="tenderNo" class="block w-full rounded border p-2"></label>
      <label>招标人<input id="fusion-tenderer" v-model="tenderer" class="block w-full rounded border p-2"></label>
      <label>确认报价（原表有报价栏时必填，元）<input id="fusion-price" v-model="price" inputmode="decimal" class="block w-full rounded border p-2"></label>
    </div>
    <p>本次包号 {{ packageNo || '待选择' }} · 签署日期 {{ signDate || '待填写' }}</p>
    <datalist id="fusion-project-people">
      <option v-for="name in projectPeople" :key="name" :value="name" />
    </datalist>
    <p v-if="!plan" class="rounded bg-muted/50 p-2 text-xs">{{ busy ? '正在检查本包原件…' : '点击下方“重新核对”加载原表和待处理事项。' }}</p>
    <details v-for="section in sections" :key="section.source + section.title" class="rounded border p-3">
      <summary class="cursor-pointer font-medium">技术响应 · {{ section.title }}（已填 {{ section.filled }}/{{ section.targets.length }}）</summary>
      <p class="mt-2 break-all text-xs text-muted-foreground">{{ section.source }} · 按原件要点填入已核实的方案。暗标请勿填写可识别投标人身份的信息。</p>
      <div v-for="target in section.targets" :key="target.id" class="mt-3">
        <label :for="targetId('response:' + target.id)" class="font-semibold">{{ target.factor }}</label>
        <span class="my-1 block whitespace-pre-line text-xs">{{ target.rule }}</span>
        <span v-if="target.anchor" class="text-xs text-muted-foreground">原文位置 · {{ target.anchor }}</span>
        <span v-else class="text-red-700">缺少唯一插入位置，请核对模板和编制要点。</span>
        <details v-if="corpusOptions[target.id]" class="my-2 rounded border bg-muted/30 p-2 text-xs">
          <summary class="cursor-pointer break-all font-medium">历史章节 · {{ corpusOptions[target.id]?.source }} · {{ corpusOptions[target.id]?.section }}</summary>
          <p class="my-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words">{{ corpusOptions[target.id]?.text }}</p>
          <p class="text-muted-foreground">请核对项目名称、工期及技术参数。采用后可编辑，正式生成前需重新核对。</p>
          <button type="button" :disabled="busy" class="mt-2 rounded border px-2 py-1 text-primary" @click="adoptCorpus(target.id)">采用历史章节并编辑</button>
        </details>
        <button v-if="target.anchor && plan?.drafts?.[target.id] && !responses[target.id]" type="button"
          class="my-1 block rounded border px-2 py-1 text-xs text-primary" @click="responses[target.id] = plan?.drafts?.[target.id] || ''">采用建议草稿并编辑</button>
        <textarea :id="targetId('response:' + target.id)" v-model="responses[target.id]" :disabled="!target.anchor" rows="3" class="mt-1 block w-full rounded border p-2" placeholder="填写本项技术响应，核对后写入原件" />
      </div>
    </details>
    <template v-if="plan">
      <div v-for="template in plan.templates" :key="template.source" class="rounded bg-muted/50 p-2 text-xs">
        <b>{{ template.source }}</b> · {{ template.chapter || '独立原表' }} · {{ template.sections }} 个分节 · {{ template.tables }} 张表（含 {{ template.textboxes }} 张文本框表）
      </div>
      <p v-if="plan.conditions?.length" class="text-xs">选择适用条件后请重新核对，系统会按选择展示对应栏目和附件。</p>
      <label v-for="c in plan.conditions" :key="c.key" class="block">
        {{ c.title }} · {{ c.source }} 第 {{ c.block }} 块
        <select :id="targetId('condition:' + c.key)" v-model="applicability[c.key]" class="rounded border p-1">
          <option :value="undefined">待确认</option><option value="yes">适用</option><option value="no">不适用，保留空白原表</option>
        </select>
      </label>
      <details v-for="grid in plan.forms" :id="targetId('grid:' + grid.key)" :key="grid.key" class="rounded border p-3">
        <summary class="cursor-pointer font-medium">
          {{ grid.source }} · {{ grid.title }} · {{ grid.boxed ? '文本框' : '正文' }} 第 {{ grid.block }} 块
          <span v-if="grid.branches === 2"> · 兼容副本同步填写</span>
          <span class="ml-2 text-xs font-normal text-muted-foreground">已填 {{ grid.fields.filter(currentValue).length }} 栏</span>
        </summary>
        <p class="my-2 text-xs text-muted-foreground">{{ grid.source }} · 灰色栏使用上次核对值，请在上方或企业资料中修改后重新核对。</p>
        <p v-if="grid.header" class="mb-1 text-xs">按原表行号选择数据行。已启用行请填齐带星号的字段，未使用的行保留空白。</p>
        <select v-if="grid.header" :value="selectedRow(grid)" class="me-2 rounded border p-1"
          @change="activeRows[grid.key] = Number(($event.target as HTMLSelectElement).value)">
          <option v-for="r in rows(grid)" :key="r" :value="r">第 {{ r }} 行 {{ grid.fields.some(f => f.row === r && currentValue(f)) ? '· 已填写' : '' }}</option>
        </select>
        <select v-if="grid.options.length" class="rounded border p-1" @change="importRow(grid, $event.target as HTMLSelectElement)">
          <option value="">从企业资料库补充空白栏</option>
          <option v-for="(opt, i) in grid.options" :key="i" :value="i">{{ opt.name }}</option>
        </select>
        <div class="mt-2 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <label v-for="f in shownFields(grid)" :key="f.key" class="text-xs">
            {{ f.display }} {{ f.required ? '*' : '' }} · 第 {{ f.row }} {{ grid.header || grid.branches ? '行' : '块' }}
            <small v-if="grid.branches"> 第 {{ f.col }} 列</small>
            <small v-if="f.origin" :title="f.origin"> · 企业资料</small>
            <input :id="targetId('field:' + f.key)" :value="currentValue(f)" :readonly="!!f.ref" :placeholder="f.kind === 'school' ? '年份|学校|专业' : '待核实'"
              :list="f.label === '项目经理姓名' || (f.label === '姓名' && ['项目管理机构组成表', '主要项目管理人员简历表', '项目经理简历表'].includes(grid.title)) ? 'fusion-project-people' : undefined"
              class="mt-1 block w-full rounded border p-2 read-only:bg-muted"
              @input="formValues[f.key] = ($event.target as HTMLInputElement).value">
          </label>
        </div>
      </details>
      <p>核对时投标人 {{ plan.bidderName || '待补充' }} · 包号 {{ plan.packageNo || '待填写' }}</p>
      <label v-for="item in plan.choices" :key="item.group" class="block">
        {{ item.group }}
        <span v-if="item.fixed" class="ml-2 break-all">{{ item.selected }}</span>
        <select v-else :id="targetId('version:' + item.group)" v-model="versions[item.group]" class="ml-2 rounded border p-1">
          <option :value="undefined">根据有效澄清选择原件</option>
          <option v-for="path in item.paths" :key="path" :value="path">{{ path }}</option>
        </select>
        <small v-if="item.citedBy?.length" class="block text-muted-foreground">引用文件 {{ item.citedBy.join('、') }}</small>
      </label>
      <section v-for="isDrawing in [false, true]" :key="String(isDrawing)" class="space-y-3">
        <h3 v-if="plan.anchors.some(a => !!a.drawing === isDrawing)" class="font-medium">{{ isDrawing ? '施工图纸 · 按本项目原表分别上传' : '证明材料 · 请核实主体和有效期后绑定' }}</h3>
        <div v-for="anchor in plan.anchors.filter(a => !!a.drawing === isDrawing)" :id="targetId('proof:' + anchor.key)" :key="anchor.key" class="rounded border p-3">
          <p>{{ anchor.source }} · {{ anchor.title }}</p>
          <small class="block text-muted-foreground">{{ anchor.category }} · {{ anchor.options.filter(o => !o.reason).length }} 份可选</small>
          <select v-model="bindings[anchor.key]" class="mt-1 max-w-full rounded border p-1" :aria-label="anchor.title">
            <option :value="undefined">{{ anchor.drawing ? '选择已核实的图纸' : '选择已核实的附件' }}</option>
            <option v-for="opt in anchor.options" :key="opt.id" :value="opt.id" :disabled="!!opt.reason">
              {{ opt.name }} · {{ opt.fileName }} {{ opt.origin }} {{ opt.reason }}
            </option>
          </select>
          <button v-if="!bindings[anchor.key] && anchor.suggested" type="button" class="ml-2 text-xs text-primary"
            @click="bindings[anchor.key] = anchor.suggested">核实并绑定 {{ anchor.options.find(o => o.id === anchor.suggested)?.fileName }}</button>
          <label v-if="anchor.drawing" class="mt-2 block text-xs">上传并绑定{{ anchor.drawing }}（PNG / JPEG，最大 20 MB）
            <input type="file" accept="image/jpeg,image/png" :disabled="uploading" @change="uploadDrawing(anchor.key, anchor.drawing, $event.target as HTMLInputElement)">
          </label>
          <button v-else type="button" class="ml-2 text-xs text-primary" @click="jump('certificates')">前往证件库补充</button>
          <details v-if="anchor.options.length > 1" class="mt-2 text-xs">
            <summary class="cursor-pointer">追加证明页</summary>
            <select multiple class="w-full rounded border p-1" @change="readProofs(anchor.key, $event.target as HTMLSelectElement)">
              <option v-for="opt in anchor.options.filter(o => o.id !== bindings[anchor.key])" :key="opt.id" :value="opt.id"
                :disabled="!!opt.reason" :selected="additionalProofs[anchor.key]?.includes(opt.id)">{{ opt.name }} · {{ opt.fileName }} {{ opt.reason }}</option>
            </select>
          </details>
        </div>
      </section>
      <p v-if="uploadError" role="alert" class="text-red-700">{{ uploadError }}</p>
      <label v-if="plan.blind" class="block rounded border border-amber-300 p-3">
        <input id="fusion-blind" v-model="blindReviewed" type="checkbox"> 已核实技术暗标的图纸、图片、人员标记和编制要求，无投标人身份信息。修改后请重新确认。
      </label>
    </template>
  </fieldset>
    </div>
  </div>
</template>
