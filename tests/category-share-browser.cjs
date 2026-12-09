'use strict';
// Fictional desktop + iPhone UI: automatic Budget, no full Ledger sign-in.
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('./browser-harness.cjs');
const pageSource=fs.readFileSync(path.join(__dirname,'../pilot/category-share.html'),'utf8');
const fullSource=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const householdTheme=require('../theme-colors.js').defaults;
assert.match(fullSource,/id="lite-switch"[^>]*>Lite<\/a>/,'Full Ledger exposes Lite in the top bar');
assert.doesNotMatch(fullSource,/id="category-share-link"/,'No separate sharing menu option');
const token='a'.repeat(64);
module.exports=(async()=>{
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(['/ledger-presentation.js','/purchase-allocations.js','/purchase-editor.js','/purchase-editor.css'].includes(url.pathname)){
   res.writeHead(200,{'Content-Type':url.pathname.endsWith('.css')?'text/css':'text/javascript'});
   return res.end(fs.readFileSync(path.join(__dirname,'..',url.pathname.slice(1)),'utf8'));
  }
  if(url.pathname==='/brand-palette.css'){
   res.writeHead(200,{'Content-Type':'text/css'});
   return res.end(fs.readFileSync(path.join(__dirname,'../brand-palette.css'),'utf8')+
    '\n:root{'+Object.entries(householdTheme).map(([key,color])=>'--ledger-'+key+':'+color+';').join('')+'}\n');
  }
  if(url.pathname==='/ledger-icon.png'){
   res.writeHead(200,{'Content-Type':'image/png'});
   return res.end(fs.readFileSync(path.join(__dirname,'../ledger-icon.png')));
  }
  if(url.pathname==='/lite.webmanifest'){
   res.writeHead(200,{'Content-Type':'application/manifest+json'});
   return res.end(fs.readFileSync(path.join(__dirname,'../lite.webmanifest')));
  }
  const json=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json',
   'Cache-Control':'no-store','X-Ledger-Revision':'f'.repeat(64)});res.end(JSON.stringify(body))};
  if(url.pathname==='/categorize'){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return res.end(pageSource);
  }
  if(url.pathname==='/'){
   // The shared token is not a Ledger sign-in; the real server redirects
   // unauthenticated visitors to /login before serving private app assets.
   res.writeHead(303,{'Location':'/login','Cache-Control':'no-store'});
   return res.end();
  }
  if(url.pathname==='/login'){
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
   return res.end('<!doctype html><title>Ledger sign-in</title><h1>Ledger sign-in required</h1>');
  }
  const owner=req.headers.cookie?.includes('fictional-owner-session');
  if(url.pathname==='/api/ledger/category-share'&&owner)
   return json(200,{active:false,token:null});
  if(req.headers['x-ledger-share']!==token&&!owner)return json(401,{error:'Link unavailable'});
  if(url.pathname==='/api/share/categorize'&&req.method==='GET')
   return json(200,{revision:server.changedElsewhere?'e'.repeat(64):'f'.repeat(64),categories:['Groceries','Dining','Shopping'],
    items:[...(server.showRefund?[{kind:'transaction',id:'fixture-refund',merchant:'Fictional refund',date:'2026-11-19',amount:12.25,isCredit:true,category:'Other',notes:[],editableNote:''}]:[]),...(server.pending?[{kind:'transaction',id:'fixture-1',
     merchant:'Fictional purchase',date:'2026-11-17',amount:42.25,
     refundStatus:'partially-refunded',refundedAmountCents:1225,
     category:'Other',reason:'Missing category',
     note:server.note,editableNote:server.note,notes:[
      {label:'Saved note',text:server.note},
      {label:'Amazon product details',text:'Possible Amazon: Fictional lunch bag'}
     ],suggested:null}]:[]),...(server.addSecond?[{kind:'transaction',id:'fixture-2',
      merchant:'Fictional second purchase',date:'2026-11-18',amount:16.75,purchaseTotalCents:1675,
      category:'Other',reason:'Missing category',notes:[],editableNote:'',suggested:null}]:[])]});
  if(url.pathname==='/api/share/categorize'&&req.method==='POST'){
   const chunks=[];req.on('data',x=>chunks.push(x));return req.on('end',()=>{
    const choice=JSON.parse(Buffer.concat(chunks).toString());
    if(choice.id==='fixture-2'&&server.changedElsewhere&&req.headers['x-ledger-revision']!=='e'.repeat(64)){
     server.rejectedStale=true;
     return json(409,{error:'Ledger changed',code:'STALE_LEDGER'});
    }
    server.writeCount++;
    assert.ok(['fixture-1','fixture-2'].includes(choice.id));
    if(Object.hasOwn(choice,'note')){
     assert.equal(choice.note,'Reviewed together');
     server.note=choice.note;
     return json(200,{saved:true});
    }
    assert.equal(choice.category,'Groceries');
    if(choice.id==='fixture-2')server.addSecond=false;else server.pending=false;
    json(200,{saved:true});
   });
  }
  if(url.pathname==='/api/share/budget/edit'&&req.method==='POST'){
   const chunks=[];req.on('data',x=>chunks.push(x));return req.on('end',()=>{
    const choice=JSON.parse(Buffer.concat(chunks).toString());
    if(choice.id==='fixture-historical'){
     assert.equal(url.searchParams.get('month'),'2026-10');
     assert.deepEqual(choice,{id:'fixture-historical',lineIndex:null,category:'Dining',note:'Previous month correction'});
     server.historicalEdited=true;
    }else if(choice.id==='fixture-pending'){
     assert.deepEqual(choice,{id:'fixture-pending',lineIndex:null,category:'Shopping',
      note:'Corrected pending note'});
     server.pendingBudgetCategory=choice.category;server.pendingBudgetNote=choice.note;
    }else{
     assert.deepEqual(choice,{id:'fixture-1',lineIndex:null,category:'Dining',
      note:'Corrected purchase note'});
     server.budgetCategory=choice.category;server.budgetNote=choice.note;
    }
    json(200,{saved:true});
   });
  }
  if(url.pathname==='/api/share/budget'&&req.method==='GET'&&url.searchParams.get('month')&&url.searchParams.get('month')!=='2026-11'){
   const month=url.searchParams.get('month'),past=month<'2026-11';
   const category=server.historicalEdited?'Dining':'Groceries';
   const historicalCents=month==='2026-09'?22000:15500;
   return json(200,{month,currentMonth:'2026-11',minMonth:'2026-08',maxMonth:'2027-02',asOf:'2026-11-24',
    budgetSet:true,spentCents:past?historicalCents:0,pendingCents:0,expectedCents:past?0:1200,expectedIncluded:true,
    usedCents:past?historicalCents:1200,totalBudgetCents:14500,incomeWarning:past?(historicalCents>20000?'red':'yellow'):null,categories:['Groceries','Dining','Shopping'],
    rows:[{name:category,usedCents:past?historicalCents:1200,targetCents:10000,items:[past?
     {id:'fixture-historical',lineIndex:null,category,accountLabel:'Everyday Checking',editableNote:server.historicalEdited?'Previous month correction':'',date:month+'-15',merchant:'Prior month purchase',source:'posted',cents:historicalCents}:
     {date:month+'-15',merchant:'Next month bill',source:'expected',cents:1200}]}]});
  }
  if(url.pathname==='/api/share/budget'&&req.method==='GET')
   return json(200,{month:'2026-11',currentMonth:'2026-11',minMonth:'2026-08',maxMonth:'2027-02',asOf:'2026-11-24',budgetSet:true,
    spentCents:3025,pendingCents:1025,expectedCents:1200,expectedIncluded:true,
    usedCents:5250,totalBudgetCents:14500,incomeWarning:null,
    categories:['Groceries','Dining','Shopping'],
    rows:[{name:'Groceries',spentCents:server.budgetCategory==='Groceries'?3025:0,
     pendingCents:server.pendingBudgetCategory==='Groceries'?1025:0,expectedCents:1200,
     usedCents:(server.budgetCategory==='Groceries'?3025:0)+
      (server.pendingBudgetCategory==='Groceries'?1025:0)+1200,targetCents:10000,
     items:[...(server.budgetCategory==='Groceries'?[{
      id:'fixture-1',lineIndex:null,category:'Groceries',accountLabel:'Everyday Checking',editableNote:server.budgetNote,
      date:'2026-11-17',merchant:'Fictional purchase',source:'posted',cents:4250,
       refundStatus:'partially-refunded',refundedAmountCents:1225},{id:'fixture-budget-refund',lineIndex:null,category:'Groceries',merchant:'Fictional budget credit',date:'2026-11-19',source:'posted',cents:-1225}]:[]),
      ...(server.pendingBudgetCategory==='Groceries'?[{
       id:'fixture-pending',lineIndex:null,category:'Groceries',
       accountLabel:'Visa ••1234',editableNote:server.pendingBudgetNote,date:'2026-11-23',
       merchant:'Amazon',source:'pending',cents:1025,purchaseTotalCents:1025}]:[]),
      {date:'2026-11-23',merchant:'Fictional planned charge',source:'expected',cents:1200}]},
     {name:'Dining',spentCents:server.budgetCategory==='Dining'?3025:0,
      pendingCents:0,expectedCents:0,usedCents:server.budgetCategory==='Dining'?3025:0,
      targetCents:2000,items:server.budgetCategory==='Dining'?[{
       id:'fixture-1',lineIndex:null,category:'Dining',accountLabel:'Everyday Checking',editableNote:server.budgetNote,
       date:'2026-11-17',merchant:'Fictional purchase',source:'posted',cents:4250,
        refundStatus:'partially-refunded',refundedAmountCents:1225},{id:'fixture-budget-refund',lineIndex:null,category:'Dining',merchant:'Fictional budget credit',date:'2026-11-19',source:'posted',cents:-1225}]:[]},
     {name:'Shopping',spentCents:0,pendingCents:server.pendingBudgetCategory==='Shopping'?1025:0,
      expectedCents:0,usedCents:server.pendingBudgetCategory==='Shopping'?1025:0,
      targetCents:2500,items:server.pendingBudgetCategory==='Shopping'?[{
       id:'fixture-pending',lineIndex:null,category:'Shopping',
       accountLabel:'Visa ••1234',editableNote:server.pendingBudgetNote,date:'2026-11-23',
       merchant:'Amazon',source:'pending',cents:1025}]:[]}]});
  json(404,{error:'Not found'});
 });
 server.pending=true;server.note='Household reminder';server.budgetCategory='Groceries';server.budgetNote='Household reminder';server.pendingBudgetCategory='Groceries';
 server.pendingBudgetNote='Possible Amazon: Pending purchase note with an unusually long item description that should truncate while Amazon remains legible';server.addSecond=false;server.writeCount=0;
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/categorize#'+token;
 let desktop,iphone;
 try{
  for(const [name,driver,options] of [
   ['Desktop Chromium',chromium,{viewport:{width:1200,height:900}}],
   ['iPhone WebKit',webkit,{viewport:{width:390,height:844},isMobile:true,hasTouch:true}]])
  {
   server.pending=true;server.note='Household reminder';server.budgetCategory='Groceries';server.budgetNote='Household reminder';server.pendingBudgetCategory='Groceries';
   server.pendingBudgetNote='Possible Amazon: Pending purchase note with an unusually long item description that should truncate while Amazon remains legible';server.addSecond=true;server.writeCount=0;server.changedElsewhere=false;server.rejectedStale=false;
   const browser=await driver.launch({headless:true});
   if(name.startsWith('Desktop'))desktop=browser;else iphone=browser;
   const context=await browser.newContext(options),page=await context.newPage();
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url);
   await page.getByRole('heading',{name:'Categorize',exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>{
    const s=getComputedStyle(document.documentElement);
    return [s.getPropertyValue('--ledger-pink').trim(),s.getPropertyValue('--ledger-green').trim()];
   }),[householdTheme.pink,householdTheme.green],name+': Lite uses the shared palette');
   assert.equal(await page.title(),'Ledger Lite · Categorize',name+': title uses product name');
   const version='palette-v2-'+householdTheme.pink.slice(1)+'-'+householdTheme.green.slice(1);
   assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'),
    '/ledger-icon.png?v='+version,name+': iOS Home Screen uses the selected pink/green icon');
   assert.equal(await page.locator('meta[name="apple-mobile-web-app-title"]').getAttribute('content'),
    'Ledger Lite',name+': Lite uses its own installed app title');
   assert.equal(await page.locator('link[rel="manifest"]').getAttribute('href'),
    '/lite.webmanifest?v='+version,name+': Lite has its own palette-versioned manifest');
   await page.waitForFunction(()=>document.querySelector('.brand-icon')?.complete&&
    document.querySelector('.brand-icon')?.naturalWidth===180);
   assert.equal(await page.locator('.brand-icon').evaluate(img=>img.naturalWidth),180,
    name+': header logo loads without Full Ledger sign-in');
   const manifest=await (await page.request.get(new URL('/lite.webmanifest',page.url()).href)).json();
   assert.equal(manifest.id,'/categorize');
   assert.equal(manifest.start_url,undefined,
    name+': install defaults to the Lite shared URL');
   assert.equal(new URL(page.url()).hash,'#'+token,
    name+': sharing fragment remains in the installed page URL');
   assert.equal(await page.locator('.brand').innerText(),'Ledger Lite',name+': compact brand uses product name');
   assert.equal(await page.locator('header > *').count(),2,name+': top bar contains only brand and Full link');
   assert.equal(await page.locator('header #count,header #lite-share-link,.mode-switch').count(),0,name+': no count, sharing or segmented switch in top bar');
   assert.equal(await page.locator('.review-heading h1').innerText(),'Categorize');
   assert.equal(await page.locator('#count').innerText(),'2 left');
   assert.equal(await page.getByText('Tap the category that fits best.').count(),0,name+': redundant review introduction removed');
   assert.equal(await page.locator('#lite-share-footer').isVisible(),false,name+': recipient has no owner sharing control');
   assert.equal(await page.getByText('Fictional purchase').count(),1);
    assert.match(await page.locator('#meta .refund-badge').innerText(),/Partially refunded.*12\.25/,
     name+': categorization shows partial refunds');
   assert.equal(await page.locator('#amount').innerText(),'$42.25',name+': partially refunded purchase remains an ordinary debit');
   assert.equal(await page.locator('#amount').evaluate(el=>getComputedStyle(el).color),'rgb(23, 38, 53)');
   server.showRefund=true;
   await page.locator('#reload').click();
   await page.locator('#review').getByText('Fictional refund',{exact:true}).waitFor();
   assert.equal(await page.locator('#amount').innerText(),'+$12.25',name+': refund credit has a plus sign');
   assert.equal(await page.locator('#amount').evaluate(el=>getComputedStyle(el).color),'rgb(24, 115, 59)',name+': refund credit is green');
   await page.getByRole('button',{name:'Skip for now'}).click();
   await page.locator('#review').getByText('Fictional purchase',{exact:true}).waitFor();
   assert.equal(await page.locator('#amount').innerText(),'$42.25');
   assert.equal(await page.locator('#amount').evaluate(el=>getComputedStyle(el).color),'rgb(23, 38, 53)',name+': debit resets the credit styling');
   server.showRefund=false;
   await page.locator('#reload').click();
   await page.waitForFunction(()=>document.querySelector('#count')?.textContent==='2 left');
   const skipPosition=()=>page.locator('#skip').evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,
     position:getComputedStyle(el.closest('.review-actions')).position,
     viewportHeight:window.innerHeight};
   });
   const firstSkip=await skipPosition();
   assert.equal(firstSkip.position,'fixed',
    name+': Skip is anchored to the viewport, not to changing card content');
   assert.ok(firstSkip.height>=44&&firstSkip.y>=0&&
    firstSkip.y+firstSkip.height<=firstSkip.viewportHeight,
    name+': Skip is an accessible visible bottom action');
   // Skip advances without writing a decision. Back from Budget and Refresh
   // restart at the first still-uncategorized purchase.
   await page.getByRole('button',{name:'Skip for now'}).click();
   await page.locator('#review').getByText('Fictional second purchase',{exact:true}).waitFor();
   await page.locator('#review-split').click();
   const reviewSplit=page.locator('#review [data-purchase-split-editor]');
   await reviewSplit.waitFor();
   assert.equal(await page.locator('#quick').isVisible(),false,name+': regular choices are replaced by inline split');
   assert.equal(await page.locator('dialog').count(),0,name+': no split pop-out');
   assert.equal(await reviewSplit.locator('.purchase-split-row').nth(0).locator('input[type=range]').count(),1);
   assert.equal(await reviewSplit.locator('.purchase-split-row').nth(1).locator('.purchase-split-remainder').count(),1);
   await reviewSplit.getByRole('button',{name:'Cancel',exact:true}).click();
   await reviewSplit.waitFor({state:'detached'});
   assert.equal(await page.locator('#quick').isVisible(),true);
   assert.equal(server.writeCount,0,name+': canceling the inline review split makes no write');
   const secondSkip=await skipPosition();
   assert.ok(Math.abs(secondSkip.x-firstSkip.x)<1&&
    Math.abs(secondSkip.y-firstSkip.y)<1&&
    Math.abs(secondSkip.width-firstSkip.width)<1,
    name+': Skip position does not move between purchases with different Notes');
   await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
   const scrolledSkip=await skipPosition();
   assert.ok(Math.abs(scrolledSkip.y-firstSkip.y)<1,
    name+': Skip stays fixed even while the review scrolls');
   await page.getByRole('button',{name:'Skip for now'}).click();
   await page.locator('#budget-reward').waitFor({state:'visible'});
   assert.equal(await page.locator('.reward-title').textContent(),'All done for now!',name+': all skipped receives the same neutral reward');
   await page.getByRole('heading',{name:'Our budget'}).waitFor();
   await page.waitForFunction(()=>document.querySelector('#budget-total')?.textContent?.includes('$92.50'));
   assert.equal(await page.locator('#empty,#budget-button').count(),0,name+': no intermediate completion screen');
   assert.equal(server.writeCount,0,name+': skipping the final item opens Budget without saving a decision');
   await page.getByRole('button',{name:'Back to categorizing'}).click();
   await page.locator('#review').getByText('Fictional purchase',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Skip for now'}).click();
   await page.locator('#review').getByText('Fictional second purchase',{exact:true}).waitFor();
   await page.locator('#reload').click();
   await page.locator('#review').getByText('Fictional purchase',{exact:true}).waitFor();
   assert.equal(server.writeCount,0,name+': Skip and Refresh never save categorization decisions');
   await page.getByRole('button',{name:'Skip for now'}).click();
   await page.locator('#review').getByText('Fictional second purchase',{exact:true}).waitFor();
   server.changedElsewhere=true;
   await page.getByRole('button',{name:'Groceries',exact:true}).click();
   await page.locator('#budget-reward').waitFor({state:'visible'});
   assert.ok(server.rejectedStale,name+': unrelated edit exercises fresh-view retry');
   assert.equal(server.writeCount,1,name+': mixed pass saves only the selected category');
   assert.equal(server.pending,true,name+': skipped item remains uncategorized');
   await page.getByRole('button',{name:'Back to categorizing'}).click();
   await page.locator('#review').getByText('Fictional purchase',{exact:true}).waitFor();
   assert.equal(await page.locator('#budget-reward').isVisible(),false,name+': reward disappears when returning to review');
   server.addSecond=false;
   await page.locator('#reload').click();
   // The previous purchase is already onscreen. Wait for the new GET to finish
   // before editing; otherwise a response can replace the note draft.
   await page.waitForFunction(()=>document.querySelector('#count')?.textContent==='1 left');
   await page.locator('#review').getByText('Fictional purchase',{exact:true}).waitFor();
   assert.equal(await page.locator('#shared-note').inputValue(),'Household reminder');
   await page.locator('#shared-note').fill('Reviewed together');
   await page.getByRole('button',{name:'Save note'}).click();
   await page.waitForFunction(()=>document.querySelector('#note-feedback')?.textContent==='Note saved');
   assert.equal(server.note,'Reviewed together','Editable note must persist before choosing a category');
   assert.equal(await page.locator('.note-entry').filter({hasText:'Fictional lunch bag'}).count(),1,
    name+': the Amazon product name remains visible as a note');
   assert.equal(await page.getByText('Possible Amazon: Fictional lunch bag').count(),0,
    name+': redundant Possible Amazon prefix is absent from the review note');
   assert.equal(await page.getByText('Amazon product details').count(),1);
   assert.equal(await page.locator('#possible').count(),0,
    name+': redundant Possible Amazon warning is removed from the review');
   assert.equal(await page.getByText('Possible Amazon item match. Check the item before using it to decide.').count(),0);
   assert.equal(await page.locator('.review-actions #skip').isVisible(),true,
    name+': the Skip action stays visible after note editing');
   // Measure actual visible duration independently of the Budget request.
   await page.evaluate(()=>{
    const reward=document.querySelector('#budget-reward');
    window.rewardTiming={start:null,fade:null};
    const observer=new MutationObserver(()=>{
     if(!reward.classList.contains('hide')&&window.rewardTiming.start===null)window.rewardTiming.start=performance.now();
     if(reward.classList.contains('reward-out')&&window.rewardTiming.fade===null){window.rewardTiming.fade=performance.now();observer.disconnect()}
    });
    observer.observe(reward,{attributes:true,attributeFilter:['class']});
   });
   let releaseBudget;
   const budgetGate=new Promise(resolve=>{releaseBudget=resolve});
   const delayBudget=async route=>{await budgetGate;await route.continue()};
   await page.route('**/api/share/budget',delayBudget);
   try{
    await page.getByRole('button',{name:'Groceries',exact:true}).click();
    await page.locator('#budget-reward').waitFor({state:'visible'});
    assert.equal(await page.locator('#reward-detail').textContent(),'Getting your budget ready…');
    assert.equal(await page.locator('#budget-total').textContent(),'Loading…');
    assert.equal(await page.locator('#budget-reward').evaluate(el=>getComputedStyle(el).pointerEvents),'none',name+': reward never blocks controls');
    assert.notEqual(await page.locator('.reward-house').evaluate(el=>getComputedStyle(el).animationName),'none');
    assert.equal(await page.locator('.reward-house').evaluate(el=>getComputedStyle(el).animationIterationCount),'infinite',name+': smooth native animation continues during a long load');
    assert.notEqual(await page.locator('.reward-arm').first().evaluate(el=>getComputedStyle(el).animationName),'none');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await page.locator('.reward-house').evaluate(el=>getComputedStyle(el).animationName),'none',name+': respects reduced motion');
    assert.equal(await page.locator('.reward-arm').first().evaluate(el=>getComputedStyle(el).animationName),'none');
    await page.emulateMedia({reducedMotion:'no-preference'});
   }finally{releaseBudget()}
   await page.getByRole('heading',{name:'Our budget'}).waitFor();
   await page.waitForFunction(()=>document.querySelector('#budget-total')?.textContent?.includes('$92.50')&&!document.querySelector('#budget-back')?.disabled);
   await page.unroute('**/api/share/budget',delayBudget);
   assert.equal(await page.locator('#budget-back').isEnabled(),true,name+': Budget is usable independently of reward duration');
   await page.locator('#budget-reward').waitFor({state:'hidden'});
   const timing=await page.evaluate(()=>window.rewardTiming);
   assert.ok(timing.start!==null&&timing.fade!==null&&timing.fade-timing.start>=3800,name+': reward stays visible for about four seconds before fading, measured '+(timing.fade-timing.start)+'ms');
   assert.equal(await page.locator('#empty,#budget-button').count(),0,name+': final category goes directly to Budget');
   await page.reload();
   await page.getByRole('heading',{name:'Our budget'}).waitFor();
   await page.waitForFunction(()=>document.querySelector('#budget-total')?.textContent?.includes('$92.50'));
   assert.equal(await page.locator('#budget-reward').isVisible(),false,name+': empty reload does not replay the reward');
   const fullLink=page.getByRole('link',{name:'Open full Ledger',exact:true});
   await page.getByRole('button',{name:'Back to categorizing'}).click();
   await page.waitForFunction(()=>document.querySelector('#budget-total')?.textContent?.includes('$92.50')&&!document.querySelector('#budget-back')?.disabled);
   assert.equal(await page.getByRole('heading',{name:'Our budget'}).isVisible(),true,name+': an empty queue returns directly to Budget');
   assert.equal(await fullLink.getAttribute('href'),'/',name+': Full switch has no bearer');
   assert.equal(await fullLink.isVisible(),true);
   // The same open tab should pick up fresh work when a recipient returns.
   server.pending=true;
   await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await page.locator('#review').getByText('Fictional purchase',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Groceries',exact:true}).click();
   await page.getByRole('heading',{name:'Our budget'}).waitFor();
   assert.equal(await fullLink.isVisible(),true,name+': Full switch stays visible in Budget');
   const budgetLink=page.locator('#open-ledger-after-budget');
   assert.equal(await budgetLink.getAttribute('href'),'/',name+': Budget retains a Full link');
   assert.equal(await budgetLink.isVisible(),true);
   await page.waitForFunction(()=>document.querySelector('#budget-total')?.textContent?.includes('$92.50'));
   assert.match(await page.locator('#budget-total').textContent(),/\$92\.50/);
   assert.match(await page.locator('#budget-rows').textContent(),/Groceries/);
   assert.equal(await page.locator('#budget-income-warning').isVisible(),false,name+': below both limits');
   server.historicalEdited=false;
   const prevMonth=page.getByRole('button',{name:'Previous month'}),nextMonth=page.getByRole('button',{name:'Next month'});
   const waitMonth=month=>page.waitForFunction(m=>document.querySelector('#budget-period').textContent===m&&!document.querySelector('#budget-back').disabled,month);
   await prevMonth.click();await waitMonth('October 2026');
   assert.equal(await page.locator('#budget-income-warning.yellow').isVisible(),true,name+': spending exceeds budget warning');
   await page.locator('.budget-breakdown summary').click();
   await page.getByRole('button',{name:'Edit Prior month purchase'}).click();
   await page.locator('.budget-edit-form select').selectOption('Dining');
   await page.locator('.budget-edit-form textarea').fill('Previous month correction');
   await page.locator('.budget-edit-form').getByRole('button',{name:'Save',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('#budget-error').textContent==='Saved');
   assert.equal(await page.locator('#budget-period').textContent(),'October 2026');
   assert.match(await page.locator('#budget-rows').textContent(),/Previous month correction/);
   await prevMonth.click();await waitMonth('September 2026');
   assert.equal(await page.locator('#budget-income-warning.red').isVisible(),true,name+': spending exceeds income warning');
   await prevMonth.click();await waitMonth('August 2026');assert.equal(await prevMonth.isDisabled(),true);
   for(const m of ['September 2026','October 2026','November 2026','December 2026','January 2027','February 2027']){
    await nextMonth.click();await waitMonth(m);
   }
   assert.equal(await nextMonth.isDisabled(),true);
   assert.equal(await page.locator('#budget-income-warning').isVisible(),false,name+': income warning clears when month changes');
   assert.equal(await page.locator('.budget-entry-main').evaluate(el=>el.tagName),'DIV');
   for(const m of ['January 2027','December 2026','November 2026']){
    await prevMonth.click();await waitMonth(m);
   }
   const underFill=page.locator('.budget-item:not(.over) .budget-meter > div').first();
   assert.equal(await underFill.evaluate(el=>getComputedStyle(el).backgroundColor),
    'rgb(64, 110, 86)',name+': under-budget bar uses the muted forest green');
   const breakdown=page.locator('.budget-breakdown');
   assert.equal(await breakdown.count(),1);
   assert.equal(await page.locator('.budget-entry:visible').count(),0,
    name+': detailed transactions are collapsed by default');
   await breakdown.locator('summary').click();
   assert.equal(await page.locator('.budget-entry:visible').count(),4,
    name+': category expands to source transactions');
   assert.match(await page.locator('.budget-entries').textContent(),/Fictional planned charge/);
   assert.match(await page.locator('.budget-entries').textContent(),/Expected/);
   assert.equal(await page.locator('.budget-edit-button').count(),0,
    name+': separate Edit buttons are removed from the budget list');
   const creditAmount=page.locator('.budget-entry').filter({hasText:'Fictional budget credit'}).locator('.budget-entry-amount');
   assert.equal(await creditAmount.innerText(),'+$12.25',name+': Budget inline category editor credit displays plus sign');
   assert.equal(await creditAmount.evaluate(el=>getComputedStyle(el).color),'rgb(24, 115, 59)');
   const postedRow=page.locator('.budget-entry').filter({hasText:'Fictional purchase'});
   const pendingRow=page.locator('.budget-entry').filter({hasText:'Amazon'});
   const expectedRow=page.locator('.budget-entry').filter({hasText:'Fictional planned charge'});
   assert.match(await postedRow.locator('.refund-badge').innerText(),/Partially refunded.*12\.25/,
     name+': shared Budget shows partial refunds');
    const postedTrigger=postedRow.locator('.budget-entry-main');
   const postedHeading=postedRow.locator('.budget-entry-heading');
   assert.equal(await postedHeading.locator('.budget-entry-name').textContent(),
    'Fictional purchase',name+': merchant remains primary on the first line');
   assert.equal(await postedHeading.locator('.budget-entry-note').textContent(),
    '· Household reminder',name+': saved note is previewed beside merchant');
   assert.equal(await postedHeading.evaluate(el=>{
    const merchant=el.querySelector('.budget-entry-name').getBoundingClientRect();
    const note=el.querySelector('.budget-entry-note').getBoundingClientRect();
    return Math.abs(merchant.top-note.top)<10&&note.width>20;
   }),true,name+': note preview is inline and visible on a narrow phone');
   // A long Amazon Note must not squeeze the actual merchant into "A…".
   // Check geometry, not just the underlying DOM text, on mobile and desktop.
   assert.equal(await pendingRow.locator('.budget-entry-name').textContent(),'Amazon',
    name+': correct bank-provided merchant name remains Amazon');
   const amazonLayout=await pendingRow.locator('.budget-entry-heading').evaluate(el=>{
    const merchant=el.querySelector('.budget-entry-name');
    const note=el.querySelector('.budget-entry-note');
    const m=merchant.getBoundingClientRect(), n=note.getBoundingClientRect();
    return {merchantWidth:m.width,merchantScroll:merchant.scrollWidth,
     noteWidth:n.width,sameLine:Math.abs(m.top-n.top)<10};
   });
   assert.ok(amazonLayout.merchantScroll<=amazonLayout.merchantWidth+1,
    name+': Amazon is fully rendered, not clipped to A…');
   assert.ok(amazonLayout.noteWidth>15&&amazonLayout.sameLine,
    name+': note is visible next to the full Amazon merchant on a phone');
   assert.equal(await pendingRow.locator('.budget-entry-note').textContent(),
    '· Pending purchase note with an unusually long item description that should truncate while Amazon remains legible',name+': pending preview removes only the redundant Amazon label');
   assert.equal(await pendingRow.locator('.budget-entry-note').getAttribute('title'),
    'Pending purchase note with an unusually long item description that should truncate while Amazon remains legible',name+': tooltip also omits the redundant label');
   assert.equal(await expectedRow.locator('.budget-entry-note').count(),0,
    name+': expected forecast without personal Note has no placeholder');
   assert.equal(await postedTrigger.evaluate(el=>el.tagName),'BUTTON',
    name+': the whole posted transaction is a native button');
   assert.equal(await pendingRow.locator('.budget-entry-main').evaluate(el=>el.tagName),'BUTTON',
    name+': the whole pending transaction is editable');
   assert.equal(await expectedRow.locator('button').count(),0,
    name+': a predicted future expense has no edit action');
   assert.equal(await postedTrigger.getAttribute('aria-expanded'),'false');
   assert.ok(await postedTrigger.evaluate(el=>el.getBoundingClientRect().height)>=44,
    name+': complete row has an accessible touch target');
   await postedRow.locator('.budget-entry-amount').click();
   assert.equal(await postedTrigger.getAttribute('aria-expanded'),'true',
    name+': tapping the amount opens the whole transaction editor');
   assert.ok(await page.locator('.budget-edit-form').isVisible());
   assert.equal(await page.locator('[data-budget-account]').textContent(),'Account / card: Everyday Checking');
   await postedTrigger.click();
   assert.equal(await postedTrigger.getAttribute('aria-expanded'),'false',
    name+': tapping the same row again closes its editor');
   assert.equal(await page.locator('.budget-edit-form').count(),0);
   await postedTrigger.focus();
   await page.keyboard.press('Enter');
   assert.equal(await postedTrigger.getAttribute('aria-expanded'),'true',
    name+': keyboard Enter opens the editor too');
   await page.locator('.budget-edit-form button.secondary').click();
   assert.equal(await postedTrigger.getAttribute('aria-expanded'),'false',
    name+': Cancel closes the inline editor');
   await postedTrigger.click();
   assert.equal(await page.locator('.budget-edit-form select').isVisible(),true,
    name+': category field appears when Edit is tapped');
   assert.equal(await page.locator('.budget-edit-form textarea').isVisible(),true,
    name+': Notes field appears alongside category');
   assert.equal(await page.locator('.budget-edit-form select').evaluate(el=>document.activeElement===el),false,
    name+': opening Edit must not focus and auto-open the native category picker');
   assert.equal(await page.locator('.budget-edit-form select').inputValue(),'Groceries',
    name+': existing category stays selected until user changes it');
   await page.locator('.budget-edit-form select').selectOption('Dining');
   await page.locator('.budget-edit-form textarea').fill('Corrected purchase note');
   await page.locator('.budget-edit-form button.primary').click();
   await page.waitForFunction(()=>document.querySelector('#budget-error')?.textContent==='Saved');
   assert.equal(server.budgetCategory,'Dining');
   assert.equal(server.budgetNote,'Corrected purchase note');
   await page.locator('.budget-item.over .budget-meter > div').waitFor();
   assert.equal(await page.locator('.budget-item.over .budget-entry-note').textContent(),
    '· Corrected purchase note',
    name+': editing a note immediately updates the preview after saving');
   const overFill=page.locator('.budget-item.over .budget-meter > div');
   assert.equal(await overFill.evaluate(el=>getComputedStyle(el).backgroundColor),
    'rgb(231, 175, 192)',name+': over-budget bar uses the calm pastel pink');
   assert.equal(await page.locator('.budget-item.over .budget-head').textContent().then(x=>x.includes('Dining')),
    true,name+': an over-budget category—not the whole Budget—gets pink');
   assert.equal(await page.locator('.budget-item.over .budget-boom').textContent(),'💥',
    name+': explosion emoji appears on over-budget categories');
   assert.equal(await page.locator('.budget-item.over .budget-head-amount')
    .evaluate(el=>el.firstElementChild?.classList.contains('budget-boom')&&
     el.lastElementChild?.tagName==='STRONG'),true,
    name+': explosion is immediately to the left of the dollar amount');
   assert.equal(await page.locator('.budget-item:not(.over) .budget-boom').count(),0,
    name+': no explosion on under-budget categories');
   assert.equal(await page.locator('.budget-item.over .budget-breakdown').evaluate(el=>el.open),
    true,name+': newly selected category stays expanded after saving');
   assert.match(await page.locator('.budget-item.over .budget-entries').textContent(),/Fictional purchase/);
   await page.locator('.budget-entry').filter({hasText:'Amazon'})
    .locator('.budget-entry-date').click();
   assert.equal(await page.locator('.budget-edit-form').count(),1,
    name+': tapping pending row opens exactly one editor');
   assert.equal(await page.locator('.budget-edit-form select').inputValue(),'Groceries',
    name+': pending edit opens its existing category');
   assert.equal(await page.locator('.budget-edit-form textarea').inputValue(),'Pending purchase note with an unusually long item description that should truncate while Amazon remains legible',
    name+': pending note remains editable');
   await page.locator('.budget-edit-form .purchase-split-trigger').click();
   const budgetSplit=page.locator('.budget-edit-form [data-purchase-split-editor]');
   await budgetSplit.waitFor();
   assert.equal(await page.locator('.budget-edit-form > select').isDisabled(),true);
   await budgetSplit.getByRole('button',{name:'Cancel',exact:true}).click();
   await budgetSplit.waitFor({state:'detached'});
   assert.equal(await page.locator('.budget-edit-form > select').isDisabled(),false);
   await page.locator('.budget-edit-form select').selectOption('Shopping');
   await page.locator('.budget-edit-form textarea').fill('Corrected pending note');
   await page.locator('.budget-edit-form button.primary').click();
   await page.locator('.budget-item[data-category="Shopping"] .budget-entry').waitFor();
   assert.equal(server.pendingBudgetCategory,'Shopping',
    name+': pending category saved without modifying bank amounts');
   assert.equal(server.pendingBudgetNote,'Corrected pending note');
   assert.equal(await page.locator('.budget-item[data-category="Shopping"] .budget-entry-note').textContent(),
    '· Corrected pending note',
    name+': pending edit also refreshes the preview');
   assert.equal(await page.locator('.budget-item').filter({hasText:'Shopping'}).locator('.budget-breakdown').evaluate(el=>el.open),true,
    name+': edited pending purchase is visible in its new category');
   assert.equal(await page.locator('.budget-entry').filter({hasText:'Amazon'})
    .locator('.budget-entry-main[aria-expanded="false"]').count(),1,
    name+': the saved pending row returns to the collapsed state');
   assert.equal(await page.locator('.budget-item.over .budget-boom').count(),1,
    name+': over-budget warning survives pending edits');
   assert.equal(await page.getByRole('button',{name:'Back to categorizing'}).count(),1);
   assert.equal(await page.locator('body').evaluate(el=>el.scrollWidth<=window.innerWidth),true,
    name+': no horizontal scrolling in the shared budget');
   await fullLink.click();
   await page.getByRole('heading',{name:'Ledger sign-in required'}).waitFor();
   assert.equal(new URL(page.url()).pathname,'/login',
    name+': unauthenticated full app opens sign-in, not a private bank screen');
   assert.equal(new URL(page.url()).hash,'',
    name+': the share token must never be forwarded to full Ledger');
   assert.deepEqual(errors,[],name+': no browser errors while categorizing and viewing budget');
   await context.close();
   // Signed-in owner can use Lite directly, without creating a share link.
   server.pending=true;
   const ownerContext=await browser.newContext(options);
   await ownerContext.addCookies([{name:'fictional-owner-session',value:'1',
    domain:'127.0.0.1',path:'/'}]);
   const ownerPage=await ownerContext.newPage();
   await ownerPage.goto(url.split('#')[0]);
   await ownerPage.getByRole('heading',{name:'Categorize',exact:true}).waitFor();
   assert.equal(await ownerPage.getByRole('link',{name:'Manage sharing'}).isVisible(),true,
    name+': owner can manage permanent sharing outside the top bar');
   assert.equal(await ownerPage.locator('header > *').count(),2,
    name+': owner header remains compact');
   await ownerContext.close();
  }
  console.log('PASS spouse completion Budget navigation and phone layouts in Chromium and WebKit');
 }finally{
  await desktop?.close();await iphone?.close();
  await new Promise(resolve=>server.close(resolve));
 }
})();
