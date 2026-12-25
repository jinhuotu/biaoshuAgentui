<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, FileText, ListTree, ListChecks, Maximize, Minimize, PanelsTopLeft } from 'lucide-vue-next'
import { fetchFusionPage, type FusionPdfDocument } from '@/lib/bid-gen-api'

const props = defineProps<{ doc: FusionPdfDocument; editable?: boolean }>()
const emit = defineEmits<{ unavailable: []; locate: [target: string] }>()
const { index, source } = props.doc
const page = ref(1)
const full = ref(false)
const reader = ref<HTMLElement>()
const fullscreen = ref(false)
const fullscreenError = ref('')
const zoom = ref(0)
const tab = ref<'' | 'thumb' | 'outline' | 'issues'>('')
const url = ref('')
const error = ref('')
const retry = ref(0)
const frame = computed(() => full.value
  ? url.value + '#page=' + page.value
  : url.value + '#toolbar=0&navpanes=0&' + (zoom.value ? 'zoom=' + zoom.value : 'view=FitH'))

const groupSize = 4
const first = ref(1)
const thumbnails = ref<Record<number, string>>({})
const numbers = computed(() => Array.from({ length: Math.min(groupSize, index.pageCount - first.value + 1) }, (_, i) => first.value + i))

function go(n: number | null) {
  if (!n || !Number.isInteger(n) || n < 1 || n > index.pageCount) return
  full.value = false
  page.value = n
  first.value = n - (n - 1) % groupSize
}

function jump(event: Event) {
  const input = event.target as HTMLInputElement
  go(input.valueAsNumber)
  input.value = String(page.value)
}

function syncFullscreen() {
  fullscreen.value = document.fullscreenElement === reader.value
  fullscreenError.value = ''
}

async function toggleFullscreen() {
  const el = reader.value
  if (!el) return
  const exiting = document.fullscreenElement === el
  if (!exiting && (!el.requestFullscreen || document.fullscreenEnabled === false)) {
    fullscreenError.value = '当前浏览器或页面不支持全屏，请继续使用窗口预览。'
    return
  }
  try {
    if (exiting) await document.exitFullscreen()
    else await el.requestFullscreen()
  } catch {
    fullscreenError.value = exiting ? '请按 Esc 退出全屏。' : '无法进入全屏，请检查浏览器权限后重试。'
  }
}

watch([page, full, retry], async (_, __, cleanup) => {
  const request = new AbortController()
  cleanup(() => {
    request.abort()
    if (url.value) URL.revokeObjectURL(url.value)
    url.value = ''
  })
  error.value = ''
  try {
    const blob = await fetchFusionPage(source, page.value, full.value ? 'full' : 'page', request.signal)
    if (request.signal.aborted) return
    if (!blob) return emit('unavailable')
    url.value = URL.createObjectURL(blob)
  } catch (e) {
    if (!request.signal.aborted) error.value = e instanceof Error ? e.message : '无法加载 PDF'
  }
}, { immediate: true })

watch(() => tab.value === 'thumb' && !full.value ? numbers.value : null, (pages, _, cleanup) => {
  if (!pages) return
  const request = new AbortController()
  cleanup(() => {
    request.abort()
    for (const thumb of Object.values(thumbnails.value)) if (thumb) URL.revokeObjectURL(thumb)
    thumbnails.value = {}
  })
  for (const n of pages) {
    fetchFusionPage(source, n, 'thumb', request.signal).then(blob => {
      if (!request.signal.aborted) thumbnails.value[n] = blob ? URL.createObjectURL(blob) : ''
    }).catch(() => {
      if (!request.signal.aborted) thumbnails.value[n] = ''
    })
  }
})
</script>

<template>
  <section ref="reader" class="overflow-hidden bg-background text-xs" aria-label="PDF 阅读器"
    :class="fullscreen ? 'flex flex-col' : 'rounded-md border'" @fullscreenchange="syncFullscreen">
    <div class="flex flex-wrap items-center gap-1 border-b bg-muted/40 p-2">
      <template v-if="!full">
        <button type="button" :aria-pressed="tab === 'thumb'" @click="tab = tab === 'thumb' ? '' : 'thumb'">
          <PanelsTopLeft />缩略图
        </button>
        <button type="button" :aria-pressed="tab === 'outline'" @click="tab = tab === 'outline' ? '' : 'outline'">
          <ListTree />目录
        </button>
        <button type="button" :aria-pressed="tab === 'issues'" @click="tab = tab === 'issues' ? '' : 'issues'">
          <ListChecks />问题<span v-if="index.issuesAvailable" class="tabular-nums">{{ index.issues.length }}</span>
        </button>
        <div class="mx-auto flex items-center gap-1 tabular-nums">
          <button type="button" aria-label="上一页" :disabled="page <= 1" @click="go(page - 1)"><ChevronLeft /></button>
          <input type="number" min="1" :max="index.pageCount" :value="page" aria-label="跳转页码"
            class="h-7 w-14 rounded border bg-background text-center" @change="jump" @keydown.enter="jump">
          <span class="text-muted-foreground">/ {{ index.pageCount }}</span>
          <button type="button" aria-label="下一页" :disabled="page >= index.pageCount" @click="go(page + 1)"><ChevronRight /></button>
        </div>
        <select v-model="zoom" class="h-7 rounded border bg-background px-1" aria-label="PDF 缩放">
          <option :value="0">适应宽度</option>
          <option v-for="value in [50, 75, 100, 125, 150, 200]" :key="value" :value="value">{{ value }}%</option>
        </select>
      </template>
      <span v-else class="mr-auto px-2 text-muted-foreground">完整 PDF · 共 {{ index.pageCount }} 页</span>
      <button type="button" :aria-pressed="full" @click="full = !full">
        <FileText />{{ full ? '返回分页' : '完整 PDF' }}
      </button>
      <button type="button" :aria-pressed="fullscreen" :title="fullscreen ? '退出全屏 (Esc)' : '全屏阅读'"
        @click="toggleFullscreen">
        <Minimize v-if="fullscreen" /><Maximize v-else />{{ fullscreen ? '退出全屏' : '全屏' }}
      </button>
    </div>
    <p v-if="fullscreenError" role="status" class="px-3 py-2 text-amber-700">{{ fullscreenError }}</p>
    <div class="flex" :class="fullscreen ? 'min-h-0 flex-1' : 'h-[68vh] min-h-80'">
      <aside v-if="tab && !full" class="w-[35%] min-w-28 max-w-64 shrink-0 overflow-y-auto border-r p-2">
        <template v-if="tab === 'thumb'">
          <div class="mb-2 flex items-center justify-between text-muted-foreground">
            <button type="button" aria-label="上一组缩略图" :disabled="first === 1" @click="first -= groupSize"><ChevronLeft /></button>
            {{ first }}–{{ numbers.at(-1) }}
            <button type="button" aria-label="下一组缩略图" :disabled="first + groupSize > index.pageCount" @click="first += groupSize"><ChevronRight /></button>
          </div>
          <button v-for="n in numbers" :key="n" type="button" class="mb-2 w-full flex-col border"
            :aria-pressed="n === page" @click="go(n)">
            <img v-if="thumbnails[n]" :src="thumbnails[n]" alt="" class="max-h-36 max-w-full border bg-white">
            <span v-else class="grid h-20 place-items-center text-muted-foreground">{{ n in thumbnails ? '暂无缩略图' : '正在加载…' }}</span>
            第 {{ n }} 页
          </button>
        </template>
        <template v-else-if="tab === 'outline'">
          <p v-if="!index.outline.length" class="p-2 text-muted-foreground">未识别到目录，请按页浏览。</p>
          <button v-for="(item, i) in index.outline" :key="i" type="button" class="w-full text-left"
            :style="{ paddingLeft: Math.min(4, item.level) * 8 + 'px' }" :aria-pressed="item.page === page" @click="go(item.page)">
            <span class="min-w-0 flex-1 break-all">{{ item.title }}</span><span class="tabular-nums">{{ item.page }}</span>
          </button>
        </template>
        <template v-else>
          <p v-if="!index.issuesAvailable" class="p-2 text-muted-foreground">此版本没有保存问题明细，请重新生成后查看。</p>
          <p v-else-if="!index.issues.length" class="p-2 text-muted-foreground">当前文件没有关联问题。</p>
          <div v-for="(issue, i) in index.issues" :key="i" class="border-b py-2 last:border-0">
            <p class="break-all px-1 leading-relaxed">{{ issue.message }}</p>
            <div class="mt-1 flex flex-wrap items-center text-primary">
              <button v-if="issue.page" type="button" :aria-pressed="issue.page === page" @click="go(issue.page)">第 {{ issue.page }} 页</button>
              <span v-else class="p-1 text-muted-foreground">未能唯一定位</span>
              <button v-if="editable && issue.target" type="button" @click="emit('locate', issue.target)">去填报</button>
            </div>
          </div>
        </template>
      </aside>
      <div class="min-w-0 flex-1 bg-muted">
        <iframe v-if="url" :key="frame" :src="frame" :title="full ? '完整 PDF' : 'PDF 第 ' + page + ' 页'" class="size-full border-0" />
        <div v-else-if="error" role="alert" class="p-4 text-red-700">
          {{ error }}<button type="button" class="ml-2 border bg-background" @click="retry++">重试</button>
        </div>
        <p v-else role="status" class="p-4 text-muted-foreground">{{ full ? '正在读取完整 PDF…' : '正在读取第 ' + page + ' 页…' }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
button {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  min-height: 1.75rem;
  padding: 0.25rem 0.375rem;
  border-radius: 0.375rem;
}
button:hover:not(:disabled), button[aria-pressed="true"] {
  background: var(--muted);
  color: var(--primary);
}
button[aria-pressed="true"] {
  box-shadow: inset 0 0 0 1px currentColor;
}
button:disabled { opacity: 0.4; }
button :deep(svg) { width: 0.875rem; height: 0.875rem; }
</style>
