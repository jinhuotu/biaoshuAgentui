const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vue = require('vue')
const sfc = require('@vue/compiler-sfc')
const src = path.resolve(__dirname, '../../src')
const tick = () => new Promise(resolve => setImmediate(resolve))

function load(source, mocks, globals) {
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('exports', 'require', ...Object.keys(globals), js)(exports, name => mocks[name], ...Object.values(globals))
  return exports
}

const record = { recordId: 'r1', file: '原表 #1.docx', version: { generatedAt: '10:00+08:00', contentDigest: 'ABC' } }
const draft = { taskId: 't2', file: '草稿.docx', draft: 'v2' }
const index = {
  pageCount: 300, issuesAvailable: true, outline: [{ title: '报价', page: 19, level: 2 }],
  issues: [{ target: 'price', page: 20, message: '请填写报价', severity: 'required' }, { target: 'profile', page: null, message: '待核对' }],
}

test('index, single page and thumbnails use authenticated version paths; 503 alone triggers fallback', async () => {
  const calls = []
  const signal = new AbortController().signal
  let status = 200
  const api = load(fs.readFileSync(src + '/lib/bid-gen-api.ts', 'utf8'), {
    './auth': { getAccessToken: () => 'abc' }, './api': { getApiBaseUrl: () => '/base' },
  }, { fetch: async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer abc')
    assert.equal(options.headers['X-Access-Token'], 'abc')
    assert.equal(options.signal, signal)
    calls.push(url)
    if (url.includes('/index')) return Response.json({ code: 0, data: index }, { status })
    if (url.includes('size=thumb')) return new Response('png', { status, headers: { 'Content-Type': 'image/png' } })
    return new Response('%PDF-1.4', { status, headers: { 'Content-Type': 'application/pdf' } })
  } })
  const doc = await api.openFusionPdf(record, signal)
  assert.deepEqual(doc, { source: record, index })
  assert.equal((await api.fetchFusionPage(record, 19, 'page', signal)).type, 'application/pdf')
  assert.equal((await api.fetchFusionPage(draft, 20, 'thumb', signal)).type, 'image/png')
  await api.openFusionPdf(draft, signal)
  await api.fetchFusionPage(record, 1, 'full', signal)
  const base = '/base/api/v1/bid-gen/records/r1/files/' + encodeURIComponent(record.file)
  const version = '?generatedAt=10%3A00%2B08%3A00&contentDigest=ABC'
  const internal = '/base/api/v1/bid-gen/tasks/t2/fusion/drafts/v2/files/' + encodeURIComponent(draft.file)
  assert.deepEqual(calls, [base + '/preview/index' + version, base + '/preview/pages/19' + version + '&size=page',
    internal + '/preview/pages/20?size=thumb', internal + '/preview/index', base + '/preview.pdf' + version])
  for (status of [401, 403, 404, 409, 422, 500]) {
    await assert.rejects(api.openFusionPdf(record, signal))
    await assert.rejects(api.fetchFusionPage(draft, 1, 'page', signal))
  }
  status = 503
  assert.equal(await api.openFusionPdf(draft, signal), null)
  assert.equal(await api.fetchFusionPage(record, 1, 'page', signal), null)
})

function setup(fetchPage, document = {}) {
  const filename = src + '/components/bid-gen/FusionPdfViewer.vue'
  const descriptor = sfc.parse(fs.readFileSync(filename, 'utf8')).descriptor
  assert.deepEqual(sfc.compileTemplate({ source: descriptor.template.content, id: 'pdf', filename }).errors, [])
  const calls = [], revoked = [], events = []
  const scope = vue.effectScope()
  const component = load(sfc.compileScript(descriptor, { id: 'pdf' }).content, {
    vue, 'lucide-vue-next': {},
    '@/lib/bid-gen-api': { fetchFusionPage: async (source, page, size, signal) => {
      assert.deepEqual(source, draft)
      calls.push([page, size, signal])
      return fetchPage(page, size)
    } },
  }, { document, URL: { createObjectURL: blob => 'blob:' + blob, revokeObjectURL: url => revoked.push(url) } }).default
  const props = { doc: { source: draft, index }, editable: true }
  const panel = scope.run(() => component.setup(props, { expose() {}, emit: (...args) => events.push(args) }))
  return { panel, calls, revoked, events, stop() { scope.stop() } }
}

test('large PDF requests one page by default, localized issues and outline navigate, thumbnail window is bounded', async () => {
  const { panel, calls, revoked, stop } = setup(async (page, size) => size + page)
  await tick()
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [[1, 'page']])
  panel.go(index.outline[0].page)
  await tick()
  assert.equal(panel.page.value, 19)
  panel.go(index.issues[0].page)
  await tick()
  panel.go(index.issues[1].page)
  panel.go(301)
  assert.equal(panel.page.value, 20)
  panel.tab.value = 'thumb'
  await tick()
  const thumbs = calls.filter(c => c[1] === 'thumb')
  assert.ok(thumbs.length > 0 && thumbs.length <= 6)
  assert.ok(thumbs.some(c => c[0] === 20))
  panel.tab.value = ''
  await tick()
  assert.ok(revoked.includes('blob:thumb20'))
  panel.full.value = true
  await tick()
  assert.equal(calls.at(-1)[1], 'full')
  stop()
  assert.ok(revoked.includes('blob:full20'))
})

test('late page requests are cancelled, denied pages never trigger fallback, 503 does', async () => {
  let resolve
  const { panel, calls, revoked, events, stop } = setup(async page => {
    if (page === 1) return new Promise(done => { resolve = done })
    if (page === 3) throw new Error('版本过期')
    return page === 4 ? null : 'page' + page
  })
  panel.go(2)
  await tick()
  assert.equal(calls[0][2].aborted, true)
  resolve('late')
  await tick()
  assert.equal(panel.url.value, 'blob:page2')
  panel.go(3)
  await tick()
  assert.equal(panel.url.value, '')
  assert.match(panel.error.value, /版本过期/)
  assert.deepEqual(events, [])
  assert.deepEqual(revoked, ['blob:page2'])
  panel.go(4)
  await tick()
  assert.deepEqual(events, [['unavailable']])
  stop()
})

test('fullscreen keeps the current PDF view, including on browser exit and in full-document mode', async () => {
  const doc = { fullscreenElement: null, async exitFullscreen() { this.fullscreenElement = null } }
  const { panel, calls, stop } = setup(async (page, size) => size + page, doc)
  const reader = vue.markRaw({ async requestFullscreen() { doc.fullscreenElement = this } })
  panel.reader.value = reader
  panel.go(19)
  panel.zoom.value = 125
  panel.tab.value = 'outline'
  await tick()
  const frame = panel.frame.value
  const requests = calls.length
  await panel.toggleFullscreen()
  assert.equal(doc.fullscreenElement, reader)
  panel.syncFullscreen()
  assert.equal(panel.fullscreen.value, true)
  assert.equal(panel.full.value, false)
  doc.fullscreenElement = null // Esc
  panel.syncFullscreen()
  await tick()
  assert.equal(panel.fullscreen.value, false)
  assert.equal(panel.frame.value, frame)
  assert.equal(panel.tab.value, 'outline')
  assert.equal(panel.page.value, 19)
  assert.equal(panel.zoom.value, 125)
  assert.equal(calls.length, requests)

  panel.full.value = true
  await tick()
  await panel.toggleFullscreen()
  panel.syncFullscreen()
  assert.equal(panel.fullscreen.value, true)
  await panel.toggleFullscreen()
  assert.equal(doc.fullscreenElement, null)
  panel.syncFullscreen()
  assert.equal(panel.fullscreen.value, false)
  assert.equal(panel.full.value, true)
  assert.equal(panel.frame.value, 'blob:full19#page=19')
  stop()
})

test('unsupported or rejected fullscreen requests leave the PDF readable', async () => {
  const { panel, events, stop } = setup(async () => 'pdf', { fullscreenElement: null })
  await tick()
  panel.reader.value = {}
  await panel.toggleFullscreen()
  assert.match(panel.fullscreenError.value, /不支持/)
  panel.reader.value = { async requestFullscreen() { throw new Error('denied') } }
  await panel.toggleFullscreen()
  assert.match(panel.fullscreenError.value, /无法进入全屏/)
  assert.equal(panel.fullscreen.value, false)
  assert.equal(panel.url.value, 'blob:pdf')
  assert.deepEqual(events, [])
  stop()
})
