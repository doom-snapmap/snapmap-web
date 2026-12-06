'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const bodySource = fs.readFileSync(path.join(root, 'api/request_body.js'), 'utf8');
const bodyURL = 'data:text/javascript;base64,' + Buffer.from(bodySource).toString('base64');
const shared = import(bodyURL);

function streamed(chunks, declared) {
  let pulls = 0, cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      if (pulls === chunks.length) controller.close();
      else controller.enqueue(chunks[pulls++]);
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const headers = new Headers(declared === undefined ? {} : { 'Content-Length': declared });
  return { body, headers, pulls: () => pulls, cancelled: () => cancelled };
}

test('reader accepts exact bounds and counts many small chunks without chunk retention', async () => {
  const { readBody } = await shared;
  const input = streamed(Array.from({ length: 17000 }, () => new Uint8Array([65])));
  const result = await readBody(input, 17000);
  assert.equal(result.length, 17000);
  assert.ok(result.every(byte => byte === 65));
  assert.equal(input.cancelled(), false);
});

test('actual streamed overflow cancels with absent or understated Content-Length', async () => {
  const { readBody } = await shared;
  for (const declared of [undefined, '1']) {
    const input = streamed([new Uint8Array(20), new Uint8Array(1), new Uint8Array(10)], declared);
    await assert.rejects(readBody(input, 20), error => error.status === 413);
    assert.equal(input.cancelled(), true);
    assert.equal(input.pulls(), 2);
    assert.equal(input.body.locked, false);
  }
});

test('oversized and malformed declared lengths are refused before reading', async () => {
  const { readBody } = await shared;
  for (const [declared, status] of [['21', 413], ['9999999999999999999999', 413], ['-1', 400], ['1x', 400]]) {
    const input = streamed([new Uint8Array(1)], declared);
    await assert.rejects(readBody(input, 20), error => error.status === status);
    assert.equal(input.pulls(), 0);
    assert.equal(input.cancelled(), true);
  }
});

test('JSON rejects malformed UTF-8, malformed syntax and non-object values', async () => {
  const { readJsonObject } = await shared;
  const inputs = [new Uint8Array([123, 34, 120, 34, 58, 34, 0xff, 34, 125]),
    ...['{"x":', 'null', '[]', 'true', '3'].map(text => new TextEncoder().encode(text))];
  for (const bytes of inputs) {
    await assert.rejects(readJsonObject(streamed([bytes]), 100), error => error.status === 400);
  }
  const bytes = new TextEncoder().encode('{"text":"\u00e9"}');
  assert.deepEqual(await readJsonObject(streamed([bytes.slice(0, 10), bytes.slice(10)]), 100), { text: '\u00e9' });
});

test('read errors become client errors and release the stream lock', async () => {
  const { readBody } = await shared;
  const input = { headers: new Headers(), body: new ReadableStream({ pull() { throw new Error('disconnect'); } }) };
  await assert.rejects(readBody(input, 100), error => error.status === 400);
  assert.equal(input.body.locked, false);
});


const community=import('../api/community.js');
const sid='a'.repeat(64);
function req(route,body,method='POST',extra={}) {
  return new Request('https://www.snapmapplus.com'+route,{method,body,duplex:'half',headers:{
    Cookie:'sp_session='+sid,Origin:'https://www.snapmapplus.com',...extra
  }});
}
function environment(allowed=true) {
  const calls={keys:[],puts:0};
  return {calls,DB:{prepare:()=>({bind:()=>({first:async()=>({id:'42',role:'user',handle:'tester'})})})},
    WRITE_QUOTAS:{idFromName(name){calls.keys.push(name);return name;},get:()=>({consume:async()=>({allowed})})},
    MEDIA:{put:async()=>{calls.puts++;}}};
}
async function run(request,env) {
  try { return await (await community).handleCommunity(request,env); }
  catch(error) { if(error instanceof Response)return error;if(error.status)return Response.json({error:error.message},{status:error.status});throw error; }
}
test('all Community JSON writes and deletes reject excess bytes before mutation',async()=>{
  for(const [method,route] of [['POST','/community/discussions'],['POST','/community/discussions/1/comments'],
    ['POST','/community/reactions'],['POST','/community/preview'],['PATCH','/community/discussions/1'],
    ['PATCH','/community/comments/example'],['DELETE','/community/discussions/1']]) {
    const env=environment();
    assert.equal((await run(req(route,new Uint8Array(384*1024+1),method),env)).status,413);
    assert.deepEqual(env.calls.keys,[]);
  }
});
test('malformed JSON, absent cookie and a cross-origin write are rejected',async()=>{
  for(const body of ['null','[]','{',new Uint8Array([0xff])]) assert.equal((await run(req('/community/reactions',body),environment())).status,400);
  assert.equal((await run(req('/community/reactions','{}','POST',{Cookie:''}),environment())).status,401);
  assert.equal((await run(req('/community/reactions','{}','POST',{Origin:'https://example.org'}),environment())).status,403);
});
test('upload overflow cancels before R2 and valid media retains its API shape',async()=>{
  const env=environment(), stream=streamed([new Uint8Array(8*1024*1024),new Uint8Array(1),new Uint8Array(10)],'1');
  assert.equal((await run(req('/media/upload',stream.body,'POST',{'Content-Length':'1'}),env)).status,413);
  assert.equal(stream.cancelled(),true);assert.equal(env.calls.puts,0);
  const response=await run(req('/media/upload',new Uint8Array([137,80,78,71,13,10,26,10])),env);
  assert.equal(response.status,200);assert.match((await response.json()).url,/\/media\/community\/[a-f0-9]{16}\/[a-f0-9]{32}\.png$/);
  assert.equal(env.calls.puts,1);assert.deepEqual(env.calls.keys,['account:42','account:42']);
});
test('write rate exhaustion returns 429 and missing coordination returns 503',async()=>{
  const env=environment(false);
  const rate=await run(req('/community/reactions','{}'),env);
  assert.equal(rate.status,429);assert.ok(Number(rate.headers.get('Retry-After'))>0);
  delete env.WRITE_QUOTAS;assert.equal((await run(req('/community/reactions','{}'),env)).status,503);
});
test('Turnstile requires a valid token for the requesting site and form action',async()=>{
  const {verifyChallenge}=await community;
  const original=global.fetch,env={TURNSTILE_SECRET:'test',TURNSTILE_SITE_KEY:'test'},request=req('/community/discussions','{}');
  try{
    for(const [success,hostname,action,valid] of [[false,'www.snapmapplus.com','community_post',false],[true,'example.org','community_post',false],[true,'www.snapmapplus.com','community_comment',false],[true,'www.snapmapplus.com','community_post',true]]) {
      global.fetch=async(url,options)=>{
        assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');assert.equal(options.body.get('response'),'one');
        return Response.json({success,hostname,action});
      };
      const check=verifyChallenge(request,env,'one','community_post');
      if(valid)await check;else await assert.rejects(check,error=>error.status===403);
    }
    await assert.rejects(verifyChallenge(request,env,'','community_post'),error=>error.status===403);
    await assert.rejects(verifyChallenge(request,{},'one','community_post'),error=>error.status===503);
  }finally{global.fetch=original;}
});
test('a bearer value from the retired browser storage never authorizes a write',async()=>{
  const env=environment();
  const response=await run(req('/community/reactions','{}','POST',{Cookie:'',Authorization:'Bearer '+sid}),env);
  assert.equal(response.status,401);
  assert.deepEqual(env.calls.keys,[]);
});
