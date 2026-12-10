const $ = s => document.querySelector(s);
const STORE_KEY = 'casemind-static-cases-v1';
let lastQuery = '';

const STOP = new Set(['案件','本案','法院','原告','被告','诉称','辩称','认为','应当','可以','相关','进行','以及','由于','因此','其中','对于','根据','法律','规定','纠纷','责任','请求','事实','裁判','判决','理由']);
function tokenize(value) {
  const out = [];
  for (const part of String(value || '').toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu) || []) {
    if (/^[\p{Script=Han}]+$/u.test(part)) {
      if (part.length === 1) out.push(part);
      else for (let i = 0; i < part.length - 1; i++) { const t = part.slice(i, i + 2); if (!STOP.has(t)) out.push(t); }
    } else if (part.length > 1) out.push(part);
  }
  return out;
}
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function readCases() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { return []; } }
function saveCases(rows) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(rows)); return true; }
  catch { $('#importStatus').textContent = '浏览器存储空间不足。请减少导入文件大小后重试。'; return false; }
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"' && text[i+1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); if (row.some(Boolean)) rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell.replace(/\r$/, '')); if (row.some(Boolean)) rows.push(row);
  if (rows.length < 2) throw new Error('CSV 没有数据行');
  const headers = rows.shift().map(x => x.trim().replace(/^\ufeff/, ''));
  return rows.map(values => Object.fromEntries(headers.map((h,i) => [h, values[i] || ''])));
}
function scoreRows(query, filters) {
  const cases = readCases(), terms = [...new Set(tokenize(query))].slice(0, 80);
  const docs = cases.map(c => ({ c, fields: [c.caseName,c.cause,c.facts,c.focus,c.reasoning,c.result].map(x => String(x || '').toLowerCase()) }));
  const idf = new Map(terms.map(t => [t, Math.log(1 + docs.length / (1 + docs.filter(d => d.fields.some(x => x.includes(t))).length))]));
  return docs.map(({c,fields}) => {
    const matched = terms.filter(t => fields.some(x => x.includes(t))); let raw = 0, total = 0;
    const weights = [5,4,2.5,3,1,0.7];
    terms.forEach(t => { const w = idf.get(t) || 0.1; total += w * weights.reduce((a,b) => a+b,0); raw += w * fields.reduce((sum,v,i) => sum + (v.includes(t) ? weights[i] : 0), 0); });
    const exact = String(query || '').trim().length > 1 && fields.slice(0,4).some(v => v.includes(String(query).trim().toLowerCase()));
    const score = terms.length ? Math.round(Math.min(100, 100*raw/Math.max(total,1) + (exact ? 18 : 0))) : 0;
    return {...c, score, matched: matched.slice(0,8)};
  }).filter(c => (!terms.length || c.score >= 8) && (!filters.cause || c.cause === filters.cause) && (!filters.year || String(c.date || '').startsWith(filters.year)) && (!filters.court || c.court === filters.court))
    .sort((a,b) => b.score-a.score || String(b.date).localeCompare(String(a.date)));
}
function runSearch() {
  lastQuery = $('#query').value.trim();
  const rows = scoreRows(lastQuery, {cause:$('#causeFilter').value.trim(),year:$('#yearFilter').value.trim(),court:$('#courtFilter').value.trim()});
  const visible = rows.slice(0, 12); $('#count').textContent = rows.length;
  $('#notice').style.display = rows.length ? 'none' : 'block';
  $('#notice').textContent = rows.length ? '' : (readCases().length ? '没有匹配案例。可调整关键词或筛选条件。' : '此浏览器的案例库为空。请导入案例后检索。导入的数据只保存在当前浏览器中。');
  $('#cards').innerHTML = visible.map(c => `<article class="card" data-id="${esc(c.id)}"><div class="cardtop"><div><h3>${esc(c.caseName||'未命名案例')}</h3><div class="meta">${esc(c.caseNumber)} · ${esc(c.court)} · ${esc(c.date)} · ${esc(c.cause)}</div></div><div class="score">相关度 ${c.score}%</div></div><p>${esc((c.facts||'暂无事实摘要').slice(0,260))}${(c.facts||'').length>260?'…':''} ${c.matched.length?`<br><span class="tag">匹配：${esc(c.matched.join('、'))}</span>`:''}</p><div class="meta">来源状态：${esc(c.origin||'来源缺失')} ${c.source?`· <a href="${esc(c.source)}" target="_blank" rel="noopener">查看原始来源</a>`:''}</div><div class="carddetails"><p><b>争议焦点：</b>${esc(c.focus)}</p><p><b>裁判理由：</b>${esc(c.reasoning)}</p><p><b>裁判结果：</b>${esc(c.result)}</p><p><b>法律依据：</b>${esc(c.law)}</p></div><div class="cardactions"><button class="toggle">查看要素与分析</button><label><input type="checkbox" class="compare"> 加入对比</label></div></article>`).join('') + (rows.length>visible.length?`<p class="notice">共找到 ${rows.length} 条，当前先显示前 ${visible.length} 条。请添加关键词或筛选条件缩小结果。</p>`:'');
  $('#health').textContent = `浏览器本地案例库 · ${readCases().length} 条`;
}
function makeReport() {
  const rows = scoreRows(lastQuery, {});
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>CaseMind 检索报告</title><style>body{font:16px/1.7 system-ui;max-width:900px;margin:40px auto;color:#202b27}h1,h2{color:#174b3b}.item{border-top:1px solid #ccd5cf;padding:16px 0}.muted{color:#63716a}</style><h1>CaseMind 案例检索报告</h1><p>检索内容：${esc(lastQuery)}</p><p class="muted">报告根据当前浏览器案例库生成；请核对原文与来源，不构成法律意见。</p><p>命中案例：${rows.length}</p>${rows.map(c=>`<section class="item"><h2>${esc(c.caseName)} <small>${esc(c.caseNumber)}</small></h2><p>${esc(c.court)} · ${esc(c.date)} · ${esc(c.cause)} · 相关度 ${c.score}%</p><p><b>事实</b>：${esc(c.facts)}</p><p><b>争议焦点</b>：${esc(c.focus)}</p><p><b>裁判理由</b>：${esc(c.reasoning)}</p><p><b>裁判结果</b>：${esc(c.result)}</p><p><b>法律依据</b>：${esc(c.law)}</p><p><b>来源</b>：${esc(c.source)}</p></section>`).join('')}</html>`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], {type:'text/html;charset=utf-8'})); a.download = 'casemind-report.html'; a.click(); URL.revokeObjectURL(a.href);
}
function normalize(rows, fileName) {
  if (!Array.isArray(rows)) rows = rows?.cases;
  if (!Array.isArray(rows)) throw new Error('JSON 须为案例数组或 {"cases":[]}');
  return rows.map((c,i) => {
    if (!c.caseName) throw new Error(`第 ${i+1} 条案例缺少 caseName`);
    const row = {}; for (const k of ['caseName','caseNumber','court','date','cause','caseType','facts','focus','reasoning','result','law','source']) row[k] = String(c[k] ?? '');
    row.id = String(c.id || c.caseNumber || `${fileName}-${Date.now()}-${i}`); row.origin = c.origin || (row.source ? '已提供来源，待核验' : '来源缺失'); return row;
  });
}
$('#searchBtn').onclick = runSearch;
$('#query').addEventListener('keydown', e => { if (e.ctrlKey && e.key === 'Enter') runSearch(); });
$('#clearFilters').onclick = () => { ['causeFilter','yearFilter','courtFilter'].forEach(id => $('#'+id).value=''); runSearch(); };
$('#cards').onclick = e => { if (e.target.classList.contains('toggle')) e.target.closest('.card').classList.toggle('open'); };
$('#exportBtn').onclick = makeReport;
$('#importBtn').onclick = async () => {
  const files = [...$('#file').files]; if (!files.length) { $('#importStatus').textContent = '请先选择一份或多份 CSV/JSON 文件'; return; }
  let rows = readCases(), added = 0;
  try {
    for (const file of files) {
      const parsed = file.name.toLowerCase().endsWith('.csv') ? parseCsv(await file.text()) : JSON.parse(await file.text());
      const clean = normalize(parsed, file.name), known = new Set(rows.map(x => x.id));
      const fresh = clean.filter(x => !known.has(x.id)); rows = rows.concat(fresh); added += fresh.length;
    }
    if (saveCases(rows)) { $('#importStatus').textContent = `处理 ${files.length} 个文件，新增 ${added} 条。共 ${rows.length} 条保存在此浏览器中；来源请核验。`; runSearch(); }
  } catch (e) { $('#importStatus').textContent = `导入失败：${e.message}`; }
};
$('#file').multiple = true;
$('#importBtn').textContent = '批量导入所选文件';
runSearch();
