'use strict';
// Injected ONLY by offline test subprocess. Prevents all external network calls.
// This fault hook lives in the fictional test stub, not in the private server.
if(process.env.PILOT_DISCONNECT_DISK_FAILURE_TEST){
 const fs=require('node:fs/promises'),crypto=require('node:crypto'),
  oldRename=fs.rename.bind(fs);
 let acknowledged=false,injected=false;
 fs.rename=async(from,to)=>{
  if(!injected&&to===process.env.PILOT_STATE_PATH){
   const mode=process.env.PILOT_DISCONNECT_DISK_FAILURE_TEST;
   let stagedRemoval=false;
   if(mode==='before'){
    const source=JSON.parse(await fs.readFile(from,'utf8')),
     key=crypto.createHash('sha256').update(process.env.PILOT_ENCRYPTION_KEY).digest(),
     dec=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(source.iv,'base64'));
    dec.setAuthTag(Buffer.from(source.tag,'base64'));
    const next=JSON.parse(Buffer.concat([
     dec.update(Buffer.from(source.data,'base64')),dec.final()
    ]).toString());
    stagedRemoval=Array.isArray(next.pendingRevocations)&&
     next.pendingRevocations.length>0;
   }
   if(mode==='before'&&stagedRemoval||mode==='after'&&acknowledged){
    injected=true;const error=new Error('Fictional injected disk rename failure');
    error.code='EIO';throw error;
   }
  }
  return oldRename(from,to);
 };
 global.__testRevocationAcknowledged=()=>{acknowledged=true};
}
let stage=0,secondStage=0,removals=0,authorizedAgain=false,invalidFieldOnce=false,countRecovered=false,cursorRecovered=false,clientFieldDiagnosed=false,unknownCountRecovered=false,unknownFailureCalls=0,headerAuthRejected=false,headerAuthRecovered=false;
global.fetch=async function(url,options){
 const p=new URL(url).pathname,body=JSON.parse(options.body||'{}');
 let data;
 switch(p){
  case '/link/token/create':
   if(body.access_token){
    if(body.access_token!=='secret-test-access-token'||body.products)
     return {ok:false,status:400,json:async()=>({error_code:'INVALID_UPDATE_REQUEST'})};
    authorizedAgain=true;data={link_token:'link-update-test'};
   }else data={link_token:'link-test'};
   break;
  case '/item/public_token/exchange':data=body.public_token==='public-second'?
 {access_token:'secret-second-access-token',item_id:'test-item-2'}:
 body.public_token==='public-duplicate-new'?
 {access_token:'secret-duplicate-new',item_id:'test-duplicate-new'}:
 {access_token:'secret-test-access-token',item_id:'test-item'};break;
  case '/item/get':
   if(options.headers['PLAID-CLIENT-ID']&&
      (options.headers['PLAID-CLIENT-ID']!=='test'||
       options.headers['PLAID-SECRET']!=='test'||
       body.client_id!==undefined||body.secret!==undefined))
    throw Error('Test did not keep original Plaid credentials private in headers');
   data={item:{item_id:'fictional-item',available_products:['transactions']}};
   break;
  case '/accounts/get':
   if(process.env.PILOT_PARTIAL_PAGE_FILE&&require('node:fs').existsSync(process.env.PILOT_PARTIAL_PAGE_FILE)){
    const fault=require('node:fs').readFileSync(process.env.PILOT_PARTIAL_PAGE_FILE,'utf8');
    if(['balance_missing','balance_string','balance_duplicate'].includes(fault)){
     const account={account_id:'acct-1',name:'Test Checking',type:'depository',subtype:'checking',
      balances:{current:321.45,available:300.10}};
     if(fault==='balance_missing')delete account.balances;
     if(fault==='balance_string')account.balances.current='321.45';
     data={accounts:fault==='balance_duplicate'?[account,{...account}]:[account]};
     break;
    }
   }
   if(body.access_token==='secret-duplicate-new'){
    data={accounts:[{account_id:'acct-duplicate-new',name:'Test Checking',
     mask:'1234',type:'depository',subtype:'checking',
     balances:{current:321.45,available:300.10,iso_currency_code:'USD'}}]};
    break;
   }
   data={accounts:[{account_id:'acct-1',name:'Test Checking',mask:'1234',type:'depository',subtype:'checking',balances:{current:321.45,available:300.10,iso_currency_code:'USD'}},{account_id:'acct-2',name:'Test Visa',mask:'5555',type:'credit',subtype:'credit card',balances:{current:900,available:null}}]};break;
  case '/transactions/sync':
   if(process.env.PILOT_PARTIAL_PAGE_FILE&&require('node:fs').existsSync(process.env.PILOT_PARTIAL_PAGE_FILE)){
    const fault=require('node:fs').readFileSync(process.env.PILOT_PARTIAL_PAGE_FILE,'utf8');
    if(fault==='transient_once'||fault==='transient_persistent'){
     require('node:fs').appendFileSync(process.env.PILOT_PARTIAL_PAGE_FILE+'.count','read\n');
     if(fault==='transient_once')require('node:fs').unlinkSync(process.env.PILOT_PARTIAL_PAGE_FILE);
     return {ok:false,status:503,json:async()=>({error_code:'INTERNAL_SERVER_ERROR'})};
    }
    const row={transaction_id:'partial',account_id:'acct-1',name:'Fictional payment',amount:10,pending:false,date:'2026-10-19'};
    data={added:[row],modified:[],removed:[],next_cursor:'partial-page',has_more:false};
    if(fault==='pagination')delete data.has_more;
    if(fault==='amount')row.amount=null;
    if(fault==='identity')delete row.transaction_id;
    if(fault==='date')row.date='2026-02-31';
    if(fault==='cursor')data.next_cursor='';
    if(fault==='cursor_cycle'){
     data.added=[];data.has_more=true;
     data.next_cursor=body.cursor==='cycle-a'?'cycle-b':'cycle-a';
    }
    if(fault==='foreign_removal'&&body.access_token==='secret-test-access-token'){
     data.added=[];data.removed=[{transaction_id:'credit-charge-1'}];
    }
    break;
   }
   // Simulate a real network stall so concurrent bank/client writes overlap.
   if(process.env.PILOT_SYNC_LATENCY_TEST==='1')
    await new Promise(resolve=>setTimeout(resolve,60));
   if(body.access_token==='secret-second-access-token'){
    data={added:secondStage++===0?[
     {transaction_id:'credit-charge-1',account_id:'acct-2',date:'2026-10-19',name:'Card groceries',amount:300,pending:false},
     {transaction_id:'credit-payment-1',account_id:'acct-2',date:'2026-10-19',name:'Payment Thank You',amount:-100,pending:false}
    ]:[],modified:[],removed:[],has_more:false,next_cursor:'card-cursor-'+secondStage};
   }else{
    if(process.env.PILOT_LOGIN_REQUIRED_TEST==='1'&&stage>=3&&!authorizedAgain)
     return {ok:false,status:400,json:async()=>({error_code:'ITEM_LOGIN_REQUIRED'})};
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&!invalidFieldOnce&&
     (process.env.PILOT_INVALID_FIELD_AFTER_STAGE?
      stage>=Number(process.env.PILOT_INVALID_FIELD_AFTER_STAGE):authorizedAgain&&stage>=4)){
     invalidFieldOnce=true;
     return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The account_id field has an invalid value',
      request_id:'fictional-request-id-42'
     })};
    }
    // The first rejected field above is intentionally NOT recoverable.
    // Separate cases below prove that the server changes exactly the field
    // named by Plaid and only when the original Item has a committed cursor.
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&authorizedAgain&&
      stage>=5&&!countRecovered){
     if(body.count!==undefined)return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The count field has an invalid value',request_id:'fictional-count-id'
     })};
     countRecovered=true;
    }
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&authorizedAgain&&
      stage>=6&&countRecovered&&!cursorRecovered){
     if(body.cursor!==undefined)return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The cursor field has an invalid value',request_id:'fictional-cursor-id'
     })};
     cursorRecovered=true;
    }
    // The provider may identify the client_id in a message containing
    // sensitive values. Record only the name of the offending field.
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&authorizedAgain&&
       cursorRecovered&&stage>=7&&!clientFieldDiagnosed){
     clientFieldDiagnosed=true;
     return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The client_id field was rejected (private value must stay hidden)',
      request_id:'fictional-client-field-request'
     })};
    }
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&clientFieldDiagnosed&&
       stage>=7&&!headerAuthRejected&&options.headers['PLAID-CLIENT-ID']){
     headerAuthRejected=true;
     return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The client_id field remains invalid',
      request_id:'fictional-rejected-header'
     })};
    }
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&clientFieldDiagnosed&&stage>=8&&!unknownCountRecovered){
     if(body.count!==undefined)return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'A request parameter is invalid',request_id:'fictional-unknown-count'
     })};
     unknownCountRecovered=true;
    }
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&unknownCountRecovered&&stage>=9&&unknownFailureCalls<2){
     unknownFailureCalls++;
     return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The value is invalid',request_id:'fictional-unknown-failure'
     })};
    }
    if(process.env.PILOT_INVALID_FIELD_TEST==='1'&&unknownFailureCalls>=2&&
       stage>=10&&!headerAuthRecovered){
     if(body.client_id!==undefined)return {ok:false,status:400,json:async()=>({
      error_code:'INVALID_FIELD',error_type:'INVALID_REQUEST',
      error_message:'The client_id field is invalid',request_id:'fictional-header-fallback'
     })};
     if(options.headers['PLAID-CLIENT-ID']!=='test'||
        options.headers['PLAID-SECRET']!=='test'||body.secret!==undefined)
      throw Error('Header retry must retain the same fictional credentials');
     headerAuthRecovered=true;
    }
    data={added:stage++===0?[{transaction_id:'pending-1',account_id:'acct-1',date:'2026-10-19',name:'Test pending',amount:10,pending:true},
     ...(process.env.PILOT_REMOVE_TEST==='1'?[{transaction_id:'card-from-shared-item',account_id:'acct-2',date:'2026-10-18',name:'Card purchase from shared link',amount:43,pending:false}]:[])]:
    [{transaction_id:'posted-1',pending_transaction_id:'pending-1',account_id:'acct-1',date:'2026-10-19',name:'Test posted',amount:10,pending:false}],
    modified:[],removed:[],has_more:false,next_cursor:'cursor-'+stage};
   }
   break;
  case '/item/remove':
   if(process.env.PILOT_TEST_REVOKE_MARKER)
    require('node:fs').appendFileSync(process.env.PILOT_TEST_REVOKE_MARKER,'attempt\n');
   if(process.env.PILOT_REMOVE_FAIL_FIRST==='1'&&removals++===0)
    return {ok:false,status:400,json:async()=>({error_code:'ITEM_REMOVE_TEMPORARY_FAILURE'})};
   global.__testRevocationAcknowledged?.();
   data={removed:true};break;
  default:throw Error('Unexpected Plaid route in mock '+p);
 }
 return {ok:true,json:async()=>data};
};
