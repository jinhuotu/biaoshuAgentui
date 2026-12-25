const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vue = require('vue')
const sfc = require('@vue/compiler-sfc')
const src = path.resolve(__dirname, '../../src')
const tick = () => new Promise(resolve => setImmediate(resolve))

function load(source, mocks, globals = {}) {
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('exports', 'require', ...Object.keys(globals), js)(exports, name => mocks[name], ...Object.values(globals))
  return exports
}

test('draft PDF uses authenticated encoded draft path and rejects errors and non-PDF responses', async () => {
  let response = new Response('%PDF-1.4', { headers: { 'Content-Type': 'application/pdf' } })
  const api = load(fs.readFileSync(src + '/lib/bid-gen-api.ts', 'utf8'), {
    './auth': { getAccessToken: () => 'abc' }, './api': { getApiBaseUrl: () => '/base' },
  }, {
    fetch: async (url, options) => {
      assert.equal(url, '/base/api/v1/bid-gen/tasks/t1/fusion/drafts/v2/files/' + encodeURIComponent('草稿 #1.docx') + '/preview.pdf')
      assert.equal(options.headers.Authorization, 'Bearer abc')
      assert.equal(options.headers['X-Access-Token'], 'abc')
      return response
    },
  })
  const read = () => api.fetchFusionDraftPdf('t1', '草稿 #1.docx', 'v2')
  assert.equal(await (await read()).text(), '%PDF-1.4')
  response = new Response('error', { status: 503 })
  await assert.rejects(read)
  response = new Response('<html>login</html>')
  await assert.rejects(read)
})

function setup(pdf) {
  const filename = src + '/components/bid-gen/FusionDraftPreview.vue'
  const descriptor = sfc.parse(fs.readFileSync(filename, 'utf8')).descriptor
  const props = vue.reactive({ taskId: 't1', draft: { version: 'v1', files: [{ name: 'one.docx' }] } })
  const calls = [], signals = [], rendered = []
  let unmount
  const component = load(sfc.compileScript(descriptor, { id: 'preview' }).content, {
    vue: { ...vue, onBeforeUnmount: fn => { unmount = fn } },
    '@/lib/bid-gen-api': {
      openFusionPdf: (source, signal) => {
        signals.push(signal)
        return pdf(source.taskId, source.file, source.draft)
      },
      fetchBidFileBlob: async (...args) => { calls.push(args); return 'word' },
    },
    './FusionPdfViewer.vue': {}, 'docx-preview': { renderAsync: async blob => rendered.push(blob) },
  }, {
    document: { createElement: () => ({}) },
  }).default
  const panel = component.setup(props, { expose() {} })
  return { panel, props, calls, signals, rendered, unmount }
}

test('PDF is default; version switches invalidate late responses and cancel pending reads on switch and unmount', async () => {
  let finish
  const { panel, props, calls, signals, unmount } = setup(async (task, name, version) =>
    version === 'v2' ? new Promise(resolve => { finish = resolve }) : [task, name, version].join('/'))
  await tick()
  assert.equal(panel.viewer.value, 't1/one.docx/v1')
  props.draft.version = 'v2'
  await tick()
  assert.equal(signals[0].aborted, true)
  props.draft = { version: 'v3', files: [{ name: 'three.docx' }] }
  await tick()
  finish('stale')
  await tick()
  assert.equal(panel.viewer.value, 't1/three.docx/v3')
  assert.deepEqual(calls, [])
  unmount()
  assert.ok(signals.every(signal => signal.aborted))
})

test('PDF failure falls back to same DOCX, allows PDF retry and manual quick preview', async () => {
  let available = false
  const { panel, calls, rendered, signals } = setup(async () => {
    if (!available) return null
    return 'ok'
  })
  await tick()
  assert.deepEqual(calls, [['t1', 'one.docx', undefined, 'v1']])
  assert.deepEqual(rendered, ['word'])
  assert.match(panel.notice.value, /排版/)
  available = true
  await panel.preview()
  assert.equal(panel.viewer.value, 'ok')
  assert.equal(panel.notice.value, '')
  await panel.preview(true)
  assert.equal(signals.at(-1).aborted, true)
  assert.equal(calls.length, 2)
  assert.match(panel.notice.value, /排版/)
})

test('draft permission and integrity errors do not trigger Word fallback', async () => {
  const { panel, calls, unmount } = setup(async () => { throw new Error('文件校验失败') })
  await tick()
  assert.match(panel.error.value, /文件校验失败/)
  assert.deepEqual(calls, [])
  unmount()
})
