'use strict';
// Isolated one-account pilot. No access to the static Ledger or fictional Sandbox.
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs/promises'),path=require('node:path'),zlib=require('node:zlib');
const env=process.env;
const {inspect:accountForecastLinks}=require('./account-forecast-links.cjs');
// Load optional UI modules only inside their relevant edit endpoints.
// A deliberately partial static deployment must still start and serve /healthz.
const savedCategoryChoices=(predictions,customCategories=[],categoryOverrides={})=>
 require('../ledger-data.js').categories({
  predictions,customCategories,categoryOverrides
 });
if(!env.PILOT_PASSWORD||env.PILOT_PASSWORD.length<20||!env.PILOT_ENCRYPTION_KEY||!env.PLAID_CLIENT_ID||!env.PLAID_SECRET)
 throw Error('Missing pilot password (20+ characters), encryption key, or Plaid credentials');
const key=crypto.createHash('sha256').update(env.PILOT_ENCRYPTION_KEY).digest();
const file=env.PILOT_STATE_PATH||'/var/data/pilot.enc';
// Forecast preferences live beside the bank snapshot, but save independently.
// This avoids encrypting and rewriting every Plaid transaction for one edit.
const forecastFile=file+'.forecasts';
const plaidEnvironment=env.PLAID_ENV||'production';
const HOST={production:'https://production.plaid.com',sandbox:'https://sandbox.plaid.com'}[plaidEnvironment];
if(!HOST)throw Error('PLAID_ENV must be production or sandbox');
const deployedCommit=/^[a-f0-9]{40}$/i.test(String(env.RENDER_GIT_COMMIT||''))?env.RENDER_GIT_COMMIT:null;
// Only an authenticated, six-character ID suffix is needed to check which
// Plaid Dashboard team owns the live Render credentials.
const plaidClientIdEnding=String(env.PLAID_CLIENT_ID||'').length>=6?
 String(env.PLAID_CLIENT_ID).slice(-6):null;
// Private, temporary, sanitized diagnostics. No credential, account ID,
// transaction or bank amount is ever recorded; only authenticated users can
// view these observations. In particular, distinguish a locally shown stale
// error from a fresh provider response and show the actual Plaid environment.
let lastPlaidCall=null,lastSyncAttempt=null,lastRecovery=null;
const latestSyncAttempt=()=>lastSyncAttempt||state.syncAttempts?.at(-1)||state.lastSyncFailure||null;
const withSyncAttempt=(attempt)=>[...(Array.isArray(state.syncAttempts)?state.syncAttempts:[]),attempt].slice(-20);
const bankDiagnostics=()=>({
 environment:plaidEnvironment,deployCommit:deployedCommit,
 requestHost:HOST,clientIdEnding:plaidClientIdEnding,
 lastSyncAttempt:latestSyncAttempt()?{...latestSyncAttempt()}:null,
 lastPlaidCall:lastPlaidCall?{...lastPlaidCall}:null,
 lastRecovery:lastRecovery?{...lastRecovery}:null,
 recentSyncAttempts:Array.isArray(state.syncAttempts)?state.syncAttempts.slice(-20):[]
});
const stamp=()=>new Date().toISOString();
const freshState=()=>({items:[],transactions:{},accounts:[],lastSync:null,error:null,ledgerAdjustments:{}});
let state=freshState(),forecastWrites=Promise.resolve(),householdEditQueue=Promise.resolve(),accountRemovalBusy=false;
// Ephemeral, private single-use preview; never persisted or logged. A new
// preview replaces the old one; applying after any settings edit is rejected.
let amazonAiPreview=null;
// A newly requested OFF switch must stop the NEXT paid batch immediately,
// even while a previous approved batch is awaiting the provider.
let aiCategoryStopRequested=false,autoCategoryStopRequested=false;
const settingsRevision=()=>crypto.createHmac('sha256',key).update(JSON.stringify(state.ledgerAdjustments||{})).digest('hex');
// Separate comparison token for the complete forecast snapshot and its scope.
// A category-only change cannot change this token, but any forecast setting,
// category-definition or account-identity change must prevent automatic replay.
const forecastRevision=()=>crypto.createHmac('sha256',key).update('forecast-scope-v1:')
 .update(JSON.stringify([state.ledgerAdjustments?.predictions||{},state.ledgerAdjustments?.customCategories||[],
  state.accounts.map(a=>[a.id,a.itemId||null,a.type,a.subtype]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]))
 .digest('hex');
 // A long-lived scoped link derives from a random seed in the encrypted
 // household snapshot. The owner can recover it without storing the bearer token.
 const categoryShareHash=token=>crypto.createHmac('sha256',key).update('category-share-v1:'+token).digest('hex');
 const stableCategoryShareToken=share=>/^[a-f0-9]{64}$/.test(String(share?.seed||''))?
  crypto.createHmac('sha256',key).update('category-share-stable-v1:'+share.seed).digest('hex'):null;
 function validCategoryShare(req){
  const token=String(req.headers['x-ledger-share']||''),share=state.categoryShare;
  if(!state.items.length||!/^[a-f0-9]{64}$/.test(token)||!share)return false;
  const candidate=Buffer.from(categoryShareHash(token),'hex');
  // Do not resurrect expired legacy links. Preserve an active older link
  // after migration so a recipient's previously saved bookmark still works.
  const stable=stableCategoryShareToken(share);
  const hashes=[stable?share.hash:share.expiresAt>Date.now()?share.hash:null,
   stable?share.legacyHash:null];
  return hashes.some(hash=>/^[a-f0-9]{64}$/.test(String(hash||''))&&
   crypto.timingSafeEqual(Buffer.from(hash,'hex'),candidate));
 }
const staleMessage='Ledger has newer saved changes. This edit was not saved. Reload the page to review the latest changes.';
function normalizeState(){
 if(!Array.isArray(state.items))state.items=[];
 if(state.item?.token&&state.accountId&&!state.items.some(i=>i.id===state.item.id))
  state.items.push({id:state.item.id,token:state.item.token,cursor:state.cursor||null,accountIds:[String(state.accountId)]});
 for(const i of state.items)i.accountIds=Array.isArray(i.accountIds)?i.accountIds.map(String):[];
 delete state.item;delete state.accountId;delete state.cursor;
 state.transactions=state.transactions&&typeof state.transactions==='object'?state.transactions:{};
 state.accounts=Array.isArray(state.accounts)?state.accounts:[];
 state.ledgerAdjustments=state.ledgerAdjustments||{};
}
function encrypted(value){
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([c.update(Buffer.from(JSON.stringify(value))),c.final()]);
 return JSON.stringify({iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),
  data:data.toString('base64')});
}
function decrypted(text){
 const b=JSON.parse(text),d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(b.iv,'base64'));
 d.setAuthTag(Buffer.from(b.tag,'base64'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(b.data,'base64')),d.final()]).toString());
}
async function load(){
 try{state=decrypted(await fs.readFile(file,'utf8'));normalizeState()}
 catch(e){if(e.code!=='ENOENT')throw e}
 // A crash during an all-account disconnect must not import preferences
 // from the former household into a new bank connection.
 if(state.forecastResetRequired){
  try{await fs.unlink(forecastFile)}catch(e){if(e.code!=='ENOENT')throw e}
  const ready={...state};delete ready.forecastResetRequired;
  await atomicEncryptedWrite(file,ready);state=ready;
 }
 // Existing users start with their previous encrypted predictions in pilot.enc.
 // Once a forecast is saved separately, this tiny file is authoritative.
 try{
  const predictions=decrypted(await fs.readFile(forecastFile,'utf8'));
  if(!predictions||typeof predictions!=='object'||Array.isArray(predictions))
   throw Error('Invalid encrypted forecast preferences');
  state.ledgerAdjustments.predictions=predictions;
 }catch(e){if(e.code!=='ENOENT')throw e}
 remapPostedMetadata(state.ledgerAdjustments);
}
// The bank snapshot's provider replacement IDs are the durable migration log.
// Replay after loading the independently saved forecast file, so a crash between
// files cannot orphan a pending note or undo its recurring evidence link.
function remapPostedMetadata(adjustments,transactions=state.transactions){
 for(const t of [...(state.transactionReplacements||[]),...Object.values(transactions||{})]){
  if(t.pendingId)require('../ledger-data.js').remapTransactionMetadata(
   adjustments,t.accountId,t.pendingId,t.id);
 }
 return adjustments;
}
// Serialize writes to each encrypted file and stage them under a unique,
// exclusive temporary name. Failed writes never replace the last good file.
// Keep this small boundary shared by bank history, forecasts and sessions.
const encryptedWriteQueues=new Map();
async function atomicEncryptedWrite(filename,value){
 const ciphertext=encrypted(value);
 const previous=encryptedWriteQueues.get(filename)||Promise.resolve();
 const write=previous.catch(()=>{}).then(async()=>{
  await fs.mkdir(path.dirname(filename),{recursive:true});
  const temporary=filename+'.tmp-'+process.pid+'-'+crypto.randomBytes(12).toString('hex');
  try{
   await fs.writeFile(temporary,ciphertext,{mode:0o600,flag:'wx',flush:true});
   await fs.rename(temporary,filename);
  }finally{
   try{await fs.unlink(temporary)}catch(error){if(error.code!=='ENOENT')throw error}
  }
 });
 encryptedWriteQueues.set(filename,write);
 try{await write}
 finally{if(encryptedWriteQueues.get(filename)===write)encryptedWriteQueues.delete(filename)}
}
async function save(){
 await atomicEncryptedWrite(file,state);
}
// An Item is removed from the durable local bank snapshot before Plaid is
// asked to revoke it. Encrypted pending entries survive any crash and make
// external cleanup retryable without presenting a revoked Item as connected.
function pendingRevocations(){return Array.isArray(state.pendingRevocations)?state.pendingRevocations:[]}
async function finishPendingRevocation(itemId){
 const pending=pendingRevocations().find(p=>p.id===itemId);
 if(!pending)return;
 try{await plaid('/item/remove',{access_token:pending.token})}
 catch(error){
  if(error.plaidCode!=='ITEM_NOT_FOUND')throw error;
 }
 const next={...state,pendingRevocations:pendingRevocations().filter(p=>p.id!==itemId)};
 try{await atomicEncryptedWrite(file,next)}
 catch(error){error.revocationAcknowledged=true;throw error}
 state=next;
}
async function resumePendingRevocations(){
 for(const pending of [...pendingRevocations()]){
  try{await finishPendingRevocation(pending.id)}catch{
   // Retain the encrypted retry token, not an apparently active Item.
  }
 }
 return pendingRevocations().length;
}
function scheduleRevocationRecovery(){
 if(!pendingRevocations().length)return;
 const prior=householdEditQueue;
 let release;
 householdEditQueue=new Promise(done=>{release=done});
 Promise.resolve(prior).then(()=>resumePendingRevocations()).catch(()=>{}).finally(release);
}
// Session records are separately encrypted and persisted on the existing
// private disk. Never store passwords, bank data or raw bearer IDs there.
const auth=require('./session-auth.cjs')({
 password:env.PILOT_PASSWORD,secret:key,sessionFile:file+'.sessions',
 decrypted,atomicEncryptedWrite
});
// One small encrypted write per forecast edit. The full encrypted bank ledger
// is neither touched nor read, and concurrent browser saves are serialized.
// Only inputs that can affect the canonical projection invalidate its
// 1,095-day result. Notes, budget targets/order, and card warning
// acknowledgements are private display metadata, not financial facts.
// Keep this exclusion list in sync with planner.js forecastFor().
// Compare values rather than object identity: saves replace the preferences.
function projectedPreferencesSignature(predictions){
 const {transactionNotes,categoryDisplayOrder,categoryMonthlyBudgets,
  cardPaymentReviewAcks,accountNicknames,themeColors,categoryReviewDismissals,...financial}=predictions||{};
 return JSON.stringify(financial);
}
async function saveForecast(predictions,expectedRevision){
 predictions=remapPostedMetadata({predictions:structuredClone(predictions)}).predictions;
 // All writes share this serialized encrypted boundary. Compare against the
 // last saved snapshot INSIDE the queue, so repeated client submissions are
 // idempotent and can never create a new duplicate. Existing legacy duplicate
 // records may remain until the user decides what to do with them; they must
 // not block Ignore, category edits, or other unrelated review decisions.
 const write=forecastWrites.catch(()=>{}).then(async()=>{
  // Check inside the write queue. Identical repeat requests remain idempotent.
  if(expectedRevision&&expectedRevision!==settingsRevision()){
   if(JSON.stringify(state.ledgerAdjustments?.predictions||{})===JSON.stringify(predictions))return;
   const error=new Error(staleMessage);error.httpStatus=409;throw error;
  }
  const previous=state.ledgerAdjustments?.predictions||{};
  require('../planner-transactions.js').assertNoNewForecastDuplicates(previous,predictions);
  const forecastChanged=projectedPreferencesSignature(previous)!==
   projectedPreferencesSignature(predictions);
  await atomicEncryptedWrite(forecastFile,predictions);
  state.ledgerAdjustments.predictions=predictions;
  // Do not invalidate for a note, category-order, budget-target or warning
  // acknowledgement save. Forecast-changing edits must expire the bundle
  // before any subsequent private GET can reuse an obsolete projection.
  if(forecastChanged){invalidatePrepared();schedulePrepared()}
 });
 forecastWrites=write.catch(()=>{});
 await write;
}
async function plaid(endpoint,body,credentialsInHeaders=false){
 const observation={at:stamp(),endpoint,outcome:'started'};
 lastPlaidCall=observation;
 try{
  // Plaid supports credentials in the JSON body or in these headers.
  // Only retry using headers after an explicit client_id/secret rejection.
  const headers={'Content-Type':'application/json'};
  if(credentialsInHeaders){
   headers['PLAID-CLIENT-ID']=env.PLAID_CLIENT_ID;
   headers['PLAID-SECRET']=env.PLAID_SECRET;
  }
  const requestBody=credentialsInHeaders?body:{...body,client_id:env.PLAID_CLIENT_ID,secret:env.PLAID_SECRET};
  const resp=await fetch(HOST+endpoint,{method:'POST',headers,body:JSON.stringify(requestBody),signal:AbortSignal.timeout(25000)});
  const data=await resp.json();
  if(!resp.ok||data.error_code){
   const code=String(data.error_code||resp.status).slice(0,60),
    error=new Error('Plaid request failed: '+code);
   // Expose only response metadata, not Plaid's raw error_message: provider
   // messages may echo credentials or bank request values.
   const httpStatus=Number.isInteger(resp.status)&&resp.status>=100&&resp.status<=599?resp.status:null;
   const errorType=/^[A-Z_]{3,40}$/.test(String(data.error_type||''))?data.error_type:null;
   const hasProviderMessage=typeof data.error_message==='string'&&!!data.error_message.trim();
   // Store only a recognized field name. Plaid error_message can contain
   // rejected values and must never be sent to the Ledger browser.
   const field=String(data.error_message||'').match(/\b(?:access_token|cursor|count|client_id|secret|products|country_codes|language|client_name|client_user_id|redirect_uri|account_id|start_date|end_date)\b/i)?.[0];
   const requestId=/^[a-zA-Z0-9_-]{3,80}$/.test(String(data.request_id||''))?data.request_id:null;
   observation.outcome='provider_error';
   observation.code=code;
   if(httpStatus)observation.httpStatus=httpStatus;
   if(errorType)observation.errorType=errorType;
   observation.hasProviderMessage=hasProviderMessage;
   if(requestId)observation.requestId=requestId;
   if(field)observation.field=field.toLowerCase();
   error.plaidCode=code;error.plaidEndpoint=endpoint;
   error.plaidRequestId=requestId;error.plaidField=field?.toLowerCase()||null;
   error.plaidHttpStatus=httpStatus;error.plaidErrorType=errorType;
   error.plaidHasProviderMessage=hasProviderMessage;
   throw error;
  }
  observation.outcome='success';
  return data;
 }catch(error){
  // If a fetch never got a readable JSON response, this was not a confirmed
  // Plaid INVALID_FIELD and will not have any Plaid request ID to find.
  if(observation.outcome==='started')observation.outcome='transport_or_response_error';
  throw error;
 }
}
function incompleteBankResponse(){
 return Object.assign(new Error('Bank refresh incomplete. Last successful balances and transactions were retained.'),{httpStatus:502,bankResponseIncomplete:true});
}
async function sync(){
 lastSyncAttempt={at:stamp(),outcome:'started'};lastPlaidCall=null;lastRecovery=null;
 try{
 if(!state.items.length)throw Error('No connected accounts');
 const stages=[],observedAt=stamp(),allIds=new Set();
 // At most ONE automatic extra read per refresh, regardless of page or
 // institution count. No mutation, relinking, cursor reset or retry of a
 // rejected request field, login failure or explicit rate limit.
 let transientRetryUsed=false;
 async function readPlaid(endpoint,body,credentialsInHeaders=false){
  try{return await plaid(endpoint,body,credentialsInHeaders)}
  catch(error){
   const temporary=[500,502,503,504].includes(error.plaidHttpStatus)||
    (lastPlaidCall?.outcome==='transport_or_response_error'&&
     ['TypeError','TimeoutError','AbortError'].includes(error.name));
   if(transientRetryUsed||!temporary||['ITEM_LOGIN_REQUIRED','INVALID_FIELD'].includes(error.plaidCode))
    throw error;
   transientRetryUsed=true;
   await new Promise(resolve=>setTimeout(resolve,500));
   try{
    const result=await plaid(endpoint,body,credentialsInHeaders);
    lastRecovery={at:stamp(),kind:'transient_read',outcome:'recovered'};
    return result;
   }catch(retryError){
    lastRecovery={at:stamp(),kind:'transient_read',outcome:'failed'};
    throw retryError;
   }
  }
 }
 for(const item of state.items){
  try{
  if(!item.token||!item.accountIds?.length)throw Error('Incomplete connected institution');
  // Finish all pages before making ANY source or cursor changes. If Plaid
  // identifies an invalid optional count, retry without that field (default
  // 100). If it specifically rejects the previously saved cursor, replay
  // from the start using the SAME Item token and merge by transaction ID.
  // This does not delete old records absent from the replay; a failed replay
  // preserves both the original cursor and the last successful bank snapshot.
  const readPages=async(start,withCount=true,credentialsInHeaders=false)=>{
   for(let attempt=0;attempt<3;attempt++){
    let cursor=start,complete=false;
    const pages=[],seenCursors=new Set(cursor?[cursor]:[]);
    try{
     for(let n=0;n<100;n++){
      const body={access_token:item.token,
       ...(withCount?{count:500}:{}),...(cursor?{cursor}:{})};
      const page=await readPlaid('/transactions/sync',body,credentialsInHeaders);
      if(!Array.isArray(page.added)||!Array.isArray(page.modified)||
       !Array.isArray(page.removed)||typeof page.next_cursor!=='string'||
       typeof page.has_more!=='boolean'||
       (!page.next_cursor&&(cursor||page.has_more||page.added.length||page.modified.length||page.removed.length))||
       (page.has_more&&seenCursors.has(page.next_cursor)))
       throw incompleteBankResponse();
      pages.push(page);cursor=page.next_cursor;seenCursors.add(cursor);
      if(!page.has_more){complete=true;break}
     }
     if(!complete)throw incompleteBankResponse();
     return {cursor,pages};
    }catch(error){
     if(error.plaidCode!=='TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'||
      attempt===2)throw error;
    }
   }
  };
  const savedCursor=typeof item.cursor==='string'&&item.cursor?item.cursor:undefined;
  let result;
  try{result=await readPages(savedCursor)}
  catch(error){
   const invalid=error.plaidCode==='INVALID_FIELD'&&
    error.plaidEndpoint==='/transactions/sync';
   if(invalid&&error.plaidField==='count')
    result=await readPages(savedCursor,false);
   else if(invalid&&error.plaidField==='cursor'&&savedCursor)
    result=await readPages(undefined);
   else if(invalid&&['client_id','secret'].includes(error.plaidField)){
    // Exact same credentials/Item/cursor. No relinking or data reset.
    try{
     result=await readPages(savedCursor,true,true);
     lastRecovery={at:stamp(),kind:'header_credentials',outcome:'recovered'};
    }catch(retryError){
     const failedSyncCall=lastPlaidCall?{...lastPlaidCall}:null;
     try{
      await plaid('/item/get',{access_token:item.token},true);
      lastRecovery={at:stamp(),kind:'header_credentials',outcome:'item_accepted_sync_failed'};
     }catch(itemError){
      lastRecovery={at:stamp(),kind:'header_credentials',
       outcome:itemError.plaidCode?'item_rejected':'item_unavailable',
       ...(itemError.plaidCode?{code:itemError.plaidCode}:{})};
     }finally{lastPlaidCall=failedSyncCall}
     throw retryError;
    }
   }
   else if(invalid&&!error.plaidField){
    // Omit ONLY the optional page-size field; never speculate about a
    // different cursor, Item, or credential. Changes stage on full success.
    try{
     result=await readPages(savedCursor,false);
     lastRecovery={at:stamp(),kind:'optional_count',outcome:'recovered'};
    }catch(retryError){
     // Read-only Item metadata distinguishes a working bank Item from
     // a Transactions-only failure without modifying source records.
     const failedSyncCall=lastPlaidCall?{...lastPlaidCall}:null;
     try{
      await plaid('/item/get',{access_token:item.token});
      lastRecovery={at:stamp(),kind:'item_check',outcome:'accepted'};
     }catch(itemError){
      lastRecovery={at:stamp(),kind:'item_check',
       outcome:itemError.plaidCode?'rejected':'unavailable',
       ...(itemError.plaidCode?{code:itemError.plaidCode}:{}),
       ...(itemError.plaidField?{field:itemError.plaidField}:{})};
     }finally{lastPlaidCall=failedSyncCall}
     throw retryError;
    }
   }else throw error;
  }
  const {cursor,pages}=result;
  const response=await readPlaid('/accounts/get',{access_token:item.token});
  if(!Array.isArray(response.accounts))throw incompleteBankResponse();
  const selected=[];
  for(const id of item.accountIds){
   if(allIds.has(id))throw Error('An account is connected multiple times');
   allIds.add(id);
   const matches=response.accounts.filter(x=>x?.account_id===id);
   if(matches.length!==1)throw incompleteBankResponse();
   const a=matches[0];
   if(!['depository','credit'].includes(a.type))throw Error('Unsupported account type');
   // Null is an explicit provider-reported unavailable balance. Missing
   // balance objects, strings and nonfinite values are malformed responses.
   if(!a.balances||typeof a.balances!=='object'||Array.isArray(a.balances)||
      !Object.hasOwn(a.balances,'current')||
      (a.balances.current!==null&&!Number.isFinite(a.balances.current))||
      (a.balances.available!=null&&!Number.isFinite(a.balances.available)))
    throw incompleteBankResponse();
   selected.push({id:a.account_id,name:a.name,mask:a.mask||null,type:a.type,subtype:a.subtype,
    itemId:item.id,current:a.balances?.current??null,available:a.balances?.available??null,
    balanceObservedAt:observedAt,currency:a.balances?.iso_currency_code||'USD'});
  }
  stages.push({item,cursor,pages,accounts:selected});
  }catch(error){
   if(error.plaidCode){
    // Request-validation errors aren't proof of an expired bank login.
    // Persist a per-Item diagnostic while retaining the entire last-known-good
    // bank snapshot, original token, cursor and encrypted forecast preferences.
    item.syncIssue={code:error.plaidCode,endpoint:error.plaidEndpoint||null,
     observedAt:stamp(),environment:plaidEnvironment,
     ...(error.plaidHttpStatus?{httpStatus:error.plaidHttpStatus}:{}),
     ...(error.plaidErrorType?{errorType:error.plaidErrorType}:{}),
     ...(error.plaidHasProviderMessage!==undefined?{hasProviderMessage:error.plaidHasProviderMessage}:{}),
     ...(error.plaidField?{field:error.plaidField}:{}),
     ...(error.plaidRequestId?{requestId:error.plaidRequestId}:{})};
    if(error.plaidCode==='ITEM_LOGIN_REQUIRED'){
     item.reconnectRequired=true;
     error.reconnectAccountId=item.accountIds[0]||null;
    }
    await save();
   }
   throw error;
  }
 }
 const next={...state.transactions},adjustments=structuredClone(state.ledgerAdjustments||{}),
  overrides=adjustments.categoryOverrides||{},replacements=[...(state.transactionReplacements||[])];
 adjustments.categoryOverrides=overrides;
 for(const stage of stages){
  const ids=new Set(stage.item.accountIds);
  for(const page of stage.pages){
   for(const t of [...page.added,...page.modified]){
    if(typeof t?.account_id!=='string'||!t.account_id)throw incompleteBankResponse();
    if(!ids.has(t.account_id))continue;
    if(typeof t.transaction_id!=='string'||!t.transaction_id||!Number.isFinite(t.amount)||
       typeof t.pending!=='boolean'||!/^\d{4}-\d{2}-\d{2}$/.test(t.date)||
       !Number.isFinite(Date.parse(t.date))||new Date(t.date).toISOString().slice(0,10)!==t.date)
     throw incompleteBankResponse();
    const existing=next[t.transaction_id];
    if(existing&&((existing.itemId&&existing.itemId!==stage.item.id)||
       (existing.accountId&&existing.accountId!==t.account_id)))throw incompleteBankResponse();
    let firstPendingDate=null;
    if(t.pending_transaction_id){
     const replacement=replacements.find(r=>r.pendingId===t.pending_transaction_id&&r.accountId===t.account_id);
     if(replacement&&replacement.id!==t.transaction_id)throw Error('Conflicting pending replacement identity');
     if(!replacement)
      replacements.push({accountId:t.account_id,pendingId:t.pending_transaction_id,id:t.transaction_id});
     const predecessor=next[t.pending_transaction_id];
     firstPendingDate=predecessor?.firstPendingDate||
      (predecessor?.pending?predecessor.date:null);
     if(predecessor&&(predecessor.accountId!==t.account_id||predecessor.itemId!==stage.item.id))
      throw Error('Pending predecessor belongs to another account or Item');
     require('../ledger-data.js').remapTransactionMetadata(adjustments,t.account_id,t.pending_transaction_id,t.transaction_id);
     delete next[t.pending_transaction_id];
    }
    const previous=next[t.transaction_id];
    firstPendingDate=firstPendingDate||previous?.firstPendingDate||
     (previous?.pending?previous.date:null)||(t.pending?t.date:null);
    next[t.transaction_id]={id:t.transaction_id,accountId:t.account_id,itemId:stage.item.id,
     date:t.date,firstPendingDate,name:t.name,merchant:t.merchant_name||t.name,amount:t.amount,
     pending:!!t.pending,pendingId:t.pending_transaction_id||null,
     category:t.personal_finance_category||null};
   }
   for(const t of page.removed){
    if(typeof t?.transaction_id!=='string'||!t.transaction_id)throw incompleteBankResponse();
    const existing=next[t.transaction_id];
    if(existing?.itemId&&existing.itemId!==stage.item.id)throw incompleteBankResponse();
    if(!existing||ids.has(existing.accountId)||!existing.accountId){
     delete next[t.transaction_id];delete overrides[t.transaction_id];delete adjustments.amazonAllocations?.[t.transaction_id];delete adjustments.manualPurchaseSplits?.[t.transaction_id];
      delete adjustments.amazonEvidence?.[t.transaction_id];
      delete adjustments.amazonRefunds?.[t.transaction_id];
      delete adjustments.categoryProvenance?.[t.transaction_id];
    }
   }
  }
 }
 const legacyId=state.accounts.length===1?state.accounts[0].id:null;
 if(legacyId)for(const [id,t] of Object.entries(next))if(!t.accountId)next[id]={...t,accountId:legacyId};
 const selectedIds=new Set(stages.flatMap(s=>s.accounts.map(a=>a.id)));
 for(const [id,t] of Object.entries(next))if(t.accountId&&!selectedIds.has(t.accountId)){delete next[id];delete overrides[id];delete adjustments.amazonAllocations?.[id];delete adjustments.manualPurchaseSplits?.[id];
  delete adjustments.amazonEvidence?.[id];delete adjustments.amazonRefunds?.[id];
  delete adjustments.categoryProvenance?.[id]}
 const committed={...state,transactions:next,accounts:stages.flatMap(s=>s.accounts),
  transactionReplacements:replacements,ledgerAdjustments:adjustments,
  items:state.items.map(i=>{
   const {syncIssue:_oldIssue,...item}=i;
   return {...item,cursor:stages.find(s=>s.item.id===i.id).cursor,reconnectRequired:false};
  }),lastSync:observedAt,error:null,lastSyncFailure:null,
  syncAttempts:withSyncAttempt({at:lastSyncAttempt.at,outcome:'success',retried:transientRetryUsed})};
 committed.forecastObservations=require('./forecast-accuracy.cjs').observe(state.forecastObservations,
  committed.accounts,require('./prepared-forecast.cjs').pacificDate(new Date(observedAt)));
 // Publish source rows, cursors and preference remapping together only after
 // the encrypted snapshot is durable. The forecast file is replayed on load.
 await atomicEncryptedWrite(file,committed);state=committed;
 lastSyncAttempt.outcome='success';
 // No paid AI request on bank synchronization.
 return {transactions:Object.keys(next).length,accounts:state.accounts.length,institutions:state.items.length};
 }catch(error){
  lastSyncAttempt.outcome='failed';
  // Retain a sanitized failure marker across a restart, independently of
  // the last good bank observation. Never copy provider payloads or errors.
  if(state.items.length){
   const failure={at:lastSyncAttempt.at,outcome:'failed',kind:error.bankResponseIncomplete?'incomplete_response':error.plaidCode?'provider_error':'refresh_failed'};
   const retained={...state,lastSyncFailure:failure,syncAttempts:withSyncAttempt(failure)};
   try{await atomicEncryptedWrite(file,retained);state=retained}catch{/* Preserve the original failure and last durable snapshot. */}
  }
  throw error
 }
}

// Amazon cloud sync is independent of paid AI categorization and of the
// browser extension. It never exposes Plaid or TinyFish credentials in API responses.
const cloudAmazon=(()=>{
 try{return require('./amazon-cloud.cjs')}
 catch(error){
  if(error.code!=='MODULE_NOT_FOUND')throw error;
  // During partial upgrades the bank service must still start and expose
  // its independent health checks. Do not start any paid provider work.
  return {safeStatus:()=>({enabled:false,connected:false,unavailable:true,
    lastOutcome:'Amazon cloud component unavailable; verify the deployment'}),
   due:()=>false};
 }
})();
let cloudWorkBusy=false;
async function withHouseholdEdit(work){
 const previous=householdEditQueue;let release;
 householdEditQueue=new Promise(resolve=>{release=resolve});
 await previous;try{return await work()}finally{release()}
}
const cloudStatus=()=>cloudAmazon.safeStatus(state);
async function changeCloudSettings(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    !['connect','enable','disable','disconnect'].includes(body.action))
  throw Object.assign(Error('Choose a valid Amazon sync action'),{httpStatus:400});
 let verifiedProfile=null;
 if(body.action==='connect'){
  if(Object.keys(body).sort().join(',')!=='action,apiKey'||
     !cloudAmazon.ensureKey(body.apiKey))
   throw Object.assign(Error('Paste a valid TinyFish API key'),{httpStatus:400});
  // Read-only connection validation: requires a default TinyProfile, and
  // checks Amazon signed-in evidence when TinyFish exposes that metadata.
  verifiedProfile=await cloudAmazon.validateKey(body.apiKey);
 }
 return withHouseholdEdit(async()=>{
  const old=state.amazonCloud||{};
  if(old.run&&['connect','disconnect','enable'].includes(body.action))
   throw Object.assign(Error('An Amazon check may still be running. Turn automatic updates OFF; wait for the check to finish before reconnecting or disconnecting. If it is stuck, check your runs in TinyFish before changing the key.'),{httpStatus:409});
  let next={...old};
  if(body.action==='connect'){
   next.apiKey=body.apiKey;next.profileId=verifiedProfile.profileId;
   next.amazonSignInClaimed=verifiedProfile.amazonSignInClaimed;
   next.enabled=false;next.lastError=null;next.pausedReason=null;
  }else if(body.action==='enable'){
   if(Object.keys(body).length!==1||!next.apiKey||!next.profileId)
    throw Object.assign(Error('Connect TinyFish and save your Amazon TinyProfile before enabling updates'),{httpStatus:409});
   if(!state.items.length)
    throw Object.assign(Error('Connect your bank in Ledger before turning on Amazon updates'),{httpStatus:409});
   // First activation never imports older unrelated charges or backfills a
   // surprise 45-day history. New postings after activation are eligible.
   if(!next.baselineAt)next=cloudAmazon.baseline(state,next);
   next.enabled=true;next.lastError=null;next.pausedReason=null;
   next.lastOutcome='Automatic checks enabled. Waiting for new Amazon charges.';
  }else if(body.action==='disable'){
   if(Object.keys(body).length!==1)throw Object.assign(Error('Unexpected setting'),{httpStatus:400});
   next.enabled=false;next.lastOutcome=next.run?
    'Updates OFF. An already-started check may still finish.':'Automatic updates OFF';
  }else{
   if(Object.keys(body).length!==1)throw Object.assign(Error('Unexpected setting'),{httpStatus:400});
   next.enabled=false;delete next.apiKey;delete next.profileId;
   delete next.amazonSignInClaimed;
   next.lastOutcome='Disconnected from TinyFish';next.pausedReason=null;
  }
  state.amazonCloud=next;
  try{await save()}catch(error){state.amazonCloud=old;throw error}
  return cloudStatus();
 });
}
async function runCloudAmazon(manual=false){
 if(cloudWorkBusy)return {busy:true,...cloudStatus()};
 cloudWorkBusy=true;
 try{return await withHouseholdEdit(async()=>{
  const current=state.amazonCloud||{};
  if((!manual&&!current.enabled)||!current.apiKey)
   return {disabled:true,error:'Connect TinyFish before checking Amazon',...cloudStatus()};
  if(!current.profileId)return {error:'Reconnect TinyFish to verify its saved Amazon profile before running',...cloudStatus()};
  if(current.run)return {busy:true,...cloudStatus()};
  if(accountRemovalBusy||!state.items.length)return {error:'Connect a bank before Amazon can sync'};
  // A legacy partial-order mismatch is not a payment-first failure; the
  // owner may run the one expressly consented improved manual pilot.
  if(current.pausedReason&&!(manual&&!cloudAmazon.paymentPilotPassed(current)&&
    ['no-matches','partial-report'].includes(current.pausedReason)))
   return {needsAttention:true,...cloudStatus()};
  if(!current.baselineAt)return {error:'Turn automatic updates off and back on to finish the safe starting-point setup',...cloudStatus()};
  const limitReason=cloudAmazon.limit(current);
  if(limitReason)return {limitReached:true,error:limitReason,...cloudStatus()};
  // Do not silently spend on a newly redesigned extraction workflow.
  // Existing paid schedules resume only after a manual payment-to-product
  // match has actually been verified by the stricter parser/matcher.
  if(!manual&&!cloudAmazon.paymentPilotPassed(current))
   return {pilotRequired:true,...cloudStatus()};
  const slot=cloudAmazon.local();
  if(!manual&&!cloudAmazon.due(current))return {notDue:true,...cloudStatus()};
  const cfg={...current,lastAttemptAt:stamp(),
   ...(manual?{}:{lastScheduledDay:slot.day}),
   lastOutcome:'Checking for new Amazon bank charges',lastError:null};
  state.amazonCloud=cfg;
  await save(); // Durable reservation avoids duplicate automatic work on restart.
  try{await sync()}catch(error){
   state.amazonCloud={...state.amazonCloud,
    lastOutcome:'Bank refresh failed; Amazon browser was not started',
    lastError:'Bank refresh needs attention. Use Sync in Ledger.'};
   await save();return cloudStatus();
  }
  // A manually consented payment-first check may revisit previously
  // inspected purchases that still have no product Note OR an unchanged,
  // importer-produced Possible Note. The latter may safely become verified
  // only after a unique charge-linked product is observed; hand-edited Notes
  // and previously confirmed payments are never re-targeted.
  const targets=manual?cloudAmazon.manualCandidates(state):cloudAmazon.eligible(state);
  if(!targets.length){
   const outcome=manual?
    'Payment test not started: no unresolved Amazon charges in the last 45 days with missing product Notes or eligible unverified Possible Notes. No paid TinyFish run started.':
    'Automatic Amazon check skipped: no new eligible posted charges. No paid TinyFish run started.';
   state.amazonCloud={...state.amazonCloud,lastOutcome:outcome,
    lastCount:0,lastMatched:0,lastUnmatched:0,lastCheckedAt:stamp()};
   await save();return {skipped:true,skipReason:'no-eligible-charges',...cloudStatus()};
  }
  // Reserve the exact target set BEFORE the provider can charge. An unknown
  // outcome remains blocked and needs manual reconciliation, never auto-retry.
  const startedAt=stamp(),recent=cloudAmazon.runsInWindow(state.amazonCloud).starts;
  state.amazonCloud={...state.amazonCloud,run:{status:'launching',
   startedAt,manual,strategy:cloudAmazon.PAYMENT_VERSION,
   targets:targets.map(t=>t.key)},
   runStarts:[...recent,startedAt]}; // durable, shared 30-day limit
  await save();
  let id;
  try{id=await cloudAmazon.start(state.amazonCloud.apiKey,state.amazonCloud.profileId)}
  catch(error){
   // Definitive 4xx rejection cannot be a paid run; release its reservation.
   // Network failures/5xx could already be billable, so never retry them
   // automatically without first reconciling the provider run history.
   const definitelyNotStarted=error.notStarted===true;
   state.amazonCloud={...state.amazonCloud,
    run:definitelyNotStarted?null:{...state.amazonCloud.run,status:'uncertain'},
    runStarts:definitelyNotStarted?recent:state.amazonCloud.runStarts,
    enabled:false,pausedReason:'tinyfish-start',
    lastOutcome:definitelyNotStarted?
     'Paused: TinyFish declined the request; no paid run started':
     'Paused: could not verify whether TinyFish started; duplicate runs blocked',
    lastError:String(error.message||error).slice(0,260)};
   await save();return cloudStatus();
  }
  state.amazonCloud={...state.amazonCloud,
   run:{...state.amazonCloud.run,id,status:'running'},
   lastOutcome:'TinyFish is reading Amazon payments and linked products'};
  await save();
  return {started:true,...cloudStatus()};
 })}
 finally{cloudWorkBusy=false}
}
// Re-use a provider's already completed result. Never starts another Agent,
// changes TinyFish wallet state, overrides a daily launch limit or sends bank
// identifiers to the browser. Old failed checks may not have a stored run ID,
// so the owner may supply the ID from their TinyFish run history.
async function reprocessCloudAmazon(runId,{automatic=false}={}){
 if(cloudWorkBusy)throw Object.assign(Error('Amazon is busy'),{httpStatus:409});
 if(!/^[A-Za-z0-9-]{16,90}$/.test(String(runId||'')))
  throw Object.assign(Error('Paste the completed TinyFish run ID'),{httpStatus:400});
 cloudWorkBusy=true;
 try{return await withHouseholdEdit(async()=>{
  const before=state.amazonCloud||{};
  const pinned=[before.lastCompletedRunId,before.lastFailedRunId].filter(Boolean);
  const paused=['invalid-report','empty-report','no-matches','partial-report']
   .includes(before.pausedReason);
  if(!before.apiKey||!before.profileId||before.run||
     !(pinned.includes(runId)||paused&&!pinned.length))
   throw Object.assign(Error('This completed Amazon check is no longer available for a free recheck'),{httpStatus:409});
  let provider;
  try{provider=await cloudAmazon.getRun(before.apiKey,runId)}
  catch{throw Object.assign(Error('Cannot retrieve that completed TinyFish run'),{httpStatus:409})}
  const at=Date.parse(provider.created_at);
  if(provider.status!=='COMPLETED'||provider.run_id!==runId||
     provider.profile_attached!==true||provider.profile_id!==before.profileId||
     !cloudAmazon.knownGoal(provider.goal)||
     !Number.isFinite(at)||at>Date.now()+300000||at<Date.now()-30*86400000)
   throw Object.assign(Error('This is not a recent completed run from the connected Amazon profile'),{httpStatus:409});
  // No new/post-run bank charges may be imported using an earlier result.
  const keyForAmazon=require('./amazon-pairing.cjs').keyFor;
  const txByKey=new Map(Object.values(state.transactions||{}).map(tx=>
   [keyForAmazon(tx),tx]));
  // Include *previously inspected* charges if they still lack a product
  // Note. The paid schedule excludes them to avoid repeated browser bills;
  // reusing a saved completed result has no new browser charge.
  const notes=state.ledgerAdjustments?.predictions?.transactionNotes||{};
  const targets=cloudAmazon.eligible(state,{retry:true}).filter(t=>{
   const tx=txByKey.get(t.key);
   return tx&&!String(notes[t.key]||'').trim()&&
    Date.parse(tx.date+'T12:00:00Z')<=at+86400000;
  }).map(t=>t.key);
  if(!targets.length)
   throw Object.assign(Error('No unnoted Amazon charge from this completed report remains to recheck. No paid browser run started.'),{httpStatus:409});
  state.amazonCloud={...before,
   ...(automatic?{lastRecoveryAttemptVersion:cloudAmazon.RECOVERY_VERSION}:{}),
   run:{id:runId,targets,status:'reprocessing',
    replay:true,startedAt:stamp()},
   lastOutcome:'Reading the saved Amazon result again without another paid browser run',
   lastError:null};
  await save();
  setImmediate(()=>finishCloudAmazon().catch(()=>{}));
  return {reprocessing:true,...cloudStatus()};
 })}
 finally{cloudWorkBusy=false}
}
async function finishCloudAmazon(){
 if(cloudWorkBusy||!state.amazonCloud?.run?.id||!state.amazonCloud?.apiKey)return;
 cloudWorkBusy=true;
 try{
  const id=state.amazonCloud.run.id;
  let result;
  try{result=await cloudAmazon.getRun(state.amazonCloud.apiKey,id)}
  catch(error){
   await withHouseholdEdit(async()=>{
    if(state.amazonCloud?.run?.id!==id)return;
    state.amazonCloud={...state.amazonCloud,
     lastError:String(error.message||error).slice(0,150)};
    await save();
   });return;
  }
  if(!['COMPLETED','FAILED','CANCELLED'].includes(result.status))return;
  await withHouseholdEdit(async()=>{
   const before=state.amazonCloud||{},run=before.run;
   if(run?.id!==id)return; // Another process/device completed it.
   const updated={...before,run:null,lastError:null};
   if(result.status!=='COMPLETED'){
    updated.enabled=false;updated.pausedReason='run-failed';
    updated.lastOutcome='Paused: Amazon browser check did not finish';
    updated.lastError='Open TinyFish to check Amazon sign-in. Re-enable updates in Ledger after fixing it.';
    state.amazonCloud=updated;await save();return;
   }
   let orders;
   try{orders=cloudAmazon.parseOrders(result)}
   catch(error){
    updated.enabled=false;updated.pausedReason='invalid-report';
    updated.lastFailedRunId=id;
    const paymentProblem=Array.isArray(result.result?.payments)||
     typeof result.result==='string'&&result.result.includes('"payments"');
    updated.lastOutcome=paymentProblem?
     'Paused: TinyFish could not read Amazon Transactions':
     'Paused: incomplete Amazon order report';
    updated.lastError=String(error.message||error).slice(0,190)+
     '. No new paid run is needed to inspect the saved result.';
    if(paymentProblem){
     updated.lastPaymentCheckedAt=stamp();
     updated.lastPaymentCount=0;updated.lastPaymentMatches=0;
    }
    state.amazonCloud=updated;await save();return;
   }
   // A provider can claim complete:true after observing zero payments,
   // even when its earlier Orders scan found purchases. An empty result is
   // NOT a useful or validated payment history: keep the last useful pinned
   // report, stop automatic paid browsing and disclose the failure explicitly.
   const paymentFirst=Array.isArray(orders.payments);
   if(!orders.length&&!(orders.unpricedOrders||[]).length&&
      !(orders.payments||[]).length){
    updated.enabled=false;
    updated.pausedReason=paymentFirst?'empty-payments':'empty-report';
    updated.lastFailedRunId=id;
    updated.lastCheckedAt=stamp();
    if(paymentFirst){
     updated.lastPaymentCheckedAt=stamp();
     updated.lastPaymentCount=0;
     updated.lastPaymentMatches=0;
     updated.lastOutcome='Paused: TinyFish read zero Amazon payment transactions';
     updated.lastError='TinyFish reported a successful Amazon sign-in, but its Transactions page returned zero payment rows. No product Notes were changed. This does NOT mean Amazon had no charges. Repeating the same paid check is not recommended; inspect the Amazon Transactions page and its date filter before another manual attempt.';
    }else{
     updated.lastOutcome='Paused: no Amazon orders were readable';
     updated.lastError='TinyFish returned no readable Amazon orders. No product Notes were changed. Check the saved Amazon session before another paid attempt.';
    }
    state.amazonCloud=updated;await save();return;
   }
   // Only a nonempty, validated report displaces a previously useful pinned
   // completed run; failed/empty scans remain accessible separately by ID.
   updated.lastCompletedRunId=id;
   updated.lastCompletedRunAt=typeof result.created_at==='string'?result.created_at:null;
   updated.lastRunTargets=run.targets;
   // A manually authorized paid check also saves observed order information
   // when scheduled automatic checks are switched OFF. Turning updates OFF
   // during a previously scheduled run still prevents applying its result.
   if(!before.enabled&&!run.replay&&!run.manual){
    updated.lastOutcome='Amazon sync paused; no order information saved';
    state.amazonCloud=updated;await save();return;
   }
   const categories=savedCategoryChoices(
    state.ledgerAdjustments?.predictions,
    state.ledgerAdjustments?.customCategories,
    state.ledgerAdjustments?.categoryOverrides);
   const proposal=cloudAmazon.prepare(state,orders,categories,run.targets);
   // A paid manual pilot must yield at least one unique charge-to-shipment
   // product association before future automatic checks are allowed.
   if(paymentFirst){
    updated.lastPaymentCheckedAt=stamp();
    updated.lastPaymentCount=orders.payments.filter(p=>p.kind==='charge').length;
    updated.lastPaymentMatches=proposal.paymentMatches||0;
    if(run.manual&&!run.replay&&proposal.paymentMatches>0)
     updated.paymentPilotVersion=cloudAmazon.PAYMENT_VERSION;
   }
   // The existing importer writes ONLY category/Note overlays; never Plaid.
   if(proposal.hasNotes)await saveForecast(proposal.nextPredictions);
   const oldAdjustments=state.ledgerAdjustments;
   // Every reserved charge was inspected against a complete signed-in
   // report, even when no product Note could be justified. Mark those charges
   // inspected so the automatic schedule NEVER bills the same unresolved
   // charge repeatedly. Keep missing Notes visible independently.
   const possible=proposal.possibleKeys?.length||0;
   updated.scanned=cloudAmazon.visited(before,run,run.targets);
   updated.lastCount=orders.length;
   updated.lastMatched=proposal.report.matches||0;
   updated.lastPossible=possible;
   updated.lastUnmatched=Math.max(0,(run.targets||[]).length-updated.lastMatched-possible);
   updated.lastCheckedAt=stamp();
   updated.lastSuccessAt=stamp();
   updated.lastRecoveryAttemptVersion=cloudAmazon.RECOVERY_VERSION;
   if(run.replay){
    updated.lastFreeReplayRunId=id;
    updated.lastFreeReplayVersion=cloudAmazon.RECOVERY_VERSION;
    updated.lastFreeReplayTargets=run.targets;
   }
   const partial=updated.lastUnmatched>0;
   // Valid source data with missing settlement evidence is NOT an expired
   // Amazon connection. Keep the owner's existing schedule preference;
   // only NEW bank charges are eligible for another automatic paid run.
   updated.enabled=before.enabled;
   updated.pausedReason=null;
   updated.lastFailedRunId=partial||possible?id:null;
   updated.lastOutcome=
    (paymentFirst?'Payment-first: ':'')+
    updated.lastMatched+' confirmed Amazon match'+(updated.lastMatched===1?'':'es')+
    ', '+possible+' Possible Amazon Note'+(possible===1?'':'s')+' saved'+
    (paymentFirst&&!cloudAmazon.paymentPilotPassed(updated)?
     '; automatic paid checks remain on hold until a verified payment-to-product match':
     partial?'; '+updated.lastUnmatched+' charge(s) inspected but still need product Notes':
     '; new charges can be checked on the normal schedule');
   updated.lastError=partial?
    'Some Amazon charges still lack product Notes because this completed report had no sufficiently relevant order. They will not trigger repeat paid runs. Check now will reuse saved evidence for free only when useful; otherwise review the cost limit or import the Amazon order file.':null;
   state.ledgerAdjustments=proposal.next;
   state.amazonCloud=updated;
   try{await save()}catch(error){
    state.ledgerAdjustments=oldAdjustments;
    state.amazonCloud=before;
    throw error;
   }
   if(proposal.categoryChanged){invalidatePrepared();schedulePrepared()}
  });
 }finally{cloudWorkBusy=false}
}
async function cloudTick(){
 if(state.amazonCloud?.run?.id)return finishCloudAmazon();
 const existing=state.amazonCloud||{};
 // One-time FREE recovery for the previously completed but unusable run
 // after this matcher version deploys. The persisted version stops loops
 // across restarts. Only GET /v1/runs/:id; never run-async or Plaid.
 if(!cloudWorkBusy&&!existing.enabled&&existing.apiKey&&existing.profileId&&
    existing.lastFailedRunId&&
    ['no-matches','partial-report'].includes(existing.pausedReason)&&
    existing.lastRecoveryAttemptVersion!==cloudAmazon.RECOVERY_VERSION){
  try{return await reprocessCloudAmazon(existing.lastFailedRunId,{automatic:true})}
  catch(error){
   await withHouseholdEdit(async()=>{
    if(state.amazonCloud?.lastFailedRunId!==existing.lastFailedRunId)return;
    state.amazonCloud={...state.amazonCloud,
     lastRecoveryAttemptVersion:cloudAmazon.RECOVERY_VERSION};
    await save();
   });
   return;
  }
 }
 if(cloudAmazon.paymentPilotPassed(state.amazonCloud)&&cloudAmazon.due(state.amazonCloud))
  return runCloudAmazon(false);
}

async function html(){return fs.readFile(path.join(__dirname,'index.html'),'utf8')}
// The same authenticated payload still owns all immutable bank facts. The
// prepared projection is a derived, versioned extra attached atomically to it.
// Called only while the household edit queue is held, after auth and revision validation.
async function persistPurchaseSplit(choice,scope){
 const before=state.ledgerAdjustments||{},model=require('../ledger-data.js');
 const ledger=require('./household-ledger-view.cjs').prepare(state).state;
 const row=model.records(ledger).find(t=>String(t.id)===choice?.id);
 let next;
 try{next=require('./purchase-split-storage.cjs').apply(state,row,choice,model.categories(ledger),scope)}
 catch(error){return {error:String(error.message||'Invalid purchase split')}}
 state.ledgerAdjustments=next;
 try{await save()}catch(error){state.ledgerAdjustments=before;throw error}
 invalidatePrepared();schedulePrepared();
 return {saved:true,scope:'purchase-split'};
}
// Feed the existing owner warning banner using one sanitized issue list.
function currentSyncIssues(){
 const issues=state.items.filter(i=>i.syncIssue).map(i=>({
  accountIds:i.accountIds.map(String),...i.syncIssue
 }));
 if(!issues.length&&state.lastSyncFailure){
  issues.push({accountIds:[],code:state.lastSyncFailure.kind==='incomplete_response'?
   'INCOMPLETE_RESPONSE':'SYNC_FAILED',observedAt:state.lastSyncFailure.at});
 }
 return issues;
}
function ledgerPayload(){
 if(!state.items.length)return {connected:false,account:null,accounts:[],transactions:[],
  adjustments:{},remoteDisconnectPending:pendingRevocations().length};
 return {connected:true,account:state.accounts[0]||null,accounts:state.accounts,lastSync:state.lastSync,
  transactions:Object.values(state.transactions).filter(t=>t&&typeof t==='object')
   .sort((a,b)=>String(b.date).localeCompare(String(a.date))),
  reconnectAccounts:state.items.filter(i=>i.reconnectRequired).flatMap(i=>i.accountIds).map(String),
  syncIssues:currentSyncIssues(),
  adjustments:(()=>{const {amazonEvidence:_privateItems,
  amazonRefunds:_privateRefunds,
  categoryProvenance:_privateOrigins,categoryAiChecks:_privateCategoryChecks,...publicSettings}=state.ledgerAdjustments||{};
  const bank=state.ledgerAdjustments?.amazonRefunds||{};
  const refundBadges=Object.fromEntries(Object.entries(bank).filter(([id,r])=>
   r?.version===1&&r.source==='amazon-browser').map(([id,r])=>
   [id,{version:1,accountId:r.accountId,purchaseCents:r.purchaseCents,
    amountCents:r.amountCents,date:r.date,source:r.source}]));
  return {...publicSettings,amazonRefunds:refundBadges,
   manualSingleCategoryIds:Object.keys(_privateOrigins||{}).filter(id=>_privateOrigins[id]?.allocationMode==='single'),
   humanConfirmedCategoryIds:
   Object.keys(publicSettings.categoryOverrides||{}).filter(id=>
    require('./category-ai-automation.cjs').confirmed(state.ledgerAdjustments||{},id))}})()};
}
// RAM only. Bank and forecast persistence remain separately encrypted on disk.
// Forecast-only writes invalidate here only when cash-flow inputs change.
// Bank sync/classification routes still invalidate conservatively.
let preparedGeneration=0,preparedCache=null,prepareScheduled=false;
function invalidatePrepared(){
 preparedGeneration++;
 preparedCache=null;
}
function preparedFor(payload){
 if(!payload.connected)return null;
 const worker=require('./prepared-forecast.cjs'),
  today=worker.pacificDate();
 if(preparedCache&&preparedCache.generation===preparedGeneration&&
  preparedCache.asOf===today)return preparedCache.result;
 // The process is single threaded: the prepared result and bank snapshot
 // cannot change mid-computation. A failed optional compute never prevents
 // displaying the original authoritative source and browser fallback.
 const generation=preparedGeneration;
 const projection=worker.prepare(payload,today);
 const result=projection?{...projection,generation}:null;
 if(generation===preparedGeneration)
  preparedCache={generation,asOf:today,result};
 return result;
}
function schedulePrepared(){
 if(prepareScheduled)return;
 prepareScheduled=true;
 setImmediate(()=>{
  prepareScheduled=false;
  try{preparedFor(ledgerPayload())}
  catch(_error){preparedCache=null}
 });
}
// This fingerprint is a private HMAC of the financial inputs, never an
// exposed source record or a client-controlled cache key. Mere sync timestamps
// do not force an expensive rerun when there was no substantive change.
function aiSnapshotRevision(){
 const accounts=state.accounts.map(a=>[a.id,a.type,a.current,a.available,a.currency]);
 const canonicalDate=require('./prepared-forecast.cjs').pacificDate();
 return crypto.createHmac('sha256',key).update(JSON.stringify({
  accounts,transactions:state.transactions,adjustments:state.ledgerAdjustments,
  asOf:canonicalDate
 })).digest('hex');
}
// A deliberately partial private fallback bundle may omit optional AI
// modules. Never make the core banking/health service depend on their presence.
const aiCacheFactory=(()=>{
 try{return require('./ai-report-cache.cjs').create}
 catch(error){
  if(error.code==='MODULE_NOT_FOUND'&&
    String(error.message).includes("'./ai-report-cache.cjs'"))return null;
  throw error;
 }
})();
const aiReports=aiCacheFactory?aiCacheFactory({
 read:async()=>decrypted(await fs.readFile(file+'.analysis','utf8')),
 write:value=>atomicEncryptedWrite(file+'.analysis',value),
 revision:aiSnapshotRevision,
 available:()=>!!state.items.length,
 snapshot:()=>{
  const prepared=preparedFor(ledgerPayload());
  const context=require('./ai-financial-report.cjs').financialContext(prepared,{
   lastSync:state.lastSync,adjustments:state.ledgerAdjustments});
  // The SAME complete sanitized financial evidence as manual Export Data.
  // Created only during an explicitly consented AI Analysis request.
  context.reportEvidence=require('./analysis-export.cjs').build({
   prepared,context,adjustments:state.ledgerAdjustments,lastSync:state.lastSync,
   syncDiagnostics:{lastAttempt:latestSyncAttempt(),
    issues:currentSyncIssues().map(i=>({
     code:i.code,observedAt:i.observedAt}))}
  });
  return context;
 },
 analyze:(context,{resumeState,onCheckpoint}={})=>
 require('./ai-chat.cjs').analyzeOneClick({
  context,consent:'financial-analysis-v3',apiKey:env.OPENAI_API_KEY,
  model:env.OPENAI_OUTLOOK_MODEL||env.OPENAI_REPORT_MODEL||'gpt-6.2-astra',
  resumeState,onCheckpoint
 })
}):{
 load:async()=>{},status:()=>({enabled:false,status:'unavailable',report:null}),
 schedule:()=>false,
 setEnabled:async()=>{throw Error('Optional AI analysis module unavailable')},
 clear:async()=>{}
};
// A separate, manual-only encrypted QA report. The banking snapshot
// remains read-only, and the ordinary analysis report/consent are unaffected.
// QA freshness also includes last successful sync and sync warnings, even when
// a bank refresh produced no changed transactions.
const qaSnapshotRevision=()=>crypto.createHmac('sha256',key).update(JSON.stringify({
 financial:aiSnapshotRevision(),lastSync:state.lastSync,
 qaqcEngine:'one-pass-terra-v1',
 syncIssues:state.items.map(i=>i.syncIssue?.code||null)
})).digest('hex');
const qaReports=aiCacheFactory?aiCacheFactory({
 read:async()=>decrypted(await fs.readFile(file+'.qaqc','utf8')),
 write:value=>atomicEncryptedWrite(file+'.qaqc',value),
 revision:qaSnapshotRevision,
 available:()=>!!state.items.length,
 snapshot:()=>{
  const prepared=preparedFor(ledgerPayload());
  return require('./ai-qaqc.cjs').buildContext(prepared,{
   lastSync:state.lastSync,adjustments:state.ledgerAdjustments});
 },
 analyze:context=>require('./ai-quick-qaqc.cjs').analyzeQualityCheck({
  context,consent:'ledger-qaqc-v1',apiKey:env.OPENAI_API_KEY
 })
}):{load:async()=>{},status:()=>({enabled:false,status:'unavailable',report:null}),
 schedule:()=>false,clear:async()=>{}};
async function start(port=Number(env.PORT||8788)){
 await load();
 await auth.load();
 // A damaged derived-report cache must never prevent access to bank records.
 // Fail closed on standing external-sharing consent; leave the bank disk alone.
 try{await aiReports.load()}catch{/* Optional AI cache unavailable; bank remains authoritative */}
 try{await qaReports.load()}catch{/* Optional QA cache never blocks bank startup */}
 const server=http.createServer(async(req,res)=>{
  // Route on the URL pathname; tracking/query parameters are not bank actions.
  const requestPath=new URL(req.url,'http://localhost').pathname;
  const respond=(status,data)=>{const headers={'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
    if(status>=200&&status<300&&requestPath.startsWith('/api/'))headers['X-Ledger-Revision']=settingsRevision();
    if(status>=200&&status<300&&(requestPath==='/api/ledger'||requestPath.startsWith('/api/ledger/')))
     headers['X-Ledger-Forecast-Revision']=forecastRevision();
    if(req.method==='POST'&&status>=200&&status<300&&
       (requestPath.startsWith('/api/ledger/')&&!['/api/ledger/forecasts','/api/ledger/amazon-import',
        '/api/ledger/amazon-ai','/api/ledger/amazon-browser-import','/api/ledger/category-share',
        '/api/ledger/category-automation','/api/ledger/category-automation/run'].includes(requestPath)||
        ['/api/sync','/api/exchange','/api/disconnect'].includes(requestPath))){
     invalidatePrepared();
     schedulePrepared();
    }
    const encoded=JSON.stringify(data);
    // The authenticated forecast can be larger than the raw bank response.
    // Compress only when supported by the browser; never allow shared caches.
    if(['/api/ledger','/api/ai/report','/api/ai/qaqc'].includes(requestPath)&&req.method==='GET'&&status===200&&
       encoded.length>4096&&/\\bgzip\\b/i.test(String(req.headers['accept-encoding']||''))){
     headers['Content-Encoding']='gzip';
     headers.Vary='Accept-Encoding';
     res.writeHead(status,headers);
     return res.end(zlib.gzipSync(encoded,{level:3}));
    }
    res.writeHead(status,headers);res.end(encoded)};
  // Render provides the deployed Git SHA at runtime. Health exposes only
  // this public source identifier, never credentials, banking records or disk paths.
  if(requestPath==='/healthz'&&req.method==='GET')return respond(200,{
   ok:true,mode:'multi-account-private',
   commit:deployedCommit,
   // Harmless model identifier, never a provider key or private financial data.
   analysisModel:env.OPENAI_OUTLOOK_MODEL||env.OPENAI_REPORT_MODEL||'gpt-6.2-astra',
   analysisModelSource:env.OPENAI_OUTLOOK_MODEL?'outlook-override':env.OPENAI_REPORT_MODEL?'environment-override':'default'
  });
  const origin=req.headers.origin,host=req.headers.host;
  // Reject cross-origin writes including sign in/out. Other mutations also
  // require the existing non-simple X-Pilot-Action header.
  if(origin){
   try{if(new URL(origin).host!==host)return respond(403,{error:'Origin rejected'})}
   catch{return respond(403,{error:'Origin rejected'})}
  }
  if(req.method==='GET'&&requestPath==='/login'){
   let loginPage;
   try{loginPage=await fs.readFile(path.join(__dirname,'login.html'),'utf8')}
   catch{return respond(503,{error:'Private sign-in page is temporarily unavailable'})}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"});
   return res.end(loginPage);
  }
  if(req.method==='POST'&&requestPath==='/auth/login'){
   if(req.headers['x-pilot-action']!=='1'||!String(req.headers['content-type']||'').startsWith('application/json'))
    return respond(403,{error:'Invalid sign-in request'});
   const ip=String(req.socket.remoteAddress||'unknown');
   if(auth.blocked(ip))return respond(429,{error:'Too many attempts. Try again later.'});
   let data;
   try{
    let length=0,parts=[];
    for await(const part of req){length+=part.length;if(length>4096)return respond(413,{error:'Sign-in request too large'});parts.push(part)}
    data=JSON.parse(Buffer.concat(parts).toString());
   }catch{return respond(400,{error:'Invalid sign-in request'})}
   if(!data||typeof data.password!=='string'||Object.keys(data).length!==1||!auth.checkPassword(data.password)){
    auth.failed(ip);return respond(401,{error:'Invalid password'});
   }
   let token;
   try{token=await auth.issue()}
   catch{return respond(503,{error:'Could not start a secure session. Try signing in again.'})}
   auth.successful(ip);
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Set-Cookie':[auth.cookie(token),auth.clearSignedOut(),auth.upgradedCookie()]});
   return res.end(JSON.stringify({signedIn:true,expiresInDays:90}));
  }
  if(req.method==='POST'&&requestPath==='/auth/logout'){
   if(req.headers['x-pilot-action']!=='1')return respond(403,{error:'Action header required'});
   try{await auth.revoke(req)}
   catch{return respond(503,{error:'Could not confirm sign out. Try again.'})}
   // A signed-out browser may still hold its former Basic credentials in
   // browser memory. The tombstone prevents silent Basic reauthentication.
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Set-Cookie':[auth.clearCookie(),auth.signedOutCookie()]});
   return res.end(JSON.stringify({signedOut:true}));
  }
  if(req.method==='GET'&&requestPath==='/categorize'){
   let page;try{page=await fs.readFile(path.join(__dirname,'category-share.html'),'utf8')}
   catch{return respond(503,{error:'Categorization screen unavailable'})}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"});
   return res.end(page);
  }
  // Full Ledger's signed-in owner can switch to Lite without creating or
  // forwarding a permanent bearer link. An invalid supplied bearer is never
  // rescued by an owner cookie; revocation remains meaningful to recipients.
  const canUseLite=()=>validCategoryShare(req)||
   (!req.headers['x-ledger-share']&&auth.authenticated(req));
  if(requestPath==='/api/share/categorize'){
   if(!canUseLite())return respond(401,{error:'Lite access has ended. Open Full Ledger or ask for the private link.'});
   if(req.method==='GET'){
    try{return respond(200,{...require('./category-share.cjs').snapshot(state),revision:settingsRevision()})}
    catch{return respond(503,{error:'Category list temporarily unavailable'})}
   }
   if(req.method!=='POST'||req.headers['x-pilot-action']!=='1'||
     !/^application\/json(?:;|$)/i.test(String(req.headers['content-type']||'')))
    return respond(403,{error:'Category action rejected'});
   if(Number(req.headers['content-length'])>8192)return respond(413,{error:'Category action too large'});
   let choice;try{
    const chunks=[];let total=0;
    for await(const chunk of req){total+=chunk.length;if(total>8192)return respond(413,{error:'Category action too large'});chunks.push(chunk)}
    choice=JSON.parse(Buffer.concat(chunks).toString());
   }catch{return respond(400,{error:'Invalid category choice'})}
   // Serialize with bank sync, account removal, and other category writes.
   const prior=householdEditQueue;let release;
   householdEditQueue=new Promise(resolve=>{release=resolve});await prior;
   try{
    if(!canUseLite())return respond(401,{error:'Lite access has ended'});
    if(accountRemovalBusy)return respond(409,{error:'Account changes are in progress. Refresh and retry.'});
    if(!req.headers['x-ledger-revision']||req.headers['x-ledger-revision']!==settingsRevision())
     return respond(409,{error:staleMessage,code:'STALE_LEDGER'});
    const share=require('./category-share.cjs'),view=share.snapshot(state);
    if(['save','remove'].includes(choice?.action)){
     const result=await persistPurchaseSplit(choice,{kind:'lite',
      visibleIds:view.items.filter(i=>i.kind==='transaction').map(i=>i.id)});
     return respond(result.error?409:200,result);
    }
    if(share.noteSelectionIsValid(view,choice)){
     // Personal notes are forecast metadata only; never edit original Plaid
     // records, product evidence or the live transaction classification.
     await saveForecast(share.changeNote(state,choice),req.headers['x-ledger-revision']);
     return respond(200,{saved:true,remaining:view.items.length});
    }
    if(!share.selectionIsValid(view,choice))
     return respond(409,{error:'This item or category changed. Refresh to see the latest list.'});
    const before=state.ledgerAdjustments||{},next=share.change(state,choice,view.categories);
    if(choice.kind==='transaction'||choice.kind==='amazon-item'){
     state.ledgerAdjustments=next;
     try{await save()}catch(error){state.ledgerAdjustments=before;throw error}
     invalidatePrepared();schedulePrepared();
    }else await saveForecast(next.predictions,req.headers['x-ledger-revision']);
    return respond(200,{saved:true,remaining:Math.max(0,view.items.length-1)});
   }catch(error){return respond(error.httpStatus||503,{
    error:error.httpStatus===409?staleMessage:'Could not save this change. No bank transactions were changed.'})}
   finally{release()}
  }
  if(requestPath==='/api/share/budget'){
   if(!canUseLite())return respond(401,{error:'Lite access has ended.'});
   if(req.method!=='GET')return respond(403,{error:'Use Edit to change a purchase category or note'});
   try{
    const prepared=preparedFor(ledgerPayload());
    const month=new URL(req.url,'http://localhost').searchParams.get('month');
    const budget=require('./category-share-budget.cjs').build(state,prepared,month);
    return budget?respond(200,{...budget,revision:settingsRevision()}):
     respond(409,{error:'No bank data to show'});
   }catch(error){return error.httpStatus===400?respond(400,{error:'Choose a valid month within the Lite budget window'}):
    respond(503,{error:'Budget is temporarily unavailable. Try again.'})}
  }
  if(requestPath==='/api/share/budget/edit'){
   if(!canUseLite())return respond(401,{error:'Lite access has ended.'});
   if(req.method!=='POST'||req.headers['x-pilot-action']!=='1'||
      !/^application\/json(?:;|$)/i.test(String(req.headers['content-type']||'')))
    return respond(403,{error:'Transaction edit rejected'});
   if(Number(req.headers['content-length'])>8192)return respond(413,{error:'Transaction edit too large'});
   let choice;
   try{
    const chunks=[];let total=0;
    for await(const chunk of req){total+=chunk.length;if(total>8192)return respond(413,{error:'Transaction edit too large'});chunks.push(chunk)}
    choice=JSON.parse(Buffer.concat(chunks).toString());
   }catch{return respond(400,{error:'Invalid transaction edit'})}
   const prior=householdEditQueue;let release;
   householdEditQueue=new Promise(resolve=>{release=resolve});await prior;
   try{
    if(!canUseLite())return respond(401,{error:'Lite access has ended'});
    if(accountRemovalBusy)return respond(409,{error:'Account changes are in progress. Refresh and retry.'});
    if(!req.headers['x-ledger-revision']||req.headers['x-ledger-revision']!==settingsRevision())
     return respond(409,{error:staleMessage,code:'STALE_LEDGER'});
    const module=require('./category-share-budget.cjs');
    const month=new URL(req.url,'http://localhost').searchParams.get('month');
    const visible=module.build(state,preparedFor(ledgerPayload()),month);
    if(['save','remove'].includes(choice?.action)){
     const ids=(visible?.rows||[]).flatMap(r=>r.items||[])
      .filter(i=>['posted','pending'].includes(i.source)&&i.cents>0&&i.id)
      .map(i=>String(i.id));
     const result=await persistPurchaseSplit(choice,{kind:'lite',visibleIds:ids});
     return respond(result.error?409:200,result);
    }
    const entry=visible&&module.selection(state,visible,choice);
    if(!entry)return respond(409,{error:'This purchase changed or cannot be edited in Lite. Refresh Budget.'});
    const {adjustments,categoryChanged,noteChanged}=module.change(state,choice,entry);
    // Notes belong to the separately encrypted forecast preferences. Preserve
    // the canonical saved predictions and do not rewrite Plaid transactions.
    if(noteChanged)await saveForecast(adjustments.predictions,req.headers['x-ledger-revision']);
    if(categoryChanged){
     const previous=state.ledgerAdjustments;
     state.ledgerAdjustments={...adjustments,predictions:state.ledgerAdjustments.predictions};
     try{await save()}catch(error){state.ledgerAdjustments=previous;throw error}
     invalidatePrepared();schedulePrepared();
    }
    return respond(200,{saved:true,categoryChanged,noteChanged});
   }catch(error){return respond(error.httpStatus||503,{
    error:error.httpStatus===400?'Choose a valid month within the Lite budget window':error.httpStatus===409?staleMessage:
     'Could not confirm the complete edit. Refresh Budget to check the saved values. Bank transactions were not changed.'})}
   finally{release()}
  }
  // Shared Lite and signed-out Home Screen icons need harmless public assets;
   // no household data, account controls, or private API permissions exposed.
   const publicBrandTypes={
    '/ledger-icon.png':'image/png',
    '/ledger-icon-192.png':'image/png',
    '/ledger-icon-512.png':'image/png',
    '/lite.webmanifest':'application/manifest+json',
    '/brand-palette.css':'text/css; charset=utf-8',
    '/ledger-presentation.js':'text/javascript; charset=utf-8',
    '/purchase-allocations.js':'text/javascript; charset=utf-8',
    '/purchase-editor.js':'text/javascript; charset=utf-8',
    '/purchase-editor.css':'text/css; charset=utf-8'
   };
   if(req.method==='GET'&&Object.hasOwn(publicBrandTypes,requestPath)){
    let bytes;
    try{
     // Only allowlisted design tokens are exposed; no private banking data.
     const theme=require('../theme-colors.js').normalize(state.ledgerAdjustments?.predictions?.themeColors);
     if(requestPath.endsWith('.png'))
      bytes=require('../scripts/brand-icons.cjs').renderIcon(requestPath.slice(1),theme);
     else if(requestPath==='/lite.webmanifest')
      bytes=require('../scripts/brand-icons.cjs').renderLiteManifest(theme);
     else if(['/ledger-presentation.js','/purchase-allocations.js','/purchase-editor.js','/purchase-editor.css'].includes(requestPath))
      bytes=await fs.readFile(path.resolve(__dirname,'..',requestPath.slice(1)));
     else {
      const baseline=await fs.readFile(path.resolve(__dirname,'..',requestPath.slice(1)),'utf8');
      bytes=Buffer.from(baseline+'\n:root{'+Object.entries(theme).map(([key,color])=>
       '--ledger-'+key+':'+color+';').join('')+'}\n');
     }
    }catch(error){return respond(error.code==='ENOENT'?404:503,{error:'Brand asset unavailable'})}
    res.writeHead(200,{'Content-Type':publicBrandTypes[requestPath],
     'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
     'Referrer-Policy':'no-referrer'});
    return res.end(bytes);
   }
  const cookieSession=auth.authenticated(req);
  let basicAuthorized=false;
  if(!cookieSession&&req.headers.authorization&&!auth.isSignedOut(req)&&!auth.wasUpgraded(req)){
   const ip=String(req.socket.remoteAddress||'unknown');
   if(auth.blocked(ip))return respond(429,{error:'Too many attempts. Try again later.'});
   const expected=Buffer.from('Basic '+Buffer.from('pilot:'+env.PILOT_PASSWORD).toString('base64'));
   const supplied=Buffer.from(req.headers.authorization);
   basicAuthorized=supplied.length===expected.length&&crypto.timingSafeEqual(supplied,expected);
   if(basicAuthorized)auth.successful(ip);
   else auth.failed(ip);
  }
  if(!cookieSession&&!basicAuthorized){
   if(req.method==='GET'&&!requestPath.startsWith('/api/')){
    res.writeHead(303,{'Location':'/login','Cache-Control':'no-store'});return res.end();
   }
   return respond(401,{error:'Sign in to your private Ledger to continue'});
  }
  // Upgrade an existing password-authenticated browser automatically on
  // its next page load; do not force the household to enter a new password.
  let upgradeCookie=null;
  if(!cookieSession&&basicAuthorized&&req.method==='GET'&&
     (requestPath==='/'||requestPath==='/index.html')){
   try{upgradeCookie=[auth.cookie(await auth.issue()),auth.clearSignedOut(),auth.upgradedCookie()]}
   catch{ /* A transient session-disk failure must not take down the bank UI. */ }
  }
  if(req.method==='GET'&&requestPath==='/categorize/manage'){
   let page;try{page=await fs.readFile(path.join(__dirname,'category-share.html'),'utf8')}
   catch{return respond(503,{error:'Categorization sharing unavailable'})}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"});
   return res.end(page);
  }
  if(req.method==='GET'&&requestPath==='/ai-review'){
   let page;try{page=await fs.readFile(path.join(__dirname,'ai-review.html'),'utf8')}
   catch{return respond(503,{error:'AI review unavailable'})}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; manifest-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"});
   return res.end(page);
  }
  // Download only the seven allowlisted extension source files and a
  // browser-specific install guide. ZIPs are generated from deployed code, so
  // links in Ledger cannot become stale after an extension source update.
  if(req.method==='GET'&&
     (requestPath==='/amazon-extension/orion.zip'||
      requestPath==='/amazon-extension/chrome.zip')){
   const kind=requestPath.endsWith('orion.zip')?'orion':'chrome';
   let archive;
   try{archive=await require('./amazon-extension-bundle.cjs').bundle(kind)}
   catch(error){
    process.stderr.write('Amazon extension archive unavailable: '+
     String(error.code||'package-error').slice(0,30)+'\n');
    return respond(503,{error:'Extension download temporarily unavailable. Use the manual importer.'});
   }
   res.writeHead(200,{
    'Content-Type':'application/zip',
    'Content-Disposition':'attachment; filename="'+archive.filename+'"',
    'Content-Length':archive.bytes.length,
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer'
   });
   return res.end(archive.bytes);
  }
  if(req.method==='GET'&&requestPath==='/amazon-import'){
   let page;try{page=await fs.readFile(path.join(__dirname,'amazon-import.html'),'utf8')}
   catch{return respond(503,{error:'Amazon import screen unavailable'})}
   res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"});
   return res.end(page);
  }
  if(req.method==='GET'&&requestPath==='/bank-connect'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline' https://cdn.plaid.com; style-src 'self' 'unsafe-inline'; frame-src https://*.plaid.com; connect-src 'self' https://*.plaid.com; img-src 'self' data:; form-action 'self'"});return res.end(await html())}
  const staticPath=requestPath.slice(1);
  const allowed=/^(?:index[.]html|planner[.]css|ledger-budget[.]css|ledger-interface[.]css|theme-colors[.]js|ledger-presentation[.]js|(?:planner|demo-data|forecast|forecast-ledger|accounting|categorization|ledger-data|account-forecast|payment-obligations|planner-intelligence|planner-backtest|planner-transactions|planner-history|planner-recurrence|planner-core|planner-summary|planner-coverage|bank-feed|cashflow|recurring|reviews)[.]js|sandbox[/]sandbox-ui[.]js|pilot[/](?:data-source|category-ai-ui)[.]js|manifest[.]webmanifest|ledger-icon[.]png)$/;
  if(req.method==='GET'&&(requestPath==='/'||allowed.test(staticPath))){
   const name=staticPath||'index.html';
   let body;
   try{body=name==='manifest.webmanifest'?
    require('../scripts/brand-icons.cjs').renderFullManifest(
     require('../theme-colors.js').normalize(state.ledgerAdjustments?.predictions?.themeColors)):
    await fs.readFile(path.resolve(__dirname,'..',name))}
   catch(error){
    // Never crash the bank server on a browser request for a missing asset.
    if(error.code==='ENOENT')return respond(404,{error:'Static asset not found'});
    process.stderr.write('Static read failed: '+String(error.code||'unknown').slice(0,30)+'\n');
    return respond(500,{error:'Static asset temporarily unavailable'});
   }
   if(name==='index.html'){
    // Ship the required classifier atomically with the private page. If Safari
    // drops a separate script request, the data model used to crash when it
    // reached a Plaid expense; do not let partial resource delivery corrupt a
    // balance forecast. Keep ONE source file; do not copy classification rules.
    let classifier;
    try{classifier=await fs.readFile(path.resolve(__dirname,'../categorization.js'),'utf8')}
    catch(error){
     process.stderr.write('Private UI dependency missing: categorization.js\n');
     return respond(503,{error:'Required calendar component is unavailable. Reload after deployment; no bank data was changed.'});
    }
    let page=body.toString('utf8');
    const dependency='<script src="categorization.js"></script>';
    if(!page.includes(dependency))
     return respond(503,{error:'Required calendar script order is unavailable. Please reload after deployment.'});
    // The private adapter must execute AFTER accounting + categorization and
    // BEFORE ledger-data/planner initialization. Injecting in <head> previously
    // captured null dependency constants permanently, even on successful loads.
    page=page.replace(dependency,'<script>\n'+classifier+'\n</script>\n'+
     '<script src="/pilot/data-source.js?v=purchase-splits-v1"></script>');
    body=Buffer.from(page);
   }
   res.writeHead(200,{'Content-Type':name.endsWith('.css')?'text/css':name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.png')?'image/png':name.endsWith('.webmanifest')?'application/manifest+json':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self' https://cdn.plaid.com; script-src 'self' 'unsafe-inline' https://cdn.plaid.com; style-src 'self' 'unsafe-inline'; frame-src https://*.plaid.com; connect-src 'self' https://*.plaid.com; img-src 'self' data: https://*.plaid.com",
   ...(upgradeCookie?{'Set-Cookie':upgradeCookie}:{})});
   return res.end(body);
  }
  if(req.method==='GET'&&requestPath==='/api/amazon-cloud'){
   // Read-only; never returns TinyFish API key, bank details or order data.
   return respond(200,cloudStatus());
  }
  if(req.method==='GET'&&requestPath==='/api/amazon-cloud/review'){
   // Owner-only; fetch a COMPLETED result, never start a paid TinyFish Agent.
   const cloud=state.amazonCloud||{};
   if(!cloud.apiKey||!cloud.lastFailedRunId||!state.items.length)
    return respond(409,{error:'No completed Amazon check is available to review'});
   try{
    const result=await cloudAmazon.getRun(cloud.apiKey,cloud.lastFailedRunId);
    const review=require('./amazon-owner-review.cjs').view(state,result);
    return respond(200,{...review,revision:settingsRevision()});
   }catch(error){return respond(error.httpStatus||503,{
    error:error.httpStatus?error.message:'Could not read the completed Amazon report. No paid browser run was started.'})}
  }
  if(req.method==='GET'&&requestPath==='/api/ledger/amazon-review'){
   if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
   const before=state.ledgerAdjustments||{};
   const categories=savedCategoryChoices(before.predictions,before.customCategories,
    before.categoryOverrides);
   const notes=before.predictions?.transactionNotes||{};
   const keyFor=require('./amazon-pairing.cjs').keyFor;
   const targets=new Set(cloudAmazon.manualCandidates(state).map(t=>t.key));
   // Private date/amount targets are used only inside the extension worker.
   const browserTargets=Object.values(state.transactions||{}).filter(t=>
    targets.has(keyFor(t))&&!String(notes[keyFor(t)]||'').trim())
    .map(t=>({date:t.date,amountCents:Math.round(Number(t.amount)*100)}));
   return respond(200,{...require('./amazon-evidence.cjs').review(
    state.transactions,before,categories),browserTargets});
  }
  if(req.method==='GET'&&requestPath==='/api/ledger/category-automation'){
   const ai=require('./category-ai-automation.cjs');
   const mode=ai.settings(state.ledgerAdjustments||{});
   const checked=Object.values(state.ledgerAdjustments?.categoryAiChecks||{});
   return respond(200,{...mode,autoThresholdUsd:ai.AUTO_LIMIT_USD,
    reviewed:checked.filter(x=>['categorized','suggested','unable'].includes(x?.status)).length,
    unavailable:checked.filter(x=>x?.status==='unable').length,
    interrupted:checked.filter(x=>x?.status==='interrupted'||x?.status==='pending').length,
    model:ai.MODEL,available:!!env.OPENAI_API_KEY});
  }
  if(req.method==='GET'&&requestPath==='/api/ledger/category-automation/plan'){
   const ai=require('./category-ai-automation.cjs');
   if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
   if(!ai.settings(state.ledgerAdjustments).ai)
    return respond(200,{enabled:false,count:0,maximumUsd:0,autoThresholdUsd:ai.AUTO_LIMIT_USD});
   if(!env.OPENAI_API_KEY)return respond(503,{error:'AI categorization is not configured'});
   const p=ai.plan(state);
   return respond(200,{enabled:true,count:p.count,maximumUsd:p.maximumUsd,
    autoThresholdUsd:ai.AUTO_LIMIT_USD,planHash:p.hash,model:p.model,
    requiresApproval:p.maximumUsd>ai.AUTO_LIMIT_USD,revision:settingsRevision()});
  }
  if(req.method==='GET'&&requestPath==='/api/ledger/category-share'){
   const share=state.categoryShare,token=stableCategoryShareToken(share);
   const legacyActive=!!(share?.hash&&share.expiresAt>Date.now());
   const active=!!(state.items.length&&(token||legacyActive));
   return respond(200,{active,token:active?token:null,
    needsUpgrade:active&&!token});
  }
  if(req.method==='GET'&&requestPath==='/api/ledger'){
   let payload=ledgerPayload();
   if(!payload.connected)return respond(200,payload);
   // Every tab receives one coherent snapshot. Old/partial deployments or an
   // optional forecast failure still return the unmodified authoritative
   // bank payload, allowing the existing client calculation to run.
   let ready=null;
   try{ready=preparedFor(payload)}catch(_error){preparedCache=null}
   const history=state.forecastObservations;
   if(ready&&history?.some(row=>row.date===ready.asOf&&!row.targets)){
    const next=require('./forecast-accuracy.cjs').issue(history,ready);
    if(next!==history){
     const revision=settingsRevision(),prior=householdEditQueue;let release;
     householdEditQueue=new Promise(resolve=>{release=resolve});await prior;
     try{
      if(state.forecastObservations!==history||preparedCache?.result!==ready||revision!==settingsRevision()){
       payload=ledgerPayload();ready=null;ready=preparedFor(payload);
      }else{
       const committed={...state,forecastObservations:next};
       await atomicEncryptedWrite(file,committed);state=committed;
      }
     }catch{/* Optional measurement may retry on the next issued forecast. */}
     finally{release()}
    }
   }
   return respond(200,ready?{...payload,preparedForecast:ready}:payload);
  }
  if(req.method==='GET'&&requestPath==='/api/ledger/reconciliation-audit'){
   // Private, read-only. The full-history option reports aggregate counts,
   // never transaction identifiers, merchant labels or banking secrets.
   const params=new URL(req.url,'http://localhost').searchParams;
   if(params.get('scope')==='all'&&[...params.keys()].every(k=>k==='scope')){
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    try{return respond(200,require('./reconciliation-inspection.cjs').auditAll(
      preparedFor(ledgerPayload())));}
    catch{return respond(503,{error:'Source reconciliation audit unavailable'});}
   }
   // The existing one-day source-pair inspection remains supported.
   const dates=params.getAll('date');
   if(dates.length!==1||[...params.keys()].some(k=>k!=='date')||
      !/^\d{4}-\d{2}-\d{2}$/.test(dates[0]))
    return respond(400,{error:'Supply one ISO date'});
   if(!state.items.length)return respond(409,{error:'No bank account connected'});
   try{
    const prepared=preparedFor(ledgerPayload());
    return respond(200,require('./reconciliation-inspection.cjs').inspect(prepared,dates[0]));
   }catch{
    return respond(503,{error:'Canonical source reconciliation audit unavailable'});
   }
  }
  if(req.method==='GET'&&requestPath==='/api/status'){
   const refs=new Map(accountForecastLinks(state).map(x=>[x.id,x]));
   const nicknames=state.ledgerAdjustments?.predictions?.accountNicknames||{};
   return respond(200,{connected:state.items.length>0,account:state.accounts[0]||null,
    accounts:state.accounts.map(a=>({...a,
      displayName:typeof nicknames[a.id]==='string'&&nicknames[a.id].trim()?nicknames[a.id].trim():a.name,
      forecastUsage:refs.get(String(a.id)),
      needsReconnect:state.items.some(i=>i.reconnectRequired&&i.accountIds.includes(String(a.id))),
      syncIssue:state.items.find(i=>i.accountIds.includes(String(a.id)))?.syncIssue||null})),
    lastSync:state.lastSync,diagnostics:bankDiagnostics(),
    remoteDisconnectPending:pendingRevocations().length,
    transactions:Object.values(state.transactions).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,500)});
  }
  if(req.method==='GET'&&requestPath==='/api/ai/qaqc'){
   const checking=state.accounts.filter(a=>a.type==='depository'&&a.subtype==='checking');
   const primary=checking.find(a=>a.id===state.ledgerAdjustments?.predictions?.primaryAccountId)||checking[0];
   return respond(200,{...qaReports.status(),forecastAccuracy:require('./forecast-accuracy.cjs').summary(state.forecastObservations,primary?.id)});
  }
  if(req.method==='GET'&&requestPath==='/api/ai/report'){
   // Read-only status never queues an external API request.
   return respond(200,{...aiReports.status(),
    analysisModel:env.OPENAI_OUTLOOK_MODEL||env.OPENAI_REPORT_MODEL||'gpt-6.2-astra'});
  }
 // Unknown browser navigation should be a 404, not a misleading bank-action error.
  if(req.method==='GET'||req.method==='HEAD')return respond(404,{error:'Not found'});
  if(req.method!=='POST'||req.headers['x-pilot-action']!=='1')return respond(403,{error:'Action header required'});
  // Large Amazon exports use raw binary, not base64-in-JSON. Size limits remain
  // scoped to this authenticated endpoint and checked before buffering.
  const amazonBinary=requestPath==='/api/ledger/amazon-import'&&
   /^application\/octet-stream(?:;|$)/i.test(String(req.headers['content-type']||''));
  const maxBody=amazonBinary?79*1024*1024:
   requestPath==='/api/ledger/amazon-import'?9*1024*1024:524288;
  if(Number(req.headers['content-length'])>maxBody)
   return respond(413,{error:amazonBinary?'Amazon file exceeds 79 MB':'Adjustments too large'});
  let body={};try{
   let n=0;const chunks=[];
   for await(const chunk of req){
    n+=chunk.length;
    if(n>maxBody)return respond(413,{error:amazonBinary?'Amazon file exceeds 79 MB':'Adjustments too large'});
    chunks.push(chunk);
   }
   if(amazonBinary){
    const encoded=req.headers['x-amazon-filename'];
    if(typeof encoded!=='string'||encoded.length>600||
       !['0','1'].includes(req.headers['x-amazon-dry-run']))
     return respond(400,{error:'Select a valid Amazon CSV or ZIP'});
    body={fileName:decodeURIComponent(encoded),
     dryRun:req.headers['x-amazon-dry-run']==='1',
     fileBytes:Buffer.concat(chunks)};
   }else body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
  }catch{return respond(400,{error:amazonBinary?'Invalid Amazon upload':'Invalid JSON'})}
  if(requestPath==='/api/amazon-cloud/settings'){
   try{return respond(200,await changeCloudSettings(body))}
   catch(error){return respond(error.httpStatus||503,{
    error:error.httpStatus?String(error.message):
     'TinyFish could not verify this connection or save its settings. Check the TinyFish API key and try again; no paid run started.'})}
  }
  if(requestPath==='/api/amazon-cloud/run'){
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent'||body.consent!==true)
    return respond(400,{error:'Confirm this Amazon check before starting a paid run'});
   try{return respond(202,await runCloudAmazon(true))}
   catch(error){return respond(503,{error:'Could not check Amazon. No changes to bank transactions.'})}
  }
  if(requestPath==='/api/amazon-cloud/reprocess'){
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,runId'||body.consent!==true)
    return respond(400,{error:'Confirm the existing TinyFish result to recheck'});
   try{return respond(202,await reprocessCloudAmazon(body.runId))}
   catch(error){return respond(error.httpStatus||503,{error:error.message||
    'Could not recheck the completed TinyFish result. No browser run started.'})}
  }
  if(requestPath==='/api/amazon-cloud/review/confirm'){
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,orderId,revision,runId,transactionKey'||
      body.consent!==true||typeof body.orderId!=='string'||
      typeof body.runId!=='string'||typeof body.transactionKey!=='string'||
      typeof body.revision!=='string')
    return respond(400,{error:'Choose one Amazon order and confirm the bank purchase'});
   const prior=state.amazonCloud||{};
   if(!prior.apiKey||prior.lastFailedRunId!==body.runId)
    return respond(409,{error:'This Amazon check changed. Reload to review again.'});
   let provider;
   try{provider=await cloudAmazon.getRun(prior.apiKey,body.runId)}
   catch{return respond(503,{error:'Could not re-read the completed Amazon result. No new browser run started.'})}
   try{
    const response=await withHouseholdEdit(async()=>{
     if(accountRemovalBusy||!state.items.length)
      throw Object.assign(Error('Bank account information is changing'),{httpStatus:409});
     if(body.revision!==settingsRevision())
      throw Object.assign(Error('Ledger changed. Reload the Amazon review before confirming.'),{httpStatus:409});
     const review=require('./amazon-owner-review.cjs');
     const proposal=review.choose(state,provider,body.transactionKey,body.orderId);
     // Note metadata is forecast-only; never edit immutable bank transactions,
     // infer item prices, change categories or change the paid-run allowance.
     await saveForecast(proposal.predictions,body.revision);
     const before=state.ledgerAdjustments||{},oldCloud=state.amazonCloud||{};
     state.ledgerAdjustments={...before,amazonEvidence:proposal.evidence};
     const next={...oldCloud,scanned:proposal.scanned,
      lastOutcome:'Your Amazon purchase confirmation was saved. Automatic update settings were unchanged.',
      lastError:null};
     state.amazonCloud=next;
     const pending=cloudAmazon.eligible(state).length;
     next.pausedReason=pending?oldCloud.pausedReason:null;
     next.lastError=pending?
      pending+' Amazon charges still need review. No paid browser retry will start.':null;
     try{await save()}
     catch(error){state.ledgerAdjustments=before;state.amazonCloud=oldCloud;throw error}
     return {saved:true,pendingAmazonCharges:pending};
    });
    return respond(200,response);
   }catch(error){return respond(error.httpStatus||503,{error:error.httpStatus?
    error.message:'Could not save the selected product Note. Check Ledger before trying again; no bank transactions were edited.'})}
  }
  if(requestPath==='/api/ai/settings'){
   // Backward-compatible opt-out: old clients cannot re-enable automatic calls.
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,enabled,scope'||
      typeof body.enabled!=='boolean'||body.scope!=='financial-analysis-auto-v1')
    return respond(400,{error:'Invalid legacy AI Analysis settings'});
   if(body.enabled&&body.consent!==true)return respond(400,{error:'Explicit consent required for any external AI sharing'});
   if(body.enabled)return respond(410,{
    error:'Automatic AI Analysis has been retired. Run Analysis or QA/QC manually.'});
   try{return respond(200,await aiReports.setEnabled(false))}
   catch{return respond(503,{error:'Could not retire automatic AI Analysis preferences'})}
  }
  if(requestPath==='/api/ai/qaqc'){
   // One-time owner authorization, never automatic sharing or a bank mutation.
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,scope'||
      body.consent!==true||body.scope!=='ledger-qaqc-v1')
    return respond(400,{error:'Explicit consent required for Ledger AI QA/QC',
     code:'analysis_consent_required'});
   if(!env.OPENAI_API_KEY)return respond(503,{error:'AI QA/QC is not configured'});
   if(!state.items.length)return respond(409,{error:'Connect an account before running QA/QC'});
   if(accountRemovalBusy)return respond(409,{error:'Account changes are in progress'});
   qaReports.schedule({force:true});
   return respond(202,qaReports.status());
  }
  if(requestPath==='/api/ai/analyze'){
   // Manual refresh remains opt-in, but never makes a browser wait for a
   // multi-pass investigation. The same encrypted cache serves future views.
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,scope'||
      body.consent!==true||body.scope!=='financial-analysis-v3')
    return respond(400,{error:'Explicit consent required for financial analysis',
     code:'analysis_consent_required'});
   if(!env.OPENAI_API_KEY)return respond(503,{error:'AI not configured on this private server'});
   if(!state.items.length)return respond(409,{error:'Connect an account first'});
   aiReports.schedule({force:true});
   return respond(202,aiReports.status());
  }
  if(requestPath==='/api/ai/chat'){
   // Every turn explicitly authorizes scoped, read-only AI investigations.
   // Client-supplied bank records and server-side financial writes are excluded.
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,history,question,scope'||
      body.consent!==true||body.scope!=='financial-chat-v1')
    return respond(400,{error:'Explicit consent required for financial chat',code:'chat_consent_required'});
   if(!env.OPENAI_API_KEY)return respond(503,{error:'AI chat is not configured on this private server'});
   if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
   if(typeof body.question!=='string'||body.question.length>2000||
      !Array.isArray(body.history)||body.history.length>12)
    return respond(400,{error:'Invalid financial chat request',code:'invalid_chat_request'});
   let context;
   try{
    const projection=preparedFor(ledgerPayload());
    context=require('./ai-financial-report.cjs').financialContext(projection,{
     lastSync:state.lastSync,adjustments:state.ledgerAdjustments});
   }catch{
    return respond(409,{error:'Verified financial forecast context is unavailable',code:'forecast_context_unavailable'});
   }
   try{
    const answer=await require('./ai-chat.cjs').chatTurn({
     context,consent:'financial-chat-v1',question:body.question,
     history:body.history,apiKey:env.OPENAI_API_KEY,
     model:env.OPENAI_REPORT_MODEL||'gpt-4.1'
    });
    return respond(200,answer);
   }catch(error){
    const allowed=['invalid_api_key','permission_denied','rate_limit_or_quota','invalid_request',
     'provider_unavailable','provider_rejected','analysis_timeout','provider_connection_failed',
     'invalid_provider_response','invalid_ai_json','invalid_ai_schema','invalid_ai_evidence'];
    const code=allowed.includes(error?.safeCode)?error.safeCode:
     error?.message==='Invalid conversation history'||error?.message==='Invalid conversation turn'||
     error?.message==='Invalid question'?'invalid_chat_request':'analysis_failed';
    return respond(code==='invalid_chat_request'?400:503,{
     error:'Financial chat could not complete. No financial records were changed.',code});
   }
  }
  if(requestPath==='/api/ai/report'){
   // Broader, new data-sharing scope: explicit consent on every run.
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='consent,scope'||
      body.consent!==true||body.scope!=='financial-outlook-v2')
    return respond(400,{error:'Explicit consent required for financial analysis',code:'report_consent_required'});
   if(!env.OPENAI_API_KEY)return respond(503,{error:'AI analysis is not configured on the private server'});
   if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
   let context;
   try{
    const projection=preparedFor(ledgerPayload());
    context=require('./ai-financial-report.cjs').financialContext(projection,{
     lastSync:state.lastSync,adjustments:state.ledgerAdjustments});
   }catch(_error){
    return respond(409,{error:'Verified financial forecast context is unavailable. The report was not generated.',code:'forecast_context_unavailable'});
   }
   try{
    // One model-guided investigation pass. The model only asks bounded,
    // allowlisted questions. Ledger answers from existing in-RAM authoritative
    // source records, never direct model-selected APIs or database commands.
    const investigator=require('./ai-report-investigator.cjs');
    const model=env.OPENAI_REPORT_MODEL||'gpt-4.1';
    const requests=await investigator.planInvestigations({
     context,apiKey:env.OPENAI_API_KEY,model
    });
    const investigation=investigator.investigate(context,requests);
    for(const fact of investigation.facts){
     context.facts.push(fact);context.factIndex.set(fact.id,fact);
    }
    context.investigation={details:investigation.requests,
     factsExamined:investigation.facts.length,
     requestsExecuted:investigation.requestsExecuted};
    const report=await require('./ai-financial-report.cjs').analyzeFinancialOutlook({
     context,consent:'financial-outlook-v2',apiKey:env.OPENAI_API_KEY,model
    });
    // Response remains read-only and uses aliased references, never source IDs.
    return respond(200,report);
   }catch(error){
    const code=['invalid_api_key','permission_denied','rate_limit_or_quota','invalid_request',
     'provider_unavailable','provider_rejected','analysis_timeout','provider_connection_failed',
     'invalid_provider_response','invalid_ai_json','invalid_ai_schema','invalid_ai_evidence'].includes(error?.safeCode)?
     error.safeCode:'analysis_failed';
    return respond(503,{error:'AI financial analysis could not complete. No financial data was changed.',code});
   }
  }
  if(requestPath==='/api/ai/analyze'){
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).length!==1||body.consent!==true)
    return respond(400,{error:'Explicit consent required for each AI analysis'});
   if(!env.OPENAI_API_KEY)return respond(503,{error:'AI analysis is not configured on the private server'});
   if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
   const accounts=state.accounts.filter(a=>a&&typeof a.id==='string').map(a=>({id:a.id}));
   const allowed=new Set(accounts.map(a=>a.id));
   const transactions=Object.values(state.transactions).filter(t=>
    t&&typeof t.id==='string'&&allowed.has(t.accountId)&&
    typeof t.amount==='number'&&Number.isFinite(t.amount)&&
    /^\d{4}-\d{2}-\d{2}$/.test(String(t.date||'')))
    .sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,240)
    .map(t=>({id:t.id,accountId:t.accountId,date:t.date,amount:t.amount,
      description:t.merchant||t.name||''}));
   if(!transactions.length)return respond(200,{proposals:[]});
   try{
    const proposals=await require('./ai-private-adapter.cjs').analyze({
     transactions,accounts,consent:true,apiKey:env.OPENAI_API_KEY,
     model:env.OPENAI_MODEL||'gpt-4.1-mini'});
    // Compare suggestions locally with Ledger's existing canonical expected events.
    // The private forecast is never included in the external model request.
    let visible=proposals;
    try{
     const prepared=preparedFor(ledgerPayload());
     if(prepared?.bundle?.ledger)
      visible=require('./ai-forecast-reconcile.cjs').reconcile(proposals,transactions,prepared.bundle.ledger);
    }catch(_ignored){/* A failed optional comparison must not change financial data. */}
    return respond(200,{proposals:visible});
   }catch(error){
    const code=['invalid_api_key','permission_denied','rate_limit_or_quota','invalid_request',
     'provider_unavailable','provider_rejected','analysis_timeout','provider_connection_failed',
     'invalid_provider_response','invalid_ai_findings','invalid_ai_json',
     'invalid_ai_schema','invalid_ai_evidence','invalid_ai_account'].includes(error?.safeCode)?error.safeCode:'analysis_failed';
    return respond(503,{error:'AI analysis could not complete. No financial data was changed.',code});
   }
  }
  // Turning paid categorization off takes effect for future batches before
  // the serialized settings write waits for an in-flight provider request.
  if(requestPath==='/api/ledger/category-automation'&&body?.action==='set'){
   if(body.ai===false)aiCategoryStopRequested=true;
   if(body.automatic===false)autoCategoryStopRequested=true;
  }
  // Bank sync and account connection changes share the same state and encrypted
  // bank file as category/forecast edits. Serialize the entire mutation,
  // including Plaid staging, not merely the final rename: a sync must not
  // publish a snapshot computed before an overlapping user decision.
  const mutatesBankState=requestPath.startsWith('/api/ledger/')||
   ['/api/sync','/api/exchange','/api/accounts/remove','/api/disconnect',
    '/api/backup/export'].includes(requestPath);
  let releaseEdit=null;
  if(mutatesBankState){
   const previousEdit=householdEditQueue;
   householdEditQueue=new Promise(resolve=>{releaseEdit=resolve});
   await previousEdit;
  }
  try{
   // Prevent an outdated device from overwriting newer household settings.
   const expected=req.headers['x-ledger-revision'];
   if(requestPath.startsWith('/api/ledger/')&&expected&&expected!==settingsRevision()&&
      !(requestPath==='/api/ledger/forecasts'&&body?.predictions&&
        JSON.stringify(body.predictions)===JSON.stringify(state.ledgerAdjustments?.predictions||{})))
    return respond(409,{error:staleMessage,code:'STALE_LEDGER'});
   if(accountRemovalBusy&&[
    '/api/ledger/forecasts','/api/ledger/adjustments','/api/ledger/category',
     '/api/ledger/purchase-split','/api/ledger/category-rule','/api/ledger/categories/delete','/api/ledger/categories/rename',
    '/api/ledger/credit-kind','/api/ledger/amazon-import','/api/ledger/amazon-browser-import',
    '/api/ledger/amazon-review-choice','/api/exchange',
    '/api/sync','/api/disconnect','/api/accounts/remove'
   ].includes(requestPath))
    return respond(409,{error:'An account removal is in progress. Refresh and try again.'});
   if(requestPath==='/api/ledger/category-share'){
    // Creating and reopening the owner's link are idempotent; only explicit
    // revocation invalidates the permanent bearer link.
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).length!==1||!['create','revoke'].includes(body.action))
     return respond(400,{error:'Invalid sharing action'});
    if(!state.items.length)return respond(409,{error:'Connect a bank before sharing categories'});
    if(body.action==='create'){
     const previous=state.categoryShare,existing=stableCategoryShareToken(previous);
     if(existing)return respond(200,{token:existing});
     const seed=crypto.randomBytes(32).toString('hex'),token=stableCategoryShareToken({seed});
     state.categoryShare={seed,hash:categoryShareHash(token),
      ...(previous?.hash&&previous.expiresAt>Date.now()?{legacyHash:previous.hash}:{})};
     try{await save()}catch(error){state.categoryShare=previous;throw error}
     return respond(200,{token});
    }
    const previous=state.categoryShare;delete state.categoryShare;
    try{await save()}catch(error){state.categoryShare=previous;throw error}
    return respond(200,{revoked:true});
   }
   if(requestPath==='/api/ledger/category-automation'){
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).sort().join(',')!=='action,ai,automatic'||
       body.action!=='set'||typeof body.ai!=='boolean'||
       typeof body.automatic!=='boolean')
     return respond(400,{error:'Choose valid categorization settings'});
    const previous=state.ledgerAdjustments||{};
    state.ledgerAdjustments={...previous,
     categoryAutomation:{automatic:body.automatic,ai:body.ai}};
    try{await save()}catch(error){state.ledgerAdjustments=previous;
     return respond(503,{error:'Could not save categorization switches'})}
    aiCategoryStopRequested=!body.ai;
    autoCategoryStopRequested=!body.automatic;
    return respond(200,{saved:true,...state.ledgerAdjustments.categoryAutomation});
   }
   if(requestPath==='/api/ledger/category-automation/run'){
    const ai=require('./category-ai-automation.cjs');
    if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
    if(!ai.settings(state.ledgerAdjustments).ai)
     return respond(409,{error:'AI categorization is turned off'});
    if(!env.OPENAI_API_KEY)return respond(503,{error:'AI categorization is not configured'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).sort().join(',')!=='approved,maximumUsd,planHash'||
       typeof body.approved!=='boolean'||typeof body.planHash!=='string'||
       !Number.isFinite(body.maximumUsd)||body.maximumUsd<0)
     return respond(400,{error:'Invalid AI approval'});
    const plan=ai.plan(state);
    if(plan.hash!==body.planHash)return respond(409,{error:'Purchases changed. Reload the cost estimate before authorizing AI.'});
    if(plan.maximumUsd>ai.AUTO_LIMIT_USD&&
       (!body.approved||body.maximumUsd<plan.maximumUsd-0.00000001||
        body.maximumUsd>plan.maximumUsd+0.00000001))
     return respond(403,{error:'Approve this exact cost estimate before any paid API request'});
    if(!plan.count)return respond(200,{reviewed:0,assigned:0,unable:0,suggested:0,estimatedMaximumUsd:0});
    const ceiling=plan.maximumUsd>ai.AUTO_LIMIT_USD?body.maximumUsd:ai.AUTO_LIMIT_USD;
    let remaining=ceiling,reviewed=0,assigned=0,unable=0,suggested=0;
    for(const batch of plan.batches){
     if(batch.maximumUsd>remaining+0.000000001)break;
     if(!ai.settings(state.ledgerAdjustments).ai||aiCategoryStopRequested)break;
     // Commit an encrypted in-flight marker BEFORE the potentially billable
     // request. An unknown result after a crash must not be billed twice.
     const previous=state.ledgerAdjustments||{};
     const checks={...(previous.categoryAiChecks||{})};
     const startedAt=stamp();
     for(const row of batch.rows)checks[row.key]={status:'pending',checkedAt:startedAt};
     state.ledgerAdjustments={...previous,categoryAiChecks:checks};
     try{await save()}catch(error){state.ledgerAdjustments=previous;
      return respond(503,{error:'Cannot safely reserve AI purchases; no API request made'})}
     remaining-=batch.maximumUsd;
     let response;
     try{response=await ai.classify(batch,ai.eligible(state).categories,
       env.OPENAI_API_KEY)}
     catch(error){
      // Unknown provider outcome can have a charge. Never auto-retry it.
      const interrupted={...(state.ledgerAdjustments.categoryAiChecks||{})};
      for(const row of batch.rows)interrupted[row.key]={status:'interrupted',checkedAt:startedAt};
      state.ledgerAdjustments={...state.ledgerAdjustments,categoryAiChecks:interrupted};
      try{await save()}catch{}
      return respond(503,{error:'AI categorization could not finish. Uncertain attempts will not be rebilled automatically.',
       reviewed,assigned,unable,suggested});
     }
     const current=state.ledgerAdjustments||{},nextChecks={...(current.categoryAiChecks||{})},
      overrides={...(current.categoryOverrides||{})},
      origins={...(current.categoryProvenance||{})},
      automatic=ai.settings(current).automatic&&!autoCategoryStopRequested;
     for(const item of response.result){
      const row=item.row,id=row.id,category=item.category;
      if(category&&automatic&&!ai.confirmed(current,id)){
       overrides[id]=category;origins[id]={source:'ai-automatic',category};
       nextChecks[row.key]={status:'categorized',category,checkedAt:startedAt};assigned++;
      }else if(category){
       nextChecks[row.key]={status:'suggested',category,checkedAt:startedAt};suggested++;
      }else{
       nextChecks[row.key]={status:'unable',checkedAt:startedAt};unable++;
      }
      reviewed++;
     }
     const snapshot=state.ledgerAdjustments;
     state.ledgerAdjustments={...snapshot,categoryAiChecks:nextChecks,
      categoryOverrides:overrides,categoryProvenance:origins};
     try{await save()}catch(error){
      state.ledgerAdjustments=snapshot;
      return respond(503,{error:'AI completed but its category results could not be confirmed saved. Automatic retry is blocked.',
       reviewed:reviewed-response.result.length,assigned:0,unable:0,suggested:0});
     }
     if(automatic&&response.result.some(x=>x.category)){
      invalidatePrepared();schedulePrepared();
     }
    }
    return respond(200,{reviewed,assigned,unable,suggested,
      estimatedMaximumUsd:plan.maximumUsd,remaining:plan.count-reviewed});
   }
   if(requestPath==='/api/ledger/amazon-ai'){
    if(body?.action==='preview'&&state.ledgerAdjustments?.categoryAutomation?.ai!==true)
     return respond(409,{error:'AI categorization is OFF. Enable it in Full Ledger Settings.'});
    if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
    if(!body||typeof body!=='object'||Array.isArray(body))
     return respond(400,{error:'Invalid Amazon AI category request'});
    if(body.action==='preview'){
     if(Object.keys(body).sort().join(',')!=='action,consent,replaceOther'||
        body.consent!==true||typeof body.replaceOther!=='boolean')
      return respond(400,{error:'Explicit product-name AI consent required'});
     if(!env.OPENAI_API_KEY)
      return respond(503,{error:'AI categorization is not configured'});
     const ai=require('./amazon-ai-categories.cjs'),
      before=state.ledgerAdjustments||{},
      cats=savedCategoryChoices(before.predictions,before.customCategories,
       before.categoryOverrides),
      {candidates,stats}=ai.eligible(state.transactions,before,cats,body.replaceOther),
      previousRevision=settingsRevision();
     // No product names, bank fields or identifying metadata are sent to
     // the provider beyond the consented product descriptions and category
     // choices. At most one hard-bounded model request per explicit preview.
     let response;
     try{
      response=await ai.classify({candidates,categories:cats,
       apiKey:env.OPENAI_API_KEY});
     }catch(error){
      return respond(503,{error:String(error.message||'AI categorization failed').slice(0,170)});
     }
     if(previousRevision!==settingsRevision())
      return respond(409,{error:'Ledger changed during AI review. Check again; nothing was applied.'});
     const token=crypto.randomBytes(24).toString('hex');
     amazonAiPreview=response.proposals.length?{
      token,revision:previousRevision,expires:Date.now()+15*60*1000,
      replaceOther:body.replaceOther,proposals:response.proposals
     }:null;
     return respond(200,{
      reviewed:response.reviewed,proposed:response.proposals.length,
      notConfident:response.abstained,eligibleStats:stats,
      costUsd:response.costUsd,preflightMaximumUsd:response.preflightMaximumUsd,
      costCeilingUsd:ai.COST_CEILING_USD,model:response.model,
      previewToken:amazonAiPreview?.token||null,
      // Authenticated user's Notes are already in their encrypted Ledger;
      // transaction IDs are provided ONLY to this authenticated browser,
      // never to the external model prompt.
      // Category options are names only; bank metadata never goes to AI.
      allowedCategories:ai.categoriesForAi(cats),
      examples:response.proposals.map((p,index)=>({
       index,transactionId:p.transactionId,lineIndex:p.lineIndex,
       note:p.note,category:p.category,previous:p.previous,
       possibleMatch:p.note.startsWith('Possible Amazon: ')||
        p.note.startsWith('Possible Amazon (verify): '),
       date:state.transactions[p.transactionId]?.date||'',
       amountCents:Number.isSafeInteger(p.lineIndex)?
        state.ledgerAdjustments?.amazonAllocations?.[p.transactionId]?.lines?.[p.lineIndex]?.cents||0:
        Math.round(Number(state.transactions[p.transactionId]?.amount||0)*100)
      }))
     });
    }
    if(body.action==='apply'){
     if(Object.keys(body).sort().join(',')!=='action,selections,token'||
        typeof body.token!=='string'||body.token.length!==48||
        !Array.isArray(body.selections)||!body.selections.length||
        body.selections.length>90)
      return respond(400,{error:'Select and review the categories to save'});
     const pending=amazonAiPreview;
     if(!pending||!crypto.timingSafeEqual(
        Buffer.from(pending.token),Buffer.from(body.token))||
        Date.now()>pending.expires||settingsRevision()!==pending.revision)
      return respond(409,{error:'AI preview expired or Ledger changed. Review again.'});
     const ai=require('./amazon-ai-categories.cjs'),
      before=structuredClone(state.ledgerAdjustments||{}),
      overrides={...(before.categoryOverrides||{})},
      notes=before.predictions?.transactionNotes||{},
      allocations=before.amazonAllocations||{},
      valid=savedCategoryChoices(before.predictions,before.customCategories,
       before.categoryOverrides),
      allowed=new Set(ai.categoriesForAi(valid)),
      indices=new Set(),approved=[];
     // Client only chooses an index in the one-time server-side preview,
     // never an account ID or source-bank transaction identifier.
     for(const s of body.selections){
      if(!s||typeof s!=='object'||Array.isArray(s)||
         Object.keys(s).sort().join(',')!=='category,index,verified'||
         !Number.isSafeInteger(s.index)||s.index<0||
         s.index>=pending.proposals.length||indices.has(s.index)||
         typeof s.category!=='string'||!allowed.has(s.category)||
         typeof s.verified!=='boolean')
       return respond(400,{error:'Invalid category selection. Review again.'});
      const p=pending.proposals[s.index],
       possible=p.note.startsWith('Possible Amazon: ')||
        p.note.startsWith('Possible Amazon (verify): ');
      if(possible&&!s.verified)
       return respond(400,{error:'Verify the suggested Amazon item against the charge before approving'});
      indices.add(s.index);
      const tx=state.transactions?.[p.transactionId],
       old=overrides[p.transactionId];
      if(before.manualPurchaseSplits?.[p.transactionId]||
         before.categoryProvenance?.[p.transactionId]?.allocationMode==='single'||
         !tx||String(tx.accountId)!==String(p.accountId)||
         notes[p.noteKey]!==p.note||
         (allocations[p.transactionId]&&!Number.isSafeInteger(p.lineIndex))||
         (Number.isSafeInteger(p.lineIndex)&&(
          !allocations[p.transactionId]?.lines?.[p.lineIndex]||
          !['Other','Uncategorized'].includes(allocations[p.transactionId].lines[p.lineIndex].category)||
          allocations[p.transactionId].lines[p.lineIndex].title!==p.product||
          before.categoryProvenance?.[p.transactionId]?.lines?.[p.lineIndex]?.source==='manual'))||
         (old!==undefined&&old!=='Uncategorized'&&
          !(old==='Other'&&pending.replaceOther)))
       return respond(409,{error:'Amazon transaction or category changed. Review again.'});
      approved.push({...p,category:s.category});
     }
     amazonAiPreview=null; // Single use even when selected categories are unchanged.
     const origins={...(before.categoryProvenance||{})},
      nextAllocations={...allocations};
     const applied=[];
     for(const p of approved){
      if(Number.isSafeInteger(p.lineIndex)){
       const previous=nextAllocations[p.transactionId],oldLine=previous.lines[p.lineIndex];
       if(oldLine.category===p.category)continue;
       const lines=previous.lines.map((line,i)=>i===p.lineIndex?
        {...line,category:p.category}:line);
       nextAllocations[p.transactionId]={...previous,lines};
       overrides[p.transactionId]=lines.some(line=>line.category==='Uncategorized')?
        'Uncategorized':lines[0].category;
       origins[p.transactionId]={source:'amazon-ai-reviewed-item',
        category:overrides[p.transactionId],lines:{
         ...(origins[p.transactionId]?.lines||{}),
         [p.lineIndex]:{source:'amazon-ai-reviewed',category:p.category}}};
      }else{
       if(overrides[p.transactionId]===p.category)continue;
       overrides[p.transactionId]=p.category;
       origins[p.transactionId]={source:'amazon-ai-reviewed',category:p.category};
      }
      applied.push(p);
     }
     if(!applied.length)return respond(200,{applied:0});
     try{
      state.ledgerAdjustments={...before,categoryOverrides:overrides,
       amazonAllocations:nextAllocations,categoryProvenance:origins};
      await save();
     }catch(error){
      state.ledgerAdjustments=before;
      return respond(503,{error:'Could not save AI categories; Ledger is unchanged'});
     }
     invalidatePrepared();schedulePrepared();
     return respond(200,{applied:applied.length,
      examples:applied.slice(0,45).map(p=>({note:p.note,category:p.category}))});
    }
    return respond(400,{error:'Unknown AI category action'});
   }
   if(requestPath==='/api/ledger/amazon-browser-import'){
    // Owned desktop browser reads Amazon's payment list. Nothing here starts
    // TinyFish, trusts a client bank ID, or writes to Plaid source transactions.
    if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
    let payments;try{
     payments=require('./amazon-browser-payments.cjs').validate(body);
    }catch(error){return respond(400,{error:String(error.message||error).slice(0,170)})}
    const before=structuredClone(state.ledgerAdjustments||{}),
     oldCloud=structuredClone(state.amazonCloud||{}),
     candidates=cloudAmazon.manualCandidates(state),
     targets=candidates.map(t=>t.key),
     byKey=new Map(Object.values(state.transactions||{}).map(t=>[
      require('./amazon-pairing.cjs').keyFor(t),t])),
     categories=savedCategoryChoices(before.predictions,before.customCategories,
      before.categoryOverrides);
    let plan=null;
    if(targets.length)try{
     // Reuse the conservative payment matching rules. Whole-order titles
     // remain Possible; missing prices NEVER become invented item allocations.
     plan=cloudAmazon.prepare(state,{payments},categories,targets);
    }catch(error){return respond(400,{error:'Could not validate Amazon settlements; nothing was changed'})}
    const refundPlan=require('./amazon-refunds.cjs').prepare(state,payments,
      plan?.next||before),
     next={...(plan?.next||before),amazonRefunds:refundPlan.refunds},
     hasNotes=plan?.hasNotes===true,
     oldEnabled=oldCloud.enabled===true,
     newCloud={...oldCloud,enabled:false,
      lastOutcome:'TinyFish automatic checks OFF; desktop Amazon extension selected'};
    const savedNotes=before.predictions?.transactionNotes||{},
     evidence=require('./amazon-evidence.cjs'),
     noteKey=t=>require('./amazon-pairing.cjs').keyFor(t),
     // Existing non-importer Notes explain why a matching payment may not
     // replace a transaction's text. Never overwrite or expose the text.
     protectedExistingNotes=Object.values(state.transactions||{}).filter(t=>{
      if(!evidence.isAmazonBrowser(t))return false;
      const time=Date.parse(t.date+'T12:00:00Z');
      if(!Number.isFinite(time)||time<Date.now()-45*86400000||time>Date.now()+2*86400000)return false;
      const note=String(savedNotes[noteKey(t)]||'').trim();
      return !!note&&!/^(?:Amazon: |Possible Amazon(?:\b|:))/i.test(note);
     }).length,
     matched=new Set([...(plan?.matchedKeys||[]),...(plan?.possibleKeys||[]),
      ...(plan?.restoredKeys||[])]),
     // Unresolved counts mean missing Notes, not already-noted Possible
     // charges that were merely rechecked for stronger evidence.
     unnoted=targets.filter(key=>!String(before.predictions?.transactionNotes?.[key]||'').trim()),
     pendingKeys=unnoted.filter(key=>byKey.get(key)?.pending===true),
     // A bank charge is resolved only if the result actually has a Note.
     resolved=new Set(unnoted.filter(key=>
      String(plan?.nextPredictions?.transactionNotes?.[key]||'').trim())),
     pendingMatched=pendingKeys.filter(key=>resolved.has(key)),
     pendingSaved=pendingKeys.filter(key=>
      !String(before.predictions?.transactionNotes?.[key]||'').trim()&&
      !!String(plan?.nextPredictions?.transactionNotes?.[key]||'').trim()),
     postedMatched=unnoted.filter(key=>byKey.get(key)?.pending!==true&&resolved.has(key));
    // Private per-charge diagnostics are returned only to the authenticated
    // Ledger owner and their local Chrome extension, never public logs/Plaid.
    const dayGap=(left,right)=>Math.round((Date.parse(left+'T12:00:00Z')-
      Date.parse(right+'T12:00:00Z'))/86400000);
    const open=unnoted.filter(key=>!resolved.has(key));
    const unmatchedDetails=open.map(key=>{
     const tx=byKey.get(key),amountCents=Math.round(Number(tx.amount)*100);
     const possible=payments.filter(row=>row.kind==='charge'&&row.amountCents===amountCents&&
      dayGap(tx.date,row.transactionDate)>=-2&&
      dayGap(tx.date,row.transactionDate)<=10);
     let reason='unverified';
     if(!possible.length)reason='payment-not-read';
     else if(possible.length>1)reason='multiple-payments';
     else if(!possible[0].titles.length)reason=possible[0].detailStatus==='not-checked'?
      'order-not-checked':'products-unreadable';
     else if(Object.values(state.transactions||{}).some(other=>
      other.id!==tx.id&&evidence.isAmazonBrowser(other)&&
      Math.round(Number(other.amount)*100)===amountCents&&
      dayGap(other.date,possible[0].transactionDate)>=-2&&
      dayGap(other.date,possible[0].transactionDate)<=10))reason='competing-bank-charge';
     return {date:tx.date,amountCents,pending:tx.pending===true,reason};
    }).sort((a,b)=>b.date.localeCompare(a.date)||b.amountCents-a.amountCents).slice(0,40);
    const report={paymentRows:payments.filter(p=>p.kind==='charge').length,
     refundRows:refundPlan.read,refundsMatched:refundPlan.matched,
     refundsUnmatched:refundPlan.unmatched,refundsSaved:refundPlan.changed,
     eligibleBankCharges:unnoted.length,
     checkedBankCharges:targets.length,
     existingNonAmazonNotesProtected:protectedExistingNotes,
     pendingEligibleBankCharges:pendingKeys.length,
     pendingMatchedBankCharges:pendingMatched.length,
     pendingNotesSaved:pendingSaved.length,
     pendingUnmatchedBankCharges:pendingKeys.length-pendingMatched.length,
     postedUnmatchedBankCharges:unnoted.length-pendingKeys.length-postedMatched.length,
     unmatchedBankCharges:unnoted.length-pendingMatched.length-postedMatched.length,
     unmatchedDetails,notesRestored:plan?.report?.restoredNotes||0,
     paymentsWithoutProducts:payments.filter(p=>!p.titles.length).length,
     possibleMatches:plan?.paymentPossible||0,
     newPossibleMatches:(plan?.possibleKeys||[]).filter(key=>resolved.has(key)).length,
     previouslyNotedPossible:(plan?.possibleKeys||[]).filter(key=>String(savedNotes[key]||'').trim()).length,
     confirmedMatches:plan?.paymentMatches||0,
     savedNotes:plan?.report?.notesReady||0,applied:plan?.ready||0,
     tinyFishAutomaticDisabled:true};
    if(!plan?.ready&&!oldEnabled&&!refundPlan.changed)return respond(200,report);
    try{
     if(hasNotes)await saveForecast(plan.nextPredictions);
     state.ledgerAdjustments=next;state.amazonCloud=newCloud;
     await save();
    }catch(error){
     state.ledgerAdjustments=before;state.amazonCloud=oldCloud;
     if(hasNotes)try{await saveForecast(before.predictions||{})}catch{}
     throw error;
    }
    return respond(200,report);
   }
   if(requestPath==='/api/ledger/amazon-import'){
    if(!state.items.length)return respond(409,{error:'Connect a bank account before importing Amazon orders'});
    const savedNotesOnly=body?.mode==='saved-notes';
    const isBinary=Buffer.isBuffer(body?.fileBytes);
    if(savedNotesOnly){
     if(!['dryRun,mode','dryRun,mode,replaceOther'].includes(
        Object.keys(body).sort().join(','))||
        typeof body.dryRun!=='boolean'||
        (body.replaceOther!==undefined&&typeof body.replaceOther!=='boolean'))
      return respond(400,{error:'Invalid Amazon Note categorization request'});
    }else if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).sort().join(',')!==
        (isBinary?'dryRun,fileBytes,fileName':'base64,dryRun,fileName')||
       typeof body.fileName!=='string'||body.fileName.length>240||
       typeof body.dryRun!=='boolean'||
       (isBinary?body.fileBytes.length===0:typeof body.base64!=='string'))
     return respond(400,{error:'Select a valid Amazon order CSV or ZIP'});
    const amazon=require('./amazon-import.cjs'),stream=require('./amazon-stream.cjs');
    const validCategories=savedCategoryChoices(
     state.ledgerAdjustments?.predictions,state.ledgerAdjustments?.customCategories,
     state.ledgerAdjustments?.categoryOverrides);
    let result={matches:[],suggestions:[],importedItems:0,orderGroups:0,
     ambiguousOrders:0,unmatchedOrders:0,bankCharges:0,
     verifiedBankCharges:0,possibleBankCharges:0,unmatchedBankCharges:0};
    if(!savedNotesOnly){
     const window=stream.targetWindow(state.transactions,state.ledgerAdjustments||{});
     // Previous imports may have already added Notes and category overlays
     // for every Amazon charge. That does not mean those Notes have been
     // classified correctly. Never exit before the separate saved-Note pass.
     if(window){
      try{
       // Filter irrelevant archive rows before matching bank charges.
       // No order history or private Note goes to OpenAI.
       const rows=isBinary?
        await stream.readFile(body.fileName,body.fileBytes,window):
        amazon.readFile(body.fileName,body.base64);
       const relevant=isBinary?null:new Set(rows.filter(item=>
        item.date>=window.minDate&&item.date<=window.maxDate||
        item.shipmentDate>=window.minDate&&item.shipmentDate<=window.maxDate)
         .map(item=>item.orderId));
       const items=isBinary?rows:rows.filter(item=>relevant.has(item.orderId));
       result=amazon.match(items,state.transactions,state.ledgerAdjustments||{},
        validCategories);
      }catch(error){return respond(400,{
       error:String(error.message||'Invalid Amazon export').slice(0,150)
      })}
     }
    }
    // Snapshot before saving; a failed write must never lose personal Notes.
    const before=structuredClone(state.ledgerAdjustments||{}),
     plan=require('./amazon-apply.cjs').prepare(result,before,{
      transactions:state.transactions,categories:validCategories,
      // Replacing a previously saved Other category is a separate, explicit
      // choice for the no-upload Note review; never on ordinary ZIP imports.
      automatic:state.ledgerAdjustments?.categoryAutomation?.automatic!==false,
      replaceOther:savedNotesOnly&&body.replaceOther===true
     }),
     {report,next,nextPredictions,hasNotes,categoryChanged}=plan;
    if(body.dryRun||!plan.ready)return respond(200,report);
    try{
     // Notes are private encrypted preference overlays; never mutate the
     // authoritative bank history, and do not recompute the forecast for a
     // note-only save. Save the two independent encrypted stores carefully.
     if(hasNotes)await saveForecast(nextPredictions);
     state.ledgerAdjustments=next;
     await save();
    }catch(error){
     state.ledgerAdjustments=before;
     if(hasNotes)try{await saveForecast(before.predictions||{})}catch{}
     throw error;
    }
    report.applied=plan.ready;
    if(categoryChanged){invalidatePrepared();schedulePrepared()}
    return respond(200,report);
   }
   if(requestPath==='/api/ledger/categories/rename'){
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
     Object.keys(body).sort().join(',')!=='from,to'||
     typeof body.from!=='string'||typeof body.to!=='string'||
     !body.from||!body.to||body.from.length>40||body.to.length>40)
     return respond(400,{error:'Choose a category and its new name'});
    const M=require('../ledger-data.js'),feed=require('./data-source.js'),
     before=JSON.parse(JSON.stringify(state.ledgerAdjustments||{})),
     accounts=new Map(state.accounts.map(a=>[String(a.id),a]));
    // Recompute effective assignments against server-authoritative bank rows.
    // Never trust client-supplied IDs or let this endpoint write Plaid facts.
    const rows=Object.values(state.transactions).map(tx=>{
     const account=accounts.get(String(tx.accountId));
     return account?feed.record(tx,account):null;
    }).filter(Boolean);
    const decision=M.migrate({transactions:rows,predictions:before.predictions||{},
     categoryOverrides:before.categoryOverrides||{},learning:before.learning||{},
     reviews:before.reviews||{}});
    let renamed;
    try{renamed=M.renameCategory(decision,body.from,body.to)}
    catch(error){return respond(400,{error:String(error.message||error)})}
    if(['Uncategorized','Income','Transfer','Savings'].includes(renamed.to)&&Object.values(before.manualPurchaseSplits||{}).some(a=>a.lines?.some(l=>l.category===renamed.from)))
     return respond(409,{error:'A category used in a purchase split must remain a spending category.'});
    try{
     await saveForecast(decision.predictions);
     state.ledgerAdjustments={...before,predictions:decision.predictions,
      categoryOverrides:decision.categoryOverrides,learning:decision.learning,
       manualPurchaseSplits:Object.fromEntries(Object.entries(before.manualPurchaseSplits||{}).map(([id,a])=>
        [id,{...a,remainder:a.remainder===renamed.from?renamed.to:a.remainder,lines:(a.lines||[]).map(l=>({...l,category:l.category===renamed.from?renamed.to:l.category}))}])),
       amazonAllocations:Object.fromEntries(Object.entries(before.amazonAllocations||{}).map(([id,a])=>
        [id,{...a,lines:(a.lines||[]).map(l=>({...l,category:l.category===renamed.from?renamed.to:l.category}))}]))};
     await save();
    }catch(error){
     state.ledgerAdjustments=before;
     try{await saveForecast(before.predictions||{})}catch{}
     throw error;
    }
    return respond(200,{saved:true,scope:'category-rename',from:renamed.from,to:renamed.to});
   }
   if(requestPath==='/api/ledger/categories/delete'){
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
     Object.keys(body).length!==1||typeof body.category!=='string'||
     !body.category||body.category.length>40)
     return respond(400,{error:'Choose a category to delete'});
    const M=require('../ledger-data.js'),feed=require('./data-source.js'),
     before=JSON.parse(JSON.stringify(state.ledgerAdjustments||{})),
     accounts=new Map(state.accounts.map(a=>[String(a.id),a]));
    // The server determines all matching bank IDs from its authoritative feed.
    // The client supplies only the name, not bank history or predicted rows.
    const rows=Object.values(state.transactions).map(tx=>{
     const account=accounts.get(String(tx.accountId));
     return account?feed.record(tx,account):null;
    }).filter(Boolean);
    const decision=M.migrate({transactions:rows,predictions:before.predictions||{},
     categoryOverrides:before.categoryOverrides||{},learning:before.learning||{},
     reviews:before.reviews||{}});
    let removed;
    try{removed=M.removeCategory(decision,body.category)}
    catch(error){return respond(400,{error:String(error.message||error)})}
    if(Object.values(before.manualPurchaseSplits||{}).some(a=>a.lines?.some(l=>l.category===removed)))
     return respond(409,{error:'Reassign this category in its purchase splits before deleting it.'});
    try{
     await saveForecast(decision.predictions);
     state.ledgerAdjustments={...before,predictions:decision.predictions,
      categoryOverrides:decision.categoryOverrides,learning:decision.learning,
       amazonAllocations:Object.fromEntries(Object.entries(before.amazonAllocations||{}).map(([id,a])=>
        [id,{...a,lines:(a.lines||[]).map(l=>({...l,category:l.category===removed?'Uncategorized':l.category}))}]))};
     await save();
    }catch(error){
     state.ledgerAdjustments=before;
     try{await saveForecast(before.predictions||{})}catch{}
     throw error;
    }
    return respond(200,{saved:true,scope:'category-deletion',category:removed,
     unassigned:rows.filter(row=>decision.categoryOverrides[row.id]==='Uncategorized').length});
   }
   if(requestPath==='/api/ledger/credit-kind'){
    // A scoped owner decision, never a mutation of Plaid transactions.
    // An uncertain bank credit stays out of earned income until confirmed.
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).sort().join(',')!=='kind,transactionId'||
       !['income','refund','transfer','card_payment','reset'].includes(body.kind)||
       typeof body.transactionId!=='string'||!body.transactionId)
      return respond(400,{error:'Choose a valid incoming credit type'});
    const tx=state.transactions[body.transactionId],
     account=state.accounts.find(a=>String(a.id)===String(tx?.accountId)),
     type=String(account?.type||'').toLowerCase(),
     card=type==='credit',
     cash=type!=='credit'&&type!=='loan',
     allowed=card?['refund','card_payment','transfer','reset']:
      ['income','refund','transfer','reset'];
    // Never classify a card credit as payroll. A loan credit, debit, or
    // unsupported category cannot be converted into a merchant refund.
    if(!tx||!account||!Number.isFinite(Number(tx.amount))||Number(tx.amount)>=0||
       (!card&&!cash)||!allowed.includes(body.kind))
      return respond(400,{error:card?
       'Choose Refund, Card payment, or Other credit for a card credit':
       'Only incoming cash-account or credit-card bank credits can be reviewed'});
    const before=state.ledgerAdjustments||{},
     reviews={...(before.reviews||{}),
      transactionKinds:{...(before.reviews?.transactionKinds||{})}};
    if(body.kind==='reset')delete reviews.transactionKinds[body.transactionId];
    else reviews.transactionKinds[body.transactionId]=body.kind;
    state.ledgerAdjustments={...before,reviews};
    try{await save()}catch(error){state.ledgerAdjustments=before;throw error}
    return respond(200,{saved:true,scope:'credit-kind'});
   }
   if(requestPath==='/api/ledger/amazon-review-choice'){
    if(!state.items.length)return respond(409,{error:'Connect a bank account first'});
    const before=state.ledgerAdjustments||{};
    if(body?.action==='confirm-combined'){
     if(!expected||expected!==settingsRevision())return respond(409,{error:staleMessage,code:'STALE_LEDGER'});
     let next;
     try{next=require('./amazon-evidence.cjs').confirmCombined(state.transactions,before,body)}
     catch(error){return respond(error.httpStatus||400,{error:String(error.message||'Unable to verify payment').slice(0,180)})}
     const original={...before,predictions:structuredClone(before.predictions||{})};
     let forecastSaved=false;
     try{
      await saveForecast(next.predictions,expected);forecastSaved=true;
      state.ledgerAdjustments={...next,predictions:state.ledgerAdjustments.predictions};
      await save();
     }catch(error){
      state.ledgerAdjustments=original;
      if(forecastSaved)try{await saveForecast(original.predictions)}catch{}
      return respond(error.httpStatus||503,{error:error.httpStatus?error.message:'Could not save verified products'});
     }
     return respond(200,{saved:true,scope:'amazon-combined-products'});
    }
    const categories=savedCategoryChoices(before.predictions,before.customCategories,
     before.categoryOverrides);
    let result;
    try{result=require('./amazon-review-choice.cjs').change(
     state.transactions,before,body,categories)}
    catch(error){return respond(error.httpStatus||400,{
     error:String(error.message||'Invalid Amazon category').slice(0,180)})}
    state.ledgerAdjustments=result.next;
    try{await save()}catch(error){
     state.ledgerAdjustments=before;
     return respond(503,{error:'Could not save Amazon category'});
    }
    return respond(200,{saved:true,scope:result.scope});
   }
   if(requestPath==='/api/ledger/purchase-split'){
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!expected||expected!==settingsRevision())return respond(409,{error:staleMessage,code:'STALE_LEDGER'});
    if(!/^application\/json(?:;|$)/i.test(String(req.headers['content-type']||'')))
     return respond(400,{error:'Invalid purchase split'});
    const result=await persistPurchaseSplit(body,{kind:'owner'});
    return respond(result.error?409:200,result);
   }
   if(requestPath==='/api/ledger/category'){
    // Scoped, read-only-source classification adjustment. Never upload entire
    // bank history or a stale prediction snapshot to change one row's category.
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
     Object.keys(body).some(k=>!['transactionId','category','remember'].includes(k))||
     (body.remember!==undefined&&body.remember!==true)||
     Object.keys(body).length!==(body.remember===true?3:2))return respond(400,{error:'Invalid category change'});
    const id=String(body.transactionId||'');
    if(!Object.prototype.hasOwnProperty.call(state.transactions,id))
     return respond(400,{error:'Unknown bank transaction'});
    const allowedCats=savedCategoryChoices(state.ledgerAdjustments?.predictions,
     state.ledgerAdjustments?.customCategories);
    const selected=body.category===null?null:
     allowedCats.find(c=>c.toLowerCase()===String(body.category).toLowerCase());
    if(body.category!==null&&!selected)return respond(400,{error:'Invalid category'});
    const before=state.ledgerAdjustments||{};
    if(before.manualPurchaseSplits?.[id])
     return respond(409,{error:'Edit or remove this purchase split explicitly.'});
    if(body.category===null&&before.categoryProvenance?.[id]?.allocationMode==='single')
     return respond(409,{error:'Choose a category explicitly.'});
    const overrides={...(before.categoryOverrides||{})};
    if(body.category===null)delete overrides[id];else overrides[id]=selected;
    let learned=null,nextLearning=null;
    if(body.remember===true&&selected&&!['Other','Uncategorized'].includes(selected)){
     // Rebuild source-backed normalized facts. Never trust a browser-supplied
     // merchant, category history or learned rule.
     const feed=require('./data-source.js'),model=require('../ledger-data.js'),
      byAccount=new Map(state.accounts.map(a=>[String(a.id),a]));
     const rows=Object.values(state.transactions).map(tx=>{
      const account=byAccount.get(String(tx.accountId));
      return account?feed.record(tx,account):null;
     }).filter(Boolean);
     const source=rows.find(tx=>tx.id===id);
     if(source?.type==='expense'){
      const decision=model.migrate({transactions:rows,categoryOverrides:overrides,
       learning:before.learning||{},predictions:before.predictions||{}});
      learned=model.learnCategory(decision,id,selected);
      nextLearning=decision.learning;
     }
    }
    const amazonAllocations={...(before.amazonAllocations||{})};
    const explicitSingle=before.categoryProvenance?.[id]?.allocationMode==='single';
    if(!explicitSingle)delete amazonAllocations[id]; // Legacy imported split behavior until shared editor integration.
    const categoryProvenance={...(before.categoryProvenance||{})};
    if(body.category===null)delete categoryProvenance[id];
    else categoryProvenance[id]={source:'manual',category:selected,...(explicitSingle?{allocationMode:'single'}:{})};
    state.ledgerAdjustments={...before,categoryOverrides:overrides,amazonAllocations,
     categoryProvenance,
     ...(nextLearning?{learning:nextLearning}:{})};
    try{await save()}catch(error){
     state.ledgerAdjustments=before;
     throw error;
    }
    return respond(200,{saved:true,scope:'category',learningMode:learned?.mode||null});
   }
   if(requestPath==='/api/ledger/category-rule'){
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
     Object.keys(body).length!==1||typeof body.ruleKey!=='string'||
     !body.ruleKey||body.ruleKey.length>900)
     return respond(400,{error:'Invalid category rule'});
    const before=state.ledgerAdjustments||{},current=before.learning||{};
    if(!Object.prototype.hasOwnProperty.call(current.categoryRules||{},body.ruleKey))
     return respond(404,{error:'Learned category no longer exists'});
    const next={learning:JSON.parse(JSON.stringify(current))};
    require('../ledger-data.js').removeCategoryRule(next,body.ruleKey);
    state.ledgerAdjustments={...before,learning:next.learning};
    try{await save()}catch(error){state.ledgerAdjustments=before;throw error}
    return respond(200,{saved:true,scope:'category-rule'});
   }
   if(requestPath==='/api/ledger/forecasts'){
    // Forecast rules are not edits to Plaid transactions, balances, or
    // classification overrides. Persist them separately to prevent an
    // unrelated stale category override from blocking a confirmed payment.
    if(!state.items.length)return respond(409,{error:'Connect a bank account before saving a private forecast'});
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).length!==1||
       !Object.prototype.hasOwnProperty.call(body,'predictions')||
       !body.predictions||typeof body.predictions!=='object'||
       Array.isArray(body.predictions))
     return respond(400,{error:'Invalid forecast preferences'});
    if(body.predictions.overdueSkipDays!==undefined&&
     !require('../planner-core.js').validOverdueSkipDays(body.predictions.overdueSkipDays))
     return respond(400,{error:'Missing transaction cutoff must be a whole number from 1 to 60 days'});
    // Nicknames are labels, not bank account identifiers. Reject malformed maps.
    const nicknames=body.predictions.accountNicknames;
    if(nicknames!==undefined&&(nicknames===null||typeof nicknames!=='object'||
       Array.isArray(nicknames)||Object.keys(nicknames).length>50||
       Object.entries(nicknames).some(([id,name])=>id.length>220||
        ['__proto__','constructor','prototype'].includes(id)||
        typeof name!=='string'||!name.trim()||name.length>48||
        /[\u0000-\u001f\u007f]/.test(name))))
      return respond(400,{error:'Invalid account name'});
    // Theme preferences are allowlisted design metadata, never arbitrary CSS.
    const colors=body.predictions.themeColors;
    if(colors!==undefined&&!require('../theme-colors.js').valid(colors))
     return respond(400,{error:'Invalid theme color selection'});
    // All bank facts are untouched. A retry of this snapshot is idempotent.
    await saveForecast(body.predictions,req.headers['x-ledger-revision']);
    return respond(200,{saved:true,scope:'predictions'});
   }
   if(requestPath==='/api/ledger/adjustments'){
    if(!state.items.length)return respond(409,{error:'No bank account connected'});
    if(!body||typeof body!=='object'||Array.isArray(body))return respond(400,{error:'Invalid preferences'});
    const allowed=['categoryOverrides','predictions','reviews','learning','customCategories'];
    if(Object.keys(body).some(k=>!allowed.includes(k)))return respond(400,{error:'Bank source fields may not be changed'});
    for(const keyName of allowed){if(body[keyName]!==undefined&&(body[keyName]===null||typeof body[keyName]!=='object'||Array.isArray(body[keyName])&&keyName!=='customCategories'))return respond(400,{error:'Invalid '+keyName})}
    const allowedCats=new Set(savedCategoryChoices(body.predictions||
     state.ledgerAdjustments?.predictions,body.customCategories||
     state.ledgerAdjustments?.customCategories));
    if(body.customCategories&&(body.customCategories.length>50||body.customCategories.some(c=>typeof c!=='string'||c.length<2||c.length>40||!/^[A-Za-z0-9][A-Za-z0-9 &'().-]*$/.test(c))))return respond(400,{error:'Invalid custom categories'});
    if(body.categoryOverrides){
     const ids=new Set(Object.keys(state.transactions).map(String));
     if(Object.entries(body.categoryOverrides).some(([id,category])=>!ids.has(id)||!allowedCats.has(category)))return respond(400,{error:'Invalid category override'});
    }
    // Never permit source records, Plaid tokens, or provider balances in adjustment writes.
    const previousPrivate=state.ledgerAdjustments||{},
     preservedEvidence={...(previousPrivate.amazonEvidence||{})},
     preservedOrigins={...(previousPrivate.categoryProvenance||{})},
     preservedAmazon={...(previousPrivate.amazonAllocations||{})},
     preservedSplits={...(previousPrivate.manualPurchaseSplits||{})};
    for(const id of Object.keys(preservedSplits)){
     if(body.categoryOverrides&&body.categoryOverrides[id]!==previousPrivate.categoryOverrides?.[id])
      return respond(409,{error:'Edit or remove this purchase split explicitly.'});
    }
    if(body.categoryOverrides)for(const id of new Set([
      ...Object.keys(previousPrivate.categoryOverrides||{}),
      ...Object.keys(body.categoryOverrides)])){
     if(body.categoryOverrides[id]===previousPrivate.categoryOverrides?.[id])continue;
     if(preservedOrigins[id]?.allocationMode==='single'){
      if(body.categoryOverrides[id]===undefined)return respond(409,{error:'Edit this purchase classification explicitly.'});
      preservedOrigins[id]={source:'manual',category:body.categoryOverrides[id],allocationMode:'single'};
      continue;
     }
     delete preservedAmazon[id]; // Legacy behavior for imported item splits.
     if(body.categoryOverrides[id]===undefined)delete preservedOrigins[id];
     else preservedOrigins[id]={source:'manual',category:body.categoryOverrides[id]};
    }
    state.ledgerAdjustments={...previousPrivate,...Object.fromEntries(allowed.filter(k=>body[k]!==undefined).map(k=>[k,body[k]])),
     amazonAllocations:preservedAmazon,manualPurchaseSplits:preservedSplits,
     amazonEvidence:preservedEvidence,categoryProvenance:preservedOrigins};
    await save();
    // Keep compatibility with the older adjustments route, while the new
    // app only writes future-ledger settings through /forecasts.
    if(body.predictions!==undefined)await saveForecast(body.predictions);
    return respond(200,{saved:true});
   }
   if(requestPath==='/api/analysis/export'){
    // Explicit first-party user action, fully authenticated and same-origin.
    // Never call OpenAI, sync a bank, write a file or expose provider secrets.
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)
     return respond(400,{error:'Unexpected analysis export options'});
    if(!state.items.length)return respond(409,{error:'Connect a bank account before exporting'});
    if(accountRemovalBusy)return respond(409,{error:'Account changes are in progress. Retry shortly.'});
    await forecastWrites;
    let document;
    try{
     const prepared=preparedFor(ledgerPayload());
     document=require('./analysis-export.cjs').build({
      prepared,adjustments:state.ledgerAdjustments,lastSync:state.lastSync,
      // Restrict the manual download to sync outcomes and codes. Never
      // include account IDs, Item identifiers, provider messages or request IDs.
      syncDiagnostics:{lastAttempt:latestSyncAttempt(),
       issues:currentSyncIssues().map(i=>({
        code:i.code,observedAt:i.observedAt}))}
     });
    }catch{
     return respond(503,{error:'The complete canonical analysis dataset is not available. No data was changed.'});
    }
    const bytes=Buffer.from(JSON.stringify(document));
    // Never silently truncate the transaction or projection source.
    if(bytes.length>50*1024*1024)return respond(413,{
     error:'Analysis export exceeds the safe download size. No partial file was generated.'
    });
    const today=require('./prepared-forecast.cjs').pacificDate();
    res.writeHead(200,{
     'Content-Type':'application/json; charset=utf-8',
     'Content-Disposition':'attachment; filename="ledger-analysis-'+today+'.json"',
     'Content-Length':bytes.length,
     'Cache-Control':'private, no-store, max-age=0',
     'Pragma':'no-cache','X-Content-Type-Options':'nosniff',
     'Referrer-Policy':'no-referrer',
     'Content-Security-Policy':"default-src 'none'"
    });
    return res.end(bytes);
   }
   if(requestPath==='/api/backup/export'){
    // A backup is a serialized, read-only snapshot. No archive or passphrase
    // is written to the server filesystem or logged. Authentication, Origin,
    // and the explicit action header were enforced above.
    if(!body||typeof body!=='object'||Array.isArray(body)||
       Object.keys(body).length!==1||typeof body.passphrase!=='string'||
       body.passphrase.length<20||body.passphrase.length>512)
     return respond(400,{error:'Use a private recovery passphrase of at least 20 characters'});
    await forecastWrites;
    await auth.flush();
    let archive;
    try{
     archive=await require('./portable-backup.cjs').capture({
      statePath:file,secret:env.PILOT_ENCRYPTION_KEY,passphrase:body.passphrase
     });
    }catch(error){
     // Authentication-tag or disk-integrity failure must fail closed.
     // Do not reveal keys, existing filenames, tokens or private records.
     return respond(503,{error:'Could not verify the encrypted Ledger data for backup. No backup was created.'});
    }
    const today=new Date().toISOString().slice(0,10);
    res.writeHead(200,{
     'Content-Type':'application/octet-stream',
     'Content-Disposition':'attachment; filename="ledger-private-'+today+'.ledgerbackup"',
     'Content-Length':archive.length,
     'Cache-Control':'private, no-store, max-age=0',
     'X-Content-Type-Options':'nosniff',
     'Referrer-Policy':'no-referrer',
     'Content-Security-Policy':"default-src 'none'"
    });
    return res.end(archive);
   }
   if(requestPath==='/api/link-token'){
    const id=body?.reconnectAccountId;
    if(id!==undefined){
     if(typeof id!=='string'||!id||Object.keys(body).length!==1)return respond(400,{error:'Choose one connected account to reconnect'});
     const item=state.items.find(i=>i.accountIds.includes(id));
     if(!item)return respond(404,{error:'That bank account is no longer connected. Refresh the list.'});
     // Use the existing Item token in Link update mode. No new Item and no
     // exchange, disconnect or account ID changes.
     const t=await plaid('/link/token/create',{user:{client_user_id:'household-ledger-private-household'},
      client_name:'Household Ledger',country_codes:['US'],language:'en',access_token:item.token});
     return respond(200,{link_token:t.link_token,mode:'update'});
    }
    if(!body||Object.keys(body).length!==0)return respond(400,{error:'Unexpected bank connection options'});
    const t=await plaid('/link/token/create',{user:{client_user_id:'household-ledger-private-household'},
     client_name:'Household Ledger',products:['transactions'],country_codes:['US'],language:'en'});
    return respond(200,{link_token:t.link_token,mode:'create'});
   }
   if(requestPath==='/api/exchange'){
    // Never attach new accounts while a former household's independent
    // forecast file might still be present after an interrupted reset.
    if(state.forecastResetRequired)
     return respond(503,{error:'Previous household disconnect is still being finalized. Restart Ledger and try again.'});
    if(!body.publicToken||!Array.isArray(body.accountIds)&&!body.accountId)throw Error('Choose at least one account');
    const ids=[...new Set((Array.isArray(body.accountIds)?body.accountIds:[body.accountId]).map(String))];
    if(!ids.length||ids.length>30)throw Error('Choose 1–30 accounts');
    const x=await plaid('/item/public_token/exchange',{public_token:body.publicToken});
    // Never revoke the original Item when the exchanged token refers to an
    // already-connected bank. This check must precede ANY cleanup.
    if(state.items.some(i=>i.id===x.item_id||i.token===x.access_token)||
       pendingRevocations().some(i=>i.id===x.item_id))
     return respond(409,{code:'ALREADY_CONNECTED',
      error:'Bank is already connected. Use Reconnect without losing saved data beside the original account.'});
    let retained=false,inserted=false;
    try{
     const response=await plaid('/accounts/get',{access_token:x.access_token});
     for(const id of ids){
      const a=response.accounts.find(y=>y.account_id===id&&['depository','credit'].includes(y.type));
      if(!a)throw Error('Select only eligible bank or credit accounts');
      if(state.accounts.some(y=>y.id===id))throw Error('This account is already connected');
      // Plaid can assign a new account ID to the same underlying bank.
      // Refuse a confident duplicate instead of orphaning stored metadata.
      if(a.mask&&String(a.mask).length>=3&&state.accounts.some(old=>
       old.mask&&String(old.mask)===String(a.mask)&&old.type===a.type&&
       old.subtype===a.subtype&&String(old.name||'').trim().toLowerCase()===
        String(a.name||'').trim().toLowerCase())){
       const error=new Error('A matching bank account is already saved. Use Reconnect without losing saved data for the existing account.');
       error.httpStatus=409;throw error;
      }
     }
     state.items.push({id:x.item_id,token:x.access_token,cursor:null,accountIds:ids});
     inserted=true;
     await sync();retained=true;
     return respond(200,{connected:true,accounts:state.accounts.length});
    }catch(error){
     // Only an Item added by this attempt may be rolled back.
     if(inserted){state.items=state.items.filter(i=>i.id!==x.item_id);await save()}
     throw error;
    }finally{if(!retained)try{await plaid('/item/remove',{access_token:x.access_token})}catch{}}
   }
   if(requestPath==='/api/sync'){await sync();return respond(200,{ok:true,accounts:state.accounts.length})}
   if(requestPath==='/api/accounts/remove'){
    if(!body||typeof body.accountId!=='string'||!body.accountId||
       body.accountId.length>256||Object.keys(body).length!==1)
     return respond(400,{error:'Choose exactly one connected account'});
    accountRemovalBusy=true;
    try{
     await forecastWrites;
     const id=body.accountId,account=state.accounts.find(a=>String(a.id)===id),
      owners=state.items.filter(i=>i.accountIds.includes(id));
     if(!account||owners.length!==1||String(account.itemId)!==String(owners[0].id))
      return respond(404,{error:'This account is no longer connected. Refresh the list.'});
     const linked=accountForecastLinks(state).find(x=>x.id===id);
     if(!linked||linked.protected)
      return respond(409,{error:'This account has saved forecast settings or edited transactions. Reassign those edits before removing it.'});
     const item=owners[0],revoke=item.accountIds.length===1;
     const previous=state,transactions={},removedIds=new Set();
     for(const [txId,t] of Object.entries(state.transactions)){
      if(String(t.accountId||'')===id||
        !t.accountId&&state.accounts.length===1)removedIds.add(txId);
      else transactions[txId]=t;
     }
     const overrides={...(state.ledgerAdjustments?.categoryOverrides||{})};
     for(const txId of removedIds)delete overrides[txId];
     const amazonAllocations={...(state.ledgerAdjustments?.amazonAllocations||{})},
      manualPurchaseSplits={...(state.ledgerAdjustments?.manualPurchaseSplits||{})},
      amazonEvidence={...(state.ledgerAdjustments?.amazonEvidence||{})},
      categoryProvenance={...(state.ledgerAdjustments?.categoryProvenance||{})};
     for(const txId of removedIds){delete amazonAllocations[txId];delete manualPurchaseSplits[txId];
      delete amazonEvidence[txId];delete categoryProvenance[txId]}
     const next={...state,forecastObservations:state.forecastObservations?.filter(r=>r.id!==id),accounts:state.accounts.filter(a=>String(a.id)!==id),
      items:state.items.flatMap(i=>i.id!==item.id?[i]:
       revoke?[]:[{...i,accountIds:i.accountIds.filter(a=>a!==id)}]),
      transactions,ledgerAdjustments:{...state.ledgerAdjustments,categoryOverrides:overrides,
       amazonAllocations,manualPurchaseSplits,amazonEvidence,categoryProvenance},
      ...(revoke?{pendingRevocations:[...pendingRevocations(),
       {id:item.id,token:item.token}]}:{})};
     // Commit FIRST. Failed disk persistence never triggers Plaid revocation.
     await atomicEncryptedWrite(file,next);state=next;
     if(revoke)try{await finishPendingRevocation(item.id)}
     catch(error){
      // Restore a failed provider removal only if a read-only Item check
      // confirms the token is still valid AND that rollback itself is durable.
      // An acknowledged revoke must never be rolled back locally.
      if(!error.revocationAcknowledged){
       let active=false;
       try{await plaid('/item/get',{access_token:item.token});active=true}catch{}
       if(active){
        try{await atomicEncryptedWrite(file,previous);state=previous}catch{}
        if(state===previous)throw error;
       }
      }
      return respond(202,{removed:true,remainingAccounts:state.accounts.length,
       disconnectedInstitution:false,remoteDisconnectPending:true});
     }
     return respond(200,{removed:true,remainingAccounts:state.accounts.length,
      disconnectedInstitution:revoke});
    }finally{accountRemovalBusy=false}
   }
   if(requestPath==='/api/disconnect'){
    await forecastWrites;
    // Commit removal of ALL active Items and the encrypted retry journal
    // before the first irreversible remote revoke. The reset marker guards
    // against replaying a former household's separate forecast file.
    const queue=[...pendingRevocations(),...state.items.map(item=>({
     id:item.id,token:item.token}))];
    const next={...freshState(),pendingRevocations:queue,forecastResetRequired:true};
    await atomicEncryptedWrite(file,next);state=next;
    try{await fs.unlink(forecastFile)}catch(e){if(e.code!=='ENOENT')throw e}
    const resetDone={...state};delete resetDone.forecastResetRequired;
    await atomicEncryptedWrite(file,resetDone);state=resetDone;
    // Never retain a previous household's derived financial analysis or
    // standing external-sharing authorization after disconnect.
    await aiReports.clear();
     await qaReports.clear();
    const remaining=await resumePendingRevocations();
    return respond(remaining?202:200,{ok:true,
     ...(remaining?{remoteDisconnectPending:remaining}:{})});
   }
   return respond(404,{error:'Unknown action'});
  }catch(e){
   if(e.plaidCode){
    return respond(e.plaidCode==='ITEM_LOGIN_REQUIRED'?409:e.plaidCode==='INVALID_FIELD'||[500,502,503,504].includes(e.plaidHttpStatus)?502:400,{
     error:e.plaidCode==='ITEM_LOGIN_REQUIRED'?
      'Your bank needs you to sign in again before new transactions can be fetched.':
      e.plaidCode==='INVALID_FIELD'?
       'Plaid rejected a request field. This is not proof your bank login failed; the saved bank history and forecasts are intact.':
       'Plaid request failed: '+e.plaidCode,
     code:e.plaidCode,
     ...(e.plaidEndpoint?{endpoint:e.plaidEndpoint}:{}),
     ...(e.plaidField?{field:e.plaidField}:{}),
     ...(e.plaidRequestId?{requestId:e.plaidRequestId}:{}),
     ...(e.reconnectAccountId?{reconnectAccountId:e.reconnectAccountId}:{})
    });
   }
   return respond(e.httpStatus||400,{error:String(e.message).slice(0,140),
    ...(e.httpStatus===409?{code:'STALE_LEDGER'}:{})})
  }finally{
   if(releaseEdit)releaseEdit();
  }
 });
 return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'0.0.0.0',()=>{
  // Automatic server-side re-preparation, never a background Plaid sync.
  // A sleeping Render instance cannot execute hourly tasks until it wakes.
  // Resume interrupted provider revocations without blocking health checks.
  // Keep cleanup behind the same queue as bank sync and preference edits.
  scheduleRevocationRecovery();
  schedulePrepared();
  // Server restart never makes a paid AI call.
  const hourly=setInterval(()=>{
   // Actual bank/forecast changes already invalidate the cached projection.
   // Idle hourly maintenance only needs a rebuild at the Pacific day boundary,
   // after a failed build or if another route explicitly invalidated it.
   const worker=require('./prepared-forecast.cjs');
   const today=worker.pacificDate();
   if(worker.needsHourlyRebuild(state.items.length>0,preparedCache,preparedGeneration,today)){
    if(preparedCache&&preparedCache.asOf!==today)invalidatePrepared();
    schedulePrepared();
   }
   scheduleRevocationRecovery();
  },60*60*1000);
  hourly.unref();
  // Scheduled bank polling happens ONLY on three opted-in Amazon-sync days;
  // idle minutes and ordinary page views do not contact Plaid or TinyFish.
  const cloudInterval=setInterval(()=>cloudTick().catch(()=>{}),3*60*1000);
  cloudInterval.unref();
  setImmediate(()=>cloudTick().catch(()=>{}));
  server.once('close',()=>{clearInterval(hourly);clearInterval(cloudInterval)});

  resolve(server);
 })});
}
if(require.main===module)start().then(()=>process.stdout.write('Private multi-account ledger listening\n')).catch(e=>{process.stderr.write('Pilot startup error: '+e.message+'\n');process.exitCode=1});
module.exports={start};
