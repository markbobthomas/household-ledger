'use strict';
const el=id=>document.getElementById(id);
const AMAZON_ACCESS='https://www.amazon.com/*';
// Orion can advertise a desktop UA on iPhone. Treat a narrow touch screen as
// mobile too; manual sync itself does not depend on either heuristic.
const IS_IOS=/iPhone|iPad|iPod/i.test(navigator.userAgent||'')||
 (typeof screen!=='undefined'&&screen.width<=500&&navigator.maxTouchPoints>1);
let current={ledgerOrigin:null,autoEnabled:false};
function originOf(value){
 const u=new URL(String(value||'').trim());
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/')
  throw Error('Enter only the Ledger website address, with no path or password.');
 if(u.protocol!=='https:'&&
    !(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))
  throw Error('Ledger must use HTTPS (except local development).');
 if(/(?:^|\.)amazon\.com$/i.test(u.hostname))
  throw Error('Enter the private Ledger address, not Amazon.');
 return u.origin;
}
const message=text=>{el('message').textContent=text};
const dateText=iso=>iso?new Date(iso).toLocaleString():'Not yet';
function busy(state){
 for(const id of ['save','sync','auto-toggle','run-now','search-missing'])el(id).disabled=state;
 if(IS_IOS&&!current.autoEnabled)el('auto-toggle').disabled=true;
}
async function send(type,args={}){
 const res=await chrome.runtime.sendMessage({type,...args});
 if(!res?.ok||res.busy)throw Error(res?.busy?'Another Amazon sync is already running.':res?.error||'Amazon sync could not complete.');
 return res;
}
function showRunStatus(run,data,active=false,unavailable=false){
 let headline='No completed Amazon sync recorded.';
 let detail='Open Amazon and Ledger in this browser, then use Sync now. No Notes update has been verified.';
 if(!run&&data.lastAutoAttempt){
  if(data.lastAutoSuccess&&Date.parse(data.lastAutoSuccess)>=Date.parse(data.lastAutoAttempt)
     &&data.lastAutoResult){
   run={status:'completed',finishedAt:data.lastAutoSuccess,...data.lastAutoResult};
  }else{
   run={status:'unconfirmed',startedAt:data.lastAutoAttempt,
    stage:'A previous attempt has no recorded completion or saved-Notes result.'};
  }
 }
 const when=iso=>iso?' at '+dateText(iso):'';
 if(run?.status==='completed'){
  headline=(run.coverage===false?'Partial scan (Notes save checked)':'Completed')+when(run.finishedAt||data.lastAutoSuccess);
  detail='Payments read: '+Number(run.paymentsRead||0)+
   (run.authorizationsRead===undefined?'':'\nPending Amazon authorizations read: '+Number(run.authorizationsRead||0))+
   (run.searchAttempts?'\nAmount searches attempted: '+Number(run.searchAttempts)+'\nAdditional payment/refund rows found by search: '+Number(run.searchRecovered||0)+'\nSearches not verified: '+Number(run.searchUnavailable||0):'')+
   '\nCredited refund rows read: '+Number(run.refundsRead||0)+
   '\nRefunds linked to purchases: '+Number(run.refundsMatched||0)+
   '\nNew refund statuses saved: '+Number(run.refundsSaved||0)+
   '\nRefunds requiring identification: '+Number(run.refundsUnmatched||0)+
   '\nOrders checked: '+Number(run.ordersChecked||0)+
   (run.visibleCharges?'\nVisible charge entries identified: '+Number(run.visibleCharges):'')+
   (run.ambiguousCharges?'\nAmazon entries needing review: '+Number(run.ambiguousCharges):'')+
   (run.combinedCharges?'\nCombined-order payments identified: '+Number(run.combinedCharges):'')+
   '\nNotes saved: '+Number(run.notes||0)+
   '\nRecovered from earlier Amazon evidence: '+Number(run.restored||0)+
   (run.newPossible===undefined?'\nPossible matches: '+Number(run.possible||0):
    '\nNew Possible matches: '+Number(run.newPossible||0)+
    '\nPreviously noted Possible matches rechecked: '+Number(run.previouslyNotedPossible||0))+
   (run.coverage===undefined?'':'\nPayment history coverage: '+(run.coverage?'Requested date range reached':'Partial — '+(run.coverageReason||'date range not verified'))+
    '\nOldest payment read: '+(run.oldest||'Unknown')+'\nPayment pages checked: '+Number(run.pages||0))+
   (run.bankCandidates===undefined?'':
    '\nBank charges eligible for Notes: '+Number(run.bankCandidates||0)+
    '\nPending eligible: '+Number(run.pendingEligible||0)+
    '\nPending matched: '+Number(run.pendingMatched||0)+
    '\nPending Notes newly saved: '+Number(run.pendingNotesSaved||0)+
    '\nPending still unmatched: '+Number(run.pendingUnmatched||0)+
    '\nPosted still unmatched: '+Number(run.postedUnmatched||0)+
    '\nExisting personal Notes preserved: '+Number(run.protectedNotes||0))+
   '\nUnreadable linked order pages: '+Number(run.unreadable||0)+
   '\nPayments beyond the '+Number(run.orderLimit||30)+'-order scan limit: '+Number(run.notChecked||0)+
   (run.truncated?'\nOnly '+Number(run.orderLimit||30)+' linked orders checked; others may be unexamined.':'')+
   '\nSaved Notes can be checked under Ledger → Transactions → Activity. '+
   'A completed scan with 0 Notes saved did not add Notes.';
  if(Array.isArray(run.reviewDetails)&&run.reviewDetails.length){
   const why={'not-settled-charge':'Conflicting payment/refund status',
    'missing-or-ambiguous-order':'Missing or ambiguous order IDs',
    'missing-or-ambiguous-amount':'Multiple or unclear amounts',
    'competing-payment-entry':'Competing payment entries'};
   detail+='\nAmazon entries to check in Payments (date · visible amounts · reason):'+
    run.reviewDetails.slice(0,40).map(x=>'\n'+(x.date||'Date unknown')+' · '+
     (x.amounts||[]).filter(Number.isSafeInteger).map(n=>'$'+(n/100).toFixed(2)).join(' / ')+
     ' · '+(why[x.reason]||'Unverified charge')).join('');
  }
  if(run.combinedCharges||run.ambiguousCharges)
   detail+='\nReview matching purchases in Ledger → Transactions → Activity. Check the product Notes against Amazon, then use the purchase category editor to split known amounts. No item prices were inferred.';
  const reasons={
   'payment-not-read':run.coverage===false?'Amazon payment not found in partial scan':'No matching Amazon payment observed',
   'multiple-payments':'More than one matching Amazon payment',
   'order-not-checked':'Order beyond scan limit',
   'products-unreadable':'Amazon order products unreadable',
   'competing-bank-charge':'Multiple bank charges have this amount',
   'unverified':'Match not verified'
  };
  if(Array.isArray(run.unmatchedDetails)&&run.unmatchedDetails.length){
   detail+='\nUnmatched charges (date · amount · reason):'+
    run.unmatchedDetails.slice(0,40).map(item=>{
     const cents=Number(item.amountCents);
     if(!Number.isSafeInteger(cents)||cents<1)return '';
     const date=/^\d{4}-\d{2}-\d{2}$/.test(item.date||'')?item.date:'Date unknown';
     return '\n'+date+' · $'+(cents/100).toFixed(2)+' · '+
      (reasons[item.reason]||'Unknown reason')+
      (item.pending?' (pending)':'');
    }).join('');
  }
 }else if(run?.status==='needs-action'){
  headline='Action needed'+when(run.finishedAt);
  detail=(run.stage||'Open Amazon Payments and tap Sync now again.')+
   '\nNo Notes have been changed by this attempt.';
 }else if(run?.status==='failed'){
  headline='Failed'+when(run.finishedAt);
  detail=(run.stage||'No completion confirmed')+
   '\nNo new Notes were confirmed by this run.';
 }else if(run?.status==='interrupted'||run?.status==='unconfirmed'){
  headline='Interrupted / not confirmed'+when(run.startedAt);
  detail=(run.stage||'No completed result was recorded.')+
   '\nDo not assume Notes were saved. A terminated extension worker can stop a scan.';
 }else if(run?.status==='running'){
  const stageAge=Date.now()-Date.parse(run.stageUpdatedAt||run.startedAt||0);
  const stalled=Number.isFinite(stageAge)&&stageAge>75*1000;
  const overdue=!active&&run.startedAt&&
   Date.now()-Date.parse(run.startedAt)>9*60*1000;
  headline=(stalled?'Stalled — no progress for over 75 seconds':
   overdue?'No completed result after nine minutes':
   active?'In progress':'In progress — browser status unverified')+
   when(run.startedAt);
  detail=(run.stage||'Checking Amazon…')+
   (stalled?'\nNo completed result is confirmed. The browser may have interrupted the worker. Reopen the extension to check status; do not start an overlapping scan.':
    overdue?'\nThe browser may have suspended this run. No new Notes are confirmed.':
    '\nNo saved-Notes result yet. Reopen the extension to see updated progress.');
 }
 if(unavailable&&run?.status==='running')
  detail+='\nThe extension did not answer the live status check; completion is unverified.';
 el('run-status').textContent=headline;
 el('run-details').textContent=detail;
 el('run-now').disabled=!!active;
 el('search-missing').disabled=!!active;
}
async function refresh(){
 const data=await chrome.storage.local.get([
  'ledgerOrigin','autoEnabled','lastAutoAttempt','lastAutoSuccess',
  'lastAutoError','lastAutoResult','lastRunStatus']);
 current={ledgerOrigin:data.ledgerOrigin,autoEnabled:!!data.autoEnabled};
 if(data.ledgerOrigin)el('ledger').value=data.ledgerOrigin;
 el('auto-toggle').textContent=data.autoEnabled?'Turn off desktop auto sync':'Enable desktop auto sync';
 el('run-now').hidden=!data.ledgerOrigin;
 el('search-missing').hidden=IS_IOS||!data.ledgerOrigin;
 if(IS_IOS){
  el('auto-toggle').disabled=!data.autoEnabled;
  el('auto-toggle').title='Automatic background checks are not supported on iPhone. Use Sync now.';
 }
 let text=IS_IOS?(data.autoEnabled?
  'iPhone: automatic sync was previously enabled. Turn it off; background checks are not reliable.':
  'iPhone: background sync is unavailable. Use Sync now.'):
  (data.autoEnabled?'Automatic desktop sync is on (about every six hours while Chrome/Edge runs).':
   'Automatic sync is off. Manual Sync now still works on desktop.');
 if(data.lastAutoAttempt)text+='\nLast check started: '+dateText(data.lastAutoAttempt);
 el('auto-details').textContent=text;
 showRunStatus(data.lastRunStatus,data);
 // Display locally persisted status first; browser workers can be interrupted.
 try{
  const result=await Promise.race([
   send('LEDGER_AMAZON_STATUS'),
   new Promise((_,reject)=>setTimeout(()=>reject(Error('Status request timed out')),2500))
  ]);
  showRunStatus(result.run,data,!!result.active);
 }catch(error){
  showRunStatus(data.lastRunStatus,data,false,true);
  if(data.lastRunStatus?.status==='running')
   el('run-details').textContent+='\nStatus check unavailable: '+error.message;
 }
}
el('save').addEventListener('click',async()=>{
 busy(true);
 try{
  const origin=originOf(el('ledger').value);
  const allowed=await chrome.permissions.request({origins:[origin+'/*']});
  if(!allowed)throw Error('Allow access to the private Ledger website.');
  const old=await chrome.storage.local.get(['ledgerOrigin','autoEnabled']);
  if(old.ledgerOrigin&&old.ledgerOrigin!==origin&&old.autoEnabled)
   await send('LEDGER_AMAZON_AUTO_DISABLE');
  await chrome.storage.local.set({ledgerOrigin:origin});
  message('Ledger connected. You can enable automatic Amazon sync below.');
  await refresh();
 }catch(error){message(error.message)}
 finally{busy(false)}
});
el('auto-toggle').addEventListener('click',async()=>{
 if(IS_IOS&&!current.autoEnabled)return message('Automatic background sync is not supported in Orion on iPhone. Use Sync now.');
 busy(true);message('');
 try{
  // Prompt for Amazon access directly from the click gesture: no
  // asynchronous storage read may intervene before permissions.request.
  if(current.autoEnabled){
   await send('LEDGER_AMAZON_AUTO_DISABLE');
   message('Automatic sync turned off.');
  }else{
   if(!current.ledgerOrigin)throw Error('Connect your private Ledger website first.');
   const granted=await chrome.permissions.request({origins:[AMAZON_ACCESS]});
   if(!granted)throw Error('Automatic sync needs permission to read Amazon order pages.');
   const ledgerAccess=await chrome.permissions.contains({origins:[current.ledgerOrigin+'/*']});
   if(!ledgerAccess)throw Error('Reconnect to Ledger above to approve site access.');
   await send('LEDGER_AMAZON_AUTO_ENABLE');
   message('Automatic sync enabled. Checking current Amazon orders…');
   await refresh();
   // First check runs immediately. Subsequent checks use a persistent alarm.
   const result=await send('LEDGER_AMAZON_AUTO_NOW');
   message('Read '+Number(result.paymentsRead||0)+' payments; saved '+
    Number(result.notes||0)+' Notes. '+
    (result.truncated?'Only the first 30 order links were checked.':'') );
  }
 }catch(error){message(error.message)}
 finally{await refresh();busy(false)}
});
async function runManual(searchMissing=false){
 busy(true);message('Reading Amazon Payments and linked orders…');
 try{
  if(!current.ledgerOrigin)throw Error('Connect private Ledger first.');
  // Request host access in a direct user gesture.
  const granted=await chrome.permissions.request({origins:[AMAZON_ACCESS]});
  if(!granted)throw Error('Allow Amazon access to check payment transactions.');
  // Desktop: one-click full scan. Orion iPhone: foreground, may require reopening.
  const result=await send('LEDGER_AMAZON_CHECK_NOW',
   {mode:IS_IOS?'foreground':'desktop',searchMissing:!IS_IOS&&searchMissing});
  if(result.actionRequired){
   message(result.actionRequired);
   return;
  }
  message('Read '+Number(result.paymentsRead||0)+' payments; '+
   Number(result.notes||0)+' Notes saved; '+
   Number(result.possible||0)+' possible matches; '+
   Number(result.pendingEligible||0)+' pending eligible, '+
   Number(result.pendingNotesSaved||0)+' pending Notes saved, '+
   Number(result.unmatched||0)+' unmatched bank charges; '+
   Number(result.restored||0)+' Notes recovered from earlier evidence. '+
   (result.unreadable?'Unreadable order links: '+result.unreadable+'. ':'')+
   (result.truncated?'More than 30 orders were found; only the first 30 were checked.':''));
 }catch(error){message(error.message)}
 finally{await refresh();busy(false)}
}
el('run-now').addEventListener('click',()=>runManual(false));
el('search-missing').addEventListener('click',()=>runManual(true));
el('sync').addEventListener('click',async()=>{
 busy(true);
 try{
  const {ledgerOrigin}=await chrome.storage.local.get('ledgerOrigin');
  if(!ledgerOrigin)throw Error('Connect your private Ledger address above.');
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab||!/^https:\/\/(?:[a-z0-9-]+\.)?amazon\.com\//i.test(tab.url||'')||
   !/\/(?:your-orders|gp\/your-account\/order-history|gp\/your-account\/order-details)/i.test(
    new URL(tab.url).pathname))
   throw Error('Open Amazon Your Orders first to use the manual preview.');
  message('Reading Amazon orders…');
  await send('LEDGER_AMAZON_SYNC',{tabId:tab.id,ledgerOrigin});
  message('Opened Ledger manual preview; review and click Import and save.');
 }catch(error){message(error.message)}finally{busy(false)}
});
// Display stages as they are persisted, even while the popup remains open.
chrome.storage.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&changes.lastRunStatus)
  showRunStatus(changes.lastRunStatus.newValue||null,{},
   changes.lastRunStatus.newValue?.status==='running');
});
refresh().catch(error=>message('Unable to read saved sync status: '+error.message));
