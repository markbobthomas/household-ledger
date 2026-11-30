'use strict';
/* Desktop Chromium and iPhone WebKit: swatches, saved preferences and no forecast work. */
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const path=require('node:path');
const {chromium,webkit}=require('./browser-harness.cjs');
module.exports=(async()=>{
 const port=18841,url='http://127.0.0.1:'+port+'/index.html';
 const server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1'],
  {cwd:path.resolve(__dirname,'..'),stdio:'ignore'});
 let desktop,phone;
 async function ready(){for(let i=0;i<100;i++){
  try{const r=await fetch(url);if(r.ok)return}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }throw Error('Theme fixture server did not start')}
 async function openSettings(page){
  await page.locator('#planner-menu > summary').click();
  await page.locator('#planner-menu [data-view="settings"]').click();
  await page.locator('.ledger-theme-settings fieldset').first().waitFor();
 }
 try{
  await ready();
  desktop=await chromium.launch({headless:true});
  phone=await webkit.launch({headless:true});
  for(const [browser,mobile] of [[desktop,false],[phone,true]]){
   const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:900}});
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url,{waitUntil:'load'});
   await page.locator('#planner-main .planner-page').first().waitFor();
   await openSettings(page);
   for(const color of ['pink','green','accent'])
    assert.equal(await page.locator('[data-ledger-theme-color="'+color+'"]').count(),12,color);
   const before=await page.evaluate(()=>window.HouseholdPlannerWorkStats().forecastBuilds);
   const edits=[['pink','#f0bccb'],['green','#335d4e'],['accent','#8a83bd']];
   for(const [kind,hex] of edits){
    await page.locator('[data-ledger-theme-color="'+kind+'"][value="'+hex+'"]').check({force:true});
    await page.waitForFunction(({kind,hex})=>
     getComputedStyle(document.documentElement).getPropertyValue('--ledger-'+kind).trim()===hex&&
     document.querySelector('[data-ledger-theme-status]')?.textContent.includes('saved'),{kind,hex});
   }
   assert.equal(await page.evaluate(()=>window.HouseholdPlannerWorkStats().forecastBuilds),before,
    'Saving colors must not trigger a new forecast calculation');
   const maxWidth=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));
   assert.ok(maxWidth.width<=maxWidth.viewport+3,'Swatches must not overflow '+JSON.stringify(maxWidth));
   await page.reload({waitUntil:'load'});
   await page.locator('#planner-main .planner-page').first().waitFor();
   await openSettings(page);
   for(const [kind,hex] of edits){
    assert.equal(await page.locator('[data-ledger-theme-color="'+kind+'"][value="'+hex+'"]').isChecked(),true,
     kind+' survives reload');
    assert.equal(await page.evaluate(kind=>getComputedStyle(document.documentElement)
     .getPropertyValue('--ledger-'+kind).trim(),kind),hex);
   }
   assert.deepEqual(errors,[],'No browser errors '+(mobile?'iPhone':'desktop'));
   await context.close();
  }
  console.log('PASS palette Settings interactions on Chromium and iPhone WebKit');
 }finally{await desktop?.close();await phone?.close();server.kill()}
})().catch(error=>{console.error(error);process.exitCode=1});
