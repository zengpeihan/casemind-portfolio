'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createJsonCaseStore, normalizeCase } = require('../lib/case-store');

const sample = overrides => ({
  caseName: '买卖合同纠纷案例',
  caseNumber: '(2024)示例民终1号',
  court: '示例人民法院',
  date: '2024-01-01',
  cause: '买卖合同纠纷',
  source: 'https://example.org/case/1',
  ...overrides,
});

test('normalizes fields and preserves a verifiable source', () => {
  const row = normalizeCase(sample({ facts: '  已核验事实  ' }));
  assert.equal(row.facts, '已核验事实');
  assert.equal(row.id, '(2024)示例民终1号');
  assert.equal(row.origin, '已提供来源，待核验');
});

test('rejects missing names, invalid source protocols, and oversized fields', () => {
  assert.throws(() => normalizeCase(sample({ caseName: '  ' })), /缺少 caseName/);
  assert.throws(() => normalizeCase(sample({ source: 'javascript:alert(1)' })), /http 或 https/);
  assert.throws(() => normalizeCase(sample({ facts: 'x'.repeat(100001) })), /超过/);
});

test('marks data without a source as missing and keeps explicit simulation labels', () => {
  assert.equal(normalizeCase(sample({ source: '', origin: '' })).origin, '来源缺失');
  assert.equal(normalizeCase(sample({ origin: '模拟数据' })).origin, '模拟数据');
});

test('imports atomically and skips duplicates by ID or case number', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casemind-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createJsonCaseStore(path.join(dir, 'cases.json'));
  const result = store.import([
    sample(),
    sample({ id: 'duplicate-number', caseName: '重复案号记录' }),
    sample({ caseNumber: '(2024)示例民终2号', caseName: '另一个案件' }),
  ]);
  assert.deepEqual(result, { imported: 2, duplicates: 1, total: 2 });
  assert.equal(store.list().length, 2);
  assert.equal(fs.readdirSync(dir).some(name => name.endsWith('.tmp')), false);
});

test('rejects a batch without writing any rows', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casemind-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createJsonCaseStore(path.join(dir, 'cases.json'));
  assert.throws(() => store.import([sample(), sample({ caseName: '' })]), /缺少 caseName/);
  assert.deepEqual(store.list(), []);
  assert.equal(fs.existsSync(path.join(dir, 'cases.json')), false);
});
