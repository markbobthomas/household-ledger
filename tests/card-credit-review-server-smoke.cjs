'use strict';
// Fictional private server integration: owner card-credit decisions must
// persist, while unauthorized or financially invalid choices remain rejected.
const assert=require('node:assert/strict');
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),
 os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ledger-credit-review-'));
const file=path.join(root,'pilot.enc'),port=19892;
const secret=crypto.randomBytes(32).toString('hex'),
 password='fictional-'+crypto.randomBytes(24).toString('hex'),
 key=crypto.createHash('sha256').update(secret).digest();
const encrypt=value=>{
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv),
  data=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
 return JSON.stringify({iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),
  data:data.toString('base64')});
};
const decrypt=()=>{
 const sealed=JSON.parse(fs.readFileSync(file,'utf8')),
  dec=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(sealed.iv,'base64'));
 dec.setAuthTag(Buffer.from(sealed.tag,'base64'));
 return JSON.parse(Buffer.concat([dec.update(Buffer.from(sealed.data,'base64')),dec.final()]).toString());
};
const card='example-card',cash='example-cash',loan='example-loan';
const credit=(id,accountId,amount)=>({
 id,accountId,date:'2026-10-12',merchant:'Fictional Merchant Credit',
 name:'Fictional Merchant Credit',amount,pending:false
});
const fixture={items:[{id:'item-fixture',token:'fictional-token',
 accountIds:[card,cash,loan]}],accounts:[
 {id:card,name:'Fictional Credit',itemId:'item-fixture',type:'credit',subtype:'credit card'},
 {id:cash,name:'Fictional Checking',itemId:'item-fixture',type:'depository',subtype:'checking'},
 {id:loan,name:'Fictional Loan',itemId:'item-fixture',type:'loan',subtype:'student'}
],transactions:{
 'card-credit':credit('card-credit',card,-25),
 'cash-credit':credit('cash-credit',cash,-35),
 'loan-credit':credit('loan-credit',loan,-17),
 'card-debit':credit('card-debit',card,25)
},ledgerAdjustments:{predictions:{},reviews:{transactionKinds:{}}}};
fs.writeFileSync(file,encrypt(fixture));
const request=(route,method='GET',body,headers={})=>new Promise((resolve,reject)=>{
 const raw=body===undefined?null:JSON.stringify(body);
 const req=http.request({hostname:'127.0.0.1',port,path:route,method,
  headers:{...headers,...(raw?{'Content-Type':'application/json','X-Pilot-Action':'1'}:{})}},res=>{
  let output='';res.on('data',chunk=>output+=chunk);
  res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,
   json:()=>{try{return JSON.parse(output)}catch{return {}}}}));
 });
 req.on('error',reject);req.end(raw);
});
const env={...process.env,PORT:String(port),PILOT_PASSWORD:password,
 PILOT_ENCRYPTION_KEY:secret,PLAID_CLIENT_ID:'fictional-client',
 PLAID_SECRET:'fictional-secret',PLAID_ENV:'sandbox',PILOT_STATE_PATH:file};
(async()=>{
 const child=spawn(process.execPath,['pilot/server.cjs'],{
  cwd:path.resolve(__dirname,'..'),env,stdio:['ignore','ignore','pipe']});
 child.stderr.on('data',part=>process.stderr.write(part));
 try{
  let ready=false;
  for(let i=0;i<180;i++){
   try{ready=(await request('/healthz')).status===200;if(ready)break}catch{}
   await new Promise(resolve=>setTimeout(resolve,35));
  }
  assert.ok(ready,'Fictional server started');
  const post=(id,kind,owner={})=>request('/api/ledger/credit-kind','POST',
   {transactionId:id,kind},owner);
  assert.equal((await post('card-credit','refund')).status,401,
   'Anonymous visitors cannot edit a card credit');
  const login=await request('/auth/login','POST',{password});
  assert.equal(login.status,200);
  const owner={Cookie:login.headers['set-cookie'].find(s=>
   s.startsWith('__Host-ledger_session='))};
  assert.equal((await post('card-credit','income',owner)).status,400,
   'Credit-card refunds can never be labeled earned income');
  assert.equal((await post('card-debit','refund',owner)).status,400,
   'A card purchase cannot be mislabeled as a refund');
  assert.equal((await post('loan-credit','refund',owner)).status,400,
   'A loan credit is not a bank-card merchant refund');
  assert.equal((await post('cash-credit','card_payment',owner)).status,400,
   'An incoming checking credit is not manually labeled a card payment');
  for(const kind of ['refund','card_payment','transfer']){
   const saved=await post('card-credit',kind,owner);
   assert.equal(saved.status,200,'Card '+kind+' accepted: '+JSON.stringify(saved.json()));
   assert.deepEqual(saved.json(),{saved:true,scope:'credit-kind'});
   assert.equal(decrypt().ledgerAdjustments.reviews.transactionKinds['card-credit'],kind,
    'Card classification '+kind+' saved privately');
  }
  assert.equal((await post('card-credit','reset',owner)).status,200);
  assert.equal(decrypt().ledgerAdjustments.reviews.transactionKinds['card-credit'],undefined,
   'Reset removes saved credit decision');
  assert.equal((await post('cash-credit','refund',owner)).status,200,
   'Checking-account review remains supported');
  assert.equal(decrypt().ledgerAdjustments.reviews.transactionKinds['cash-credit'],'refund');
  assert.equal(JSON.stringify(decrypt().transactions),JSON.stringify(fixture.transactions),
   'Review writes never modify authoritative bank transactions');
  console.log('PASS private card credit refund/payment/other, reset, cash safety and unauthorized rejection');
 }finally{
  child.kill('SIGTERM');
  try{fs.rmSync(root,{recursive:true,force:true})}catch{}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
