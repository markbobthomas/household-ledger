'use strict';
// Fictional-only regression: parser, validation and private authenticated save.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),
 fs=require('node:fs'),os=require('node:os'),path=require('node:path'),
 http=require('node:http'),{spawn}=require('node:child_process');
const P=require('../browser/amazon-ledger/payment-scraper.js'),
 V=require('../pilot/amazon-browser-payments.cjs'),
 {bundle}=require('../pilot/amazon-extension-bundle.cjs');
const id='123-1234567-1234567',now=new Date(),
 today=now.toISOString().slice(0,10);
const row={transactionDate:today,amountCents:4737,orderId:id,kind:'charge',
 productScope:'order',titles:['Fictional wooden utensil holder']};
assert.equal(P.parsePayment('Payment charged on November 27, 2026 $47.37 Order # '+id).row.amountCents,4737);
assert.equal(P.parsePayment('Refund November 27, 2026 $47.37 Order # '+id).reason,'not-settled-charge');
assert.equal(P.parseRefund('Nov 22, 2026 · AMZN Mktp US Order #'+id+' +$33.08 Refunded').row.amountCents,3308);
assert.equal(P.parseRefund('Nov 22, 2026 · AMZN Mktp US Order #'+id+' +$33.08 Refund initiated').reason,'not-credited-refund');
assert.equal(P.parseRefund('Nov 22, 2026 · AMZN Mktp US Order #'+id+' +$33.08 +$1.00 Refunded').reason,'missing-or-ambiguous-refund-amount');
assert.equal(P.parsePayment('Payment November 27, 2026 $47.37 $2.00 Order # '+id).reason,'missing-or-ambiguous-amount');
assert.equal(P.parsePayment('Payment November 27, 2026 $47.37 Order # '+id+' '+id).row.orderId,id);
assert.equal(P.parsePayment('Payment November 27, 2026 $47.37 Order # '+id+' 999-2222222-3333333').reason,'missing-or-ambiguous-order');
assert.equal(P.parsePayment('Payment Feb 30, 2026 $47.37 Order # '+id).reason,'missing-or-ambiguous-date');
assert.equal(V.validate({payments:[row,row]},now).length,1,'Duplicate payment rows ignored');
const unreadable={...row,orderId:'123-0000000-0000001',
 amountCents:6291,titles:[],detailStatus:'unreadable'};
const notChecked={...unreadable,detailStatus:'not-checked'};
assert.equal(V.validate({payments:[unreadable,notChecked]},now).length,1,
 'Incomplete payment metadata is allowed only for safe diagnosis');
assert.equal(V.validate({payments:[{...row,detailStatus:'read'}]},now)[0].detailStatus,'read');
const credited={...row,kind:'refund',status:'credited',amountCents:3308,
 titles:[],detailStatus:'not-checked'};
assert.equal(V.validate({payments:[row,credited]},now).length,2);
assert.equal(V.validate({payments:[credited,credited]},now).length,1);
assert.throws(()=>V.validate({payments:[{...credited,status:'initiated'}]},now));

// A digital payment can appear only in amount-search results.
const digital='D01-1234567-7654321';
const digitalPage=P.scanPayments({body:{innerText:'Dec 01, 2026·'+digital+'\nVisa••••0000\nOrder #'+digital+'\n+$7.71\nRefunded\n'+
 'Dec 01, 2026·'+digital+'\nVisa••••0000\nOrder #'+digital+'\n-$7.71\nCharged'},querySelectorAll:()=>[]});
assert.equal(digitalPage.rows[0].orderId,digital);
assert.equal(digitalPage.refunds[0].orderId,digital);
assert(digitalPage.complete);
assert.equal(V.validate({payments:[{...row,orderId:digital}]},now)[0].orderId,digital);
assert.throws(()=>V.validate({payments:[{...row,orderId:'X01-1234567-7654321'}]},now));
const digitalCell={textContent:'Fictional digital membership Quantity: 1 Sold By: Amazon'};
const head={querySelectorAll:()=>[{textContent:'Items Ordered'},{textContent:'Price'}]};
const item={querySelector:()=>digitalCell};
const digitalDoc={body:{innerText:'Details for Order # '+digital},querySelectorAll:s=>s==='table'?[{querySelectorAll:()=>[head,item]}]:[]};
assert.deepEqual(P.scanOrder(digitalDoc,digital),['Fictional digital membership']);
assert.deepEqual(P.scanOrder(digitalDoc,id),[]);
// A literal pending debit from the visible list is not a settled payment.
const authPage=P.scanPayments({body:{innerText:'Dec 21, 2026·AMZN Mktp US\nPrime Visa••••0000\nOrder #'+id+'\n-$30.82\nPending\n'+
 'Dec 18, 2026·Amazon.com\nOrder #123-4567890-7654321\n-$33.34\nCharged'},querySelectorAll:()=>[]});
assert.equal(authPage.visibleCharges,1);
assert.equal(authPage.rows.length,2);
assert.equal(authPage.rows[0].kind,'authorization');
assert.equal(authPage.rows[0].status,'pending');
assert.equal(authPage.rows[0].amountCents,3082);
assert(authPage.complete);
assert(!P.parsePending('Dec 21, 2026 Order #'+id+' +$30.82 Pending').row);
assert(!P.parsePending('Dec 21, 2026 Order #'+id+' -$30.82 -$2.00 Pending').row);
assert(!P.parsePending('Dec 21, 2026 Order #'+id+' -$30.82 Refund pending').row);
const authorization={...row,kind:'authorization',status:'pending'};
assert.equal(V.validate({payments:[authorization]},now)[0].status,'pending');
assert.throws(()=>V.validate({payments:[{...authorization,status:'credited'}]},now));
assert.throws(()=>V.validate({payments:[{...authorization,orderIds:[id,'999-2222222-3333333']}]},now));
const cloud=require('../pilot/amazon-cloud.cjs');
const authorizedBank={date:today,amount:47.37,pending:true};
assert(cloud.paymentMatchesBank(authorization,authorizedBank));
assert(!cloud.paymentMatchesBank(authorization,{...authorizedBank,pending:false}));
assert(!cloud.paymentMatchesBank(authorization,{...authorizedBank,amount:47.38}));
assert(!cloud.paymentMatchesBank({...authorization,status:undefined},authorizedBank));
assert(!cloud.paymentMatchesBank({...authorization,transactionDate:new Date(now.getTime()-3*86400000).toISOString().slice(0,10)},authorizedBank));
// All 12 months, including abbreviated and full date anchors for both kinds.
for(const month of ['January','February','March','April','May','June','July','August','September','October','November','December']){
 for(const label of new Set([month,month.slice(0,3)])){
  const body={innerText:label+' 21, 2026·AMZN Mktp US\nOrder #'+id+'\n-$7.71\nCharged\n'+
   label+' 20, 2026·AMZN Mktp US\nOrder #'+id+'\n+$7.71\nRefunded'};
  const r=P.scanPayments({body,querySelectorAll:()=>[]});
  assert.equal(r.rows.length,1,label+' charge');assert.equal(r.refunds.length,1,label+' refund');
  assert(r.complete,label+' complete');
 }
}
const crossing=P.scanPayments({body:{innerText:'Jan 01, 2027·AMZN Mktp US\nOrder #'+id+
 '\n-$30.82\nCharged\nDec 31, 2026·AMZN Mktp US\nOrder #'+id+'\n-$7.71\nCharged'},querySelectorAll:()=>[]});
assert.deepEqual(crossing.rows.map(r=>r.transactionDate),['2027-01-01','2026-12-31']);
// Next controls must be enabled, explicit, and unambiguous.
const button=(label,disabled=false)=>({textContent:label,disabled,getAttribute:()=>null,getClientRects:()=>[{}]});
const next=button('Next page');
assert.equal(P.nextControl({querySelectorAll:()=>[button('Buy again'),next]}),next);
assert.equal(P.nextControl({querySelectorAll:()=>[button('Next page',true)]}),null);
assert.equal(P.nextControl({querySelectorAll:()=>[next,button('Load more transactions')]}),null);
const paymentsFixture={querySelectorAll:()=>[
 {textContent:'Payment charged on November 06, 2026 $47.37 Order # '+id,querySelectorAll:()=>[]},
 {textContent:'Payment charged on November 29, 2026 $62.91 Order # 123-4567890-7654321',querySelectorAll:()=>[]}
]};
// Simulate Amazon's visible 31-charge list while its DOM selector returns
// only eight card wrappers. The older extension would falsely "Complete".
const fictionalPaymentBlock=(index)=>{
 const day=index===30?'06':String(29-Math.floor(index/2)).padStart(2,'0');
 const orderId='123-'+String(1000000+index)+'-'+String(2000000+index);
 const amount=index===30?'60.78':(index+1)+'.22';
 return 'Nov '+day+', 2026·AMZN Mktp US\nPrime Visa••••0000\nOrder #'+
  orderId+'\n-$'+amount+'\nCharged';
};
const visiblePage=Array.from({length:31},(_,i)=>fictionalPaymentBlock(i)).join('\n')+
 '\nNov 16, 2026·AMZN Mktp US\nPrime Visa••••0000\n'+
 'Order #123-9999999-9999999\n+$60.78\nRefunded';
const partialCards=Array.from({length:8},(_,i)=>({
 textContent:fictionalPaymentBlock(i),querySelectorAll:()=>[]
}));
const report=P.scanPayments({body:{innerText:visiblePage},
 querySelectorAll:()=>partialCards});
assert.equal(report.visibleCharges,31,'Visible charge count must not be just DOM cards');
assert.equal(report.rows.length,31,'All visible charges must be recovered');
assert.equal(report.refunds.length,1,'Visible credited returns must be read as independent evidence');
assert.equal(report.refunds[0].amountCents,6078);
assert.equal(report.refunds[0].status,'credited');
assert.equal(report.visibleRefunds,1);
assert.equal(report.complete,true);
assert.equal(report.unparsedVisibleCharges,0);
assert(report.rows.some(r=>r.amountCents===6078&&r.transactionDate==='2026-11-06'),
 'November charge missed by partial DOM must be read');
assert(!report.rows.some(r=>r.orderId==='123-9999999-9999999'),
 'Refunds must never become positive bank purchases');
const suspicious=P.scanPayments({body:{innerText:visiblePage+
 '\nNov 03, 2026·AMZN Mktp US\nOrder #123-8888888-8888888\n'+
 '-$20.00 -$10.00\nCharged'},querySelectorAll:()=>partialCards});
assert.equal(suspicious.unparsedVisibleCharges,0);
assert.equal(suspicious.ambiguousCharges,1);
assert.equal(suspicious.complete,true,
 'Safely ambiguous multi-payment entries should not block other charges');
const multiOrderDom={textContent:'Payment charged on November 24, 2026 '+
 '$101.86 Order #123-8888888-8888888',querySelectorAll:()=>[]};
const multiOrder=P.scanPayments({body:{innerText:visiblePage+
 '\nNov 24, 2026·AMZN Mktp US\n'+
 'Order #123-8888888-8888888\nOrder #123-7777777-7777777\n'+
 '-$101.86\nCharged'},querySelectorAll:()=>[...partialCards,multiOrderDom]});
assert.equal(multiOrder.ambiguousCharges,0);
assert.equal(multiOrder.combinedCharges,1);
assert(multiOrder.complete);
assert.equal(multiOrder.rows.filter(r=>r.amountCents===10186).length,1);
assert.equal(multiOrder.rows.find(r=>r.amountCents===10186).orderIds.length,2,
 'DOM child must not assign multi-order settlement to one arbitrary order');
assert.deepEqual(suspicious.reviewDetails[0].amounts,[2000,1000]);
assert.equal(suspicious.reviewDetails[0].reason,'missing-or-ambiguous-amount');
const group={...row,orderIds:[id,'999-2222222-3333333']};
assert.deepEqual(V.validate({payments:[group]},now)[0].orderIds,group.orderIds);
assert.throws(()=>V.validate({payments:[{...group,orderIds:[id,id]}]},now));
assert.throws(()=>V.validate({payments:[{...group,orderIds:['999-2222222-3333333',id]}]},now));
const invalidDateScan=P.scanPayments({body:{innerText:visiblePage+
 '\nNov 32, 2026·AMZN Mktp US\nOrder #123-6666666-6666666\n'+
 '-$20.00\nCharged'},querySelectorAll:()=>partialCards});
assert.equal(invalidDateScan.unparsedVisibleCharges,1);
assert.equal(invalidDateScan.complete,false,
 'Invalid visible payment date must fail rather than report complete');

assert.deepEqual(P.scanPayments(paymentsFixture).rows.map(p=>p.transactionDate),
 ['2026-11-29','2026-11-06'],
 'Bounded order-detail scan must prefer newest charges, not DOM text length');
for(const bad of [
 {...row,productScope:'payment'},
 {...row,amountCents:0},
 {...row,kind:'refund'},
 {...row,titles:[]},
 {...row,titles:[],detailStatus:'read'},
 {...row,titles:['Fake product'],detailStatus:'unreadable'},
 {...row,titles:[],detailStatus:'unknown'},
 {...row,transactionDate:'2020-01-01'},
 {...row,orderId:'not-an-order'},
 {...row,titles:['Fake\nheader']}
])assert.throws(()=>V.validate({payments:[bad]},now));
assert.throws(()=>V.validate({payments:[]},now));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-amazon-browser-')),
 secret=crypto.randomBytes(32).toString('hex'),
 key=crypto.createHash('sha256').update(secret).digest(),
 file=path.join(dir,'pilot.enc'),password='fictional-browser-payment-password-123',
 port=19926;
function encrypt(value){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value))),cipher.final()]);
 return JSON.stringify({iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')});
}
function decrypt(filename){
 const x=JSON.parse(fs.readFileSync(filename,'utf8')),cipher=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(x.iv,'base64'));
 cipher.setAuthTag(Buffer.from(x.tag,'base64'));
 return JSON.parse(Buffer.concat([cipher.update(Buffer.from(x.data,'base64')),cipher.final()]).toString());
}
const tx={id:'fictional-amazon-debit',accountId:'fictional-card',date:today,
 merchant:'Amazon Marketplace',name:'Amazon Marketplace',amount:47.37,pending:false};
const txKey='bank:'+JSON.stringify([tx.accountId,tx.id]);
const pendingTx={id:'fictional-pending-authorization',accountId:tx.accountId,
 date:today,merchant:'Amazon Marketplace',name:'Amazon Marketplace',
 amount:62.91,pending:true};
const pendingKey='bank:'+JSON.stringify([pendingTx.accountId,pendingTx.id]);
const pendingRow={...row,orderId:'123-4567890-7654321',amountCents:6291,
 titles:['Fictional wool desk mat']};
const initial={items:[{id:'fictional-item',token:'fictional-token',accountIds:[tx.accountId]}],
 accounts:[{id:tx.accountId,itemId:'fictional-item',name:'Fictional credit card',
 type:'credit',subtype:'credit card',current:100}],
 transactions:{[tx.id]:tx,[pendingTx.id]:pendingTx},ledgerAdjustments:{predictions:{},categoryOverrides:{[tx.id]:'Other'},
  categoryProvenance:{[tx.id]:{source:'manual',category:'Other'}}},
 amazonCloud:{enabled:true,apiKey:'fictional-key',profileId:'fictional-profile',run:null,
  baselineAt:now.toISOString()}};
// Exercise the complete planning path for the actual pending debit evidence,
// without disturbing the independent combined-payment server fixture.
const authPlan=cloud.prepare(structuredClone(initial),{payments:[{...pendingRow,kind:'authorization',status:'pending'}]},['Uncategorized','Other'],[pendingKey,txKey]);
assert.equal(authPlan.paymentMatches,0);
assert.equal(authPlan.paymentPossible,1);
assert.deepEqual(authPlan.possibleKeys,[pendingKey]);
assert.match(authPlan.nextPredictions.transactionNotes[pendingKey],/^Possible Amazon: Fictional wool desk mat/);
assert(!authPlan.nextPredictions.transactionNotes[txKey]);
assert.equal(authPlan.next.categoryOverrides?.[pendingTx.id],undefined);
assert.equal(authPlan.next.amazonAllocations?.[pendingTx.id],undefined);
const authAmbiguous=cloud.prepare(structuredClone(initial),{payments:[{...pendingRow,kind:'authorization',status:'pending'},pendingRow]},['Uncategorized','Other'],[pendingKey]);
assert.equal(authAmbiguous.paymentPossible,0,'Do not choose between simultaneous charge and authorization evidence');
fs.writeFileSync(file,encrypt(initial));
const req=(route,method='GET',body,headers={})=>new Promise((resolve,reject)=>{
 const raw=body===undefined?null:JSON.stringify(body);
 const request=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{
  ...headers,...(raw?{'Content-Type':'application/json','X-Pilot-Action':'1'}:{})
 }},res=>{
  let text='';res.on('data',x=>text+=x);
  res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,data:JSON.parse(text||'{}')}));
 });
 request.on('error',reject);request.end(raw);
});
const getZip=(route,headers={})=>new Promise((resolve,reject)=>{
 const request=http.request({hostname:'127.0.0.1',port,path:route,
  method:'GET',headers},res=>{
  const chunks=[];res.on('data',chunk=>chunks.push(chunk));
  res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,
   bytes:Buffer.concat(chunks)}));
 });
 request.on('error',reject);request.end();
});
(async()=>{
 const env={...process.env,PORT:String(port),PILOT_STATE_PATH:file,PILOT_PASSWORD:password,
  PILOT_ENCRYPTION_KEY:secret,PLAID_ENV:'sandbox',PLAID_CLIENT_ID:'fictional-id',
  PLAID_SECRET:'fictional-secret'};
 const child=spawn(process.execPath,['pilot/server.cjs'],
  {cwd:path.resolve(__dirname,'..'),env,stdio:['ignore','ignore','pipe']});
 child.stderr.on('data',x=>process.stderr.write(x));
 try{
  let ready=false;
  for(let i=0;i<150;i++){
   try{if((await req('/healthz')).status===200){ready=true;break}}catch{}
   await new Promise(resolve=>setTimeout(resolve,40));
  }
  assert(ready,'Private fictional server did not start');
  const route='/api/ledger/amazon-browser-import';
  assert.equal((await req(route,'POST',{payments:[row]})).status,401,'Login required');
  assert.equal((await getZip('/amazon-extension/orion.zip')).status,303,
   'Extension downloads require an authenticated Ledger session');
  const login=await req('/auth/login','POST',{password});
  assert.equal(login.status,200);
  const cookie=login.headers['set-cookie'].find(x=>x.startsWith('__Host-ledger_session='));
  const headers={Cookie:cookie};
  const bankBeforeDownloads=decrypt(file);
  for(const platform of ['orion','chrome']){
   const path='/amazon-extension/'+platform+'.zip',download=await getZip(path,headers);
   assert.equal(download.status,200,'Signed-in owner can download '+platform);
   assert.match(download.headers['content-type'],/application\/zip/);
   assert.match(download.headers['content-disposition'],
    /Ledger-Amazon-(?:Orion|Chrome)\.zip/);
   assert.equal(download.headers['cache-control'],'no-store');
   assert.equal(download.headers['x-content-type-options'],'nosniff');
   const expected=await bundle(platform);
   assert.deepEqual(download.bytes,expected.bytes,
    'Live private download must contain the exact generated extension archive');
  }
  assert.deepEqual(decrypt(file),bankBeforeDownloads,'Downloads never mutate banking data');
  assert.equal((await req(route,'POST',{payments:[{...row,productScope:'payment'}]},headers)).status,400,
   'Browser cannot claim shipment-level confirmation');
  assert.equal(decrypt(file).amazonCloud.enabled,true,'Invalid report leaves settings untouched');
  const authAgainstPosted=await req(route,'POST',{payments:[authorization]},headers);
  assert.equal(authAgainstPosted.status,200);
  assert.equal(authAgainstPosted.data.savedNotes,0,'Pending Amazon authorization cannot annotate a posted debit');
  const postedGroup={...group,titles:[...row.titles,'Fictional kitchen towels']};
  const post=await req(route,'POST',{payments:[postedGroup]},headers);
  assert.equal(post.status,200,JSON.stringify(post.data));
  assert.equal(post.data.paymentRows,1);
  assert.equal(post.data.confirmedMatches,0);
  assert.equal(post.data.possibleMatches,1);
  assert.equal(post.data.newPossibleMatches,1);
  assert.equal(post.data.previouslyNotedPossible,0);
  assert.equal(post.data.eligibleBankCharges,2,'Pending and posted unnoted charges considered');
  assert.equal(post.data.pendingEligibleBankCharges,1);
  assert.equal(post.data.pendingMatchedBankCharges,0);
  assert.equal(post.data.pendingUnmatchedBankCharges,1);
  assert.equal(post.data.notesRestored,0);
  assert(post.data.unmatchedDetails.some(item=>item.amountCents===pendingRow.amountCents&&
   item.reason==='payment-not-read'),'No payment observed must be explained');
  assert.equal(post.data.postedUnmatchedBankCharges,0);
  assert.equal(post.data.existingNonAmazonNotesProtected,0);
  assert.equal(post.data.tinyFishAutomaticDisabled,true);
  const saved=decrypt(file);
  assert.equal(saved.amazonCloud.enabled,false,'No future TinyFish paid automatic checks');
  assert.deepEqual(saved.transactions,initial.transactions,'No bank source changes');
  assert.equal(saved.ledgerAdjustments.categoryOverrides[tx.id],'Other','Manual category preserved');
  assert.equal(saved.ledgerAdjustments.amazonAllocations?.[tx.id],undefined,
   'Missing item prices cannot create item allocations');
  const note=decrypt(file+'.forecasts').transactionNotes[txKey];
  assert.match(note,/^Possible Amazon: Fictional wooden utensil holder/);
  const again=await req(route,'POST',{payments:[postedGroup]},headers);
  assert.equal(again.status,200);
  assert.equal(again.data.savedNotes,0,'Repeated payment sync does not rewrite a Note');
  assert.equal(again.data.newPossibleMatches,0);
  assert.equal(again.data.previouslyNotedPossible,1);
  assert.deepEqual(decrypt(file).transactions,initial.transactions,'Idempotent bank history');
  const incomplete=await req(route,'POST',{
   payments:[{...pendingRow,titles:[],detailStatus:'unreadable'}]},headers);
  assert.equal(incomplete.status,200,JSON.stringify(incomplete.data));
  assert.equal(incomplete.data.savedNotes,0,'Unreadable payment cannot invent product titles');
  assert.equal(incomplete.data.paymentsWithoutProducts,1);
  assert(incomplete.data.unmatchedDetails.some(item=>
   item.amountCents===pendingRow.amountCents&&item.reason==='products-unreadable'),
   'Private report must state when linked products are unreadable');
  const combinedPending={...pendingRow,orderIds:[pendingRow.orderId,'999-2222222-3333333'],titles:[...pendingRow.titles,'Fictional paper notebooks']};
  const pending=await req(route,'POST',{payments:[combinedPending]},headers);
  assert.equal(pending.status,200,JSON.stringify(pending.data));
  assert.equal(pending.data.eligibleBankCharges,1,
   'Already-noted posted charge is not incorrectly reported as unresolved');
  assert.equal(pending.data.pendingEligibleBankCharges,1);
  assert.equal(pending.data.pendingMatchedBankCharges,1);
  assert.equal(pending.data.pendingNotesSaved,1);
  assert.equal(pending.data.pendingUnmatchedBankCharges,0);
  assert.equal(pending.data.postedUnmatchedBankCharges,0);
  const pendingNote=decrypt(file+'.forecasts').transactionNotes[pendingKey];
  assert.match(pendingNote,/Fictional paper notebooks/);
  const groupEvidence=decrypt(file).ledgerAdjustments.amazonEvidence[pendingTx.id];
  assert.equal(groupEvidence.match,'possible');
  assert.deepEqual(groupEvidence.choices[0].orderIds,combinedPending.orderIds);
  assert.match(pendingNote,/^Possible Amazon: Fictional wool desk mat/,
   'Pending may receive only a clearly provisional product Note');
  assert.equal(decrypt(file).ledgerAdjustments.categoryOverrides[pendingTx.id],undefined,
   'Pending product evidence must not assign any category');
  assert.equal(decrypt(file).ledgerAdjustments.amazonAllocations?.[pendingTx.id],undefined,
   'Pending cannot invent item cents or allocations');
  assert.deepEqual(decrypt(file).transactions,initial.transactions,
   'Pending matching cannot change bank transaction or pending status');
  const migration={predictions:{transactionNotes:{[pendingKey]:pendingNote}}};
  require('../ledger-data.js').remapTransactionMetadata(migration,
   pendingTx.accountId,pendingTx.id,'fictional-posted-replacement');
  assert.equal(migration.predictions.transactionNotes[
   'bank:'+JSON.stringify([pendingTx.accountId,'fictional-posted-replacement'])],pendingNote,
   'Provider-supplied pending-to-posted replacement carries its Note');
  assert(!migration.predictions.transactionNotes[pendingKey]);
  // A second extension scan with a merchant-credited return must update
  // the original purchase badge, not create a fake bank transaction or
  // prematurely net the credited amount out of the card statement.
  const merchantCredit=await req(route,'POST',{payments:[credited]},headers);
  assert.equal(merchantCredit.status,200,JSON.stringify(merchantCredit.data));
  assert.equal(merchantCredit.data.refundRows,1);
  assert.equal(merchantCredit.data.refundsMatched,1);
  assert.equal(merchantCredit.data.refundsSaved,1);
  const refundSaved=decrypt(file);
  assert.deepEqual(refundSaved.transactions,initial.transactions,
   'Amazon return evidence cannot invent or modify bank transactions');
  assert.equal(refundSaved.ledgerAdjustments.amazonRefunds[tx.id].amountCents,3308);
  const publicLedger=await req('/api/ledger','GET',undefined,headers);
  assert.equal(publicLedger.status,200);
  assert.equal(publicLedger.data.adjustments.amazonRefunds[tx.id].amountCents,3308);
  assert.equal(publicLedger.data.adjustments.amazonRefunds[tx.id].orderId,undefined,
   'Only safe per-purchase refund badge metadata leaves the private importer');
  const records=require('../pilot/data-source.js').prepare(publicLedger.data).state;
  const visible=require('../ledger-data.js').records(records);
  const purchase=visible.find(t=>t.id===tx.id);
  assert.equal(purchase.refundStatus,'amazon-credited');
  assert.equal(purchase.refundedAmountCents,3308);
  assert.equal(purchase.spendingAmount,47.37,
   'Amazon evidence alone cannot reduce bank-confirmed spending');
  const repeatCredit=await req(route,'POST',{payments:[credited]},headers);
  assert.equal(repeatCredit.status,200);
  assert.equal(repeatCredit.data.refundsSaved,0,'Replayed Amazon evidence must be idempotent');
  const secondPending=await req(route,'POST',{payments:[combinedPending]},headers);
  assert.equal(secondPending.data.savedNotes,0,'Pending sync is idempotent');
  assert.equal(secondPending.data.unmatchedBankCharges,0,
   'An already-noted pending charge is not considered an unresolved Note');
  const review=await req('/api/ledger/amazon-review','GET',undefined,headers);
  assert.equal(review.data.combinedReview.length,2);
  assert(review.data.combinedReview.find(x=>x.id===tx.id).canConfirm);
  assert(!review.data.combinedReview.find(x=>x.id===pendingTx.id).canConfirm);
  const choice={action:'confirm-combined',transactionId:tx.id,verified:true};
  const revisionHeaders={...headers,'X-Ledger-Revision':review.headers['x-ledger-revision']};
  assert.equal((await req('/api/ledger/amazon-review-choice','POST',choice,headers)).status,409);
  assert.equal((await req('/api/ledger/amazon-review-choice','POST',{...choice,transactionId:pendingTx.id},revisionHeaders)).status,409);
  assert.equal((await req('/api/ledger/amazon-review-choice','POST',choice,revisionHeaders)).status,200);
  assert.match(decrypt(file+'.forecasts').transactionNotes[txKey],/^Amazon: Fictional wooden utensil holder; Fictional kitchen towels/);
  const confirmedState=decrypt(file);
  assert.equal(confirmedState.ledgerAdjustments.amazonEvidence[tx.id].match,'exact');
  assert.equal(confirmedState.ledgerAdjustments.categoryOverrides[tx.id],'Other');
  assert.equal(confirmedState.ledgerAdjustments.amazonAllocations?.[tx.id],undefined);
  assert.deepEqual(confirmedState.transactions,initial.transactions);
  console.log('PASS Amazon browser payment import: strict parser, posted+pending Notes, coverage counts, no bank mutation, idempotence');
 }finally{
  child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));
 }
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
