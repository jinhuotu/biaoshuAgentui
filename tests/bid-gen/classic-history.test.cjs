const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const sfc = require('@vue/compiler-sfc')
const vue = require('vue')

function readView(name) {
  const filename = path.resolve(__dirname, '../../src/views', name)
  return sfc.parse(fs.readFileSync(filename, 'utf8'), { filename }).descriptor
}

const view = readView('TendersView.vue')
const file = ts.createSourceFile('classic.ts', view.scriptSetup.content, ts.ScriptTarget.ES2022)

// Run the page actions with isolated dependencies, without mounting the Office viewer.
function action(name, bindings) {
  const fn = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name.text === name)
  const js = ts.transpileModule(fn.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  return new Function(...Object.keys(bindings), js.outputText + '\nreturn ' + name)(...Object.values(bindings))
}

test('the classic page retains the opened record URL and offers no reset to a new task', async () => {
  const route = { query: { record: 'historical', tab: 'approval' } }
  const navigations = []
  const result = vue.ref(null)
  const error = vue.ref('')
  const open = action('openRecordFromQuery', {
    route, router: { replace: to => navigations.push(to) }, getAccessToken: () => 'test',
    fetchTenderRecord: async id => ({ id, docxFile: 'saved.docx', docxAvailable: true }),
    openingRecordId: vue.ref(null), error, result, ApiError: Error,
    generationMode: vue.ref(), followAdvice: vue.ref(), activeVolume: vue.ref(), previewVolume: vue.ref(),
    closeRecords() {}, setPreviewFullscreen() {}, advanceStep() {},
  })
  await open()
  assert.equal(error.value, '')
  assert.equal(result.value.id, 'historical')
  assert.deepEqual(navigations, [])
  assert.equal(view.template.content.includes('重置当前标书'), false)
})

function classicForm() {
  const calls = []
  const result = vue.ref(null)
  const workflowLocked = vue.ref(false)
  const error = vue.ref('')
  const generate = action('doGenerate', {
    result, error, workflowLocked, ApiError: Error, tableImportPending: vue.ref(false),
    materialApproved: false, generating: vue.ref(false), form: { projectName: '历史项目' },
    effectiveIncludeKeys: vue.ref([]), effectiveRequiredKeys: vue.ref([]),
    effectiveGenerationMode: vue.ref('single'), activeVolume: vue.ref('business'),
    previewVolume: vue.ref(), pendingBoth: vue.ref(false), boundCompanyId: vue.ref(),
    syncFullDrafts() {}, withDrawingNote() {}, pruneUnknownOutline() {}, hasOriginalFormat() {},
    generationLayoutMode() {}, loadRecords() {}, advanceStep() {},
    generateTender: async () => { calls.push('new'); return {} },
    regenerateTenderRecord: async (id, body) => { calls.push([id, body.projectName]); return { id } },
  })
  return { generate, result, workflowLocked, error, calls }
}

test('only an existing unlocked record can be regenerated from the classic form', async () => {
  const { generate, result, workflowLocked, error, calls } = classicForm()
  await generate()
  assert.deepEqual(calls, [])
  assert.ok(error.value)
  result.value = { id: 'saved' }
  workflowLocked.value = true
  await generate()
  assert.deepEqual(calls, [])
  workflowLocked.value = false
  await generate()
  assert.equal(error.value, '')
  assert.deepEqual(calls, [['saved', '历史项目']])
})

test('loading another saved form binds regeneration to that record', async () => {
  const { generate, result, error, calls } = classicForm()
  result.value = { id: 'previous' }
  const load = action('loadRecordForm', {
    result, error, ApiError: Error, isTenderWorkflowLocked: () => false, loadingFormId: vue.ref(),
    fetchTenderRecord: async id => ({ id, brief: {}, docxFile: 'saved.docx' }),
    generationMode: vue.ref(), activeVolume: vue.ref(), draftPreference: {}, form: {},
    knownFiles: vue.ref(), followAdvice: vue.ref(), hasParsed: vue.ref(), vetoListOpen: vue.ref(),
    applyBriefToForm() {}, closeRecords() {}, setPreviewFullscreen() {}, advanceStep() {},
    refreshLibrary() {}, refreshTechDrawings() {},
  })
  await load({ id: 'selected' })
  assert.equal(error.value, '')
  await generate()
  assert.deepEqual(calls, [['selected', '历史项目']])
})

test('switching records remounts the classic page without replacing the injected router', () => {
  const wrapper = readView('ClassicTenderRecord.vue')
  const script = sfc.compileScript(wrapper, { id: 'classic-record', inlineTemplate: true })
  const compiled = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const route = { query: { record: 'one' } }
  const provided = []
  const modules = {
    vue: { ...vue, provide: key => provided.push(key) },
    'vue-router': { useRoute: () => route, useRouter: () => ({}), routerKey: Symbol('router') },
    './TendersView.vue': { default: { name: 'ClassicRecord' } },
  }
  const exports = {}
  new Function('exports', 'require', compiled.outputText)(exports, name => modules[name])
  const render = exports.default.setup({}, { expose() {} })
  assert.deepEqual(provided, [])
  assert.equal(render().key, 'one')
  route.query.record = 'two'
  assert.equal(render().key, 'two')
})
