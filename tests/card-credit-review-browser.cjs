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
        state.accounts=[{id:'fictional-card',name:'Fictional Credit Card',type:'credit'}];
        for(const [n,name] of ['One','Two','Three'].entries()){
         state.transactions.push({
          id:'fictional-card-credit-'+n,
          accountId:'fictional-card',account:'Fictional Credit Card',
          date:'2026-10-'+String(12+n).padStart(2,'0'),
          merchant:'Fictional Credit '+name,description:'Generic card credit',
          amount:21+n,type:'transfer',category:'Other',pending:false,
          source:{provider:'plaid',plaidAmount:-(21+n),verified:true}
         });
        }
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
   for(let n=0;n<3;n++){
    const row=page.locator('[data-category-id="fictional-card-credit-'+n+'"]'),
     select=row.locator('select[name="creditKind"]');
    assert.deepEqual(await select.locator('option').evaluateAll(opts=>opts.map(x=>x.value)),
     choices,'Card credit offers Refund, Card payment and Other credit only');
    await select.selectOption(['refund','card_payment','transfer'][n]);
    await page.waitForFunction(id=>{
     const row=document.querySelector('[data-category-id="'+id+'"]');
     return !row||!row.querySelector('select[name="creditKind"]');
    },'fictional-card-credit-'+n,{timeout:30000});
    assert.equal(await page.locator(
     '[data-category-id="fictional-card-credit-'+n+'"] select[name="creditKind"]').count(),0,
     'Confirmed card credit disappears from the ambiguous-credit review queue');
   }
   assert.deepEqual(errors,[],'No uncaught errors in '+(iphone?'iPhone':'desktop')+' card-credit review');
   await context.close();
  }
  console.log('PASS fictional card credit Refund, Card payment, Other credit in Chromium and iPhone WebKit');
 }finally{
  await desktop?.close();await mobile?.close();server.kill();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
