'use strict';
// Automatic sync uses existing signed-in browser sessions. No Amazon password,
// cookie, order CSV, bank data or Ledger session secret is persisted here.
const AMAZON_URL='https://www.amazon.com/cpe/yourpayments/transactions';
const AMAZON_ACCESS='https://www.amazon.com/*';
const ALARM='ledger-amazon-every-six-hours';
const PERIOD_MINUTES=360;
// A mobile browser can suspend the MV3 worker. Persist the current run, not
// just a timestamp, so its popup never mistakes an attempt for a completed save.
const MAX_RUN_MS=8*60*1000;
// Orion may spoof a desktop UA. Manual mode comes from the popup display,
// never from the extension service worker's user agent.
const IS_IOS=typeof navigator!=='undefined'&&/iPhone|iPad|iPod/i.test(navigator.userAgent||'');
const MOBILE_ORDERS=8;
function bounded(promise,ms,reason){
 let timer;
 return Promise.race([promise,new Promise((_,reject)=>{
  timer=setTimeout(()=>reject(Error(reason)),ms);
 })]).finally(()=>clearTimeout(timer));
}
let running=null;
const paymentsPage=url=>/^https:\/\/www\.amazon\.com\/cpe\/yourpayments\/transactions\/?(?:\?|$)/i.test(url||'');
const amazonPage=url=>/^https:\/\/(?:[a-z0-9-]+\.)?amazon\.com\//i.test(url||'')&&
 /\/(?:your-orders|gp\/your-account\/order-history|gp\/your-account\/order-details|gp\/digital\/your-account\/order-summary\.html)/i.test(new URL(url).pathname);
function ledgerOrigin(value){
 try{
  const u=new URL(value);
  if(u.username||u.password||u.search||u.hash||u.pathname!=='/')return null;
  return u.protocol==='https:'||
   u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)?u.origin:null;
 }catch{return null}
}
// Subscribe BEFORE checking tab.status: a fast browser page can finish
// between get() and onUpdated registration, otherwise waiting 30 seconds.
// Every completion, close and timeout removes the listener exactly once.
async function loaded(tabId,timeoutMs=30000){
 return new Promise((resolve,reject)=>{
  let finished=false,timer=null;
  const finish=(error,tab)=>{
   if(finished)return;
   finished=true;
   if(timer!==null)clearTimeout(timer);
   chrome.tabs.onUpdated.removeListener(listener);
   if(error)reject(error);else resolve(tab);
  };
  function listener(id,change,tab){
   if(id===tabId&&(change.status==='complete'||tab?.status==='complete'))
    finish(null,tab);
  }
  timer=setTimeout(()=>finish(Error('An order or Ledger page did not finish loading.')),
   timeoutMs);
  chrome.tabs.onUpdated.addListener(listener);
  Promise.resolve().then(()=>chrome.tabs.get(tabId)).then(tab=>{
   if(!tab)finish(Error('Browser page closed before it finished loading.'));
   else if(tab.status==='complete')finish(null,tab);
  }).catch(()=>finish(Error('Browser page unavailable. Check that the tab is still open.')));
 });
}
async function scanTab(tabId){
 await chrome.scripting.executeScript({target:{tabId},files:['scraper.js']});
 const response=await chrome.scripting.executeScript({target:{tabId},
  func:()=>globalThis.LedgerAmazonScraper.scan()});
 const scanned=response?.[0]?.result;
 if(!scanned||typeof scanned.csv!=='string'||!scanned.items||
    scanned.csv.length>6*1024*1024)
  throw Error('No usable Amazon orders found. Check Amazon sign-in or use the ZIP importer.');
 return scanned;
}
async function manualPreview(tabId,origin){
 const tab=await chrome.tabs.get(tabId);
 if(!amazonPage(tab.url))throw Error('Open Amazon Your Orders before syncing.');
 const scan=await scanTab(tabId);
 const dest=await chrome.tabs.create({url:origin+'/amazon-import',active:false});
 const ready=await loaded(dest.id);
 if(!ready.url||new URL(ready.url).origin!==origin||
    new URL(ready.url).pathname!=='/amazon-import'){
  await chrome.tabs.update(dest.id,{active:true});
  throw Error('Sign in to Ledger in the new tab, then try Sync again.');
 }
 const result=await chrome.scripting.executeScript({target:{tabId:dest.id},
  func:(csv,counts)=>{
   const input=document.getElementById('file'),save=document.getElementById('import');
   if(!input||!save)return false;
   const transfer=new DataTransfer();
   transfer.items.add(new File([csv],'Amazon-browser-sync.csv',{type:'text/csv'}));
   input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
   const notice=document.createElement('p');
   notice.id='amazon-browser-sync-note';
   notice.textContent='Browser sync: '+counts.items+' single-item purchases from '+counts.pages+
    ' pages; '+counts.skipped+' uncertain orders skipped. Review and select Import and save.';
   notice.style.fontWeight='600';
   input.closest('section')?.insertBefore(notice,input.closest('label')||input);
   save.focus();
   return true;
  },args:[scan.csv,{items:scan.items,pages:scan.pages,skipped:scan.skipped}]});
 if(result?.[0]?.result!==true)throw Error('Ledger import page unavailable. Sign in and retry.');
 await chrome.tabs.update(dest.id,{active:true});
 return {items:scan.items,pages:scan.pages,skipped:scan.skipped};
}
// Runs in the already authenticated Ledger origin, not the extension origin.
// Ledger's own revision header and existing importer enforce durable save,
// manual-override protection and idempotent bank transaction matching.
async function importAutomatically(tabId,csv){
 const r=await chrome.scripting.executeScript({target:{tabId},
  func:async text=>{
   const auth=await fetch('/api/ledger/amazon-review',{credentials:'same-origin',cache:'no-store'});
   if(!auth.ok)throw Error('Sign in to private Ledger in this browser to resume auto sync.');
   const revision=auth.headers.get('x-ledger-revision');
   if(!revision)throw Error('Ledger revision unavailable. Sign in and retry.');
   const upload=await fetch('/api/ledger/amazon-import',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/octet-stream',
     'X-Pilot-Action':'1','X-Amazon-Filename':encodeURIComponent('Amazon-browser-sync.csv'),
     'X-Amazon-Dry-Run':'0','X-Ledger-Revision':revision},
    body:new Blob([text],{type:'text/csv'})
   });
   let body={};try{body=await upload.json()}catch{}
   if(!upload.ok)throw Error(
    upload.status===409?'Ledger was updated while syncing. Retry after refresh.':
    upload.status===401?'Sign in to private Ledger to resume automatic sync.':
    typeof body.error==='string'?body.error.slice(0,140):'Amazon import did not save.');
   return {applied:Number(body.applied||0),notes:Number(body.notesReady||0),
    categories:Number(body.confidentCategories||0)};
  },args:[csv]});
 const result=r?.[0]?.result;
 if(!result||!Number.isFinite(result.applied))throw Error('Ledger did not confirm the Amazon import.');
 return result;
}
// Only the real signed-in Transactions page can supply payment amounts.
// Open order details separately for product titles, never substitute totals.
async function paymentScan(tabId,{scrollToLoad=false}={}){
 await chrome.scripting.executeScript({target:{tabId},files:['payment-scraper.js']});
 const result=await chrome.scripting.executeScript({target:{tabId},
  func:async shouldScroll=>{
   let report=null,last='',stable=0;
   // A newly opened background Payments tab can lazy-load only the first
   // few entries. Scroll only the TEMPORARY tab (never owner's open tabs)
   // and allow the list to settle before claiming completion.
   for(let n=0;n<(shouldScroll?20:12);n++){
    if(shouldScroll){
     const root=document.scrollingElement||document.documentElement;
     if(root&&root.scrollHeight>root.clientHeight){
      root.scrollTop=root.scrollHeight;
      if(typeof window.scrollTo==='function')window.scrollTo(0,root.scrollHeight);
     }
    }
    report=globalThis.LedgerAmazonPayments.scanPayments(document);
    const signature=[report.rows.length,report.visibleCharges,
     report.unparsedVisibleCharges,report.ambiguousCharges,
     report.refunds?.length||0,report.visibleRefunds||0,report.unparsedVisibleRefunds||0].join('|');
    stable=signature===last?stable+1:0;
    last=signature;
    if(n>=(shouldScroll?4:2)&&stable>=(shouldScroll?3:2)&&report.complete)break;
    await new Promise(resolve=>setTimeout(resolve,500));
   }
   return report;
  },args:[scrollToLoad]});
 const scan=result?.[0]?.result;
 if(scan?.unparsedVisibleCharges||scan?.unparsedVisibleRefunds)
  throw Error('Amazon Payments has unreadable charge/refund entries ('+
   Number(scan.unparsedVisibleCharges||0)+' charges, '+
   Number(scan.unparsedVisibleRefunds||0)+' refunds). No changes saved. Inspect the Transactions list.');
 if(!scan?.complete||!Array.isArray(scan.rows)||!Array.isArray(scan.refunds)||
    !scan.rows.length&&!scan.refunds.length)
  throw Error('Amazon Payments was incomplete or had no readable settlements. Check sign-in and Transactions. No changes saved.');
 if(scan.rows.length+scan.refunds.length>100)throw Error('Amazon Payments reported too many transactions for a safe sync.');
 return scan;
}
// Accumulate verified rows across dedicated-tab history pages. Never treat a
// stable first page or missing Next control as verified date-range coverage.
async function paymentHistory(tabId,floor,withinTime){
 const rows=new Map(),refunds=new Map(),reviews=new Map();
 let pages=0,coverage=false,last='',stop='No additional payment page verified';
 const key=p=>[p.kind,p.transactionDate,p.amountCents,(p.orderIds||[p.orderId]).join('|')].join('|');
 let scan,visibleCharges=0,visibleRefunds=0;
 for(let n=0;n<12;n++){
  withinTime();
  const page=await paymentScan(tabId,{scrollToLoad:true});
  const signature=JSON.stringify([...page.rows,...page.refunds].map(key).sort());
  if(signature===last){stop='Payment page did not advance';break;}
  last=signature;pages++;
  for(const row of page.rows)rows.set(key(row),row);
  for(const row of page.refunds)refunds.set(key(row),row);
  for(const item of page.reviewDetails||[])reviews.set(JSON.stringify(item),item);
  visibleCharges=Math.max(visibleCharges,page.visibleCharges||0);
  visibleRefunds=Math.max(visibleRefunds,page.visibleRefunds||0);
  scan=page;
  const all=[...rows.values(),...refunds.values()];
  if(all.some(row=>row.transactionDate<=floor)){coverage=true;stop='Requested date range reached';break;}
  if(all.length>=100){stop='100-payment safety limit reached';break;}
  if(n===11){stop='12-page safety limit reached';break;}
  const advanced=await chrome.scripting.executeScript({target:{tabId},func:()=>{
   const control=globalThis.LedgerAmazonPayments.nextControl(document);
   if(!control)return false;
   control.click();return true;
  }});
  if(!advanced?.[0]?.result)break;
  await new Promise(resolve=>setTimeout(resolve,1500));
  const ready=await loaded(tabId,15000);
  if(!paymentsPage(ready.url))throw Error('Amazon left the Payments page. No Notes were changed.');
 }
 if(!scan)throw Error('No readable Amazon payment page');
 const all=[...rows.values(),...refunds.values()].sort((a,b)=>b.transactionDate.localeCompare(a.transactionDate));
 if(all.length>100){coverage=false;stop='100-payment safety limit reached';}
 const selected=all.slice(0,100);
 return {...scan,rows:selected.filter(p=>p.kind==='charge'||p.kind==='authorization'),refunds:selected.filter(p=>p.kind==='refund'),
  pages,coverage,coverageReason:stop,oldest:all.at(-1)?.transactionDate||'',
  visibleCharges:Math.max(visibleCharges,[...rows.values()].filter(p=>p.kind==='charge').length),visibleRefunds:Math.max(visibleRefunds,refunds.size),
  ambiguousCharges:reviews.size,reviewDetails:[...reviews.values()].slice(0,40),
  combinedCharges:selected.filter(p=>p.orderIds).length};
}
async function missingNoteTargets(tabId){
 try{
  const out=await chrome.scripting.executeScript({target:{tabId},func:async()=>{
   const response=await fetch('/api/ledger/amazon-review',{credentials:'same-origin',cache:'no-store'});
   if(!response.ok)return [];
   const body=await response.json();
   return Array.isArray(body.browserTargets)?body.browserTargets:[];
  }});
  return Array.isArray(out?.[0]?.result)?out[0].result:[];
 }catch{return [];}
}
function prioritizePayments(rows,targets){
 const gap=(a,b)=>Math.round((Date.parse(a+'T12:00:00Z')-Date.parse(b+'T12:00:00Z'))/86400000);
 const relevant=p=>targets.some(t=>t.amountCents===p.amountCents&&
  gap(t.date,p.transactionDate)>=-2&&gap(t.date,p.transactionDate)<=10);
 return [...rows].sort((a,b)=>Number(relevant(b))-Number(relevant(a))||
  b.transactionDate.localeCompare(a.transactionDate));
}
// Optional owner-initiated search. Only the missing dollar amount is sent
// to Amazon's existing search field; never the bank date, account, or ID.
// Search is never called by scheduled checks. Unverified search UI is not
// evidence of a missing payment. Only explicitly parsed rows are merged.
async function searchAmount(tabId,cents){
 const out=await bounded(chrome.scripting.executeScript({target:{tabId},
  func:async amount=>{
   const field=document.querySelector('input[aria-label="Search by amount, order ID, or descriptor"]');
   if(!field||field.disabled||!field.getClientRects().length)return {available:false,rows:[],refunds:[]};
   const query=(amount/100).toFixed(2);
   const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set;
   if(!setter)return {available:false,rows:[],refunds:[]};
   const read=()=>globalThis.LedgerAmazonPayments.scanPayments(document);
   const signature=r=>JSON.stringify([...r.rows,...r.refunds].map(p=>[p.kind,p.orderId,p.transactionDate,p.amountCents]));
   const before=signature(read());
   setter.call(field,query);
   field.dispatchEvent(new Event('input',{bubbles:true}));
   field.dispatchEvent(new Event('change',{bubbles:true}));
   let last='',stable=0,rows=[],refunds=[],changed=false;
   for(let n=0;n<16;n++){
    await new Promise(resolve=>setTimeout(resolve,500));
    if(field.value!==query)return {available:false,rows:[],refunds:[]};
    const page=read(),sig=signature(page);
    changed=changed||sig!==before;
    stable=sig===last?stable+1:0;last=sig;
    if(page.complete&&changed){
     rows=page.rows.filter(p=>p.amountCents===amount);
     refunds=page.refunds.filter(p=>p.amountCents===amount);
     if(n>=3&&stable>=2&&(rows.length||refunds.length))break;
    }
   }
   return {available:true,rows,refunds,changed};
  },args:[cents]}),12000,'Amazon amount search did not finish');
 return out?.[0]?.result||{available:false,rows:[],refunds:[]};
}
function mergeObservedPayments(base,more){
 const key=p=>[p.kind,p.transactionDate,p.amountCents,(p.orderIds||[p.orderId]).join('|')].join('|');
 const all=new Map(base.map(p=>[key(p),p]));
 for(const p of more)if(!all.has(key(p))&&all.size<100)all.set(key(p),p);
 return [...all.values()];
}
async function readOrderTitles(orderId){
 let tab=null;
 try{
  tab=await chrome.tabs.create({
   url:'https://www.amazon.com'+(orderId.startsWith('D01-')?'/gp/digital/your-account/order-summary.html':'/gp/your-account/order-details')+'?orderID='+encodeURIComponent(orderId),
   active:false
  });
  // One slow order must not consume the whole scan budget; unreadable
  // details remain incomplete evidence and never generate guessed Notes.
  const ready=await loaded(tab.id,11000);
  if(!amazonPage(ready.url))return [];
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['payment-scraper.js']});
  const result=await chrome.scripting.executeScript({target:{tabId:tab.id},
   func:async id=>{
    for(let n=0;n<8;n++){
     const titles=globalThis.LedgerAmazonPayments.scanOrder(document,id);
     if(titles.length)return titles;
     await new Promise(resolve=>setTimeout(resolve,350));
    }
    return [];
   },args:[orderId]});
  return Array.isArray(result?.[0]?.result)?result[0].result:[];
 }catch{return []}finally{
  if(tab)try{await chrome.tabs.remove(tab.id)}catch{}
 }
}
// Keep mobile order reads in the foreground Amazon page. A same-origin fetch
// avoids opening many inactive tabs that Orion may never load. Failure returns
// no titles and cannot produce an invented match.
async function readOrderTitlesOnPage(tabId,orderId){
 try{
  const response=await chrome.scripting.executeScript({target:{tabId},
   func:async id=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),4000);
    try{
     const url=(id.startsWith('D01-')?'/gp/digital/your-account/order-summary.html':'/gp/your-account/order-details')+'?orderID='+encodeURIComponent(id);
     const response=await fetch(url,{credentials:'same-origin',cache:'no-store',
      signal:controller.signal});
     if(!response.ok)return [];
     const html=await response.text();
     if(html.length>1500000)return [];
     const parsed=new DOMParser().parseFromString(html,'text/html');
     return globalThis.LedgerAmazonPayments.scanOrder(parsed,id);
    }catch{return []}finally{clearTimeout(timer)}
   },args:[orderId]});
  return Array.isArray(response?.[0]?.result)?response[0].result:[];
 }catch{return []}
}
async function importPayments(tabId,payments){
 const r=await chrome.scripting.executeScript({target:{tabId},
  func:async report=>{
   const auth=await fetch('/api/ledger/amazon-review',{credentials:'same-origin',cache:'no-store'});
   if(!auth.ok)throw Error('Sign in to private Ledger before syncing Amazon.');
   const revision=auth.headers.get('x-ledger-revision');
   if(!revision)throw Error('Ledger revision unavailable. Sign in and retry.');
   const response=await fetch('/api/ledger/amazon-browser-import',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Pilot-Action':'1',
     'X-Ledger-Revision':revision},
    body:JSON.stringify({payments:report})
   });
   let body={};try{body=await response.json()}catch{}
   if(!response.ok)throw Error(
    response.status===409?'Ledger changed during sync. Retry Sync now.':
    response.status===401?'Sign in to private Ledger and retry.':
    String(body.error||'Amazon payment import was not saved.').slice(0,170));
   return body;
  },args:[payments]});
 const out=r?.[0]?.result;
 if(!out||!Number.isFinite(out.paymentRows)||out.tinyFishAutomaticDisabled!==true)
  throw Error('Ledger did not confirm the payment import.');
 return out;
}
async function automaticSync(origin,reportStage=async()=>{},deadline=Date.now()+MAX_RUN_MS,{mobile=false,searchMissing=false}={}){
 let amazonTab=null,ledgerTab=null,ownAmazonTab=false,ownLedgerTab=false;
 const withinTime=()=>{
  if(Date.now()>deadline)throw Error('Amazon scan exceeded eight minutes before saving. No new Notes were confirmed. Review Amazon sign-in or use the ZIP importer.');
 };
 try{
  if(mobile){
   const [focused]=await bounded(chrome.tabs.query({active:true,currentWindow:true}),6000,
    'Orion did not identify the visible Amazon tab. No Notes were changed.');
   if(!focused||!paymentsPage(focused.url)){
    await reportStage('Open Amazon Payments in the foreground, then reopen the extension.');
    await bounded(chrome.tabs.create({url:AMAZON_URL,active:true}),10000,
     'Orion could not open Amazon Payments. Open it yourself, then retry.');
    return {actionRequired:'Amazon Payments opened. Let the Transactions list appear, then reopen the extension and tap Sync now. The scan has not started and no Notes were changed.'};
   }
   amazonTab=focused;
   // On iOS, the signed-in Ledger tab must already exist. Never create a
   // second hidden tab and silently wait for the mobile browser to load it.
   const existing=await bounded(chrome.tabs.query({}),6000,
    'Orion could not find the open Ledger tab. No Notes were changed.');
   ledgerTab=existing.find(tab=>{
    try{return new URL(tab.url).origin===origin}catch{return false}
   })||null;
   if(!ledgerTab)return {actionRequired:
    'Open your signed-in Ledger site in another Orion tab, return to the Amazon Payments tab, and tap Sync now. No Notes were changed.'};
   await reportStage('Foreground scan: reading visible Amazon Payments…');
  }else{
   await reportStage('Opening Amazon Payments history in a dedicated tab…');
   amazonTab=await chrome.tabs.create({url:AMAZON_URL,active:searchMissing===true});
   ownAmazonTab=true;
   const page=await loaded(amazonTab.id);
   if(!paymentsPage(page.url))throw Error(
    'Amazon needs sign-in or verification. Open Your Payments → Transactions and retry.');
  }
  const coverageFloor=new Date(Date.now()-47*86400000).toISOString().slice(0,10);
  const scan=mobile?await bounded(paymentScan(amazonTab.id),18000,
   'Orion did not finish reading visible Amazon Payments. No Notes were changed.'):
   await paymentHistory(amazonTab.id,coverageFloor,withinTime);
  if(mobile){
   scan.oldest=[...scan.rows,...scan.refunds].map(p=>p.transactionDate).sort()[0]||'';
   scan.coverage=!!scan.oldest&&scan.oldest<=coverageFloor;
   scan.coverageReason=scan.coverage?'Requested date range reached':'Foreground page only';
   scan.pages=1;
  }
  withinTime();
  await reportStage('Read '+scan.rows.length+' charges and '+
   (scan.refunds?.length||0)+' credited refunds. Checking linked products…');
  // Only submit and request details for the payment date range accepted
  // by the private importer; older visible Amazon history must not reject
  // the entire run because its diagnostic-only rows fall outside 47 days.
  const floor=new Date(Date.now()-47*86400000).toISOString().slice(0,10),
   ceiling=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  let eligibleRows=[...scan.rows,...(scan.refunds||[])].filter(p=>
    p.transactionDate>=floor&&p.transactionDate<=ceiling);
  let targets=[],searchAttempts=0,searchRecovered=0,searchUnavailable=0;
  if(!mobile){
   ledgerTab=await chrome.tabs.create({url:origin+'/amazon-import',active:false});
   ownLedgerTab=true;
   const ready=await loaded(ledgerTab.id);
   if(!ready.url||new URL(ready.url).origin!==origin||
      new URL(ready.url).pathname!=='/amazon-import')
    throw Error('Sign in to your private Ledger in this browser, then retry.');
   targets=await missingNoteTargets(ledgerTab.id);
   if(searchMissing===true){
    const amounts=[...new Set(targets.filter(t=>Number.isSafeInteger(t.amountCents)&&t.amountCents>0&&
     !eligibleRows.some(p=>p.kind!=='refund'&&p.amountCents===t.amountCents&&
      Math.abs(Date.parse(t.date)-Date.parse(p.transactionDate))<=2*86400000)).map(t=>t.amountCents))].slice(0,12);
    for(const cents of amounts){
     withinTime();searchAttempts++;
     await reportStage('Searching Amazon for missing amount '+searchAttempts+' of '+amounts.length+'…');
     try{
      const result=await searchAmount(amazonTab.id,cents);
      if(!result.available||!result.changed){searchUnavailable++;continue;}
      const more=[...(result.rows||[]),...(result.refunds||[])].filter(p=>
       p.amountCents===cents&&p.transactionDate>=floor&&p.transactionDate<=ceiling);
      const count=eligibleRows.length;
      eligibleRows=mergeObservedPayments(eligibleRows,more);
      searchRecovered+=eligibleRows.length-count;
     }catch{searchUnavailable++;}
    }
   }
  }
  if(!eligibleRows.length)throw Error('No verified Amazon payments within the last 47 days.');
  const maxOrders=mobile?MOBILE_ORDERS:30,
   ordered=prioritizePayments(eligibleRows.filter(p=>p.kind==='charge'||p.kind==='authorization'),targets),
   ids=[...new Set(ordered.flatMap(p=>p.orderIds||[p.orderId]))].slice(0,maxOrders),
   titles=new Map();
  // Sequential, limited page loads avoid a burst of Amazon requests. If
  // order details are unreadable we record incomplete, never invent titles.
  for(let n=0;n<ids.length;n++){
   withinTime();
   await reportStage('Checking order details '+(n+1)+' of '+ids.length+'…');
   titles.set(ids[n],mobile?await bounded(readOrderTitlesOnPage(amazonTab.id,ids[n]),7000,
    'Orion could not finish reading an order. No Notes were changed.'):
    await readOrderTitles(ids[n]));
   withinTime();
  }
  // Preserve payment-only rows for private missing-Note diagnostics. Such rows
  // never supply product titles and cannot create or categorize a new item.
  const payments=eligibleRows.map(p=>{
   const group=p.orderIds||[p.orderId],parts=group.map(id=>titles.get(id));
    const items=group.length===1?parts[0]:parts.every(Array.isArray)?
     (parts.every(x=>x.length)?[...new Set(parts.flat())]:[]):undefined;
    const safeItems=items&&items.length<=40?items:items?[]:undefined;
    return {transactionDate:p.transactionDate,amountCents:p.amountCents,
     orderId:p.orderId,...(p.orderIds?{orderIds:p.orderIds}:{}),kind:p.kind,
    ...(p.kind==='refund'?{status:'credited'}:p.kind==='authorization'?{status:'pending'}:{}),productScope:'order',
    titles:safeItems||[],detailStatus:safeItems?(safeItems.length?'read':'unreadable'):'not-checked'};
  });
  const readable=payments.filter(p=>p.titles.length).length;
  withinTime();
  await reportStage('Sending matching payments to Ledger…');

  withinTime();
  if(mobile){
   // iOS may also suspend an existing background Ledger tab. Bring it to
   // the foreground before its authenticated import script is injected.
   await reportStage('Opening Ledger in front to save matched Notes…');
   await bounded(chrome.tabs.update(ledgerTab.id,{active:true}),7000,
    'Orion could not bring Ledger to the foreground. No Notes were confirmed.');
   await bounded(loaded(ledgerTab.id),16000,
    'Orion did not finish opening Ledger. No Notes were confirmed.');
  }
  await reportStage('Saving matched Notes to Ledger…');
  const saved=await importPayments(ledgerTab.id,payments);
  return {paymentsRead:mergeObservedPayments(scan.rows,eligibleRows).filter(p=>p.kind==='charge').length,
   authorizationsRead:mergeObservedPayments(scan.rows,eligibleRows).filter(p=>p.kind==='authorization').length,
   refundsRead:mergeObservedPayments(scan.refunds||[],eligibleRows).filter(p=>p.kind==='refund').length,
   searchAttempts,searchRecovered,searchUnavailable,
   refundsMatched:Number(saved.refundsMatched||0),
   refundsUnmatched:Number(saved.refundsUnmatched||0),
   refundsSaved:Number(saved.refundsSaved||0),
   ordersChecked:ids.length,
   productsFound:readable,
   unreadable:payments.filter(p=>p.detailStatus==='unreadable').length,
   notChecked:payments.filter(p=>p.kind!=='refund'&&p.detailStatus==='not-checked').length,
   coverage:scan.coverage,coverageReason:scan.coverageReason,oldest:scan.oldest,pages:scan.pages,orderLimit:maxOrders,
   truncated:ids.length<new Set(eligibleRows.filter(p=>p.kind==='charge'||p.kind==='authorization').flatMap(p=>p.orderIds||[p.orderId])).size,
   applied:Number(saved.applied||0),notes:Number(saved.savedNotes||0),
   possible:Number(saved.possibleMatches||0),newPossible:Number(saved.newPossibleMatches||0),
   previouslyNotedPossible:Number(saved.previouslyNotedPossible||0),exact:Number(saved.confirmedMatches||0),
   bankCandidates:Number(saved.eligibleBankCharges||0),
   pendingEligible:Number(saved.pendingEligibleBankCharges||0),
   pendingMatched:Number(saved.pendingMatchedBankCharges||0),
   pendingNotesSaved:Number(saved.pendingNotesSaved||0),
   pendingUnmatched:Number(saved.pendingUnmatchedBankCharges||0),
   postedUnmatched:Number(saved.postedUnmatchedBankCharges||0),
   unmatched:Number(saved.unmatchedBankCharges||0),
   protectedNotes:Number(saved.existingNonAmazonNotesProtected||0),
   restored:Number(saved.notesRestored||0),
   unmatchedDetails:Array.isArray(saved.unmatchedDetails)?saved.unmatchedDetails.slice(0,40):[],
   visibleCharges:Number(scan.visibleCharges||0),
   visibleRefunds:Number(scan.visibleRefunds||0),
   ambiguousCharges:Number(scan.ambiguousCharges||0),
    combinedCharges:Number(scan.combinedCharges||0),reviewDetails:scan.reviewDetails||[]};
 }finally{
  if(ownAmazonTab&&amazonTab)try{await chrome.tabs.remove(amazonTab.id)}catch{}
  if(ownLedgerTab&&ledgerTab)try{await chrome.tabs.remove(ledgerTab.id)}catch{}
 }
}
async function permissionsFor(origin,auto=false){
 if(!origin||!await chrome.permissions.contains({origins:[origin+'/*']}))
  throw Error('Connect your private Ledger website in the extension.');
 if(auto&&!await chrome.permissions.contains({origins:[AMAZON_ACCESS]}))
  throw Error('Approve Amazon order-page access before enabling automatic sync.');
}
function singleFlight(task){
 if(running)return Promise.reject(Error('A sync is already running.'));
 const promise=Promise.resolve().then(task);
 running=promise;
 promise.finally(()=>{if(running===promise)running=null}).catch(()=>{});
 return promise;
}
async function schedule(){
 const {autoEnabled,ledgerOrigin:origin}=await chrome.storage.local.get(['autoEnabled','ledgerOrigin']);
 await chrome.alarms.clear(ALARM);
 if(!IS_IOS&&autoEnabled&&ledgerOrigin(origin))
  await chrome.alarms.create(ALARM,{periodInMinutes:PERIOD_MINUTES});
}
// This is an extension-local status, never a server-side banking job.
async function runStatus(){
 const state=await chrome.storage.local.get(['lastRunStatus','lastAutoAttempt',
  'lastAutoSuccess','lastAutoError']);
 let value=state.lastRunStatus||null;
 // Older installs persisted only Last check. Do not call that a success.
 if(!value&&state.lastAutoAttempt&&
    (!state.lastAutoSuccess||Date.parse(state.lastAutoAttempt)>Date.parse(state.lastAutoSuccess))){
  value={status:'unconfirmed',startedAt:state.lastAutoAttempt,
   stage:'This earlier check has no recorded completion. No new Notes are confirmed.'};
 }
 // If the worker was terminated, its in-memory task no longer exists.
 if(value?.status==='running'&&!running){
  value={...value,status:'interrupted',finishedAt:new Date().toISOString(),
   stage:'The browser interrupted the scan before reporting a result. No new Notes are confirmed.'};
  await chrome.storage.local.set({lastRunStatus:value});
 }
 return {active:!!running,run:value};
}
async function checkNow({foreground=true,searchMissing=false}={}){
 if(running)return {busy:true};
 // Register the in-memory single flight BEFORE any asynchronous storage call.
 return singleFlight(async()=>{
  const {ledgerOrigin:origin}=await chrome.storage.local.get('ledgerOrigin');
  const startedAt=new Date().toISOString();
  let run={status:'running',startedAt,stageUpdatedAt:startedAt,
   stage:foreground?'Starting foreground payment scan…':'Starting desktop payment scan…',
   ledgerOrigin:origin||null};
  await chrome.storage.local.set({lastAutoAttempt:startedAt,lastRunStatus:run});
  const reportStage=async stage=>{
   run={...run,stage,stageUpdatedAt:new Date().toISOString()};
   await chrome.storage.local.set({lastRunStatus:run});
  };
  try{
   await permissionsFor(origin,true);
   // NEVER infer foreground mode from navigator.userAgent: Orion iOS can
   // expose a desktop UA from the extension service worker.
   const result=await automaticSync(origin,reportStage,Date.now()+MAX_RUN_MS,
    {mobile:foreground,searchMissing:!foreground&&searchMissing===true});
   if(result.actionRequired){
    run={...run,status:'needs-action',finishedAt:new Date().toISOString(),
     stage:result.actionRequired};
    await chrome.storage.local.set({lastRunStatus:run});
    return result;
   }
   const finishedAt=new Date().toISOString();
   run={...run,status:'completed',finishedAt,stage:'Sync completed; Ledger confirmed the response.',
    paymentsRead:result.paymentsRead,authorizationsRead:result.authorizationsRead,refundsRead:result.refundsRead,
    searchAttempts:result.searchAttempts,searchRecovered:result.searchRecovered,searchUnavailable:result.searchUnavailable,
    refundsMatched:result.refundsMatched,refundsUnmatched:result.refundsUnmatched,
    refundsSaved:result.refundsSaved,visibleRefunds:result.visibleRefunds,
    ordersChecked:result.ordersChecked,
    notes:result.notes,possible:result.possible,newPossible:result.newPossible,
    previouslyNotedPossible:result.previouslyNotedPossible,unreadable:result.unreadable,
    coverage:result.coverage,coverageReason:result.coverageReason,oldest:result.oldest,pages:result.pages,orderLimit:result.orderLimit,
    bankCandidates:result.bankCandidates,pendingEligible:result.pendingEligible,
    pendingMatched:result.pendingMatched,pendingNotesSaved:result.pendingNotesSaved,
    pendingUnmatched:result.pendingUnmatched,postedUnmatched:result.postedUnmatched,
    unmatched:result.unmatched,truncated:result.truncated,
    protectedNotes:result.protectedNotes,restored:result.restored,
    notChecked:result.notChecked,unmatchedDetails:result.unmatchedDetails,
    visibleCharges:result.visibleCharges,
    ambiguousCharges:result.ambiguousCharges,combinedCharges:result.combinedCharges,
    reviewDetails:result.reviewDetails};
   await chrome.storage.local.set({lastAutoSuccess:finishedAt,
    lastAutoError:'',lastAutoResult:result,lastRunStatus:run});
   return result;
  }catch(error){
   const message=String(error?.message||error).slice(0,250);
   run={...run,status:'failed',finishedAt:new Date().toISOString(),stage:message};
   await chrome.storage.local.set({lastAutoError:message,lastRunStatus:run});
   throw Error(message);
  }
 });
}
async function autoRun(){
 if(IS_IOS)return {disabled:true};
 const {autoEnabled}=await chrome.storage.local.get('autoEnabled');
 if(!autoEnabled)return {disabled:true};
 return checkNow({foreground:false});
}
async function manualRun(tabId,origin){
 const {ledgerOrigin:saved}=await chrome.storage.local.get('ledgerOrigin');
 if(!ledgerOrigin(saved)||saved!==origin)throw Error('Connect Ledger again.');
 await permissionsFor(origin);
 return singleFlight(()=>manualPreview(tabId,origin));
}
chrome.alarms.onAlarm.addListener(alarm=>{
 if(alarm.name===ALARM)autoRun().catch(()=>{});
});
chrome.runtime.onStartup.addListener(()=>{schedule().catch(()=>{})});
chrome.runtime.onInstalled.addListener(()=>{schedule().catch(()=>{})});
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
 if(sender.id!==chrome.runtime.id)return;
 const work=async()=>{
  if(message?.type==='LEDGER_AMAZON_SYNC')
   return manualRun(message.tabId,message.ledgerOrigin);
  if(message?.type==='LEDGER_AMAZON_AUTO_ENABLE'){
   const {ledgerOrigin:origin}=await chrome.storage.local.get('ledgerOrigin');
   await permissionsFor(origin,true);
   await chrome.storage.local.set({autoEnabled:true,lastAutoError:''});
   await schedule();return {enabled:true};
  }
  if(message?.type==='LEDGER_AMAZON_AUTO_DISABLE'){
   await chrome.storage.local.set({autoEnabled:false});
   await schedule();return {enabled:false};
  }
  if(message?.type==='LEDGER_AMAZON_AUTO_NOW')return autoRun();
  if(message?.type==='LEDGER_AMAZON_CHECK_NOW')
   return checkNow({foreground:message.mode==='foreground',searchMissing:message.searchMissing===true});
  if(message?.type==='LEDGER_AMAZON_STATUS')return runStatus();
  throw Error('Unknown Amazon sync command');
 };
 if(!['LEDGER_AMAZON_SYNC','LEDGER_AMAZON_AUTO_ENABLE',
   'LEDGER_AMAZON_AUTO_DISABLE','LEDGER_AMAZON_AUTO_NOW',
   'LEDGER_AMAZON_CHECK_NOW','LEDGER_AMAZON_STATUS'].includes(message?.type))return;
 work().then(result=>sendResponse({ok:true,...result}))
  .catch(error=>sendResponse({ok:false,error:String(error.message||error)}));
 return true;
});
