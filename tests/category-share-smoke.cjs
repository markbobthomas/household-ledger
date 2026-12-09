'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto'),
 fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-share-'));
const port=19963,secret=crypto.randomBytes(32).toString('hex'),
 pass='fictional-'+crypto.randomBytes(24).toString('hex'),file=path.join(folder,'pilot.enc');
const key=crypto.createHash('sha256').update(secret).digest();
function seal(value){
 const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);
 const data=Buffer.concat([c.update(Buffer.from(JSON.stringify(value))),c.final()]);
 return JSON.stringify({iv:iv.toString('base64'),tag:c.getAuthTag().toString('base64'),
  data:data.toString('base64')});
}
function open(filename){
 const b=JSON.parse(fs.readFileSync(filename,'utf8')),d=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(b.iv,'base64'));
 d.setAuthTag(Buffer.from(b.tag,'base64'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(b.data,'base64')),d.final()]).toString());
}
// Live Budget endpoints use the current Pacific month; keep only the live
// fixture relative to that clock. Later pure-function cases pin their own asOf.
const liveDate=require('../pilot/prepared-forecast.cjs').pacificDate();
const tx={id:'fictional-purchase',accountId:'fake-checking',itemId:'fake-item',
 date:liveDate,name:'Fictional marketplace',merchant:'Fictional marketplace',
 amount:42.25,pending:false,category:null};
const legacyToken='b'.repeat(64),legacyHash=crypto.createHmac('sha256',key)
 .update('category-share-v1:'+legacyToken).digest('hex');
const fixture={categoryShare:{hash:legacyHash,expiresAt:Date.now()+5*24*60*60*1000},
 items:[{id:'fake-item',token:'dummy-token-not-connected',cursor:null,accountIds:['fake-checking']}],
 accounts:[{id:'fake-checking',itemId:'fake-item',name:'Fictional Checking',
  type:'depository',subtype:'checking',current:100,available:100}],
 transactions:{[tx.id]:tx},lastSync:liveDate+'T11:00:00Z',
 ledgerAdjustments:{predictions:{
  accountNicknames:{'fake-checking':'Household Checking'},
  transactionNotes:{['bank:'+JSON.stringify(['fake-checking','fictional-purchase'])]:'Amazon: Fictional water bottle'},
  futureRecurringRules:[{id:'future-1',merchant:'Fictional recurring bill',
   accountId:'fake-checking',type:'expense',frequency:'monthly',
   anchorDate:liveDate.slice(0,7)+'-01',amount:13,category:'Uncategorized'}]
 }}};
fs.writeFileSync(file,seal(fixture),{mode:0o600});
const env={...process.env,PORT:String(port),PILOT_PASSWORD:pass,PILOT_ENCRYPTION_KEY:secret,
 PLAID_CLIENT_ID:'fictional-client',PLAID_SECRET:'fictional-secret',
 PLAID_ENV:'sandbox',PILOT_STATE_PATH:file};
const req=(route,method='GET',body,headers={})=>new Promise((resolve,reject)=>{
 const data=body===undefined?null:JSON.stringify(body);
 const request=http.request({hostname:'127.0.0.1',port,path:route,method,
  headers:{...headers,...(data?{'Content-Type':'application/json','X-Pilot-Action':'1'}:{})}},r=>{
  let result='';r.on('data',b=>result+=b);r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,
   data:()=>{try{return JSON.parse(result)}catch{return {}}},body:result}));
 });
 request.on('error',reject);request.end(data);
});
(async()=>{
 const child=spawn(process.execPath,['pilot/server.cjs'],{cwd:path.resolve(__dirname,'..'),env,stdio:['ignore','pipe','pipe']});
 child.stderr.on('data',x=>process.stderr.write(x));
 try{
  let ready=false;
  for(let n=0;n<150;n++){try{if((await req('/healthz')).status===200){ready=true;break}}catch{}
   await new Promise(r=>setTimeout(r,40))}
  assert.ok(ready,'Fictional private server must start');
  const litePage=await req('/categorize');
  assert.equal(litePage.status,200,'Shared landing page needs no household password');
  assert.match(litePage.headers['content-security-policy'],/script-src 'self' 'unsafe-inline'/,
   'Lite must permit the shared, same-origin presentation helper under CSP');
  const sharedDisplay=await req('/ledger-presentation.js');
  assert.equal(sharedDisplay.status,200,'Shared display helper is public without banking access');
  assert.match(sharedDisplay.body,/HouseholdLedgerPresentation=api/,
   'Only read-only presentation helpers are delivered to Lite recipients');
  assert.equal((await req('/categorize/manage')).status,303,'Only owner may open link manager');
  assert.equal((await req('/api/share/categorize')).status,401,'Uncredentialed queue must be private');
  assert.equal((await req('/api/share/budget')).status,401,'Budget requires scoped link or owner login');
  assert.equal((await req('/api/share/budget/edit','POST',{
   id:tx.id,lineIndex:null,category:'Dining',note:'Unsafe'
  })).status,401,'No bearer or owner access means no Budget edits');
  const login=await req('/auth/login','POST',{password:pass});
  assert.equal(login.status,200);
  const cookie=login.headers['set-cookie'].find(x=>x.startsWith('__Host-ledger_session='));
  const owner={'Cookie':cookie};
  const liteManager=await req('/categorize/manage','GET',undefined,owner);
  assert.equal(liteManager.status,200,'Signed-in owner can load the Lite share manager');
  assert.match(liteManager.headers['content-security-policy'],/script-src 'self' 'unsafe-inline'/,
   'Owner Lite manager must permit the same shared presentation script');
  assert.equal((await req('/api/share/categorize','GET',undefined,owner)).status,200,
   'Signed-in owner can use Lite without creating a sharing token');
  assert.equal((await req('/api/share/budget','GET',undefined,owner)).status,200,
   'Owner Full-to-Lite switch works without a bearer');
  const legacyStatus=(await req('/api/ledger/category-share','GET',undefined,owner)).data();
  assert.equal(legacyStatus.active,true);
  assert.equal(legacyStatus.needsUpgrade,true);
  assert.equal(legacyStatus.token,null,'Legacy hash does not expose the bearer');
  const legacy={'X-Ledger-Share':legacyToken};
  assert.equal((await req('/api/share/categorize','GET',undefined,legacy)).status,200);
  const minted=await req('/api/ledger/category-share','POST',{action:'create'},owner);
  assert.equal(minted.status,200,'Owner can issue a private link');
  const token=minted.data().token;
  assert.match(token,/^[a-f0-9]{64}$/);
  const shared={'X-Ledger-Share':token};
  assert.notEqual(token,legacyToken);
  assert.equal((await req('/api/ledger/category-share','POST',{action:'create'},owner)).data().token,token,
   'Create does not generate another URL');
  assert.equal((await req('/api/ledger/category-share','GET',undefined,owner)).data().token,token,
   'Owner can recover the identical URL later');
  assert.equal((await req('/api/share/categorize','GET',undefined,legacy)).status,200,
   'Legacy link survives upgrade');
  const savedShare=open(file).categoryShare;
  assert.ok(savedShare.seed&&savedShare.hash&&savedShare.legacyHash);
  assert.equal(savedShare.token,undefined,'Bearer token is not stored');
  assert.equal(savedShare.expiresAt,undefined,'Permanent link has no expiry');
  assert.equal((await req('/api/ledger','GET',undefined,shared)).status,401,
   'Scoped token must NEVER access the full banking endpoint');
  const fullApp=(await req('/','GET',undefined,shared));
  assert.equal(fullApp.status,303,'Full Ledger is still behind independent sign-in');
  assert.equal(fullApp.headers.location,'/login');
  assert.equal((await req('/api/status','GET',undefined,shared)).status,401);
  const privateAccuracy=await req('/api/ai/qaqc','GET',undefined,shared);
  assert.equal(privateAccuracy.status,401);
  assert.equal(privateAccuracy.headers['x-ledger-revision'],undefined);
  assert.equal(privateAccuracy.data().forecastAccuracy,undefined);
  const initialBudget=await req('/api/share/budget','GET',undefined,shared);
  assert.equal(initialBudget.status,200,'Shared link can see read-only Budget');
  assert.ok(Array.isArray(initialBudget.data().rows));
  const bounds=initialBudget.data(),shift=(month,delta)=>{
   const [y,m]=month.split('-').map(Number);
   return new Date(Date.UTC(y,m-1+delta,1)).toISOString().slice(0,7);
  };
  assert.equal(bounds.month,bounds.currentMonth);
  assert.equal(bounds.minMonth,shift(bounds.month,-3));
  assert.equal(bounds.maxMonth,shift(bounds.month,3));
  for(const invalid of ['bad','2026-13','',shift(bounds.month,-4),shift(bounds.month,4)])
   assert.equal((await req('/api/share/budget?month='+invalid,'GET',undefined,shared)).status,400);
  assert.equal((await req('/api/share/budget?month='+bounds.minMonth)).status,401);
  for(const month of [bounds.minMonth,bounds.maxMonth]){
   const other=await req('/api/share/budget?month='+month,'GET',undefined,shared);
   assert.equal(other.status,200);assert.equal(other.data().month,month);
   assert.equal(other.body.includes('dummy-token-not-connected'),false);
  }
  const entries=initialBudget.data().rows.flatMap(r=>r.items||[]);
  assert.ok(entries.some(x=>x.date===tx.date&&x.cents===4225&&x.source==='posted'),
   'Shared Budget exposes the exact posted purchase behind the total');
  for(const row of initialBudget.data().rows)
   assert.equal((row.items||[]).reduce((sum,x)=>sum+x.cents,0),row.usedCents,
    'Every expandable category reconciles to its displayed cents');
  assert.equal(entries.find(x=>x.id===tx.id)?.accountLabel,'Household Checking','Budget reveals only the source account display label');
  assert.equal(initialBudget.body.includes('fake-checking'),false,'Budget excludes account IDs');
  assert.equal(initialBudget.body.includes('available'),false,'Budget excludes bank balances');
  assert.equal(initialBudget.body.includes('dummy-token-not-connected'),false,'Budget excludes provider credentials');
  assert.equal((await req('/api/share/budget','POST',{},shared)).status,403,
   'Shared link never writes budget targets');
  const list=await req('/api/share/categorize','GET',undefined,shared);
  assert.equal(list.status,200,'Shared link can read only category questions');
  const initial=list.data();
  assert.ok(initial.items.some(x=>x.id==='fictional-purchase'&&x.kind==='transaction'));
  assert.ok(initial.items.some(x=>x.id==='future-1'&&x.kind==='schedule'));
  assert.equal(initial.items.find(x=>x.id==='fictional-purchase').note,'Amazon: Fictional water bottle');
  assert.equal(list.body.includes('Household Checking'),false,'Account names must not be disclosed');
  assert.equal(list.body.includes('dummy-token-not-connected'),false,'Plaid tokens must not be disclosed');
  assert.equal(list.body.includes('available'),false,'Bank balances are never shared');
  assert.ok(initial.categories.includes('Groceries'));
  assert.equal(initial.items.find(x=>x.id===tx.id).editableNote,'Amazon: Fictional water bottle');
  const bankNoteKey='bank:'+JSON.stringify(['fake-checking',tx.id]);
  const originalBankRow=structuredClone(open(file).transactions[tx.id]);
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:tx.id,note:'Family reviewed this charge'},shared)).status,409,
   'Shared note edits require a current private revision');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:'not-in-review',note:'Would be unauthorized'},
   {...shared,'X-Ledger-Revision':initial.revision})).status,409,
   'Share token cannot edit notes of transactions outside the live review queue');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:tx.id,note:'x'.repeat(1001)},
   {...shared,'X-Ledger-Revision':initial.revision})).status,409,
   'Shared notes have a bounded size');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:tx.id,note:'New note',category:'Groceries'},
   {...shared,'X-Ledger-Revision':initial.revision})).status,409,
   'One request cannot smuggle a category update into a note save');
  const noteSaved=await req('/api/share/categorize','POST',{
   kind:'transaction',id:tx.id,note:'Family reviewed this charge'},
   {...shared,'X-Ledger-Revision':initial.revision});
  assert.equal(noteSaved.status,200,'Spouse can save the personal note');
  assert.equal(open(file+'.forecasts').transactionNotes[bankNoteKey],'Family reviewed this charge');
  assert.deepEqual(open(file).transactions[tx.id],originalBankRow,
   'Shared note updates do not alter source bank transactions');
  const noted= (await req('/api/share/categorize','GET',undefined,shared)).data();
  assert.equal(noted.items.find(x=>x.id===tx.id).editableNote,'Family reviewed this charge');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:'fictional-purchase',category:'Groceries'},shared)).status,409,
   'A category save requires the current private revision');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:'fictional-purchase',category:'NotARealCategory'},
   {...shared,'X-Ledger-Revision':noted.revision})).status,409,
   'Custom category text is not accepted');
  const save=await req('/api/share/categorize','POST',{
   kind:'transaction',id:'fictional-purchase',category:'Groceries'},
   {...shared,'X-Ledger-Revision':noted.revision});
  assert.equal(save.status,200,'A one-tap category assignment persists');
  const after=await req('/api/share/categorize','GET',undefined,shared);
  assert.ok(!after.data().items.some(x=>x.id==='fictional-purchase'),'Saved transaction leaves the queue');
  assert.equal(open(file).transactions[tx.id].amount,42.25,'Bank source amount is immutable');
  assert.equal(open(file).ledgerAdjustments.categoryOverrides[tx.id],'Groceries');
  const afterBudget=await req('/api/share/budget','GET',undefined,shared);
  assert.equal(afterBudget.status,200);
  assert.equal(afterBudget.data().rows.find(r=>r.name==='Groceries').spentCents,4225,
   'Shared Budget reflects the same authoritative posted purchase in cents');
  assert.equal(afterBudget.data().spentCents,4225,
   'One posted purchase is counted exactly once in the monthly budget');
  const postedBudget=afterBudget.data().rows.flatMap(row=>row.items||[])
   .find(x=>x.id===tx.id&&x.source==='posted');
  assert.equal(postedBudget.category,'Groceries');
  assert.equal(postedBudget.lineIndex,null);
  const budgetEdit={id:tx.id,lineIndex:null,category:'Dining',
   note:'Corrected in Lite'};
  const bRev=afterBudget.data().revision;
  assert.ok(bRev,'Budget includes a private revision for conflict checks');
  assert.equal((await req('/api/share/budget/edit','POST',budgetEdit,shared)).status,409,
   'Budget edit without revision is rejected');
  for(const invalid of [
   {...budgetEdit,id:'unseen-transaction'},
   {...budgetEdit,lineIndex:0},
   {...budgetEdit,category:'Income'},
   {...budgetEdit,note:'x'.repeat(1001)},
   {...budgetEdit,originalAmount:0}
  ])assert.equal((await req('/api/share/budget/edit','POST',invalid,
    {...shared,'X-Ledger-Revision':bRev})).status,409,
   'Out-of-scope, mixed-shape and invalid Budget writes are rejected');
  assert.equal((await req('/api/share/budget/edit','POST',budgetEdit,
   {...shared,'X-Ledger-Revision':bRev})).status,200,
   'Lite can correct a categorized posted purchase and personal Note');
  assert.equal(open(file).ledgerAdjustments.categoryOverrides[tx.id],'Dining',
   'Historical classification is an override, not a Plaid source edit');
  assert.equal(open(file+'.forecasts').transactionNotes[bankNoteKey],'Corrected in Lite');
  assert.deepEqual(open(file).transactions[tx.id],originalBankRow,
   'Lite cannot modify posted source details');
  const movedBudget=(await req('/api/share/budget','GET',undefined,shared)).data();
  assert.equal(movedBudget.spentCents,4225,'Moving categories never duplicates spending');
  assert.equal(movedBudget.rows.find(r=>r.name==='Dining').spentCents,4225);
  assert.equal(movedBudget.rows.find(r=>r.name==='Groceries').spentCents,0);
  assert.equal(movedBudget.rows.flatMap(r=>r.items||[])
   .find(x=>x.id===tx.id).editableNote,'Corrected in Lite',
   'The changed Note survives a fresh Budget view');
  assert.equal((await req('/api/share/budget/edit','POST',budgetEdit,
   {...shared,'X-Ledger-Revision':bRev})).status,409,
   'Stale Budget revisions cannot overwrite newer decisions');
  assert.equal((await req('/api/share/categorize','GET',undefined,shared)).data()
   .items.some(x=>x.id===tx.id),false,
   'A corrected specific category does not reopen the review queue');
  const latestReview=(await req('/api/share/categorize','GET',undefined,shared)).data();
  const planNote=await req('/api/share/categorize','POST',{
   kind:'schedule',id:'future-1',note:'Confirm the invoice amount'},
   {...shared,'X-Ledger-Revision':latestReview.revision});
  assert.equal(planNote.status,200,'Spouse can annotate an upcoming review task');
  assert.equal(open(file+'.forecasts').transactionNotes['forecast:future-1'],'Confirm the invoice amount');
  const afterPlanNote=(await req('/api/share/categorize','GET',undefined,shared)).data();
  assert.equal(afterPlanNote.items.find(x=>x.id==='future-1').editableNote,'Confirm the invoice amount');
  const bill=await req('/api/share/categorize','POST',{
   kind:'schedule',id:'future-1',category:'Insurance'},
   {...shared,'X-Ledger-Revision':afterPlanNote.revision});
  assert.equal(bill.status,200,'Upcoming payment categories save to authoritative forecast preferences');
  assert.equal(open(file+'.forecasts').futureRecurringRules[0].categoryReviewed,true);
  assert.equal((await req('/api/share/categorize','GET',undefined,shared)).data().items.length,0);
  // Newly uncategorized work must appear at the same URL after completion.
  assert.equal((await req('/api/ledger/category','POST',{
   transactionId:tx.id,category:'Uncategorized'},owner)).status,200);
  const newWork=await req('/api/share/categorize','GET',undefined,shared);
  assert.equal(newWork.status,200);
  assert.ok(newWork.data().items.some(x=>x.id===tx.id),
   'Same URL displays new category tasks');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:tx.id,category:'Dining'},
   {...shared,'X-Ledger-Revision':newWork.data().revision})).status,200);
  assert.equal((await req('/api/share/categorize','GET',undefined,shared)).data().items.length,0);
  assert.equal((await req('/api/ledger/category-share','POST',{action:'revoke'},owner)).status,200);
  assert.equal((await req('/api/share/categorize','GET',undefined,shared)).status,401,
   'Revocation cuts off permanent URL');
  assert.equal((await req('/api/share/categorize','POST',{
   kind:'transaction',id:tx.id,note:'Not allowed'},
   {...shared,'X-Ledger-Revision':newWork.data().revision})).status,401,
   'Revocation cuts off note editing too');
  assert.equal((await req('/api/share/categorize','GET',undefined,legacy)).status,401,
   'Revocation cuts off legacy URL too');
  assert.equal((await req('/api/share/budget','GET',undefined,shared)).status,401,
   'Revocation cuts off shared Budget');
  assert.equal((await req('/api/share/budget/edit','POST',budgetEdit,
   {...shared,'X-Ledger-Revision':bRev})).status,401,
   'Revocation also cuts off historical category and Note editing');
  assert.equal((await req('/api/share/budget','GET',undefined,owner)).status,200,
   'Signed-in owner may still open Lite after revocation');
  // A mixed-item Amazon charge may be categorized by the shared link only
  // one product at a time. A whole-charge edit would destroy known allocations.
  const shareLogic=require('../pilot/category-share.cjs');
  const mixedTx={id:'fictional-amazon-mixed',accountId:'fake-checking',itemId:'fake-item',
   date:'2026-11-11',name:'AMZN MKTPLACE',merchant:'Amazon',
   amount:40,pending:false,category:'Other'};
  const sourceState=open(file);
  sourceState.transactions[mixedTx.id]=mixedTx;
  sourceState.ledgerAdjustments.amazonAllocations={
   [mixedTx.id]:{orderId:'fake-mixed-order',amountCents:4000,lines:[
    {title:'Coffee beans',category:'Groceries',cents:2000},
    {title:'Unidentified household object',category:'Uncategorized',cents:2000}
   ]}
  };
  sourceState.ledgerAdjustments.amazonEvidence={
   [mixedTx.id]:{version:1,source:'amazon-import',accountId:'fake-checking',
    amountCents:4000,orderId:'fake-mixed-order',match:'exact',
    choices:[{date:'2026-11-11',orderId:'fake-mixed-order',items:[
     {title:'Coffee beans',cents:2000},
     {title:'Unidentified household object',cents:2000}]}]}
  };
  sourceState.ledgerAdjustments.categoryOverrides={
   ...(sourceState.ledgerAdjustments.categoryOverrides||{}),
   [mixedTx.id]:'Uncategorized'
  };
  const budgetLogic=require('../pilot/category-share-budget.cjs');
  const mockVisible={categories:['Groceries','Dining','Shopping'],
   rows:[{items:[{id:mixedTx.id,lineIndex:0,category:'Groceries',
    source:'posted',cents:2000}]}]};
  assert.equal(budgetLogic.selection(sourceState,mockVisible,{
   id:mixedTx.id,lineIndex:null,category:'Dining',note:''}),null,
   'Lite cannot overwrite the entire Amazon split allocation');
  const splitChange={id:mixedTx.id,lineIndex:0,category:'Dining',note:''};
  const splitEntry=budgetLogic.selection(sourceState,mockVisible,splitChange);
  assert.ok(splitEntry,'A posted allocated Amazon item may be corrected');
  const nextSplit=budgetLogic.change(sourceState,splitChange,splitEntry);
  assert.equal(nextSplit.adjustments.amazonAllocations[mixedTx.id].lines[0].category,'Dining');
  assert.equal(nextSplit.adjustments.amazonAllocations[mixedTx.id].lines[1].category,
   'Uncategorized','Correcting one Amazon item preserves sibling items');
  assert.equal(sourceState.transactions[mixedTx.id].amount,40,
   'Source bank amount stays fixed during split correction');
  const mixedView=shareLogic.snapshot(sourceState);
  assert.ok(!mixedView.items.some(x=>x.kind==='transaction'&&x.id===mixedTx.id),
   'Spouse review must not show unsafe whole-transaction choice for mixed allocation');
  const amazonTask=mixedView.items.find(x=>x.kind==='amazon-item');
  assert.ok(amazonTask,'Only unknown Amazon product has its own review entry');
  assert.equal(amazonTask.amount,20);
  const selected={kind:amazonTask.kind,id:amazonTask.id,category:'Shopping'};
  assert(shareLogic.selectionIsValid(mixedView,selected));
  const corrected=shareLogic.change(sourceState,selected);
  assert.deepEqual(corrected.amazonAllocations[mixedTx.id].lines.map(x=>x.category),
   ['Groceries','Shopping'],
   'Spouse item review preserves the Groceries sibling classification');
  assert.equal(corrected.amazonAllocations[mixedTx.id].lines.reduce((n,x)=>n+x.cents,0),
   4000,'Spouse decision preserves original charged cents');
  assert.equal(sourceState.transactions[mixedTx.id].amount,40,'Never change bank charge');
  assert.ok(!shareLogic.snapshot({...sourceState,ledgerAdjustments:corrected}).items.some(x=>
   x.kind==='amazon-item'),'Review task disappears after successful item save');
  // An owner's explicit Other is final on the shared link, even if older
  // category decisions have no provenance record. Machine-assigned Other
  // must remain reviewable when an identifiable Amazon product is available.
  const manualOther='fictional-amazon-manual-other',
   legacyOther='fictional-amazon-legacy-other',
   automatedOther='fictional-amazon-automated-other';
  for(const id of [manualOther,legacyOther,automatedOther]){
   sourceState.transactions[id]={id,accountId:'fake-checking',itemId:'fake-item',
    date:'2026-11-12',name:'Amazon',merchant:'Amazon',
    amount:16.75,pending:false,category:'Other'};
   sourceState.ledgerAdjustments.amazonEvidence[id]={
    version:1,source:'amazon-import',accountId:'fake-checking',
    amountCents:1675,orderId:'fictional-'+id,match:'exact',
    choices:[{date:'2026-11-12',orderId:'fictional-'+id,
     items:[{title:'Coffee beans',cents:1675}]}]};
  }
  sourceState.ledgerAdjustments.categoryOverrides={
   ...(sourceState.ledgerAdjustments.categoryOverrides||{}),
   [manualOther]:'Other',[legacyOther]:'Other',[automatedOther]:'Other'};
  sourceState.ledgerAdjustments.categoryProvenance={
   ...(sourceState.ledgerAdjustments.categoryProvenance||{}),
   [manualOther]:{source:'manual',category:'Other'},
   [automatedOther]:{source:'amazon-rule',category:'Other'}};
  const sharedOther=shareLogic.snapshot(sourceState);
  assert.equal(sharedOther.items.some(x=>x.id===manualOther),false,
   'Explicit manual Other is excluded from spouse sharing');
  assert.equal(sharedOther.items.some(x=>x.id===legacyOther),false,
   'Legacy manual Other without provenance is excluded from spouse sharing');
  assert.equal(sharedOther.items.some(x=>x.id===automatedOther),true,
   'Automated Other with an Amazon product suggestion remains shareable');
  // A shared task displays the saved owner Note AND independently saved
  // Amazon evidence, without changing an existing decision.
  const annotated='fictional-annotated-amazon';
  sourceState.transactions[annotated]={id:annotated,accountId:'fake-checking',
   itemId:'fake-item',date:'2026-11-15',name:'AMZN PURCHASE',merchant:'Amazon',
   amount:12.40,pending:false,category:null};
  sourceState.ledgerAdjustments.predictions.transactionNotes[
   'bank:'+JSON.stringify(['fake-checking',annotated])]='Household note: birthday supplies';
  sourceState.ledgerAdjustments.amazonEvidence[annotated]={
   version:1,source:'amazon-import',accountId:'fake-checking',amountCents:1240,
   orderId:'fictional-annotated-order',match:'exact',
   choices:[{orderId:'fictional-annotated-order',date:'2026-11-13',
    items:[{title:'Fictional birthday wrapping paper',cents:1240}]}]
  };
  const annotatedTask=shareLogic.snapshot(sourceState).items.find(x=>x.id===annotated&&x.kind==='transaction');
  assert.ok(annotatedTask,'Uncategorized annotated charge remains in shared queue');
  assert.deepEqual(annotatedTask.notes.map(n=>n.label),['Saved note','Amazon product details']);
  assert.equal(annotatedTask.notes[0].text,'Household note: birthday supplies');
  assert.match(annotatedTask.notes[1].text,/Fictional birthday wrapping paper/);
  sourceState.ledgerAdjustments.predictions.futureRecurringRules.push({
   id:'fictional-planned-note',merchant:'Fictional scheduled purchase',
   accountId:'fake-checking',type:'expense',frequency:'monthly',
   anchorDate:'2026-11-15',amount:8,category:'Uncategorized',
   note:'Scheduled payment reminder'});
  sourceState.ledgerAdjustments.predictions.transactionNotes['forecast:fictional-planned-note']=
   'Saved plan note';
  const plannedTask=shareLogic.snapshot(sourceState).items.find(x=>x.id==='fictional-planned-note');
  assert.deepEqual(plannedTask.notes.map(n=>n.text),['Saved plan note','Scheduled payment reminder']);
  sourceState.ledgerAdjustments.predictions.transactionNotes[
   'bank:'+JSON.stringify(['fake-checking',mixedTx.id])]='Gift for a relative';
  const splitNoteTask=shareLogic.snapshot(sourceState).items.find(x=>x.kind==='amazon-item');
  assert.ok(splitNoteTask.notes.some(n=>n.text==='Gift for a relative'));
  assert.ok(splitNoteTask.notes.some(n=>n.text.includes('Unidentified household object')));
  // Pending bank purchases are editable; future forecasts and unlisted/stale
  // bank charges remain outside the shared Budget transaction editor.
  const pendingTx={id:'fictional-pending-grocery',accountId:'fake-checking',
   itemId:'fake-item',date:'2026-11-23',name:'Fictional pending grocery',
   merchant:'Fictional pending grocery',amount:9.45,pending:true,category:'Other'};
  sourceState.transactions[pendingTx.id]=pendingTx;
  const bankBefore=structuredClone(sourceState.transactions[pendingTx.id]);
  const pendingView=budgetLogic.build(sourceState,{asOf:'2026-11-29'});
  const historical=budgetLogic.build(sourceState,{asOf:'2026-12-04'},'2026-11');
  const historicalEntry=historical.rows.flatMap(r=>r.items).find(x=>x.id===pendingTx.id);
  assert.ok(historicalEntry,'Prior-month purchase remains editable');
  assert.ok(budgetLogic.selection(sourceState,historical,{id:pendingTx.id,lineIndex:null,
   category:'Dining',note:'Historical correction'}));
  assert.throws(()=>budgetLogic.build(sourceState,{asOf:'2026-12-04'},'2026-08'),/window/);
  assert.throws(()=>budgetLogic.build(sourceState,{asOf:'2026-12-04'},'2027-04'),/window/);
  const future=budgetLogic.build(sourceState,{asOf:'2026-11-29',bundle:{projection:{events:[
   {id:'fictional-future',date:'2026-12-15',type:'expense',amount:18,category:'Dining',merchant:'Fictional future expense'}
  ]}}},'2026-12');
  assert.equal(future.spentCents,0);
  assert.ok(future.rows.flatMap(r=>r.items).every(x=>x.source==='expected'&&!x.id));
  const pendingRow=pendingView.rows.flatMap(row=>row.items||[])
   .find(entry=>entry.id===pendingTx.id&&entry.source==='pending');
  assert.ok(pendingRow,'Pending purchase has a scoped ID in Lite Budget');
  assert.equal(pendingRow.cents,945);
  assert.equal(pendingRow.lineIndex,null);
  assert.equal(pendingRow.editableNote,'');
  const pendingChoice={id:pendingTx.id,lineIndex:null,
   category:pendingRow.category==='Dining'?'Shopping':'Dining',
   note:'Fictional family grocery note'};
  const pendingEntry=budgetLogic.selection(sourceState,pendingView,pendingChoice);
  assert.ok(pendingEntry,'Currently visible pending purchase is editable');
  for(const invalid of [
   {...pendingChoice,id:'not-in-budget'},
   {...pendingChoice,lineIndex:0},
   {...pendingChoice,category:'Income'},
   {...pendingChoice,note:'a'.repeat(1001)}
  ])assert.equal(budgetLogic.selection(sourceState,pendingView,invalid),null,
   'Pending purchase edits remain strictly scoped');
  const expectedOnly={categories:pendingView.categories,rows:[{
   items:[{...pendingRow,source:'expected'}]}]};
  assert.equal(budgetLogic.selection(sourceState,expectedOnly,pendingChoice),null,
   'Projected expenses cannot be edited as bank transactions');
  const stalePending=structuredClone(sourceState);
  stalePending.transactions[pendingTx.id].pending=false;
  assert.equal(budgetLogic.selection(stalePending,pendingView,pendingChoice),null,
   'An item that has posted requires a fresh Budget revision');
  const uncatState=structuredClone(sourceState);
  uncatState.ledgerAdjustments.categoryOverrides[pendingTx.id]='Uncategorized';
  const pendingQueue=shareLogic.snapshot(uncatState);
  const pendingTask=pendingQueue.items.find(x=>x.id===pendingTx.id&&x.kind==='transaction');
  assert.ok(pendingTask,'Uncategorized pending purchase is visible in Lite review');
  const queueChoice={kind:'transaction',id:pendingTx.id,category:'Dining'};
  assert.ok(shareLogic.selectionIsValid(pendingQueue,queueChoice));
  const reviewedPending=structuredClone(uncatState);
  reviewedPending.ledgerAdjustments=shareLogic.change(reviewedPending,queueChoice,pendingQueue.categories);
  assert.ok(!shareLogic.snapshot(reviewedPending).items.some(x=>x.id===pendingTx.id),
   'Pending category confirmation immediately clears Lite review');
  assert.deepEqual(reviewedPending.transactions[pendingTx.id],bankBefore);
  const postedReview=structuredClone(reviewedPending),replacementId='fictional-queue-posted';
  delete postedReview.transactions[pendingTx.id];
  postedReview.transactions[replacementId]={...pendingTx,id:replacementId,pending:false};
  require('../ledger-data.js').remapTransactionMetadata(postedReview.ledgerAdjustments,pendingTx.accountId,pendingTx.id,replacementId);
  assert.equal(postedReview.ledgerAdjustments.categoryOverrides[replacementId],'Dining');
  assert.ok(!shareLogic.snapshot(postedReview).items.some(x=>x.id===replacementId||x.id===pendingTx.id),
   'Verified replacement keeps the category and does not reopen the review');
  const uncatView=budgetLogic.build(uncatState,{asOf:'2026-11-29'});
  assert.ok(uncatView.categories.includes('Uncategorized'),
   'An uncategorized purchase can retain its category during a Note-only edit');
  const uncatRow=uncatView.rows.flatMap(row=>row.items||[])
   .find(entry=>entry.id===pendingTx.id&&entry.source==='pending');
  const noteOnly={id:pendingTx.id,lineIndex:null,category:'Uncategorized',
   note:'Family note before categorizing'};
  const uncatEntry=budgetLogic.selection(uncatState,uncatView,noteOnly);
  assert.ok(uncatEntry);
  const noteOnlyChange=budgetLogic.change(uncatState,noteOnly,uncatEntry);
  assert.equal(noteOnlyChange.categoryChanged,false);
  assert.equal(noteOnlyChange.noteChanged,true);
  assert.equal(noteOnlyChange.adjustments.categoryOverrides[pendingTx.id],'Uncategorized');
  const pendingChange=budgetLogic.change(sourceState,pendingChoice,pendingEntry);
  assert.equal(pendingChange.categoryChanged,true);
  assert.equal(pendingChange.noteChanged,true);
  const pendingKey='bank:'+JSON.stringify([pendingTx.accountId,pendingTx.id]);
  assert.equal(pendingChange.adjustments.categoryOverrides[pendingTx.id],pendingChoice.category);
  assert.equal(pendingChange.adjustments.predictions.transactionNotes[pendingKey],
   'Fictional family grocery note');
  assert.deepEqual(sourceState.transactions[pendingTx.id],bankBefore,
   'Pending edits never modify bank source records');
  const migrated=structuredClone(pendingChange.adjustments);
  const postedId='fictional-posted-grocery';
  require('../ledger-data.js').remapTransactionMetadata(
   migrated,pendingTx.accountId,pendingTx.id,postedId);
  const postedKey='bank:'+JSON.stringify([pendingTx.accountId,postedId]);
  assert.equal(migrated.categoryOverrides[postedId],pendingChoice.category);
  assert.equal(migrated.predictions.transactionNotes[postedKey],
   'Fictional family grocery note');
  assert.equal(migrated.categoryOverrides[pendingTx.id],undefined);
  assert.equal(migrated.predictions.transactionNotes[pendingKey],undefined);
  console.log('PASS private spouse categorization: scope, pending edits, posted migration and revocation');
 }finally{child.kill('SIGTERM');fs.rmSync(folder,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
