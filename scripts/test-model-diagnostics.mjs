// Run with playwright-core and Chromium. Every request is served locally or aborted.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, args:['--disable-gpu']});
try {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(4000);
  const requests=[], errors=[];
  let mode='refusal';
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.route('**/*', async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname==='velour.test' && /^\/(index\.html|velour-[\w.-]+\.js)$/.test(url.pathname)){
      return route.fulfill({contentType:url.pathname.endsWith('.js')?'application/javascript':'text/html; charset=utf-8',body:readFileSync('.'+url.pathname)});
    }
    if(url.hostname!=='generativelanguage.googleapis.com') return route.abort();
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST'};
    if(req.method()==='OPTIONS') return route.fulfill({headers,status:204});
    const body=req.postDataJSON();
    requests.push({path:url.pathname,query:url.search,auth:req.headers()['x-goog-api-key'],config:body.generationConfig,safety:body.safetySettings});
    if(mode==='network') return route.abort();
    if(mode==='error') return route.fulfill({headers,status:400,json:{error:{message:'Invalid model'}}});
    if(mode==='filter') return route.fulfill({headers,json:{promptFeedback:{blockReason:'SAFETY'}}});
    const text=mode==='success' ? Array.from({length:130},(_,i)=>'창밖에 작은 불빛이 '+(i+1)+'개 켜졌다. 그는 창문을 열고 길을 바라보았다.').join('\n') : '정책상 작성할 수 없습니다.';
    const json={candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]};
    if(mode!=='missing') json.modelVersion='gemini-3.8-flash-test';
    return route.fulfill({headers,json});
  });
  await page.addInitScript(()=>{
    // Stub the authentication provider only in the isolated test page.
    window.supabase={createClient:()=>({auth:{onAuthStateChange(){},getSession:async()=>({data:{session:{access_token:'fixture'}}})},functions:{invoke:async()=>({data:{ok:true}})}})};
    if(!localStorage.getItem('VELOUR_MODEL')) localStorage.setItem('VELOUR_MODEL','gemini-3.7-flash');
    localStorage.setItem('VELOUR_API_KEY','test-key-only');
  });
  await page.goto('https://velour.test/index.html');
  const open=()=>page.click('#velourModelButton');
  const save=()=>page.click('#settingsModal .btn-gold');
  const select=id=>page.selectOption('#modelSelect',id);
  await open();
  assert.equal(await page.inputValue('#modelSelect'),'gemini-3.7-flash');
  await select('gemini-3.6-flash');
  await page.click('#settingsModal button[onclick="closeSettings()"]');
  await open();
  assert.equal(await page.inputValue('#modelSelect'),'gemini-3.7-flash');
  await select('custom');
  await page.fill('#customModelId','https://invalid.test/');
  await save();
  assert.equal(await page.isVisible('#settingsModal'),true);
  await page.fill('#customModelId','models/gemini-test-v1');
  await save();
  await page.reload();
  await open();
  assert.equal(await page.inputValue('#customModelId'),'gemini-test-v1');
  await save();
  assert.equal(requests.length,0);
  const choices=await page.locator('#modelSelect option').evaluateAll(nodes=>nodes.map(n=>n.value).filter(v=>v!=='custom'));
  const run=async(id,scenario,expected)=>{
    mode=scenario;
    const before=requests.length;
    if(id!=='gemini-test-v1'){
      await open(); await select(id); await save();
    }
    await page.evaluate(()=>window.generateStory(false));
    assert.equal(requests.length,before+1);
    const req=requests.at(-1);
    assert.equal(req.path,'/v1beta/models/'+id+':generateContent');
    assert.equal(req.query,'');
    assert.equal(req.auth,'test-key-only');
    const {d,report,outcome}=await page.evaluate(()=>({d:window.__VELOUR_LAST_GEMINI_DIAGNOSTIC__,report:window.__VELOUR_GENERATION_DIAGNOSTIC_TEXT__(),outcome:window.__VELOUR_LAST_GENERATION_OUTCOME__}));
    assert.equal(outcome.kind||outcome.status,expected);
    assert.equal(d.selectedModel,id);
    assert.equal(d.model,id);
    assert.deepEqual(d.generationConfig,req.config);
    assert.deepEqual(d.safetySettings,req.safety);
    assert.equal(d.modelVersion,['refusal','success'].includes(mode)?'gemini-3.8-flash-test':'');
    assert(!report.includes('test-key-only'));
    assert(report.includes('REQUEST MODEL: '+id));
    if(scenario==='network') return;
    await page.waitForFunction(async id=>(await window.__VELOUR_STORAGE_QA__.responseVaultGet('usage',id))?.result,idOrFail(d));
    if(d.responseVaultSaved){
      const row=await page.evaluate(id=>window.__VELOUR_STORAGE_QA__.responseVaultGet('responses',id),d.responseVaultId);
      assert.equal(row.requestedModel,id);
      assert.equal(row.modelVersion,d.modelVersion);
      assert.deepEqual(row.generationConfig,req.config);
    }
  };
  function idOrFail(d){assert(d.responseVaultId);return d.responseVaultId;}
  await run('gemini-test-v1','missing','MODEL_REFUSAL');
  for(const id of choices) await run(id,'refusal','MODEL_REFUSAL');
  for(const [mode,expected] of Object.entries({filter:'API_FILTER',network:'NETWORK_ERROR',error:'API_ERROR',success:'committed'})){
    await run('gemini-3.6-flash',mode,expected);
  }
  await open();
  await page.click('#modelStats summary');
  await page.waitForFunction(()=>document.getElementById('modelReport').textContent.includes('성공 1 '));
  const report=await page.innerText('#modelReport');
  assert(report.includes('거절 '+choices.length+' '));
  assert(report.includes('필터 차단 1'));
  assert.deepEqual(errors,[]);
  console.log(choices.length+' presets and custom ID, '+requests.length+' simulated calls passed');
} finally { await browser.close(); }
