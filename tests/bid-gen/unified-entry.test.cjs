const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const vue = require('vue')
const sfc = require('@vue/compiler-sfc')
const routing = require('vue-router')
const src = path.resolve(__dirname, '../../src')

function load(file, mocks) {
  let code = fs.readFileSync(path.join(src, file), 'utf8')
  if (file.endsWith('.vue')) {
    const { descriptor } = sfc.parse(code)
    code = sfc.compileScript(descriptor, { id: 'unified-entry' }).content
  }
  const js = ts.transpileModule(code.replace('import.meta.env.BASE_URL', "'/'"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  new Function('exports', 'require', 'document', 'sessionStorage', js)(
    exports, name => mocks[name] ?? {}, {}, { removeItem() {} },
  )
  return exports
}

test('one generation menu retains /tenders permission and previous deep links', async () => {
  const nav = load('config/nav.ts', {})
  const menus = ['/tenders']
  const items = nav.flattenNavItems().filter(x => ['/tenders', '/tenders-fusion'].includes(x.href))
  assert.deepEqual(items.map(x => [x.href, x.label]), [['/tenders', 'AI标书生成']])
  const bidPage = { name: 'BidGenView' }
  const { default: router } = load('router/index.ts', {
    '@/views/BidGenView.vue': bidPage,
    'vue-router': { ...routing, createWebHistory: routing.createMemoryHistory,
      createRouter(options) {
        for (const item of options.routes) {
          item.component = {}
          for (const child of item.children || []) if (!child.redirect && child.path !== 'tenders') child.component = {}
        }
        return routing.createRouter(options)
      } },
    '@/config/nav': nav,
    '@/stores/auth': { useAuthStore: () => ({ user: {}, menus, isAdmin: false }) },
    '@/stores/tabs': { useTabsStore: () => ({ ensureTab() {} }) },
    '@/stores/mobile-menu': { useMobileMenuStore: () => ({ close() {} }) },
  })
  for (const [from, to] of [
    ['/tenders', '/tenders'],
    ['/tenders-fusion?id=f#page', '/tenders?id=f#page'],
    ['/tenders?record=r', '/tenders-classic?record=r'],
    ['/tenders-classic', '/tenders'],
    ['/tenders?id=old', '/tenders?id=old'],
  ]) {
    await router.push(from)
    assert.equal(router.currentRoute.value.fullPath, to)
    if (router.currentRoute.value.path === '/tenders') {
      assert.equal(router.currentRoute.value.matched.at(-1).components.default, bidPage)
    }
  }
  menus.length = 0
  for (const path of ['/tenders-fusion', '/tenders', '/tenders-classic?record=r']) {
    await router.push(path)
    assert.equal(router.currentRoute.value.path, '/')
  }
})

test('new uploads use fusion, older tasks retain their original workflow', async () => {
  const calls = []
  const route = vue.reactive({ path: '/tenders', query: {} })
  const task = { selection: { lotCodes: [], packageNo: '', signDate: '' }, tender: { lots: [] } }
  const { default: view } = load('views/BidGenView.vue', {
    vue: { ...vue, onMounted() {} },
    'vue-router': { useRoute: () => route, useRouter: () => ({ replace: loc => { route.query = loc.query || {} } }) },
    '@/lib/tenders-api': { fetchTenderRecords: async () => ({ total: 0, items: [] }) },
    '@/lib/bid-gen-api': {
      listBidTasks: async fusion => [{ id: fusion ? 'new' : 'old', updatedAt: fusion ? '2026-01-02' : '2026-01-01' }],
      fetchBidTask: async id => id === 'new' ? { ...task, id, mode: 'fusion' } : { ...task, id, result: {} },
      uploadTenderArchive: async file => {
        calls.push(file.name)
        return { ...task, id: 'uploaded', mode: 'fusion' }
      },
    },
  })
  const scope = vue.effectScope()
  const page = scope.run(() => view.setup({}, { expose() {} }))
  assert.equal(page.fusion.value, true)
  await page.refreshTasks()
  assert.deepEqual(page.tasks.value.map(item => item.id), ['new', 'old'])
  await page.openTask('old')
  assert.equal(page.fusion.value, false)
  assert.equal(page.stepIndex.value, 3)
  assert.equal(route.query.id, 'old')
  page.startOver()
  assert.equal(page.fusion.value, true)
  await page.upload(async () => new File([], 'sample.docx'))
  assert.deepEqual(calls, ['sample.docx'])
  assert.equal(route.query.id, 'uploaded')
  route.query = {}
  await vue.nextTick()
  assert.equal(page.task.value, null)
  assert.equal(page.stepIndex.value, 0)
  scope.stop()
})

test('new uploads require fusion and the classic API only regenerates existing records', async () => {
  const calls = []
  const mocks = {
    './api': { apiRequest: async (url, params) => calls.push([url, params.method]) },
    './auth': { getAccessToken: () => 'test' },
  }
  const bids = load('lib/bid-gen-api.ts', mocks)
  const records = load('lib/tenders-api.ts', mocks)
  await bids.uploadTenderArchive(new File([], 'example.zip'))
  assert.equal('generateTender' in records, false)
  await records.regenerateTenderRecord('a1')
  assert.deepEqual(calls, [
    ['/api/v1/bid-gen/tasks?fusion=true', 'POST'],
    ['/api/v1/tenders/records/a1/regenerate', 'POST'],
  ])
})

test('history merges pages without mixing record IDs, survives list failure, and respects workflow locks', async () => {
  const calls = []
  const task = { id: 'old', selection: { lotCodes: [], packageNo: '1', signDate: '' }, tender: { lots: [] }, result: {} }
  let offline = false
  const { default: view } = load('views/BidGenView.vue', {
    vue: { ...vue, onMounted() {} },
    'vue-router': { useRoute: () => ({ path: '/tenders', query: {} }), useRouter: () => ({
      replace() {}, push: loc => calls.push(loc),
    }) },
    '@/lib/tender-tasks': load('lib/tender-tasks.ts', { vue }),
    '@/lib/tenders-api': {
      fetchTenderRecords: async ({ scope, limit, offset }) => {
        assert.equal(scope, 'mine')
        assert.equal(limit, 200)
        if (offset === 0) return { total: 2, items: [{ id: 'shadow', source: 'bidgen', sourceTaskId: 'old' }] }
        assert.equal(offset, 1)
        return { total: 2, items: [{ id: 'old', projectName: '历史项目', createdAt: Date.UTC(2026, 0, 2) }] }
      },
    },
    '@/lib/bid-gen-api': {
      listBidTasks: async fusion => {
        if (fusion && offline) throw new Error('网络中断')
        return fusion ? [{ id: 'new', updatedAt: '2026-01-03T00:00:00Z' }] : [
          { id: 'old', updatedAt: '2026-01-01T00:00:00Z', workflowLocked: true },
          { id: 'new', updatedAt: '2025-01-01T00:00:00Z' },
        ]
      },
      fetchBidTask: async () => ({ ...task, workflowLocked: true, workflowStatus: 'pending' }),
      generateBid: async id => { calls.push(id); return task },
    },
  })
  const scope = vue.effectScope()
  const page = scope.run(() => view.setup({}, { expose() {} }))
  await page.refreshTasks()
  assert.deepEqual(page.tasks.value.map(item => [item.id, item.kind]), [
    ['new', 'fusion'], ['old', 'classic'], ['old', 'legacy'],
  ])
  const [, classic, legacy] = page.tasks.value
  await page.openHistory(classic)
  await page.removeTask(classic)
  await page.removeTask(legacy)
  await page.openHistory(legacy)
  await page.generate()
  assert.deepEqual(calls, [{ path: '/tenders-classic', query: { record: 'old' } }])
  page.task.value = { ...task, workflowLocked: false, workflowStatus: 'processing' }
  await page.generate()
  assert.equal(calls[1], 'old')
  offline = true
  await page.refreshTasks()
  assert.match(page.listError.value, /网络中断/)
  assert.ok(page.tasks.value.some(item => item.kind === 'classic'))
  scope.stop()
})

test('history suggestions require conscious adoption, clear confirmation and never overwrite or cross scopes', async () => {
  const suggestion = { text: '施工前核对方案。', source: '样例.docx', section: '质量' }
  const props = vue.reactive({
    task: { id: 'a1', tender: { projectName: '甲', bidDeadline: '', formatItems: [{ details: {
      targets: [{ id: 'one', anchor: '1' }, { id: 'two', anchor: '2' }, { id: 'missing', anchor: '' }],
    } }] } },
    packageNo: '1', signDate: '', lotCodes: [],
  })
  let blind = false
  const { default: component } = load('components/bid-gen/FusionFormPanel.vue', {
    vue,
    '@/lib/bid-gen-api': { preflightFusion: async () => ({
      status: 'ready', token: 'verified', canDraft: true, blind,
      corpusSuggestions: { one: suggestion, two: suggestion, missing: suggestion },
    }) },
  })
  const scope = vue.effectScope()
  const form = scope.run(() => component.setup(props, { expose() {} }))
  await form.check()
  assert.deepEqual(form.input.value.responses, {})
  form.adoptCorpus('missing')
  assert.equal(form.verified.value, 'verified')
  form.adoptCorpus('one')
  assert.deepEqual(form.input.value.responses, { one: suggestion.text })
  assert.equal(form.verified.value, '')
  form.responses.value.one = '人工填报'
  form.adoptCorpus('one')
  props.packageNo = '2'
  form.adoptCorpus('two')
  assert.deepEqual(form.input.value.responses, { one: '人工填报' })
  blind = true
  await form.check()
  form.adoptCorpus('two')
  assert.deepEqual(form.input.value.responses, { one: '人工填报' })
  scope.stop()
})
