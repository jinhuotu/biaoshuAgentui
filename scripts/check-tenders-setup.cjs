const assert = require('node:assert/strict')
const setupTenders = require('../tests/helpers/setup-tenders.cjs')
const { bindings, stop } = setupTenders(process.argv[2])
try {
 assert.ok(bindings.form,'setup must return a reactive form');
 assert.equal(bindings.form.bidderName,'');
 bindings.form.bidderName='Alpha Test Ltd';
 bindings.form.bidderAddress='A address';
 bindings.form.legalPersonName='A legal';
 bindings.form.legalPersonIdNo='A id';
 bindings.form.performanceLines=[{projectName:'A contract',bidderName:'Alpha Test Ltd'}];
 bindings.form.materialSelections={personnel:{enabled:true}};
 bindings.form.bidderName='Beta Test Ltd';
 assert.equal(bindings.form.bidderAddress,'');
 assert.equal(bindings.form.legalPersonName,'');
 assert.equal(bindings.form.legalPersonIdNo,'');
 assert.equal(bindings.form.performanceLines.length,0);
 assert.equal(Object.keys(bindings.form.materialSelections).length,0);
 bindings.form.bidderAddress='B address';
 bindings.form.bidderName=' Beta Test Ltd ';
 assert.equal(bindings.form.bidderAddress,'B address');
 console.log('PASS: actual TendersView setup completes; company changes still clear prior company data');
} finally { stop(); }

