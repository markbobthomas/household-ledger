/* Real Plaid and fictional Demo are DATA SOURCES for the same Ledger UI.
 * Bank source facts remain in encrypted server storage and RAM, never localStorage. */
(function(root){
'use strict';
const MODE='household-ledger-view-mode';
const Accounting=root.HouseholdAccounting||(typeof require==='function'?require('../accounting.js'):null);
const Categorization=root.HouseholdCategorization||(typeof require==='function'?require('../categorization.js'):null);
// This private adapter is deliberately injected BEFORE ledger-data.js so
// it can bind real bank loading early. Resolve the model only when an actual
// bank payload arrives, after the following parser-blocking script has run.
const dataModel=()=>root.HouseholdLedgerData||
 (typeof require==='function'?require('../ledger-data.js'):null);
let host=null,live=false,loading=false,writeQueue=Promise.resolve(),loadedAccount=null,lastError='',lastErrorKind='bank',serverRevision='',serverForecastRevision='',writeGeneration=0;
// A refreshed household snapshot invalidates queued edits derived from the old one.
function enqueue(work){
 const generation=writeGeneration;
 const task=writeQueue.catch(()=>{}).then(()=>{
  if(generation!==writeGeneration)throw Error('Ledger refreshed while this edit was queued. Review the latest values and try again.');
  return work();
 });
 writeQueue=task.catch(()=>{});
 return task;
}
// Share sanitized HTML escaping with the rest of Ledger; remain safe in isolated harnesses.
const esc=(root.HouseholdLedgerPresentation||(typeof require==='function'?
 require('../ledger-presentation.js'):null))?.escapeHTML||
 (v=>String(v??'').replace(/[&<>\"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'
 })[c]));
const BankFeed=root.HouseholdBankFeed||(typeof require==='function'?require('../bank-feed.js'):null);
const today=()=>{
 if(typeof BankFeed?.localDate==='function')return BankFeed.localDate();
 // The adapter can be loaded independently by an isolated private-save test.
 // Keep its fallback ISO/local even without the normal browser bank-feed module.
 const d=new Date();
 return [String(d.getFullYear()).padStart(4,'0'),
  String(d.getMonth()+1).padStart(2,'0'),
  String(d.getDate()).padStart(2,'0')].join('-');
};
const statusText=()=>lastError?'<p role="alert">'+esc(lastError)+'</p>':''; 
const reconnectMessage='Your bank connection needs attention. Plaid requires you to sign in again or renew permission. Previously imported transactions and saved predictions are preserved; refresh results may be out of date.';
const syncIssueMessage=issues=>{
 const first=issues[0]||{},code=String(first.code||'SYNC_FAILED');
 return code==='INVALID_FIELD'?
  'Bank refresh could not complete: Plaid rejected a request field (INVALID_FIELD'+
   (first.endpoint?' at '+first.endpoint:'')+'). This does not mean your login failed. '+
   'Open Bank connections to retry and view the safe request diagnostic. Previous bank history and saved predictions remain available.':
  'Bank refresh could not complete ('+code+'). Open Bank connections to retry or review the error. Previous data may be out of date.';
};
const warningBanner=()=>live&&lastError?
 '<div class="notice danger" role="alert"><div><strong>'+
 (lastErrorKind==='save'?'Could not save changes.':lastErrorKind==='refresh'?'Saved; refresh needed.':'Bank connection needs attention.')+
 '</strong> '+esc(lastError)+'</div>'+
 (lastErrorKind==='bank'?'<a class="btn" href="/bank-connect">Bank connections &amp; recovery</a>':'')+
 '</div>':'';
const selection=()=>live?'real':'demo';
async function request(path,body,{revision=serverRevision,track=true}={}){
 const url='/api/ledger'+path,options={cache:'no-store',credentials:'same-origin',
  method:body===undefined?'GET':'POST',
  headers:body===undefined?{}:{'Content-Type':'application/json','X-Pilot-Action':'1',
   ...(revision?{'X-Ledger-Revision':revision}:{})},
  ...(body===undefined?{}:{body:JSON.stringify(body)})};
 let response;
 try{response=await fetch(url,options)}
 catch(error){
  // Safari calls a dropped connection "Load failed". Repeating a complete
  // forecast-settings snapshot is safe: it neither adds another bill nor
  // mutates bank data. Retry only transport failures, not rejected edits.
  if(path!=='/forecasts')throw error;
  if(typeof setTimeout==='function')await new Promise(resolve=>setTimeout(resolve,450));
  try{response=await fetch(url,options)}
  catch{
   throw Error('Connection to the private bank server was interrupted. Your save was not confirmed. Keep this page open and try Save again.');
  }
 }
 if(response.status===401)throw Error('Private bank session needs to be reopened. Reload the private bank page and sign in.');
 const ct=response.headers.get('content-type')||'';
 if(!ct.includes('application/json'))throw Error('The private bank server is temporarily unavailable or updating. Try saving again after reopening the page.');
 let result;try{result=await response.json()}catch{throw Error('Bank server response could not be read')}
 if(!response.ok){const error=Error(result.error||'Bank server request failed');error.code=result.code;error.status=response.status;throw error}
 const validRevision=header=>typeof header==='string'&&/^[a-f0-9]{64}$/i.test(header)?header:'';
 const nextRevision=validRevision(response.headers.get('x-ledger-revision')),
  forecastRevision=validRevision(response.headers.get('x-ledger-forecast-revision'));
 if(track&&nextRevision){serverRevision=nextRevision;serverForecastRevision=forecastRevision}
 return track?result:{result,revision:nextRevision,forecastRevision};
}
function record(t,account){
 const amount=Number(t.amount),pfc=t.category||null;
 if(!t.id||!/^\d{4}-\d{2}-\d{2}$/.test(String(t.date))||!Number.isFinite(amount))return null;
 const name=String(t.merchant||t.name||'Bank transaction').slice(0,250);
 // Plaid supplies both the normalized merchant and the bank's original
 // transaction name. The latter often contains "ACH PMT", "EPAY" or other
 // settlement evidence missing from merchant_name. Keep both for the
 // read-only accounting/reconciliation view; never replace it with a label.
 const originalName=String(t.name||name).slice(0,250);
 // Classification and reporting now share the accounting domain layer.
 const {incoming,transfer,type}=Accounting.classifyPlaidSource({
  amount,merchant:name,description:originalName,pfc
 },account,Categorization);
 // Ledger's effective activity date is when the bank first reported the
 // pending charge. Preserve Plaid's posted date separately for auditability.
 const ledgerDate=/^\d{4}-\d{2}-\d{2}$/.test(String(t.firstPendingDate||''))?
  t.firstPendingDate:t.date;
 const row={id:String(t.id),date:ledgerDate,merchant:name,description:originalName,amount:Math.abs(amount),
  type,account:account.name,accountId:account.id,pending:!!t.pending,category:'Other',
  ...(transfer?{cashDirection:incoming?'in':'out'}:{}),personal_finance_category:pfc,
  source:{provider:'plaid',verified:true,itemId:account.itemId||'connected-bank-item',
   providerTransactionId:String(t.id),accountId:account.id,plaidAmount:amount,
   bankDate:t.date,firstPendingDate:t.firstPendingDate||null,personalFinanceCategory:pfc,
   categoryConfidence:pfc?.confidence_level==='VERY_HIGH'?.99:pfc?.confidence_level==='HIGH'?.93:0}};
 const classification=Categorization?.classify(row);
 if(!transfer&&classification?.category&&classification.category!=='Other'){
  row.category=classification.category;
  row.categoryConfidence=classification.confidence;
  row.source.categoryOrigin=classification.method;
 }
 return row;
}
function prepare(payload,asOf=today()){
 const banks=Array.isArray(payload.accounts)&&payload.accounts.length?payload.accounts:payload.account?[payload.account]:[];
 if(!payload.connected||!banks.length)throw Error('Connect at least one bank account under Bank Connection');
 const byId=new Map(banks.map(a=>[String(a.id),a]));
 const rows=(payload.transactions||[]).map(t=>{
  const bank=byId.get(String(t.accountId||t.account_id||''))||(banks.length===1?banks[0]:null);
  return bank?record(t,bank):null;
 }).filter(Boolean);
 const adjustments=payload.adjustments||{};
 const model=dataModel();
 if(typeof model?.migrate!=='function')throw Error('The Ledger data model is unavailable. Reload the page; your bank data and saved changes are unchanged.');
 const state=model.migrate({
  transactions:rows,items:[],
  accounts:banks.map(a=>({id:a.id,name:a.name,type:a.type,subtype:a.subtype,
   institution:'Connected via Plaid',itemId:a.itemId||'connected-bank-item'})),
  ...Object.fromEntries(['categoryOverrides','predictions','reviews','learning','customCategories','amazonAllocations','manualPurchaseSplits','manualSingleCategoryIds','amazonRefunds','categoryAutomation','humanConfirmedCategoryIds']
   .filter(k=>adjustments[k]!==undefined).map(k=>[k,adjustments[k]]))
 });
 const snapshot={asOf,mode:'plaid',connected:true,source:'Plaid bank-reported balances',
  lastSuccessfulSync:payload.lastSync,expectedAccountIds:banks.map(a=>a.id),
  accounts:banks.map(a=>({id:a.id,name:a.name+(a.mask?' ••'+a.mask:''),
   accountType:a.type==='credit'?'credit':a.subtype==='savings'?'savings':'checking',
   type:a.type,subtype:a.subtype,transactionAccount:a.name,current:a.current??null,
   available:a.available??null,balanceAsOf:a.balanceObservedAt||null,
   currency:a.currency||'USD',simulated:false}))};
 return {state,snapshot,preparedForecast:payload.preparedForecast||null,account:banks[0],accounts:banks,
  reconnectAccounts:Array.isArray(payload.reconnectAccounts)?payload.reconnectAccounts:[],
  syncIssues:Array.isArray(payload.syncIssues)?payload.syncIssues:[]};
}
async function enter(){
 if(loading)return;serverRevision='';serverForecastRevision='';loading=true;lastError='';lastErrorKind='bank';localStorage.setItem(MODE,'real');
 // The last preference is Real: do not briefly show fictional balances or
 // "bank not connected" while the authenticated bank snapshot loads.
 host.render();
 try{
  const data=prepare(await request(''));
  host.enterReal(data.state,data.snapshot,data.preparedForecast);
  loadedAccount=data.account;live=true;
  // Only a full owner Ledger load may offer an AI categorization run.
  // This event is never sent by the standalone shared Ledger Lite page.
  if(typeof document!=='undefined'&&typeof document.dispatchEvent==='function'&&
     typeof Event==='function'&&typeof setTimeout==='function')setTimeout(()=>
   document.dispatchEvent(new Event('ledger-full-loaded')),0);
  if(data.reconnectAccounts.length)lastError=reconnectMessage;
  else if(data.syncIssues.length)lastError=syncIssueMessage(data.syncIssues);
  localStorage.setItem(MODE,'real');
 }catch(e){
  // Never silently show fictional balances after an explicit Real choice.
  lastError=e.message;live=false;loadedAccount=null;
  if(typeof host.enterUnavailable==='function'){
   host.enterUnavailable();localStorage.setItem(MODE,'real');
  }else{
   host.enterDemo();localStorage.setItem(MODE,'demo');
  }
 }
 finally{loading=false;host.render()}
}
async function refresh(){
 if(loading||!live)return;
 loading=true;lastError='';lastErrorKind='bank';host.render();
 try{
  // Finish the user's category and schedule writes before retrieving a new
  // server state, otherwise the screen could overwrite their latest decision.
  await writeQueue;
  const response=await fetch('/api/sync',{method:'POST',cache:'no-store',
   headers:{'X-Pilot-Action':'1','Content-Type':'application/json'},body:'{}'});
  const result=await response.json();
  if(!response.ok){
   const error=new Error(result?.error||'The bank could not complete this sync');
   error.code=result?.code||'';throw error;
  }
  const updated=prepare(await request(''));
  host.enterReal(updated.state,updated.snapshot,updated.preparedForecast);
  loadedAccount=updated.account;
  lastError=updated.reconnectAccounts.length?reconnectMessage:
   updated.syncIssues.length?syncIssueMessage(updated.syncIssues):'';
 }catch(e){
  lastError=e.code==='ITEM_LOGIN_REQUIRED'?reconnectMessage:
   e.code==='INVALID_FIELD'?
    'Plaid rejected a bank API request field (INVALID_FIELD'+
     (e.endpoint?' at '+e.endpoint:'')+'). Your previous data is safe. Open Bank connections to retry or see the diagnostic.':
    'Bank refresh failed: '+e.message+'. Check Bank connections and try again.';
 }
 finally{loading=false;host.render()}
}
function demo(){
 live=false;loadedAccount=null;lastError='';lastErrorKind='bank';localStorage.setItem(MODE,'demo');
 host.enterDemo();host.render();
}
function panel(){
 return '<section class="panel settings-block" aria-label="Ledger data source">'+
  '<h3>Data source</h3><label for="ledger-mode-switch">Choose your data</label>'+
  '<select id="ledger-mode-switch" aria-label="Choose demo or real data source"'+(loading?' disabled':'')+'>'+
   '<option value="demo"'+(!live&&!loading?' selected':'')+'>Demo / simulated</option>'+
   '<option value="real"'+(live||loading?' selected':'')+'>Real / Plaid</option></select>'+
  '<p>Both modes show the same focused balance planner. Bank transactions and balances remain read-only; only future projections change.</p>'+
  '<p>Real data is stored on the private server, separate from fictional data. Only your mode preference is stored on this device.</p>'+
  '<a href="/bank-connect">Connect, sync or disconnect bank account</a>'+statusText()+'</section>';
}
function persistCreditKind(transactionId,kind){
 if(!live)return Promise.reject(new Error('Connect Real Bank mode to review an incoming credit'));
 const task=enqueue(()=>request('/credit-kind',{
  transactionId:String(transactionId),kind:String(kind)
 }));
 return task.then(result=>{
  if(!result||result.saved!==true||result.scope!=='credit-kind')
   throw Error('Incoming-credit decision was not acknowledged by the private server');
  lastError='';return result;
 });
}
// Compare only the source row and decisions affected by a category edit.
// A different bill, theme, note or category elsewhere is not a conflict.
function categoryEditBasis(current,id,remember=false){
 const model=dataModel(),row=(current.transactions||[]).find(t=>String(t.id)===String(id));
 if(!row)return null;
 return JSON.stringify([row.accountId,row.type,row.amount,row.date,row.merchant,row.description,
  row.pending,row.category,model.categoryFor(current,String(id)),current.categoryOverrides?.[id]??null,
  current.amazonAllocations?.[id]??null,current.manualPurchaseSplits?.[id]??null,current.manualSingleCategoryIds?.includes(String(id))??null,current.humanConfirmedCategoryIds?.includes(String(id))??null,
  remember&&row.type==='expense'?current.learning?.categoryRules?.[model.categoryRuleKey(row)]??null:null]);
}
// A successful conflict retry must install the whole authoritative snapshot
// before its global revision can authorize any later full-settings save.
async function installAfterRebase(){
 writeGeneration++;
 try{
  const confirmed=await request('',undefined,{track:false});
  if(!confirmed.revision||!live)throw Error('Snapshot unavailable');
  const updated=prepare(confirmed.result);
  host.enterReal(updated.state,updated.snapshot,updated.preparedForecast);
  loadedAccount=updated.account;serverRevision=confirmed.revision;
  serverForecastRevision=confirmed.forecastRevision;
  lastError='';
 }catch(_refreshError){
  // The write was confirmed, but never authorize another stale snapshot.
  lastErrorKind='refresh';lastError='Reload Ledger to refresh the other household changes.';
 }
}
function persistCategory(transactionId,category,remember=false,basis=null){
 if(!live)return Promise.reject(new Error('Connect Real Bank mode to save a private category'));
 const id=String(transactionId),body={transactionId:id,category,...(remember?{remember:true}:{})};
 const acknowledged=result=>result?.saved===true&&result.scope==='category';
 return enqueue(async()=>{
  let result;
  try{result=await request('/category',body)}catch(error){
   if(error.status!==409||error.code!=='STALE_LEDGER'||!basis)throw error;
   // Do not adopt a newer whole-household revision without its actual data.
   // Read the current server snapshot privately (no Plaid sync), compare the
   // original row, then retry exactly once using the freshly read revision.
   const latest=await request('',undefined,{track:false});
   if(!latest.revision||!latest.result.connected||!live)throw error;
   const fresh=prepare(latest.result);
   if(categoryEditBasis(fresh.state,id,remember)!==basis)
    throw Error('This transaction or its category rule changed. Reload Ledger to review the latest category before trying again.');
   const retry=await request('/category',body,{revision:latest.revision,track:false});
   result=retry.result;
   if(!acknowledged(result))throw Error('Bank category change was not acknowledged');
   await installAfterRebase();
   return result;
  }
  if(!acknowledged(result))throw Error('Bank category change was not acknowledged');
  lastError='';return result;
 });
}
function persistPurchaseSplit(id,choice){
 if(!live)return Promise.reject(Error('Connect Real Bank mode to save a private purchase split'));
 return enqueue(async()=>{
  const result=await request('/purchase-split',{...choice,id:String(id)});
  if(result?.saved!==true||result.scope!=='purchase-split')throw Error('Purchase split save not acknowledged');
  await installAfterRebase();
  return result;
 });
}
function deleteCategory(category){
 if(!live)return Promise.reject(new Error('Connect Real Bank mode to delete a category'));
 const task=enqueue(()=>request('/categories/delete',{category:String(category)}));
 return task.then(result=>{
  if(!result||result.saved!==true||result.scope!=='category-deletion')
   throw Error('Category deletion was not acknowledged by the private server');
  lastError='';return result;
 });
}
function renameCategory(from,to){
 if(!live)return Promise.reject(new Error('Connect Real Bank mode to rename a category'));
 const task=enqueue(()=>request('/categories/rename',{
  from:String(from),to:String(to)
 }));
 return task.then(result=>{
  if(!result||result.saved!==true||result.scope!=='category-rename')
   throw Error('Category rename was not acknowledged by the private server');
  lastError='';return result;
 });
}
function forgetCategoryRule(ruleKey){
 if(!live)return Promise.reject(new Error('Connect Real Bank mode to remove a learned category'));
 const task=enqueue(()=>request('/category-rule',{ruleKey:String(ruleKey)}));
 return task.then(result=>{
  if(!result||result.saved!==true||result.scope!=='category-rule')
   throw Error('Removing the learned category was not acknowledged');
  lastError='';return result;
 });
}
function persistForecast(predictions){
 if(!live)return Promise.reject(new Error('Connect Real Bank mode to save private forecast settings'));
 // Snapshot immediately, before a user can make another forecast edit.
 // Encrypted planning preferences are distinct from the read-only source
 // bank transactions and from historical category corrections.
 const body={predictions:JSON.parse(JSON.stringify(predictions||{}))};
 const acknowledged=result=>result?.saved===true&&result.scope==='predictions';
 const task=enqueue(async()=>{
  // Read at queue execution: earlier confirmed writes from this device have
  // advanced the baseline. Never use a revision from a rejected response.
  const basis=serverForecastRevision;
  let result;
  try{result=await request('/forecasts',body)}catch(error){
   if(error.status!==409||error.code!=='STALE_LEDGER'||!basis)throw error;
   const latest=await request('',undefined,{track:false});
   if(!latest.revision||!latest.result.connected||!live)throw error;
   if(latest.forecastRevision!==basis)
    throw Error('Forecast settings changed since this page loaded. Reload Ledger to review the latest predictions before trying again.');
   // The exact forecast snapshot and account scope are unchanged; only other
   // household settings changed. Preserve those via the scoped endpoint.
   // The original global server gate still rejects a race after this read.
   const retry=await request('/forecasts',body,{revision:latest.revision,track:false});
   result=retry.result;
   if(!acknowledged(result))throw Error('The forecast update was not acknowledged');
   await installAfterRebase();
   return result;
  }
  if(!acknowledged(result))throw Error('The forecast update was not acknowledged');
  lastError='';return result;
 });
 // A failed forecast save must reject its own action, but should not poison
 // unrelated subsequent bank refreshes or later successful forecast saves.
 return task.catch(error=>{
  // Forecast-validation errors are NOT Plaid login problems.
  lastErrorKind='save';
  lastError='The predicted transaction could not be saved: '+error.message;
  throw new Error(lastError);
 });
}
function persist(data){
 if(!live)return;
 const body={categoryOverrides:data.categoryOverrides||{},predictions:data.predictions||{},
  reviews:data.reviews||{},learning:data.learning||{},customCategories:data.customCategories||[]};
 // Capture this exact snapshot; serialize writes so rapid edits cannot reverse their order.
 return enqueue(()=>request('/adjustments',body)).catch(e=>{
  lastErrorKind='save';
  lastError='Your latest real-data change was not saved: '+e.message;
  const flash=document.getElementById('flash');if(flash)flash.textContent=lastError;
  return null;
 });
}
function bind(callbacks){
 host=callbacks;
 document.addEventListener('change',e=>{
  if(e.target?.id!=='ledger-mode-switch')return;
  if(e.target.value==='real')enter();else demo();
 });
 // Private authenticated Ledger is Real by default on every new device.
 // Only an explicit Demo choice on this device opts out; bank facts and
 // household decisions are always retrieved from the private server.
 if(localStorage.getItem(MODE)!=='demo')enter();
}
if(typeof module!=='undefined'&&module.exports)module.exports={record,prepare};
root.HouseholdLiveSource={bind,panel,warningBanner,persist,persistForecast,persistCreditKind,persistCategory,persistPurchaseSplit,categoryEditBasis,deleteCategory,renameCategory,forgetCategoryRule,enterReal:enter,refresh,mode:selection,
 get loading(){return loading},get error(){return lastError}};
})(typeof window!=='undefined'?window:globalThis);
