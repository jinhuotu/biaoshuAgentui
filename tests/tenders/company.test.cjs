const assert = require('node:assert/strict')
const test = require('node:test')
const setupTenders = require('../helpers/setup-tenders.cjs')

function setup(t) {
  const { bindings, stop } = setupTenders()
  t.after(stop)
  assert.ok(bindings.form, 'setup must return a reactive form')
  return bindings
}

test('selecting another company clears previous identity, contracts and materials', async t => {
  const { form, bidderCompanies, switchBidderCompany } = setup(t)
  bidderCompanies.value = [
    { id: 'a', name: 'Alpha Test Ltd', creditCode: 'A01' },
    { id: 'b', name: 'Beta Test Ltd', creditCode: 'B02' },
  ]
  await switchBidderCompany('a')
  assert.equal(form.bidderName, 'Alpha Test Ltd')
  form.bidderAddress = 'A address'
  form.legalPersonName = 'A legal'
  form.legalPersonIdNo = 'A id'
  form.performanceLines = [{ projectName: 'A contract', bidderName: form.bidderName }]
  form.materialSelections = { personnel: { enabled: true } }
  await switchBidderCompany('b')
  assert.equal(form.bidderCompanyId, 'b')
  assert.equal(form.bidderName, 'Beta Test Ltd')
  assert.equal(form.bidderCreditCode, 'B02')
  assert.equal(form.bidderAddress, '')
  assert.equal(form.legalPersonName, '')
  assert.equal(form.legalPersonIdNo, '')
  assert.equal(form.performanceLines.length, 0)
  assert.equal(Object.keys(form.materialSelections).length, 0)
})

test('manual name changes discard prior data and whitespace alone preserves edits', t => {
  const { form } = setup(t)
  form.bidderName = 'Alpha Test Ltd'
  form.bidderAddress = 'A address'
  form.legalPersonName = 'A legal'
  form.legalPersonIdNo = 'A id'
  form.performanceLines = [{ projectName: 'A contract', bidderName: form.bidderName }]
  form.materialSelections = { personnel: { enabled: true } }
  form.bidderName = 'Beta Test Ltd'
  assert.notEqual(form.bidderAddress, 'A address')
  assert.equal(form.legalPersonName, '')
  assert.equal(form.legalPersonIdNo, '')
  assert.equal(form.performanceLines.length, 0)
  assert.equal(Object.keys(form.materialSelections).length, 0)
  form.bidderAddress = 'B address'
  form.bidderName = ' Beta Test Ltd '
  assert.equal(form.bidderAddress, 'B address')
})
