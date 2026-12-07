'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('./browser-harness.cjs');
const load=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
module.exports=(async()=>{
 for(const [driver,viewport] of [[chromium,{width:1200,height:900}],[webkit,{width:390,height:844}]]){
  const browser=await driver.launch({headless:true}),context=await browser.newContext({viewport});
  try{
   const page=await context.newPage();
   await page.setContent('<html><body><button id="open">Open</button></body></html>');
   await page.addScriptTag({content:load('purchase-allocations.js')});
   await page.addScriptTag({content:load('purchase-editor.js')});
   await page.addStyleTag({content:load('purchase-editor.css')});
   await page.evaluate(()=>{window.saved=null;window.HouseholdPurchaseEditor.open({merchant:'Fictional purchase',amountCents:10023,category:'Groceries',categories:['Groceries','Shopping','Dining'],onSave:async c=>{window.saved=c}})});
   const d=page.getByRole('dialog',{name:'Split purchase'});
   await d.waitFor();
   await d.getByRole('button',{name:'Exact amount for Shopping'}).click();
   await d.getByRole('textbox',{name:'Dollars for Shopping'}).fill('30.47');
   await d.getByRole('button',{name:'Apply'}).click();
   await d.getByRole('combobox',{name:'Add category'}).selectOption('Dining');
   await d.getByRole('button',{name:'Exact amount for Dining'}).click();
   await d.getByRole('textbox',{name:'Dollars for Dining'}).fill('20.01');
   await d.getByRole('button',{name:'Apply'}).click();
   assert.equal(await d.getByRole('button',{name:'Exact amount for Shopping'}).textContent(),'$30.47');
   assert.equal(await d.getByRole('button',{name:'Exact amount for Groceries'}).textContent(),'$49.75');
   await d.getByRole('button',{name:'Save split'}).click();
   await d.waitFor({state:'detached'});
   const saved=await page.evaluate(()=>window.saved);
   assert.equal(saved.split.lines.reduce((sum,l)=>sum+l.cents,0),10023);
   assert.deepEqual(saved.split.lines.map(l=>l.cents),[4975,3047,2001]);
  }finally{await context.close();await browser.close()}
 }
 console.log('PASS shared purchase split exact-cent editing in Chromium and WebKit');
})();