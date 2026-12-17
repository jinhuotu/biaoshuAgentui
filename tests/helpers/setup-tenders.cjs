// Exercise the real Vue setup and watchers without mounting the page or making requests.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const vue = require('vue')
const compiler = require('@vue/compiler-sfc')
const ts = require('typescript')

const root = path.resolve(__dirname, '../..')

module.exports = function setupTenders(filename = path.join(root, 'src/views/TendersView.vue')) {
  const auth = vue.reactive({ isAdmin: true, menus: ['/tender-library'], user: { id: 1, username: 'test' } })
  const route = vue.reactive({ path: '/tenders', query: {}, params: {} })
  const genericModule = new Proxy({}, {
    get: (_, key) => key === '__esModule' ? true : key === 'default' ? {} : async () => ({}),
  })
  const modules = {
    vue: { ...vue, onMounted() {}, onBeforeUnmount() {} },
    'vue-router': { useRoute: () => route, useRouter: () => ({ async push() {}, async replace() {} }) },
    '@/stores/auth': { useAuthStore: () => auth },
    '@/lib/auth': { getAccessToken: () => 'smoke-token' },
    './auth': { getAccessToken: () => 'smoke-token' },
    './api': { apiRequest: async () => ({}), async apiDownload() {}, async apiFetchBlob() {} },
    '@/lib/api': { ApiError: class ApiError extends Error {} },
    '@/lib/read-file-smart': { fmtSize: String, KB_UPLOAD_MAX_BYTES: 40 * 1024 * 1024 },
  }

  function loadTs(content, name) {
    const { outputText } = ts.transpileModule(content, {
      fileName: name,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const mod = { exports: {} }
    const localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
    vm.runInNewContext(outputText, {
      exports: mod.exports, module: mod, require: id => modules[id] || genericModule,
      URLSearchParams, FormData, Blob, File, console, setTimeout, clearTimeout, setInterval, clearInterval,
      window: { addEventListener() {}, removeEventListener() {}, location: {}, localStorage },
      document: {}, localStorage,
    }, { filename: name })
    return mod.exports
  }

  const api = fs.readFileSync(path.join(root, 'src/lib/tenders-api.ts'), 'utf8')
  modules['@/lib/tenders-api'] = {
    ...loadTs(api, 'tenders-api.ts'),
    checkClassicCompanyMaterials: async () => ({ catalogSlots: [], slots: [], attachmentMatch: null }),
  }
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor } = compiler.parse(source, { filename })
  const script = compiler.compileScript(descriptor, { id: 'tenders-view-runtime-check' })
  const component = loadTs(script.content, 'TendersView.setup.ts').default
  const scope = vue.effectScope()
  try {
    const bindings = scope.run(() => component.setup({}, { expose() {} }))
    return { bindings, stop: () => scope.stop() }
  } catch (error) {
    scope.stop()
    throw error
  }
}
