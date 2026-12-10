'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { searchCases } = require('../lib/case-search');

const cases = [
  { id: 'a', caseName: '劳动合同解除经济补偿纠纷', caseNumber: '(2024)示例民终1号', court: '北京市第二中级人民法院', courtLevel: '中级人民法院', date: '2024-05-01', cause: '劳动争议', caseType: '民事', facts: '公司违法解除劳动合同，应支付经济补偿。' },
  { id: 'b', caseName: '房屋租赁合同纠纷', caseNumber: '(2022)示例民初2号', court: '示例区人民法院', courtLevel: '基层人民法院', date: '2022-03-01', cause: '房屋租赁', caseType: '民事', facts: '租金与押金返还争议。' },
  { id: 'c', caseName: '劳动合同经济补偿争议', caseNumber: '(2021)示例民终3号', court: '示例省高级人民法院', courtLevel: '高级人民法院', date: '2021-06-01', cause: '劳动争议', caseType: '民事', facts: '劳动者主张经济补偿。' },
];

test('ranks cases by matching title, cause, and facts', () => {
  const results = searchCases(cases, '劳动合同 经济补偿');
  assert.equal(results[0].id, 'a');
  assert.ok(results[0].score >= results[1].score);
  assert.ok(results[0].matched.length > 0);
});

test('applies cause, case type, year, court, and court-level filters together', () => {
  const results = searchCases(cases, '', {
    cause: '劳动', caseType: '民事', year: '2024', court: '北京市', courtLevel: '中级',
  });
  assert.deepEqual(results.map(row => row.id), ['a']);
});

test('sorts chronologically in both directions', () => {
  assert.deepEqual(searchCases(cases, '', { sort: 'date_desc' }).map(row => row.id), ['a','b','c']);
  assert.deepEqual(searchCases(cases, '', { sort: 'date_asc' }).map(row => row.id), ['c','b','a']);
});

test('returns all records for an unfiltered empty query', () => {
  assert.equal(searchCases(cases, '').length, cases.length);
});
