'use strict';
// Real UI path, using fictional card credits and local demo state only.
// Both Chromium and iPhone WebKit must offer card-specific credit choices.
const assert=require('node:assert/strict');
const path=require('node:path'),{spawn}=require('node:child_process');
const {chromium,webkit}=require('./browser-harness.cjs');
module.exports=(async()=>{
 const port=18791,url='http://127.0.0.1:'+port+'/index.html';
 const server=spawn('python3',['-m','http.server',String(port),'--bind','127.0.0.1'],
  {cwd:path.resolve(__dirname,'..'),stdio:'ignore'});
 let desktop,mobile;
 try{
  let ready=false;
  for(let i=0;i<100;i++){
   try{ready=(await fetch(url)).ok;if(ready)break}catch{}
   await new Promise(r=>setTimeout(r,90));
  }
  assert.ok(ready,'Fictional browser server started');
  desktop=await chromium.launch({headless:true});mobile=await webkit.launch({headless:true});
  for(const [browser,iphone] of [[desktop,false],[mobile,true]]){
   const context=await browser.newContext({
    viewport:iphone?{width:390,height:844}:{width:1280,height:900}});
   await context.addInitScript(()=>{
    const Base=Date;
    class Fixed extends Base{
     constructor(...args){super(...(args.length?args:['2026-10-19T12:00:00Z']))}
     static now(){return new Base('2026-10-19T12:00:00Z').getTime()}
    }
    window.Date=Fixed;
    Object.defineProperty(window,'createHouseholdLedgerDemo',{
     configurable:true,
     set(factory){
      Object.defineProperty(window,'createHouseholdLedgerDemo',{
       configurable:true,writable:true,value:()=>{
        const state=factory();
        state.accounts=[{id:'fictional-card',name:'Fictional Credit Card',type:'credit'},
         {id:'fictional-checking',name:'Fictional Checking',type:'checking'}];
        for(const [n,name] of ['One','Two','Three','Four','Five'].entries()){
         state.transactions.push({
          id:'fictional-card-credit-'+n,
          accountId:'fictional-card',account:'Fictional Credit Card',
          date:'2026-10-'+String(12+n).padStart(2,'0'),
          merchant:'Fictional Credit '+name,description:'Generic card credit',
          amount:21+n,type:'transfer',category:'Other',pending:false,
          source:{provider:'plaid',plaidAmount:-(21+n),verified:true}
         });
        }
        state.transactions.push({
         id:'fictional-cash-credit',accountId:'fictional-checking',
         account:'Fictional Checking',date:'2026-10-18',
         merchant:'Fictional Checking Credit',description:'Unidentified bank credit',
         amount:47,type:'transfer',category:'Other',pending:false,
         source:{provider:'plaid',plaidAmount:-47,verified:true}
        });
        return state;
       }
      });
     },
     get(){return undefined}
    });
   });
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url,{waitUntil:'load'});
   await page.locator('.attention-link[data-view="reviews"]').click();
   await page.waitForFunction(()=>Boolean(document.querySelector(
    '[data-category-id="fictional-card-credit-0"] select[name="creditKind"]')),{timeout:30000});
   const choices=['','refund','card_payment','transfer'];
   const rowFor=id=>page.locator('[data-category-id="'+id+'"]'),
    creditId=n=>'fictional-card-credit-'+n,
    visibleInputs=page.locator('[data-category-review-form] [data-review-select-row]'),
    selectAll=page.locator('[data-review-select-all]');
   for(let n=0;n<5;n++){
    assert.equal(await rowFor(creditId(n)).locator('[data-review-select-row]').count(),1,
     'Every card credit, including refunds, must be multi-selectable');
    assert.deepEqual(await rowFor(creditId(n)).locator('select[name="creditKind"] option')
     .evaluateAll(opts=>opts.map(x=>x.value)),choices,
     'Card credit offers the three financially valid decisions');
   }
   assert.equal(await rowFor('fictional-cash-credit').locator('[data-review-select-row]').count(),1,
    'Unidentified checking credit also has a selection checkbox');
   const creditAmount=rowFor(creditId(0)).locator('.ledger-transaction-amount');
   assert.equal(await creditAmount.innerText(),'+$21.00');
   assert.ok(await creditAmount.evaluate(el=>el.classList.contains('incoming')),'Full review uses incoming amount styling');
   const shown=await page.locator('[data-category-review-form]').count();
   assert.equal(await visibleInputs.count(),shown,
    'Select all shown includes every visible credit or category task');
   await selectAll.click();
   assert.equal(await visibleInputs.evaluateAll(xs=>xs.filter(x=>x.checked).length),shown,
    'Select all shown must select card credits and cash credits, not just category tasks');
   assert.equal(await page.locator('[data-review-bulk-count]').innerText(),shown+' selected');
   assert.equal(await page.locator('[data-review-bulk-dismiss]').isEnabled(),true,
    'Dismiss selected works when the selected tasks are card credits');
   await selectAll.click();
   assert.equal(await visibleInputs.evaluateAll(xs=>xs.filter(x=>x.checked).length),0,
    'Select all shown toggles off all credit selections');

   // Mixed cash/card credit selection must offer only universally safe types.
   for(const id of [creditId(0),creditId(1),'fictional-cash-credit'])
    await rowFor(id).locator('[data-review-select-row]').check();
   assert.equal(await page.locator('[data-review-bulk-count]').innerText(),'3 selected');
   assert.equal(await page.locator('[data-review-bulk-apply]').isEnabled(),false,
    'Categorization must not apply a spending category to selected credit rows');
   assert.deepEqual(await page.locator('[data-review-bulk-credit] option')
    .evaluateAll(xs=>xs.map(x=>x.value)),['','refund','transfer'],
    'Mixed cash and card credits cannot be bulk-classified as income or card payment');
   await page.locator('[data-review-bulk-credit]').selectOption('refund');
   assert.equal(await page.locator('[data-review-bulk-credit-apply]').isEnabled(),true);
   page.once('dialog',dialog=>dialog.accept());
   await page.locator('[data-review-bulk-credit-apply]').click();
   // A confirmed credit may legitimately remain for an unrelated missing
   // spending category. Its CREDIT TYPE selector must disappear, however.
   await page.waitForFunction(ids=>ids.every(id=>!document.querySelector(
    '[data-category-review-form][data-category-id="'+id+'"] select[name="creditKind"]')),
    [creditId(0),creditId(1),'fictional-cash-credit'],{timeout:20000}).catch(async error=>{
     const snapshot=await page.evaluate(()=>({
      message:document.querySelector('.reviews-page .future-notice')?.innerText,
      affected:[...document.querySelectorAll('[data-category-review-form]')].map(x=>({
       id:x.dataset.categoryId,credit:!!x.querySelector('select[name="creditKind"]'),
       status:x.querySelector('[data-category-review-status]')?.innerText
      })).filter(x=>['fictional-card-credit-0','fictional-card-credit-1',
       'fictional-cash-credit'].includes(x.id))
     }));
     throw Error('Bulk credit classification did not finish: '+
      JSON.stringify(snapshot)+'; '+error.message);
    });
   assert.equal(await page.locator('[data-review-bulk-count]').count()?
    await page.locator('[data-review-bulk-count]').innerText():'0 selected','0 selected',
    'Successful bulk refund confirmation clears only processed choices');

   // Bulk dismissal must work for card credits and remain reversible.
   for(const n of [2,3])
    await rowFor(creditId(n)).locator('[data-review-select-row]').check();
   const beforeDismiss=await page.locator('[data-ignored-category-item]').count(),
    beforeCount=Number((await page.locator('.review-queue-controls>strong').innerText()).match(/\d+/)[0]);
   page.once('dialog',dialog=>dialog.accept());
   await page.locator('[data-review-bulk-dismiss]').click();
   await page.waitForFunction(expected=>document.querySelectorAll(
    '[data-ignored-category-item]').length===expected,beforeDismiss+2,{timeout:30000});
   assert.equal(Number((await page.locator('.review-queue-controls>strong').innerText())
    .match(/\d+/)[0]),beforeCount-2,'Two dismissed credits reduce unresolved count by two');
   for(let i=0;i<2;i++){
    const archive=page.locator('.ignored-category-reviews');
    if(await archive.getAttribute('open')===null)
     await archive.locator('summary').click();
    const restore=archive.locator('[data-review-restore-category]').first();
    const before=await page.locator('[data-ignored-category-item]').count();
    await restore.click();
    await page.waitForFunction(expected=>document.querySelectorAll(
     '[data-ignored-category-item]').length===expected,before-1,{timeout:30000});
   }
   assert.equal(Number((await page.locator('.review-queue-controls>strong').innerText())
    .match(/\d+/)[0]),beforeCount,'Undoing two dismissals restores both tasks');

   for(let n=2;n<5;n++){
    const select=rowFor(creditId(n)).locator('select[name="creditKind"]');
    await select.selectOption(['card_payment','transfer','refund'][n-2]);
    await page.waitForFunction(id=>!document.querySelector(
     '[data-category-review-form][data-category-id="'+id+'"] select[name="creditKind"]'),
     creditId(n),{timeout:30000});
   }
   assert.deepEqual(errors,[],'No uncaught errors in '+(iphone?'iPhone':'desktop')+' card-credit review');
   await context.close();
  }
  console.log('PASS fictional card credit Refund, Card payment, Other credit in Chromium and iPhone WebKit');
 }finally{
  await desktop?.close();await mobile?.close();server.kill();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
