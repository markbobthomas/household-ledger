'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('./browser-harness.cjs');
const load=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
module.exports=(async()=>{
 for(const [driver,viewport] of [[chromium,{width:1200,height:900}],[webkit,{width:390,height:844}]]){
  const browser=await driver.launch({headless:true}),context=await browser.newContext({viewport});
  try{
   const page=await context.newPage();
   await page.setContent('<html><body><article id="transaction"><div id="choices"><button>Ordinary category</button></div><button id="open">Open</button><select id="category"><option>Groceries</option></select></article><button id="other">Other transaction</button></body></html>');
   await page.addScriptTag({content:load('purchase-allocations.js')});
   await page.addScriptTag({content:load('purchase-editor.js')});
   await page.addStyleTag({content:load('purchase-editor.css')});
   await page.evaluate(()=>{window.saved=null;const trigger=document.getElementById('open');trigger.onclick=()=>window.HouseholdPurchaseEditor.open({trigger,hideWhileOpen:[document.getElementById('choices')],disableWhileOpen:[document.getElementById('category')],merchant:'Fictional purchase',amountCents:10023,category:'Groceries',categories:['Groceries','Shopping','Dining'],onSave:async c=>{window.saved=c}})});
   await page.locator('#open').click();
   const d=page.locator('#transaction').getByRole('group',{name:'Split purchase'});
   await d.waitFor();
   assert.equal(await page.locator('dialog').count(),0);
   assert.equal(await page.locator('#open').getAttribute('aria-expanded'),'true');
   assert.equal(await page.locator('#category').isDisabled(),true);
   assert.equal(await page.locator('#choices').isVisible(),false);
   assert.equal(await page.locator('#other').isVisible(),true);
   const order=()=>d.locator('.purchase-split-row select').evaluateAll(els=>els.map(el=>el.value));
   assert.deepEqual(await order(),['Shopping','Groceries']);
   await d.getByRole('button',{name:'Cancel'}).click();
   await d.waitFor({state:'detached'});
   assert.equal(await page.locator('#open').getAttribute('aria-expanded'),'false');
   assert.equal(await page.locator('#category').isDisabled(),false);
   assert.equal(await page.locator('#choices').isVisible(),true);
   assert.equal(await page.evaluate(()=>window.saved),null);
   await page.locator('#open').click();
   await d.waitFor();
   await d.getByRole('button',{name:'Exact amount for Shopping'}).click();
   await d.getByRole('textbox',{name:'Dollars for Shopping'}).fill('30.47');
   await d.getByRole('button',{name:'Apply'}).click();
   await d.getByRole('combobox',{name:'Add category'}).selectOption('Dining');
   assert.deepEqual(await order(),['Shopping','Groceries','Dining']);
   await d.getByRole('button',{name:'Exact amount for Dining'}).click();
   await d.getByRole('textbox',{name:'Dollars for Dining'}).fill('20.01');
   await d.getByRole('button',{name:'Apply'}).click();
   assert.equal(await d.getByRole('button',{name:'Exact amount for Shopping'}).textContent(),'$30.47');
   assert.equal(await d.getByRole('button',{name:'Exact amount for Groceries'}).textContent(),'$49.75');
   // A whole-dollar slider changes only that category and the automatic remainder.
   const shoppingSlider=d.getByRole('slider',{name:'Amount for Shopping'});
   assert.equal(await shoppingSlider.getAttribute('step'),'1');
   await shoppingSlider.fill('31');
   assert.equal(await d.getByRole('button',{name:'Exact amount for Shopping'}).textContent(),'$31.00');
   assert.equal(await d.getByRole('button',{name:'Exact amount for Dining'}).textContent(),'$20.01');
   assert.equal(await d.getByRole('button',{name:'Exact amount for Groceries'}).textContent(),'$49.22');
   await d.getByRole('button',{name:'Exact amount for Shopping'}).click();
   await d.getByRole('textbox',{name:'Dollars for Shopping'}).fill('30.47');
   await d.getByRole('button',{name:'Apply'}).click();
   await d.locator('.purchase-split-row').filter({has:page.getByRole('combobox',{name:'Category Dining'})}).getByRole('button',{name:'Use as remainder'}).click();
   assert.deepEqual(await order(),['Groceries','Dining','Shopping']);
   assert.equal(await d.getByRole('button',{name:'Exact amount for Dining'}).textContent(),'$20.01');
   await d.locator('.purchase-split-row').filter({has:page.getByRole('combobox',{name:'Category Groceries'})}).getByRole('button',{name:'Use as remainder'}).click();
   assert.deepEqual(await order(),['Shopping','Groceries','Dining']);
   await d.getByRole('button',{name:'Save split'}).click();
   await d.waitFor({state:'detached'});
   const saved=await page.evaluate(()=>window.saved);
   assert.equal(await page.locator('#category').isDisabled(),false);
   assert.equal(saved.split.lines.reduce((sum,l)=>sum+l.cents,0),10023);
   assert.deepEqual(saved.split.lines.map(l=>l.cents),[4975,3047,2001]);
  }finally{await context.close();await browser.close()}
 }
 console.log('PASS shared purchase split exact-cent editing in Chromium and WebKit');
})();