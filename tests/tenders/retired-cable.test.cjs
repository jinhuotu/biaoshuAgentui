const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const test = require('node:test')
const { parse } = require('vue/compiler-sfc')

const source = readFileSync(join(__dirname, '../../src/views/TenderPackageWizard.vue'), 'utf8')
const { descriptor, errors } = parse(source)
const template = descriptor.template.content

test('压缩包向导不再调用电缆接口或展示专项上传和预览', () => {
  assert.deepEqual(errors, [])
  assert.equal(/cablepkg|uploadStructured|structuredPreview|结构化表格数据|结构化表格预览/.test(source), false)
})

test('向导保留压缩包上传、继续任务、进度刷新及出错后的高级模式入口', () => {
  assert.match(template, /<input[^>]*accept="\.zip,\.rar,\.7z"[^>]*@change="upload"/)
  assert.match(descriptor.scriptSetup.content, /packageRequest\('\/upload', 'POST', form\)/)
  assert.match(template, /<select[^>]*aria-label="已有压缩包任务"[\s\S]*?@change="[^"]*open\(/)
  assert.match(template, /@click="[^"]*refresh\(wizard!\.id\)[^"]*advance\(\)[^"]*">刷新进度/)
  assert.match(template, /v-if="error" role="alert"[^>]*>\s*{{ error }}\s*<RouterLink :to="advancedLink"/)
})
