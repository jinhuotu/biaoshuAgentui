<script setup lang="ts">
import { ref, watch } from 'vue'
import { renderAsync } from 'docx-preview'
import { downloadBidFile, fetchBidFileBlob, type InternalDraft } from '@/lib/bid-gen-api'

const props = defineProps<{ taskId: string; draft: InternalDraft }>()
const host = ref<HTMLDivElement>()
const fileName = ref('')
const loading = ref(false)
const error = ref('')
let sequence = 0

async function preview() {
  if (!fileName.value) return
  const request = ++sequence
  error.value = ''
  loading.value = true
  host.value?.replaceChildren()
  try {
    const blob = await fetchBidFileBlob(props.taskId, fileName.value, undefined, props.draft.version)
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
  try {
    await downloadBidFile(props.taskId, fileName.value, undefined, props.draft.version)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '下载失败'
  }
}
watch(() => props.draft.version, () => {
  fileName.value = props.draft.files[0]?.name || ''
  void preview()
}, { immediate: true })
</script>

<template>
  <section class="min-w-0 overflow-hidden rounded-lg border bg-card">
    <div class="flex flex-wrap items-center gap-3 border-b p-4">
      <strong>内部预览草稿</strong>
      <select v-model="fileName" class="max-w-[45%] rounded border p-1" aria-label="草稿文件" @change="preview">
        <option v-for="item in draft.files" :key="item.name" :value="item.name">{{ item.label }}</option>
      </select>
      <button type="button" class="ml-auto rounded border px-3 py-1" @click="download">下载当前草稿</button>
    </div>
    <p class="bg-amber-50 px-4 py-2 text-xs text-amber-900">仅供内部核对，禁止投标或提交审批。生成时有 {{ draft.unresolved }} 项待处理，缺项保留空白，技术建议稿未经确认。</p>
    <p v-if="error" role="alert" class="p-3 text-red-700">{{ error }}</p>
    <p v-if="loading" class="p-3">正在读取草稿…</p>
    <div ref="host" class="h-[62vh] overflow-auto bg-muted [&_.fusion-copy-wrapper]:items-start [&_.fusion-copy-wrapper]:p-2" />
  </section>
</template>
