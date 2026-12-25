const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const root = path.resolve(__dirname, '../..')
const ts = require(root + '/node_modules/typescript')
const vue = require(root + '/node_modules/vue')
const sfc = require(root + '/node_modules/@vue/compiler-sfc')

function loadModule(source, filename, mocks = {}) {
  const loaded = new Module(filename)
  loaded.filename = filename
  loaded.paths = Module._nodeModulePaths(root + '/src')
  const original = loaded.require.bind(loaded)
  loaded.require = name => name in mocks ? mocks[name] : original(name)
  loaded._compile(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, filename)
  return loaded.exports
}

function setupView(name, mocks, props = {}) {
  const filename = root + '/src/' + name
  const parsed = sfc.parse(fs.readFileSync(filename, 'utf8')).descriptor
  const compiled = sfc.compileScript(parsed, { id: 'workflow-test' })
  assert.deepEqual(sfc.compileTemplate({ source: parsed.template.content, filename, id: 'workflow-test' }).errors, [])
  const component = loadModule(compiled.content, filename, {
    vue: { ...vue, onMounted() {} },
    'vue-router': { useRoute: () => ({ path: '/tenders', query: {} }), useRouter: () => ({ replace: async () => {} }) },
    '@/components/ui-kit': {},
    '@/components/bid-gen/BidGenCorpusPanel.vue': {},
    '@/components/bid-gen/BidGenProfilePanel.vue': {},
    '@/components/bid-gen/BidGenResultPanel.vue': {},
    '@/components/bid-gen/BidGenTenderPanel.vue': {},
    '@/components/bid-gen/FusionFormPanel.vue': {},
    '@/components/bid-gen/FusionDraftPreview.vue': {},
    '@/components/tenders/TenderQaPanel.vue': {},
    '@/components/tenders/TenderStatusTag.vue': {},
    '@/lib/bid-gen-upload': {},
    '@/lib/tender-tasks': {},
    ...mocks,
  }).default
  return component.setup(props, { expose() {} })
}

const task = {
  id: 'new-task', recordId: 'record-one', workflowStatus: 'processing', workflowLocked: false,
  versionConfirmed: false, selection: { lotCodes: [], packageNo: '包1', signDate: '' },
  tender: { lots: [] }, result: { generatedAt: '2026-11-17T10:00:00' },
}

test('new generation requires version confirmation and locks after manual submission', async () => {
  const calls = []
  const api = setupView('views/BidGenView.vue', {
    '@/lib/bid-gen-api': {
      listBidTasks: async () => [], generateBid: async () => structuredClone(task),
      confirmBidVersion: async id => calls.push(['confirm', id]),
    },
    '@/lib/tenders-api': {
      submitTenderRecord: async id => { calls.push(['submit', id]); return { status: 'pending', workflowLocked: true } },
    },
  })
  api.task.value = { ...structuredClone(task), result: null }
  await api.generate()
  assert.equal(api.stepIndex.value, 3)
  assert.equal(api.task.value.recordId, 'record-one')
  assert.deepEqual(calls, [])
  await api.submitApproval()
  assert.deepEqual(calls, [])
  await api.confirmVersion()
  assert.equal(api.task.value.versionConfirmed, true)
  await api.submitApproval()
  assert.deepEqual(calls, [['confirm', 'new-task'], ['submit', 'record-one']])
  assert.equal(api.task.value.workflowLocked, true)
  await api.generate()
  assert.equal(api.task.value.workflowStatus, 'pending')
})

test('fusion uses confirmed inputs and invalidates confirmation after edits', async () => {
  const calls = []
  const props = { task: { ...task, mode: 'fusion', tender: { projectName: '甲项目', bidDeadline: '2026-12-20T10:00' } },
    packageNo: '包1', signDate: '2026-12-11', lotCodes: [] }
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': {
      preflightFusion: async () => ({ status: 'ready', token: 'confirmed-plan' }),
      generateFusion: async (id, input, token) => { calls.push([id, input.price, token]); return task },
    },
  }, props)
  await assert.rejects(panel.generate(), /请先核对/)
  await panel.check()
  panel.price.value = '123.45'
  await assert.rejects(panel.generate(), /请先核对/)
  await panel.check()
  await panel.generate()
  assert.deepEqual(calls, [['new-task', '123.45', 'confirmed-plan']])
  await assert.rejects(panel.generate(), /请先核对/)
})

test('fusion keeps whole-group points and exposes separate scoring volumes', () => {
  const scoreGroups = ['technical', 'business', 'comprehensive'].map((volume, i) => ({
    volume, total: [20, 50, 30][i], sourcePath: '工程.docx',
  }))
  const criteria = scoreGroups.map(({ volume, sourcePath }) => ({ volume, sourcePath, category: '', maxScore: null }))
  const panel = setupView('components/bid-gen/BidGenTenderPanel.vue', {
    vue: { ...vue, useModel: () => vue.ref([]) }, 'lucide-vue-next': {},
  }, { task: { mode: 'fusion', tender: { scoreGroups, criteria, lots: [] } } })
  assert.deepEqual(panel.criteriaGroups.value.map(g => [g.title, g.summary.total, g.items.length]),
    [['技术标', 20, 1], ['商务标', 50, 1], ['综合标', 30, 1]])
  assert.equal(panel.criteriaGroups.value[0].items[0].maxScore, null)
})

test('technical responses are sent for review and edits revoke confirmation', async () => {
  const props = { task: { ...task, mode: 'fusion', tender: { projectName: '施工', bidDeadline: '',
    formatItems: [{ details: { bodyTitle: '施工组织设计', targets: [{ id: 'C-001', factor: '安全' }] } }] } },
    packageNo: '包1', signDate: '2026-12-11', lotCodes: [] }
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': { preflightFusion: async (_, input) => {
      assert.equal(input.responses['C-001'], '检查安全围挡')
      return { status: 'ready', token: 'approved' }
    } },
  }, props)
  assert.equal(panel.sections.value[0].filled, 0)
  panel.responses.value['C-001'] = '检查安全围挡'
  assert.equal(panel.sections.value[0].filled, 1)
  await panel.check()
  assert.equal(panel.verified.value, 'approved')
  panel.responses.value['C-001'] = '复查后记录现场情况'
  await assert.rejects(panel.generate(), /请先核对/)
})

const previewTick = () => new Promise(resolve => setImmediate(resolve))
const version = { generatedAt: '2026-12-10T12:00:00+08:00', contentDigest: 'abc' }

function previewPanel(pdf, mode = 'fusion') {
  const props = vue.reactive({ task: { ...task, mode, result: {
    ...version, files: [
      { key: 'full', name: '原表.docx' }, { key: 'form2', name: '报价.docx' },
    ],
  } }, recordId: 'record-one' })
  const reads = [], downloads = [], rendered = []
  let unmount
  const panel = setupView('components/bid-gen/BidGenResultPanel.vue', {
    vue: { ...vue, onBeforeUnmount: fn => { unmount = fn } },
    './BidGenOutlineTree.vue': {}, './FusionPdfViewer.vue': {}, 'docx-preview': { renderAsync: async blob => rendered.push(blob) },
    '@/lib/bid-gen-api': {
      openFusionPdf: (source, signal) => pdf(source.recordId, source.file, source.version, signal),
      fetchBidFileBlob: async (...args) => { reads.push(args); return 'word' },
      downloadBidFile: async (...args) => { downloads.push(args) },
    },
  }, props)
  panel.previewHost.value = { replaceChildren() {} }
  return { panel, props, reads, downloads, rendered, unmount: () => unmount() }
}

test('fusion previews and downloads the selected immutable record file, including 503 fallback and retry', async () => {
  const calls = []
  const previousDocument = global.document
  global.document = { createElement: () => ({ childNodes: [] }) }
  try {
    let available = true
    const { panel, reads, downloads, rendered, unmount } = previewPanel(async (id, file, version) => {
      calls.push([id, file, version])
      return available ? { index: { pageCount: 2 } } : null
    })
    await previewTick()
    assert.equal(panel.activeTab.value, 'preview')
    assert.equal(panel.viewer.value.index.pageCount, 2)
    assert.deepEqual(reads, [])
    available = false
    panel.previewFile.value = '报价.docx'
    await previewTick()
    assert.deepEqual(calls, [['record-one', '原表.docx', version], ['record-one', '报价.docx', version]])
    assert.match(panel.previewNotice.value, /排版/)
    assert.equal(panel.viewer.value, null)
    assert.deepEqual(rendered, ['word'])
    await panel.download(panel.previewFile.value)
    assert.deepEqual(reads.at(-1), ['new-task', '报价.docx', 'record-one', undefined, version])
    assert.deepEqual(downloads.at(-1), reads.at(-1))
    available = true
    await panel.renderPreview()
    assert.equal(panel.viewer.value.index.pageCount, 2)
    assert.equal(panel.previewNotice.value, '')
    await panel.renderPreview(true)
    assert.deepEqual(rendered, ['word', 'word'])
    assert.equal(calls.length, 3)
    unmount()
  } finally {
    global.document = previousDocument
  }
})

test('record changes cancel pending PDF requests, version errors do not read Word', async () => {
  let finish
  const signals = []
  const { panel, props, reads, unmount } = previewPanel(async (record, file, v, signal) => {
    signals.push(signal)
    if (record === 'record-two') return new Promise(resolve => { finish = resolve })
    if (v.contentDigest === 'expired') throw new Error('版本已更新')
    return { source: { record } }
  })
  await previewTick()
  props.recordId = 'record-two'
  await previewTick()
  assert.equal(signals[0].aborted, true)
  props.recordId = 'record-three'
  await previewTick()
  assert.equal(signals[1].aborted, true)
  finish(null)
  await previewTick()
  assert.equal(panel.viewer.value.source.record, 'record-three')
  props.task.result.contentDigest = 'expired'
  await previewTick()
  assert.match(panel.previewError.value, /版本已更新/)
  assert.equal(panel.viewer.value, null)
  assert.deepEqual(reads, [])
  props.task.result.contentDigest = 'new'
  await previewTick()
  unmount()
  assert.ok(signals.every(signal => signal.aborted))
})

test('ordinary results keep Word preview without native PDF', async () => {
  const previousDocument = global.document
  global.document = { createElement: () => ({ childNodes: [] }) }
  try {
    const { panel, reads, rendered } = previewPanel(() => assert.fail('普通版不发 PDF 请求'), 'normal')
    assert.equal(panel.activeTab.value, 'risk')
    panel.activeTab.value = 'preview'
    await previewTick()
    assert.equal(reads.length, 1)
    assert.deepEqual(rendered, ['word'])
  } finally {
    global.document = previousDocument
  }
})

test('record PDF, Word and download share encoded version and auth, only 503 permits automatic fallback', async () => {
  const filename = root + '/src/lib/bid-gen-api.ts'
  const calls = []
  const api = loadModule(fs.readFileSync(filename, 'utf8'), filename, {
    './auth': { getAccessToken: () => 'abc' },
    './api': { getApiBaseUrl: () => '', apiDownload: (path, options) => { calls.push(path); assert.equal(options.token, 'abc') } },
  })
  const original = global.fetch
  let status = 200
  try {
    global.fetch = async (path, options) => {
      calls.push(path)
      assert.equal(options.headers.Authorization, 'Bearer abc')
      assert.equal(options.headers['X-Access-Token'], 'abc')
      return new Response('%PDF-1.4', { status, headers: { 'Content-Type': 'application/pdf' } })
    }
    const name = '报价 #1.docx'
    const base = '/api/v1/bid-gen/records/r1/files/' + encodeURIComponent(name)
    const query = '?generatedAt=2026-12-10T12%3A00%3A00%2B08%3A00&contentDigest=abc'
    const read = () => api.fetchFusionRecordPdf('r1', name, version)
    assert.equal(await (await read()).text(), '%PDF-1.4')
    await api.fetchBidFileBlob('t1', name, 'r1', undefined, version)
    await api.downloadBidFile('t1', name, 'r1', undefined, version)
    assert.deepEqual(calls, [base + '/preview.pdf' + query, base + query, base + query])
    await api.fetchFusionRecordPdf('r1', name, { generatedAt: 'old' })
    assert.equal(calls.at(-1), base + '/preview.pdf?generatedAt=old&contentDigest=')
    for (status of [401, 403, 404, 409, 422, 500]) await assert.rejects(read)
    status = 503
    assert.equal(await read(), null)
  } finally {
    global.fetch = original
  }
})

test('editing routes preserve old records and open the corresponding new task', () => {
  const filename = root + '/src/lib/tender-tasks.ts'
  const helper = loadModule(fs.readFileSync(filename, 'utf8'), filename, {
    '@/stores/auth': {}, '@/lib/tenders-api': {}, '@/lib/time': {},
  })
  assert.deepEqual(helper.taskEditLocation({ recordId: 'legacy' }), {
    path: '/tenders-classic', query: { record: 'legacy' },
  })
  const record = helper.recordToTask({ id: 'record', source: 'bidgen', sourceTaskId: 'task', status: 'processing' })
  assert.deepEqual(helper.taskEditLocation(record), { path: '/tenders', query: { id: 'task' } })
})

test('scoring page loads snapshot risks and keeps final Word scoring separate', async () => {
  const row = { id: 'record-one', source: 'bidgen', sourceTaskId: 'new-task', docxAvailable: true, docxFile: 'abc.docx' }
  const snapshot = { ...task, result: { ...task.result, riskCheck: [{ level: '高', item: '报价', detail: '待核对' }],
    analysis: { basics: [{ label: '项目编号', value: 'TEST-17' }] } } }
  const calls = []
  const api = setupView('views/TenderQaView.vue', {
    '@/stores/auth': { useAuthStore: () => ({ isAdmin: true }) },
    '@/lib/time': {}, '@/lib/api': { ApiError: Error },
    '@/lib/bid-gen-api': { fetchBidRecordReview: async id => { calls.push(['snapshot', id]); return snapshot } },
    '@/lib/tenders-api': {
      fetchTenderRecords: async () => ({ items: [row], total: 1 }),
      fetchTenderRecord: async () => row,
      fetchTenderQa: async () => ({ report: null }),
      inspectTenderQa: async (id, options) => { calls.push(['score', id, options.volume]); return { score: 70 } },
      inspectTenderQaUpload: async (id, file, options) => {
        calls.push(['final', id, file.name, options.volume]); return { score: 85, source: 'upload' }
      },
    },
  })
  await api.loadList()
  await api.selectRecord('record-one')
  await vue.nextTick()
  await api.loadSaved('record-one')
  assert.equal(api.bidReview.value.result.riskCheck[0].item, '报价')
  assert.equal(api.bidReview.value.result.analysis.basics[0].value, 'TEST-17')
  await api.runGenerated()
  assert.equal(api.qaReport.value.score, 70)
  api.pickFile.value = new File(['Word'], '终稿.docx')
  await api.runUpload()
  assert.equal(api.qaReport.value.score, 85)
  assert.equal(api.bidReview.value.result.riskCheck[0].detail, '待核对')
  assert.ok(calls.some(c => c.join('|') === 'final|record-one|终稿.docx|business'))
})

test('late snapshot response cannot overwrite the newly selected task', async () => {
  let finish
  const api = setupView('views/TenderQaView.vue', {
    '@/stores/auth': { useAuthStore: () => ({ isAdmin: true }) },
    '@/lib/time': {}, '@/lib/api': { ApiError: Error },
    '@/lib/bid-gen-api': { fetchBidRecordReview: () => new Promise(resolve => { finish = resolve }) },
    '@/lib/tenders-api': { fetchTenderQa: async () => ({ report: null }) },
    vue: { ...vue, onMounted() {}, watch() {} },
  })
  api.items.value = [{ id: 'old', source: 'bidgen' }]
  api.selectedId.value = 'old'
  const loading = api.loadSaved('old')
  api.selectedId.value = 'new'
  finish({ id: 'old', result: { riskCheck: [{ item: 'old risk' }] } })
  await loading
  assert.equal(api.bidReview.value, null)
})

test('file APIs use registered snapshots for review and original task files otherwise', async () => {
  const calls = []
  let confirmation
  const filename = root + '/src/lib/bid-gen-api.ts'
  const api = loadModule(fs.readFileSync(filename, 'utf8'), filename, {
    './api': { apiDownload: async url => calls.push(url), apiRequest: async (url, options) => {
      calls.push(url)
      if (url.endsWith('/confirm')) confirmation = options.body
    }, getApiBaseUrl: () => '' },
    './auth': { getAccessToken: () => 'token' },
  })
  await api.downloadBidFile('task', '商务.docx', 'record')
  await api.downloadBidFile('task', '技术.docx')
  await api.fetchBidRecordReview('record')
  assert.deepEqual(calls, [
    '/api/v1/bid-gen/records/record/files/' + encodeURIComponent('商务.docx'),
    '/api/v1/bid-gen/tasks/task/files/' + encodeURIComponent('技术.docx'),
    '/api/v1/bid-gen/records/record/review',
  ])
  await api.confirmBidVersion('task', '2026-11-17T10:00:00', 'current-digest')
  assert.deepEqual(confirmation, { generatedAt: '2026-11-17T10:00:00', contentDigest: 'current-digest' })
})


test('fusion form confirmation covers table values, conditional sections and evidence pages', async () => {
  const props = { task: { ...task, mode: 'fusion', tender: { projectName: '工程项目', bidDeadline: '' } },
    packageNo: '包1', signDate: '2026-12-11', lotCodes: [] }
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': { preflightFusion: async (_, input) => {
      assert.equal(input.formValues.table, '核实项目')
      return { status: 'ready', token: 'ok' }
    } },
  }, props)
  panel.formValues.value.table = '核实项目'
  await panel.check()
  panel.applicability.value.section = 'no'
  assert.equal(panel.verified.value, '')
  await panel.check()
  panel.additionalProofs.value.anchor = ['id2']
  assert.equal(panel.verified.value, '')
  await panel.check()
  panel.blindReviewed.value = true
  assert.equal(panel.verified.value, '')
})


test('sidebar activates only the matching tender route segment', () => {
  const filename = root + '/src/components/layout/Sidebar.vue'
  const source = fs.readFileSync(filename, 'utf8')
  const active = loadModule('const isQuotePath = () => false; export ' + source.match(/function isItemActive[\s\S]*?\n\}/)[0], filename).isItemActive
  const routes = ['/tenders', '/tenders-fusion', '/tenders-legacy']
  for (const route of routes) {
    for (const sub of ['', '/task/3']) {
      assert.deepEqual(routes.filter(href => active({ href }, route + sub)), [route])
    }
  }
  assert.equal(active({ href: '/' }, '/tenders-fusion'), false)
})

const fusionProps = () => ({ task: { ...task, mode: 'fusion', tender: { projectName: '人工标注', bidDeadline: '' } },
  packageNo: '包1', signDate: '', lotCodes: [] })

test('fusion review saves first, previews incomplete forms and keeps approvals separate', async () => {
  const calls = []
  const api = setupView('views/BidGenView.vue', {
    '@/lib/bid-gen-api': {}, '@/lib/tenders-api': {},
  })
  api.task.value = { ...structuredClone(task), mode: 'fusion', result: null, recordId: null }
  api.stepIndex.value = 2
  api.profilePanel.value = { save: async () => { calls.push('save'); return true } }
  api.fusionForm.value = {
    canDraft: true, verified: '', check: async () => calls.push('check'), showChecks: () => calls.push('issues'),
    generateDraft: async () => calls.push('preview'), generate: async () => calls.push('formal'),
  }
  assert.equal(api.maxStep.value, 3)
  await api.checkFusion('enter')
  assert.equal(api.stepIndex.value, 3)
  assert.equal(api.reviewing.value, true)
  await api.generate()
  assert.deepEqual(calls, ['save', 'check', 'issues', 'preview'])
  api.fusionForm.value.canDraft = false
  api.stepIndex.value = 2
  calls.length = 0
  await api.checkFusion('enter')
  assert.equal(api.reviewing.value, true)
  assert.deepEqual(calls, ['save', 'check', 'issues'])
  api.stepIndex.value = 2
  api.profilePanel.value.save = async () => false
  await api.checkFusion('enter')
  assert.equal(api.stepIndex.value, 2)
  assert.match(api.errorMessage.value, /保存/)
  api.applyTask({ ...task, mode: 'fusion', workflowLocked: true }, 3)
  assert.equal(api.reviewing.value, false)
  await api.checkFusion('enter')
  assert.deepEqual(calls, ['save', 'check', 'issues'])
})

test('preview preserves a successful check only for unchanged input and a non-blocked response', async () => {
  let blocked = false
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': {
      preflightFusion: async () => ({ status: 'ready', canDraft: true, token: 'checked' }),
      generateFusionDraft: async () => ({ draft: { version: 'preview' },
        manifest: { status: blocked ? 'blocked' : 'ready', canDraft: true, token: '' } }),
    },
  }, fusionProps())
  await panel.check()
  await panel.generateDraft()
  assert.equal(panel.verified.value, 'checked')
  assert.equal(panel.currentDraft.value, true)
  blocked = true
  await panel.generateDraft()
  assert.equal(panel.verified.value, '')
  panel.price.value = '90'
  assert.equal(panel.currentDraft.value, false)
  await assert.rejects(panel.generate(), /核对/)
})

test('fusion profile hides every suggestion from a mismatched document and opens the requested tab', async () => {
  const panel = setupView('components/bid-gen/BidGenProfilePanel.vue', {
    './BidGenRowEditor.vue': {}, '@/lib/bid-gen-api': {},
  }, { fusion: true })
  panel.profile.value = { company: { name: '甲公司', creditCode: 'A', phone: '' } }
  panel.libraryMatch.value = { suggestions: {
    'company.name': [{ value: '乙公司', documentId: 'foreign', owner: '乙公司' }],
    'company.creditCode': [{ value: 'B', documentId: 'other', owner: '' }],
    'company.phone': ['foreign', 'other', 'local'].map(documentId => ({ documentId, value: documentId, owner: '' })),
  } }
  assert.equal(panel.expanded.value, false)
  panel.showTab('certificates')
  assert.equal(panel.activeTab.value, 'certificates')
  assert.equal(panel.expanded.value, true)
  assert.deepEqual(panel.suggestionsFor('company', 'phone').map(s => s.value), ['local'])
  panel.adoptSuggestion('company', 'name', '乙公司')
  assert.equal(panel.profile.value.company.name, '甲公司')
  panel.adoptSuggestion('company', 'phone', 'local')
  assert.equal(panel.profile.value.company.phone, 'local')
})

test('review recommends usable evidence only and reuses project staff without overwriting filled cells', async () => {
  const props = fusionProps()
  const grid = { title: '项目经理简历表', fields: [
    { key: 'pm', label: '姓名' }, { key: 'title', label: '职称' },
  ], options: [{ values: { 姓名: '乙', 职称: '工程师' } }] }
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': { preflightFusion: async () => ({
      status: 'blocked', canDraft: true, forms: [grid], anchors: [
        { key: 'one', suggested: 'A', options: [{ id: 'A' }] },
        { key: 'two', suggested: 'B', options: [{ id: 'B' }] },
        { key: 'old', suggested: 'D', options: [{ id: 'D', reason: '已过期' }] },
        { key: 'image', drawing: '图纸', suggested: 'C', options: [{ id: 'C' }] },
      ],
    }) },
  }, props)
  await panel.check()
  assert.deepEqual(panel.recommendedProofs.value.map(item => item.key), ['one', 'two'])
  panel.bindings.value.one = 'A'
  assert.deepEqual(panel.recommendedProofs.value.map(item => item.key), ['two'])
  panel.deadline.value = '2027-03-01T09:00'
  assert.deepEqual(panel.recommendedProofs.value, [])
  panel.formValues.value.pm = '甲'
  panel.importRow(grid, { value: '0' })
  assert.deepEqual(panel.projectPeople.value, ['甲'])
  assert.equal(panel.formValues.value.title, '工程师')
})

test('draft remains separate, field edits and blind review update outstanding checks', async () => {
  const manifest = { status: 'blocked', canDraft: true, blind: true, token: 'not-ready', checks: [
    { severity: 'required', group: '原表填报', target: 'field:row:8', message: '第8行待补' },
    { severity: 'confirm', group: '暗标复核', target: 'blind', message: '暗标待确认' },
  ] }
  let fail = false
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': {
      preflightFusion: async () => manifest,
      generateFusionDraft: async () => {
        if (fail) throw new Error('装配失败')
        return { draft: { version: 'first' }, manifest }
      },
    },
  }, fusionProps())
  await panel.generateDraft()
  assert.equal(panel.pendingCount.value, 2)
  assert.equal(panel.draft.value.version, 'first')
  panel.formValues.value['row:8'] = '已核实'
  panel.blindReviewed.value = true
  assert.equal(panel.pendingCount.value, 0)
  assert.match(panel.status.value, /重新核对/)
  await assert.rejects(panel.generate(), /核对/)
  panel.price.value = '55'
  assert.equal(panel.blindReviewed.value, false)
  assert.equal(panel.pendingCount.value, 1)
  fail = true
  await assert.rejects(panel.generateDraft(), /装配失败/)
  assert.equal(panel.draft.value.version, 'first')
})

test('conflicting templates block draft and formal, explicit version permits recheck', async () => {
  const panel = setupView('components/bid-gen/FusionFormPanel.vue', {
    '@/lib/bid-gen-api': { preflightFusion: async (_, body) => body.versions.form
      ? { status: 'ready', canDraft: true, token: 'confirmed' }
      : { status: 'blocked', canDraft: false, checks: [{ severity: 'block', group: '版本', target: 'version:form', message: '版本冲突' }] } },
  }, fusionProps())
  await panel.check()
  assert.equal(panel.canDraft.value, false)
  await assert.rejects(panel.generate(), /核对/)
  panel.versions.value.form = '修订版.docx'
  await panel.check()
  assert.equal(panel.canDraft.value, true)
  assert.equal(panel.verified.value, 'confirmed')
  panel.invalidate()
  assert.equal(panel.verified.value, '')
})

test('internal preview and download use the same task draft version, never record files', async () => {
  const calls = []
  const filename = root + '/src/lib/bid-gen-api.ts'
  const api = loadModule(fs.readFileSync(filename, 'utf8'), filename, {
    './auth': { getAccessToken: () => 'abc' },
    './api': { getApiBaseUrl: () => '', apiDownload: path => calls.push(path) },
  })
  const original = global.fetch
  try {
    global.fetch = async path => { calls.push(path); return { ok: true, blob: () => 'docx' } }
    await api.fetchBidFileBlob('t1', 'draft.docx', 'r1', 'd3')
    await api.downloadBidFile('t1', 'draft.docx', 'r1', 'd3')
    assert.deepEqual(calls, Array(2).fill('/api/v1/bid-gen/tasks/t1/fusion/drafts/d3/files/draft.docx'))
  } finally { global.fetch = original }
})
