'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createDeepSeekClient, createRateLimiter, parseCompletionContent, validateRanking, rankCasesLocally } = require('../lib/ai-provider');

function fakeFetch(payload) {
  return async (_url, options) => {
    assert.equal(options.method, 'POST');
    assert.match(options.headers.Authorization, /^Bearer test-key$/);
    return { ok:true, json:async()=>({choices:[{message:{content:JSON.stringify(payload)}}]}) };
  };
}

test('parses and validates incident fields through a mocked model response', async () => {
  const client=createDeepSeekClient({apiKey:'test-key',fetchImpl:fakeFetch({parties:['劳动者','公司'],legalRelationship:'劳动关系',facts:['公司解除劳动合同'],issues:['是否违法解除'],possibleCauses:['劳动争议'],keywords:['违法解除','经济补偿']})});
  const result=await client.parseIncident('劳动者在公司工作三年，公司未说明理由解除劳动合同，劳动者要求支付经济补偿。');
  assert.deepEqual(result.keywords,['违法解除','经济补偿']);
  assert.equal(result.legalRelationship,'劳动关系');
});

test('ranks only supplied case IDs and keeps exact source quotes', () => {
  const source=[{id:'one',court_facts:'公司于2024年违法解除劳动合同。'},{id:'two',court_facts:'双方因货款发生争议。'}];
  const ranked=validateRanking({ranked:[{id:'two',evidence:[{field:'court_facts',quote:'双方因货款发生争议。'}]},{id:'missing',evidence:[]},{id:'one',evidence:[{field:'court_facts',quote:'不存在的引文'}]}]},source);
  assert.deepEqual(ranked.map(x=>x.id),['two','one']);
  assert.deepEqual(ranked[0].matchEvidence,[{field:'court_facts',quote:'双方因货款发生争议。'}]);
  assert.deepEqual(ranked[1].matchEvidence,[]);
});

test('rate limiter blocks excess requests within its time window', () => {
  let now=1000;
  const allow=createRateLimiter({limit:2,windowMs:1000,now:()=>now});
  assert.equal(allow('user'),true);
  assert.equal(allow('user'),true);
  assert.equal(allow('user'),false);
  now+=1001;
  assert.equal(allow('user'),true);
});

test('explains non-JSON model output without hiding the provider response', () => {
  assert.throws(()=>parseCompletionContent('服务暂不可用，请稍后再试。','stop'),/无法解析为 JSON.*服务暂不可用/);
  assert.throws(()=>parseCompletionContent('{"ranked":','length'),/达到长度上限并被截断/);
  assert.deepEqual(parseCompletionContent('```json\n{"ok":true}\n```','stop'),{ok:true});
});

test('surfaces balance errors and does not retry model requests automatically', async () => {
  let calls=0;
  const client=createDeepSeekClient({apiKey:'test-key',fetchImpl:async()=>{calls++;return {ok:false,status:402,json:async()=>({error:{message:'Insufficient Balance'}})}}});
  await assert.rejects(client.parseIncident('这是一个足够长的模拟案情，用来检查 API 错误是否清晰返回。'),/HTTP 402: Insufficient Balance/);
  assert.equal(calls,1);
});

test('keeps 50-case reranking compact and requests an ID-only response', async () => {
  let sent;
  const candidates=Array.from({length:50},(_,i)=>({id:`id-${i}`,title:`案例${i}`.repeat(100),court_facts:'案情摘要'.repeat(1000),court_opinion:'裁判理由'.repeat(1000)}));
  const client=createDeepSeekClient({apiKey:'test-key',fetchImpl:async(_url,options)=>{sent=JSON.parse(options.body);return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({ranked:candidates.slice(0,10).map(x=>({id:x.id}))})}}]})}}});
  const ranked=await client.rankCases('劳动合同解除争议',candidates);
  assert.equal(ranked.length,50);
  assert.equal(sent.max_tokens,512);
  assert.equal(ranked[0].id,'id-0');
  assert.deepEqual(ranked.slice(10).map(x=>x.id),candidates.slice(10).map(x=>x.id));
  const prompt=JSON.parse(sent.messages[1].content);
  assert.ok(prompt.candidates.every(c=>c.court_facts.length<=180&&c.court_opinion.length<=120&&c.title.length<=110));
});

test('local fallback ranks matching cases without claiming an AI result', () => {
  const ranked=rankCasesLocally('劳动合同违法解除赔偿金',[{id:'lease',title:'房屋租赁合同纠纷'},{id:'labor',title:'违法解除劳动合同赔偿金争议'}]);
  assert.deepEqual(ranked.map(x=>x.id),['labor','lease']);
  assert.deepEqual(ranked[0].matchEvidence,[]);
});
