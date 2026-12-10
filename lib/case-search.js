'use strict';

const STOP = new Set(['案件','本案','法院','原告','被告','诉称','辩称','认为','应当','可以','相关','进行','以及','由于','因此','其中','对于','根据','法律','规定','纠纷','责任','请求','事实','裁判','判决','理由']);
const SEARCH_FIELDS = ['caseName','caseNumber','cause','caseType','court','courtLevel','facts','focus','reasoning','result'];
const WEIGHTS = [6,5,4,3,2,1.5,0.5,3,1,0.7];
const normalize = value => String(value ?? '').trim().toLocaleLowerCase('zh-CN');

function tokenize(value) {
  const output = [];
  for (const part of normalize(value).match(/[\p{Script=Han}]+|[a-z0-9]+/gu) || []) {
    if (/^[\p{Script=Han}]+$/u.test(part)) {
      if (part.length === 1) output.push(part);
      else for (let i = 0; i < part.length - 1; i++) {
        const token = part.slice(i, i + 2);
        if (!STOP.has(token)) output.push(token);
      }
    } else if (part.length > 1) output.push(part);
  }
  return output;
}

function searchCases(cases, query, filters = {}) {
  const terms = [...new Set(tokenize(query))].slice(0, 80);
  const docs = cases.map(record => ({
    record,
    values: SEARCH_FIELDS.map(field => normalize(record[field])),
  }));
  const idf = new Map(terms.map(term => [term, Math.log(1 + docs.length / (1 + docs.filter(doc => doc.values.some(value => value.includes(term))).length))]));
  const contains = (value, wanted) => !normalize(wanted) || normalize(value).includes(normalize(wanted));
  const rows = docs.map(({ record, values }) => {
    const matched = terms.filter(term => values.some(value => value.includes(term)));
    let weightedScore = 0;
    let maximumScore = 0;
    terms.forEach(term => {
      const weight = idf.get(term) || 0.1;
      maximumScore += weight * WEIGHTS.reduce((sum, fieldWeight) => sum + fieldWeight, 0);
      weightedScore += weight * values.reduce((sum, value, index) => sum + (value.includes(term) ? WEIGHTS[index] : 0), 0);
    });
    const exact = normalize(query).length > 1 && values.some(value => value.includes(normalize(query)));
    const score = terms.length ? Math.round(Math.min(100, 100 * weightedScore / Math.max(maximumScore, 1) + (exact ? 18 : 0))) : 0;
    return { ...record, score, matched: matched.slice(0, 10) };
  }).filter(row =>
    (!terms.length || row.score >= 8) &&
    contains(row.cause, filters.cause) &&
    contains(row.caseType, filters.caseType) &&
    contains(row.courtLevel, filters.courtLevel) &&
    (!filters.year || String(row.date || '').startsWith(String(filters.year).trim())) &&
    contains(row.court, filters.court)
  );

  const sort = filters.sort || 'relevance';
  if (sort === 'date_asc') rows.sort((a,b) => String(a.date || '').localeCompare(String(b.date || '')) || b.score-a.score);
  else if (sort === 'date_desc') rows.sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')) || b.score-a.score);
  else rows.sort((a,b) => b.score-a.score || String(b.date || '').localeCompare(String(a.date || '')));
  return rows;
}

module.exports = { searchCases, tokenize };
