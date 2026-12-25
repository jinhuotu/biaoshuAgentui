<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { renderAsync } from 'docx-preview'
import { downloadBidFile, fetchBidFileBlob, openFusionPdf, type FusionPdfDocument, type InternalDraft } from '@/lib/bid-gen-api'
import FusionPdfViewer from './FusionPdfViewer.vue'

const props = defineProps<{ taskId: string; draft: InternalDraft; editable?: boolean }>()
const emit = defineEmits<{ locate: [target: string] }>()
const host = ref<HTMLDivElement>()
const fileName = ref('')
const viewer = shallowRef<FusionPdfDocument | null>(null)
let pending: AbortController | undefined
const notice = ref('')
const loading = ref(false)
const error = ref('')
let sequence = 0

function resetPreview() {
  sequence++
  pending?.abort()
  viewer.value = null
  host.value?.replaceChildren()
  error.value = ''
  notice.value = ''
  loading.value = false
}

async function preview(quick = false, unavailable = false) {
  resetPreview()
  const request = sequence
  const { taskId, draft } = props
  const name = fileName.value
  const version = draft.version
  if (!name) return
  loading.value = true
  try {
    if (!quick && !unavailable) {
      pending = new AbortController()
      const doc = await openFusionPdf({ taskId, file: name, draft: version }, pending.signal)
      if (request !== sequence) return
      if (doc) {
        viewer.value = doc
        return
      }
    }
    notice.value = (quick ? '快速预览' : 'PDF 暂不可用，已切换到快速预览') + '。排版和分页可能与 Word 不同，请下载草稿核对。'
    const blob = await fetchBidFileBlob(taskId, name, undefined, version)
    if (request !== sequence) return
    const root = document.createElement('div')
    await renderAsync(blob, root, undefined, {
      className: 'fusion-copy', breakPages: true, renderHeaders: true, renderFooters: true,
      useBase64URL: true, experimental: true, ignoreLastRenderedPageBreak: true,
    })
    if (request === sequence) host.value?.replaceChildren(root)
  } catch (e) {
    if (request === sequence) error.value = e instanceof Error ? e.message : '无法预览，请下载核对'
  } finally {
    if (request === sequence) loading.value = false
  }
}
async function download() {
  const request = sequence
  try {
    await downloadBidFile(props.taskId, fileName.value, undefined, props.draft.version)
  } catch (e) {
    if (request === sequence) error.value = e instanceof Error ? e.message : '下载失败'
  }
}
watch([() => props.taskId, () => props.draft.version], () => {
  fileName.value = props.draft.files[0]?.name || ''
  void preview()
}, { immediate: true })
onBeforeUnmount(resetPreview)
</script>

<template>
  <section class="min-w-0 overflow-hidden rounded-lg border bg-card">
    <div class="flex flex-wrap items-center gap-3 border-b p-4">
      <strong>内部预览草稿</strong>
      <select v-model="fileName" class="max-w-[45%] rounded border p-1" aria-label="草稿文件" @change="preview()">
        <option v-for="item in draft.files" :key="item.name" :value="item.name">{{ item.label }}</option>
      </select>
      <button type="button" class="rounded border px-3 py-1 aria-pressed:bg-muted" :aria-pressed="!notice"
        :disabled="!notice && !error" @click="preview()">{{ notice || error ? '重试 PDF 预览' : 'PDF 预览' }}</button>
      <button type="button" class="rounded border px-3 py-1 aria-pressed:bg-muted" :aria-pressed="!!notice"
        :disabled="!!notice && !error" @click="preview(true)">快速预览</button>
      <button type="button" class="ml-auto rounded border px-3 py-1" @click="download">下载当前草稿</button>
    </div>
    <p class="bg-amber-50 px-4 py-2 text-xs text-amber-900">仅供内部核对，禁止投标或提交审批。生成时有 {{ draft.unresolved }} 项待处理，缺项保留空白，技术建议稿未经确认。</p>
    <p v-if="notice" role="status" class="px-4 pt-2 text-xs text-muted-foreground">{{ notice }}</p>
    <p v-if="error" role="alert" class="p-3 text-red-700">{{ error }}</p>
    <p v-if="loading" role="status" class="p-3">{{ notice ? '正在读取草稿…' : '正在生成 PDF 预览，首次排版可能需要一些时间…' }}</p>
    <FusionPdfViewer v-if="viewer" :key="sequence" :doc="viewer" :editable="editable"
      @locate="emit('locate', $event)" @unavailable="preview(false, true)" />
    <div v-show="notice && !loading" ref="host" class="h-[62vh] overflow-auto bg-muted [&_.fusion-copy-wrapper]:items-start [&_.fusion-copy-wrapper]:p-2" />
  </section>
</template>
