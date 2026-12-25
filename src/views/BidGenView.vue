<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ArrowRight, Check, FileArchive, FolderOpen, History, RefreshCw, Sparkles, Trash2, UploadCloud } from 'lucide-vue-next'
import { PageHeader, Panel } from '@/components/ui-kit'
import BidGenCorpusPanel from '@/components/bid-gen/BidGenCorpusPanel.vue'
import BidGenProfilePanel from '@/components/bid-gen/BidGenProfilePanel.vue'
import BidGenResultPanel from '@/components/bid-gen/BidGenResultPanel.vue'
import FusionFormPanel from '@/components/bid-gen/FusionFormPanel.vue'
import BidGenTenderPanel from '@/components/bid-gen/BidGenTenderPanel.vue'
import { prepareDroppedBidUpload, prepareSelectedBidUpload } from '@/lib/bid-gen-upload'
import {
  deleteBidTask,
  fetchBidTask,
  generateBid,
  confirmBidVersion,
  listBidTasks,
  uploadTenderArchive,
  type BidTask,
  type BidTaskSummary,
  type CertificateCheck,
} from '@/lib/bid-gen-api'
import { fetchTenderRecords, submitTenderRecord } from '@/lib/tenders-api'
import { taskEditLocation, TASK_STATUS_LABEL, type TaskStatus } from '@/lib/tender-tasks'

const task = ref<BidTask | null>(null)
const fusion = computed(() => !task.value || task.value.mode === 'fusion')
const tenderPanel = ref<InstanceType<typeof BidGenTenderPanel> | null>(null)
const fusionForm = ref<InstanceType<typeof FusionFormPanel> | null>(null)

const steps = computed(() => [
  { title: '上传招标文件', hint: '压缩包 / 嵌套压缩包' },
  { title: '解析确认', hint: '分标 · 评分 · 格式' },
  fusion.value ? { title: '资料匹配与补充', hint: '投标人 · 证件检查' } : { title: '企业资料与证件', hint: '资料补全 · 效期校验' },
  fusion.value ? { title: '预览与正式生成', hint: '内部草稿 · 填报核对' } : { title: '生成与自查', hint: 'Word · 评分自查' },
])

const route = useRoute()
const router = useRouter()

const stepIndex = ref(0)
type HistoryItem = {
  id: string
  kind: 'fusion' | 'legacy' | 'classic'
  name: string
  time: number
  detail: string
  workflowStatus?: string | null
  workflowLocked?: boolean
}
const tasks = ref<HistoryItem[]>([])
const listError = ref('')
const listLoading = ref(false)
let listRequest = 0
let openRequest = 0
const busy = ref<'' | 'upload' | 'open' | 'draft' | 'check' | 'generate' | 'confirm' | 'submit'>('')
const errorMessage = ref('')
const dragging = ref(false)
const lotCodes = ref<string[]>([])
const packageNo = ref('')
const signDate = ref('')
const certificateCheck = ref<CertificateCheck | null>(null)
const profilePanel = ref<InstanceType<typeof BidGenProfilePanel> | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)
const uploadMessage = ref('')

const editing = ref(false)
const reviewing = computed(() => fusion.value && stepIndex.value === 3 && (!task.value?.result || editing.value))
const maxStep = computed(() => (!task.value ? 0 : task.value.result || (fusion.value && stepIndex.value >= 2) ? 3 : 2))
const pending = computed(() => !!busy.value || !!profilePanel.value?.pending || !!fusionForm.value?.uploading)
const certificateIssues = computed(() =>
  certificateCheck.value ? certificateCheck.value.summary.expired + certificateCheck.value.missing.length : 0,
)

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function applyTask(next: BidTask, step: number) {
  editing.value = false
  if (next.id !== task.value?.id) certificateCheck.value = null
  task.value = next
  lotCodes.value = [...next.selection.lotCodes]
  packageNo.value = next.selection.packageNo
  signDate.value = next.selection.signDate
  stepIndex.value = step
  if (route.query.id !== next.id) void router.replace({ path: route.path, query: { id: next.id } })
}

function bidHistory(item: BidTaskSummary, kind: 'fusion' | 'legacy'): HistoryItem {
  const label = kind === 'fusion' ? '原表' : '历史算法'
  const status = item.status === 'generated' ? '已生成' : '已解析，待生成'
  return {
    id: item.id, kind, name: item.projectName || item.archiveName, time: Date.parse(item.updatedAt),
    detail: [item.tenderNo, label, status, item.estimatedPages && `约 ${item.estimatedPages} 页`].filter(Boolean).join(' · '),
    workflowLocked: item.workflowLocked, workflowStatus: item.workflowStatus,
  }
}

async function classicHistory(request: number) {
  const records = new Map<string, HistoryItem>()
  let offset = 0
  while (request === listRequest) {
    const { items, total } = await fetchTenderRecords({ scope: 'mine', limit: 200, offset })
    for (const item of items) {
      if (item.source === 'bidgen') continue
      records.set(item.id, {
        id: item.id, kind: 'classic', name: item.projectName || item.downloadName || '未命名项目',
        time: item.createdAt, detail: '历史模型', workflowStatus: item.status, workflowLocked: item.workflowLocked,
      })
    }
    offset += items.length
    if (!items.length || offset >= total) break
  }
  return [...records.values()]
}

async function refreshTasks() {
  const request = ++listRequest
  listLoading.value = true
  const results = await Promise.allSettled([listBidTasks(true), listBidTasks(false), classicHistory(request)])
  if (request !== listRequest) return
  listLoading.value = false
  const bids = new Map<string, HistoryItem>()
  const [current, legacy, classic] = results
  if (current.status === 'fulfilled') {
    for (const item of current.value) bids.set(item.id, bidHistory(item, 'fusion'))
  }
  if (legacy.status === 'fulfilled') {
    for (const item of legacy.value) if (!bids.has(item.id)) bids.set(item.id, bidHistory(item, 'legacy'))
  }
  const rows = classic.status === 'fulfilled' ? classic.value : []
  tasks.value = [...bids.values(), ...rows].sort((a, b) => b.time - a.time)
  listError.value = results.flatMap((result, i) => result.status === 'rejected'
    ? [`${['原表', '历史算法', '历史模型'][i]}记录加载失败：${describeError(result.reason)}`] : []).join('。')
}

function openHistory(item: HistoryItem) {
  if (item.kind === 'classic') return router.push(taskEditLocation({ recordId: item.id }))
  return openTask(item.id)
}

async function upload(prepare: () => Promise<File>) {
  if (busy.value) return
  errorMessage.value = ''
  busy.value = 'upload'
  uploadMessage.value = '正在读取文件并打包…'
  try {
    const file = await prepare()
    uploadMessage.value = '正在上传并解析…'
    applyTask(await uploadTenderArchive(file), 1)
    await refreshTasks()
  } catch (error) {
    errorMessage.value = describeError(error)
  } finally {
    busy.value = ''
    uploadMessage.value = ''
  }
}

function onFileSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length) return upload(() => prepareSelectedBidUpload(files))
}

function onDrop(event: DragEvent) {
  dragging.value = false
  const transfer = event.dataTransfer
  if (transfer) return upload(() => prepareDroppedBidUpload(transfer))
}

async function openTask(id: string) {
  if (busy.value && busy.value !== 'open') return
  const request = ++openRequest
  busy.value = 'open'
  errorMessage.value = ''
  try {
    const next = await fetchBidTask(id)
    if (request !== openRequest) return
    applyTask(next, next.result ? 3 : 1)
  } catch (error) {
    if (request === openRequest) errorMessage.value = describeError(error)
  } finally {
    if (request === openRequest) busy.value = ''
  }
}

async function removeTask(item: HistoryItem) {
  if (busy.value || item.kind === 'classic' || item.workflowLocked) return
  const id = item.id
  if (!window.confirm('确定删除这条生成记录及其文件吗？删除后不可恢复。')) return
  try {
    await deleteBidTask(id)
    if (task.value?.id === id) startOver()
    await refreshTasks()
  } catch (error) {
    errorMessage.value = describeError(error)
  }
}

function startOver() {
  if (busy.value && busy.value !== 'open') return
  openRequest++
  busy.value = ''
  task.value = null
  stepIndex.value = 0
  errorMessage.value = ''
  if (route.query.id) void router.replace({ path: route.path })
}

async function navigateFusion(target: string) {
  if (['packageNo','lotCodes','signDate'].includes(target)) {
    stepIndex.value = 1
    tenderPanel.value?.showLots()
  } else {
    stepIndex.value = 2
    profilePanel.value?.showProfile(target === 'certificates')
  }
  await nextTick()
  const el = document.getElementById('fusion-' + target)
  el?.scrollIntoView({ block: 'center' })
  if (el?.matches('input')) el.focus({ preventScroll: true })
}

async function checkFusion(action: 'enter' | 'check' | 'draft' = 'check') {
  if (pending.value || !fusionForm.value || task.value?.workflowLocked) return
  errorMessage.value = ''
  if (lotCodes.value.length > 1) {
    await navigateFusion('lotCodes')
    errorMessage.value = '融合版每次支持一个分标，请返回解析确认选择'
    return
  }
  busy.value = action === 'draft' ? 'draft' : 'check'
  try {
    if (profilePanel.value && !(await profilePanel.value.save(true))) {
      stepIndex.value = 2
      errorMessage.value = '企业资料尚未保存，请检查资料面板中的提示后重试'
      return
    }
    const form = fusionForm.value
    if (action === 'enter') {
      editing.value = true
      stepIndex.value = 3
      await nextTick()
      await form.check()
      await form.showChecks()
      if (form.hasDraft) {
        form.showDraft()
      } else if (form.canDraft) {
        busy.value = 'draft'
        await form.generateDraft()
      }
    } else if (action === 'draft') {
      await form.generateDraft()
    } else {
      await form.check()
      await form.showChecks()
    }
  } catch (error) {
    errorMessage.value = describeError(error)
  } finally {
    busy.value = ''
  }
}

async function generate() {
  if (!task.value || busy.value || task.value.workflowLocked) return
  if (fusion.value && (!reviewing.value || pending.value || !fusionForm.value?.verified)) return
  errorMessage.value = ''
  if (task.value.tender.lots.length && !lotCodes.value.length) {
    errorMessage.value = '请先在“解析确认”中至少选择一个所投分标'
    stepIndex.value = 1
    return
  }
  busy.value = 'generate'
  try {
    // 生成前自动保存企业资料，避免未保存的修改没进标书
    if (profilePanel.value && !(await profilePanel.value.save(true))) {
      if (fusion.value) errorMessage.value = '企业资料尚未保存，请检查资料面板中的提示后重试'
      return
    }
    const next = fusion.value ? await fusionForm.value!.generate() : await generateBid(task.value.id, {
      lotCodes: lotCodes.value,
      packageNo: packageNo.value,
      signDate: signDate.value,
      includeScoreIndex: true,
    })
    applyTask(next, 3)
    await refreshTasks()
  } catch (error) {
    errorMessage.value = describeError(error)
  } finally {
    busy.value = ''
  }
}

async function confirmVersion() {
  if (!task.value?.recordId || !task.value.result || busy.value || task.value.workflowLocked) return
  busy.value = 'confirm'
  errorMessage.value = ''
  try {
    await confirmBidVersion(task.value.id, task.value.result.generatedAt, task.value.result.contentDigest || '')
    task.value = { ...task.value, versionConfirmed: true }
  } catch (error) {
    errorMessage.value = describeError(error)
  } finally {
    busy.value = ''
  }
}

async function submitApproval() {
  if (!task.value?.recordId || busy.value || !task.value.versionConfirmed || task.value.workflowLocked) return
  busy.value = 'submit'
  errorMessage.value = ''
  try {
    const record = await submitTenderRecord(task.value.recordId)
    task.value = { ...task.value, workflowStatus: record.status, workflowLocked: record.workflowLocked }
    void refreshTasks()
  } catch (error) {
    errorMessage.value = describeError(error)
  } finally {
    busy.value = ''
  }
}

watch(() => route.query.id, (id) => {
  if (route.path !== '/tenders') return
  if (typeof id === 'string' && id) {
    if (id !== task.value?.id) void openTask(id)
  } else if (task.value || busy.value === 'open') startOver()
})

function goStep(index: number) {
  if (fusion.value && index === 3 && stepIndex.value === 2 && !task.value?.workflowLocked) {
    void checkFusion('enter')
    return
  }
  if (index <= maxStep.value || index <= stepIndex.value) stepIndex.value = index
}

onMounted(() => {
  void refreshTasks()
  if (typeof route.query.id === 'string') void openTask(route.query.id)
})
</script>

<template>
  <div>
    <PageHeader
      title="AI标书生成"
      :description="fusion ? '上传一个标包的招标材料，确认本项目原表、填报值和证件后生成 Word。' : '当前为历史任务，保留原生成方式。新建任务将按本包原表填报。'"
    >
      <template #actions>
        <button
          v-if="task"
          type="button"
          class="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-[12px] hover:border-primary hover:text-primary"
          @click="startOver"
        >
          <UploadCloud class="size-3.5" />新建任务
        </button>
      </template>
    </PageHeader>

    <!-- 步骤条 -->
    <ol class="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      <li v-for="(step, index) in steps" :key="step.title">
        <button
          type="button"
          class="flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors"
          :class="[
            index === stepIndex ? 'border-primary bg-primary/5' : 'border-border bg-card',
            index <= maxStep ? 'cursor-pointer hover:border-primary/60' : 'cursor-not-allowed opacity-55',
          ]"
          :disabled="index > maxStep || (fusion && (!!busy || fusionForm?.uploading || (index === 3 && pending)))"
          @click="goStep(index)"
        >
          <span
            class="flex size-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold"
            :class="index < stepIndex || (index === 3 && task?.result) ? 'bg-emerald-500 text-white' : index === stepIndex ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'"
          >
            <Check v-if="index < stepIndex || (index === 3 && task?.result && stepIndex !== 3)" class="size-3.5" />
            <template v-else>{{ index + 1 }}</template>
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[13px] font-medium">{{ step.title }}</span>
            <span class="block truncate text-[11px] text-muted-foreground">{{ step.hint }}</span>
          </span>
        </button>
      </li>
    </ol>

    <p v-if="errorMessage && !(fusion && stepIndex >= 2)" role="alert" class="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
      {{ errorMessage }}
    </p>

    <!-- 1 上传 -->
    <div v-show="stepIndex === 0" class="grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
      <Panel title="上传招标文件" subtitle="上传后将新建任务，按本标包原表填报。">
        <div
          class="flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors"
          :class="dragging ? 'border-primary bg-primary/5' : 'border-border'"
          @dragover.prevent="dragging = !busy"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDrop"
        >
          <FileArchive class="size-10 text-primary" />
          <p class="mt-3 text-[14px] font-medium">把招标文件、文件夹或压缩包拖到这里</p>
          <p class="mt-1 text-[12px] text-muted-foreground">
            支持 .zip、.rar、.docx、.pdf，可一次选择多个文件；文件夹自动打包并保留目录层级，总大小不超过 200MB
          </p>
          <button
            type="button"
            class="mt-4 inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-[13px] text-primary-foreground disabled:opacity-50"
            :disabled="!!busy"
            @click="fileInput?.click()"
          >
            <UploadCloud class="size-4" />{{ busy === 'upload' ? uploadMessage : '选择招标文件' }}
          </button>
          <button type="button" class="mt-2 inline-flex items-center gap-1.5 rounded-md border border-border px-4 py-2 text-[13px] disabled:opacity-50" :disabled="!!busy" @click="folderInput?.click()">
            <FolderOpen class="size-4" />选择文件夹
          </button>
          <input ref="fileInput" type="file" accept=".zip,.rar,.docx,.pdf" multiple class="hidden" @change="onFileSelected">
          <input ref="folderInput" type="file" webkitdirectory multiple class="hidden" @change="onFileSelected">
        </div>
      </Panel>
      <Panel title="生成记录">
        <template #action>
          <button type="button" :disabled="listLoading" class="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-primary" @click="refreshTasks()">
            <RefreshCw class="size-3.5" :class="{ 'animate-spin': listLoading }" />{{ listLoading ? '加载中' : '刷新' }}
          </button>
        </template>
        <p v-if="listError" role="alert" class="mb-2 text-xs text-red-700">{{ listError }}</p>
        <ul class="max-h-96 space-y-2 overflow-y-auto">
          <li v-for="item in tasks" :key="item.kind + ':' + item.id" class="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-[12px]">
            <History class="size-4 shrink-0 text-muted-foreground" />
            <button type="button" class="min-w-0 flex-1 text-left hover:text-primary" @click="openHistory(item)">
              <span class="block truncate font-medium">{{ item.name }}</span>
              <span class="block truncate text-[11px] text-muted-foreground">
                {{ new Date(item.time).toLocaleString('zh-CN', { hour12: false }) }} · {{ item.detail }}
              </span>
            </button>
            <span v-if="item.workflowStatus" class="shrink-0 text-xs text-muted-foreground">{{ TASK_STATUS_LABEL[item.workflowStatus as TaskStatus] || item.workflowStatus }}</span>
            <button v-if="item.kind !== 'classic' && !item.workflowLocked" type="button" class="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="删除记录" @click="removeTask(item)">
              <Trash2 class="size-3.5" />
            </button>
          </li>
          <li v-if="!tasks.length && !listLoading && !listError" class="py-6 text-center text-[12px] text-muted-foreground">还没有生成记录</li>
        </ul>
      </Panel>
      <Panel class="xl:col-span-2" title="历史标书库" subtitle="按评分点推荐同类章节。请在技术响应中核实后采用，暗标不推荐历史内容。">
        <BidGenCorpusPanel />
      </Panel>
    </div>

    <!-- 2 解析确认 -->
    <Panel v-if="task" v-show="stepIndex === 1" :title="`解析结果 · ${task.archiveName}`">
      <BidGenTenderPanel :key="task.id" ref="tenderPanel" v-model:lot-codes="lotCodes" v-model:package-no="packageNo" v-model:sign-date="signDate" :task="task" />
    </Panel>

    <!-- 3 企业资料 -->
    <Panel v-if="task" v-show="stepIndex === 2" :title="fusion ? '确认投标企业与资料' : '投标人企业资料与证件库'"
      :subtitle="fusion ? '确认投标主体，按需补充资料。下一步自动保存企业资料并检查原件，缺项可在预览时补齐。' : '根据投标资料库中的已有数据自动匹配；未匹配到的内容再手动补充，生成标书时使用当前资料。'">
      <BidGenProfilePanel
        ref="profilePanel"
        :key="task.id"
        :fusion="fusion"
        :task-id="task.id"
        :bid-deadline="task.tender.bidDeadline"
        :validity-end="task.tender.validityEnd"
        @changed="fusionForm?.invalidate()"
        @checked="certificateCheck = $event"
      />
    </Panel>

    <div v-if="fusion && task" v-show="reviewing">
      <FusionFormPanel @navigate="navigateFusion" :key="task.id" ref="fusionForm" :task="task" :lot-codes="lotCodes" :package-no="packageNo" :sign-date="signDate" :busy="!!busy" />
    </div>

    <!-- 4 结果 -->
    <div v-if="task?.result" v-show="stepIndex === 3 && !reviewing">
      <div v-if="task.recordId" class="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3 text-[12px]">
        <span>任务状态：<b>{{ TASK_STATUS_LABEL[task.workflowStatus as TaskStatus] || task.workflowStatus }}</b></span>
        <span>{{ task.versionConfirmed ? '当前版本已确认' : '请检查文件、补充资料后确认当前版本' }}</span>
        <RouterLink to="/work-tasks" class="text-primary">查看工作任务</RouterLink>
        <RouterLink :to="{ path: '/tender-qa', query: { record: task.recordId } }" class="text-primary">进入标书评分</RouterLink>
        <RouterLink v-if="task.workflowLocked" to="/approval" class="text-primary">查看审批流程</RouterLink>
      </div>
      <BidGenResultPanel :key="task.id" :task="task" :record-id="task.recordId || undefined" />
    </div>

    <!-- 底部操作 -->
    <div v-if="task && stepIndex > 0" class="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card/95 px-3 py-2 backdrop-blur">
      <p v-if="errorMessage && fusion && stepIndex >= 2" role="alert" class="max-h-24 w-full overflow-auto whitespace-pre-line text-xs text-red-700">{{ errorMessage }}</p>
      <button type="button" :disabled="fusion && (!!busy || fusionForm?.uploading)" class="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-[12px] hover:border-primary" @click="stepIndex -= 1">
        <ArrowLeft class="size-3.5" />上一步
      </button>
      <span v-if="!fusion && certificateIssues && stepIndex >= 2" class="text-[12px] text-red-600">
        证件库有 {{ certificateIssues }} 项过期或缺失，建议先处理；仍可继续生成。
      </span>
      <template v-if="reviewing">
        <button type="button" class="rounded-md border px-3 py-1.5 text-sm disabled:opacity-50" :disabled="pending || task.workflowLocked" @click="checkFusion()">{{ busy === 'check' ? '核对中…' : '重新核对' }}</button>
        <button type="button" class="text-xs text-primary underline" @click="fusionForm?.showChecks()">{{ fusionForm?.status }}</button>
        <button type="button" class="rounded-md border border-primary px-3 py-1.5 text-sm text-primary disabled:opacity-50"
          :disabled="pending || task.workflowLocked || !fusionForm?.canDraft" @click="checkFusion('draft')">{{ busy === 'draft' ? '生成草稿中…' : fusionForm?.hasDraft ? '更新预览草稿' : '生成预览草稿' }}</button>
        <button v-if="task.result" type="button" class="text-xs text-primary" :disabled="pending" @click="editing = false">查看已生成版本</button>
      </template>
      <span class="flex-1" />
      <button v-if="fusion && stepIndex === 2" type="button" :disabled="pending && !task.workflowLocked"
        class="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50" @click="goStep(3)">
        {{ pending ? '正在处理企业资料…' : task.workflowLocked ? '查看已生成版本' : '下一步 · 预览与核对' }}<ArrowRight class="size-4" />
      </button>
      <template v-if="stepIndex === 3 && !reviewing && task.recordId && !task.workflowLocked">
        <button type="button" class="rounded-md border border-primary px-3 py-1.5 text-[12px] text-primary disabled:opacity-50"
          :disabled="Boolean(busy) || task.versionConfirmed" @click="confirmVersion">
          {{ busy === 'confirm' ? '正在确认…' : task.versionConfirmed ? '当前版本已确认' : '已检查，确认当前版本' }}
        </button>
        <button type="button" class="rounded-md border border-primary px-3 py-1.5 text-[12px] text-primary disabled:opacity-50"
          :disabled="Boolean(busy) || !task.versionConfirmed" @click="submitApproval">
          {{ busy === 'submit' ? '正在提交…' : '提交审批' }}
        </button>
      </template>
      <button
        v-if="stepIndex === 1"
        type="button"
        class="inline-flex items-center gap-1 rounded-md border border-primary px-3 py-1.5 text-[12px] text-primary hover:bg-primary/5"
        @click="stepIndex = 2"
      >
        {{ fusion ? '下一步 · 资料匹配与补充' : '下一步：企业资料与证件' }}<ArrowRight class="size-3.5" />
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-[13px] text-primary-foreground disabled:opacity-50"
        :disabled="Boolean(busy) || task.workflowLocked || (fusion && (!fusionForm?.verified || pending))"
        v-if="!fusion || reviewing"
        @click="generate"
      >
        <Sparkles class="size-4" />
        {{ task.workflowLocked ? '当前版本已锁定' : busy === 'generate' ? '正在生成…' : fusion ? '正式生成 Word' : task.result ? '按当前资料重新生成' : '生成投标文件' }}
      </button>
    </div>
  </div>
</template>
