'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TEXT_LIMITS = {
  caseName: 800,
  caseNumber: 200,
  court: 300,
  courtLevel: 100,
  date: 80,
  cause: 500,
  caseType: 200,
  facts: 100000,
  focus: 30000,
  reasoning: 100000,
  result: 30000,
  law: 30000,
  source: 2048,
};
const TEXT_FIELDS = Object.keys(TEXT_LIMITS);

function normalizeCase(input, index = 0) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`第 ${index + 1} 条案例必须是对象`);
  }

  const row = {};
  for (const field of TEXT_FIELDS) {
    const value = input[field] ?? '';
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new Error(`第 ${index + 1} 条案例的 ${field} 必须是文本`);
    }
    row[field] = String(value).trim();
    if (row[field].length > TEXT_LIMITS[field]) {
      throw new Error(`第 ${index + 1} 条案例的 ${field} 超过 ${TEXT_LIMITS[field]} 字符`);
    }
  }
  if (!row.caseName) throw new Error(`第 ${index + 1} 条案例缺少 caseName`);

  if (row.source) {
    let url;
    try { url = new URL(row.source); } catch { throw new Error(`第 ${index + 1} 条案例的 source 必须是 http 或 https 链接`); }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error(`第 ${index + 1} 条案例的 source 必须是 http 或 https 链接`);
    }
  }

  const suppliedId = input.id ?? input.caseNumber ?? row.caseNumber;
  const identity = suppliedId ? String(suppliedId).trim() : [row.caseName, row.court, row.date, row.source].join('|');
  row.id = identity || `case-${crypto.randomUUID()}`;
  if (row.id.length > 512) throw new Error(`第 ${index + 1} 条案例的 id 过长`);

  const origin = typeof input.origin === 'string' ? input.origin.trim() : '';
  row.origin = origin === '模拟数据' ? origin : (origin || (row.source ? '已提供来源，待核验' : '来源缺失'));
  return row;
}

function createJsonCaseStore(filePath) {
  const file = path.resolve(filePath);
  const read = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('案例库格式错误：根节点必须是数组');
      return parsed;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };
  const write = rows => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(rows, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    try { fs.renameSync(temp, file); } catch (error) { try { fs.unlinkSync(temp); } catch {} throw error; }
  };
  return {
    list: read,
    replace(rows) {
      if (!Array.isArray(rows)) throw new Error('案例数据必须是数组');
      write(rows.map((row, index) => normalizeCase(row, index)));
    },
    import(rows) {
      if (!Array.isArray(rows)) throw new Error('案例数据必须是数组');
      if (rows.length > 20000) throw new Error('单次最多导入 20000 条案例，请拆分文件');
      const existing = read();
      const known = new Set(existing.flatMap(row => [String(row.id || ''), String(row.caseNumber || '')]).filter(Boolean));
      const accepted = [];
      let duplicates = 0;
      rows.forEach((item, index) => {
        const row = normalizeCase(item, index);
        const keys = [row.id, row.caseNumber].filter(Boolean);
        if (keys.some(key => known.has(key))) { duplicates++; return; }
        for (const key of keys) known.add(key);
        accepted.push(row);
      });
      if (accepted.length) write([...existing, ...accepted]);
      return { imported: accepted.length, duplicates, total: existing.length + accepted.length };
    },
  };
}

module.exports = { TEXT_FIELDS, TEXT_LIMITS, normalizeCase, createJsonCaseStore };
