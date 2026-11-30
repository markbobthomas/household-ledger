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
   const edits=[['pink','#f49ccc'],['green','#132c22'],['accent','#cc866d']];
   for(const [kind,hex] of edits){
    await page.locator('[data-ledger-theme-color="'+kind+'"][value="'+hex+'"]').check({force:true});
    await page.waitForFunction(({kind,hex})=>
     getComputedStyle(document.documentElement).getPropertyValue('--ledger-'+kind).trim()===hex&&
     document.querySelector('[data-ledger-theme-status]')?.textContent.includes('saved'),{kind,hex});
   }
   assert.equal(await page.evaluate(()=>window.HouseholdPlannerWorkStats().forecastBuilds),before,
    'Saving colors must not trigger a new forecast calculation');
   // The original Full Budget stylesheet contained more-specific dark-green
   // fills. Check actual browser computed colors for category and total meters.
   const liveStyle=await page.evaluate(()=>{
    const root=document.createElement('section');
    root.className='history-page';root.innerHTML=
     '<div data-history-category-insights><div class="history-budget-track"><span class="history-budget-fill"></span></div>'+
     '<div class="history-budget-track over"><span class="history-budget-fill"></span></div></div>'+
     '<div class="history-budget-summary-track"><span></span></div>'+
     '<div class="history-budget-summary-track over"><span></span></div>';
    document.body.appendChild(root);
    const color=selector=>getComputedStyle(root.querySelector(selector)).backgroundColor;
    const colors=[
     color('.history-budget-track:not(.over) .history-budget-fill'),
     color('.history-budget-track.over .history-budget-fill'),
     color('.history-budget-summary-track:not(.over)>span'),
     color('.history-budget-summary-track.over>span')
    ];
    root.remove();
    return {colors,icon:new URL(document.querySelector('link[rel="icon"]').href).searchParams.get('v'),
     apple:new URL(document.querySelector('link[rel="apple-touch-icon"]').href).searchParams.get('v'),
     manifest:new URL(document.querySelector('link[rel="manifest"]').href).searchParams.get('v')};
   });
   assert.deepEqual(liveStyle.colors,['rgb(19, 44, 34)','rgb(244, 156, 204)',
    'rgb(19, 44, 34)','rgb(244, 156, 204)'],
    'Full Budget individual/overall bars must use exact selected green/pink');
   assert.equal(liveStyle.icon,'palette-v2-f49ccc-132c22');
   assert.equal(liveStyle.apple,liveStyle.icon);
   assert.equal(liveStyle.manifest,liveStyle.icon);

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
   // Emulate values saved from the first palette release, without rewriting
   // private account information. They must remain selected after this upgrade.
   const older={pink:'#d9a2b5',green:'#557d67',accent:'#ad95bf'};
   await page.evaluate(older=>{
    const key='household-planner-sample-settings-v1';
    const prefs=JSON.parse(localStorage.getItem(key)||'{}');
    localStorage.setItem(key,JSON.stringify({...prefs,themeColors:older}));
   },older);
   await page.reload({waitUntil:'load'});
   await page.locator('#planner-main .planner-page').first().waitFor();
   await openSettings(page);
   for(const [key,hex] of Object.entries(older)){
    const group=page.locator('.ledger-theme-group').filter({has:page.locator('[data-ledger-theme-color="'+key+'"]')});
    assert.equal(await page.locator('[data-ledger-theme-color="'+key+'"]').count(),13,
     key+' retains a current-color swatch alongside 12 new choices');
    const existing=group.locator('[data-ledger-theme-color="'+key+'"][value="'+hex+'"]');
    assert.equal(await existing.isChecked(),true,key+' prior selection is preserved');
    assert.match(await existing.locator('xpath=..').innerText(),/Previously saved/);
    assert.equal(await page.evaluate(key=>getComputedStyle(document.documentElement)
     .getPropertyValue('--ledger-'+key).trim(),key),hex);
   }
   // Switching one color must not accidentally reset the two other old choices.
   await page.locator('[data-ledger-theme-color="pink"][value="#f49ccc"]').check({force:true});
   await page.waitForFunction(()=>document.querySelector('[data-ledger-theme-status]')
    ?.textContent.includes('saved'));
   await page.reload({waitUntil:'load'});
   await page.locator('#planner-main .planner-page').first().waitFor();
   await openSettings(page);
   assert.equal(await page.locator('[data-ledger-theme-color="pink"][value="#f49ccc"]').isChecked(),true);
   for(const key of ['green','accent'])
    assert.equal(await page.locator('[data-ledger-theme-color="'+key+'"][value="'+older[key]+'"]').isChecked(),true);
   assert.deepEqual(errors,[],'No browser errors '+(mobile?'iPhone':'desktop'));
   await context.close();
  }
  console.log('PASS palette Settings interactions on Chromium and iPhone WebKit');
 }finally{await desktop?.close();await phone?.close();server.kill()}
})().catch(error=>{console.error(error);process.exitCode=1});
