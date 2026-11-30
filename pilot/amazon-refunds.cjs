'use strict';
// Merchant-confirmed refunds are evidence, not banking entries. Never alter
// Plaid rows, balances, forecast cash, category totals or card settlements.
const Evidence=require('./amazon-evidence.cjs');
const DAY=86400000;
const gap=(later,earlier)=>Math.round((Date.parse(later+'T12:00:00Z')-
 Date.parse(earlier+'T12:00:00Z'))/DAY);
const cents=t=>Math.round(Number(t.amount)*100);
const key=t=>String(t.id||'');
const validSaved=(r,t)=>r?.version===1&&r.source==='amazon-browser'&&
 r.accountId===String(t.accountId)&&r.purchaseCents===cents(t)&&
 Number.isSafeInteger(r.amountCents)&&r.amountCents>0&&r.amountCents<=cents(t)&&
 /^\d{4}-\d{2}-\d{2}$/.test(String(r.date||''));
function prepare(state,payments,adjustments=state.ledgerAdjustments||{}){
 const all=Object.values(state.transactions||{}).filter(Evidence.isAmazonBrowser),
  evidence=adjustments.amazonEvidence||{},old=adjustments.amazonRefunds||{},
  next={...old},refunds=payments.filter(p=>p.kind==='refund'&&p.status==='credited'),
  charges=payments.filter(p=>p.kind==='charge');
 let matched=0,unmatched=0,changed=0;
 const matches=new Map();
 // An Amazon order ID already linked to a unique bank charge has priority.
 for(const r of refunds){
  const linked=all.filter(t=>{
   const e=evidence[key(t)];
   return e&&Evidence.valid(e,t)&&e.orderId===r.orderId;
  });
  let tx=linked.length===1?linked[0]:null;
  if(!tx&&linked.length===0){
   // Historical product Notes can be absent or user-edited. Recover the
   // bank/order association only from a unique independent charge settlement,
   // not from an unrelated refund amount or a generic merchant guess.
   const amazonCharges=charges.filter(p=>p.orderId===r.orderId&&
    p.transactionDate<=r.transactionDate);
   if(amazonCharges.length===1){
    const payment=amazonCharges[0],possibles=all.filter(t=>
     cents(t)===payment.amountCents&&gap(t.date,payment.transactionDate)>=-2&&
     gap(t.date,payment.transactionDate)<=10&&t.date<=r.transactionDate&&
     !(evidence[key(t)]&&Evidence.valid(evidence[key(t)],t)&&
       evidence[key(t)].orderId!==r.orderId));
    // Do not use a payment already assigned to another plausible bank debit.
    if(possibles.length===1&&charges.filter(p=>p.amountCents===payment.amountCents&&
      gap(possibles[0].date,p.transactionDate)>=-2&&
      gap(possibles[0].date,p.transactionDate)<=10).length===1)tx=possibles[0];
   }
  }
  if(!tx||gap(r.transactionDate,tx.date)<0||
     gap(r.transactionDate,tx.date)>150||r.amountCents>cents(tx)){
   unmatched++;continue;
  }
  if(!matches.has(key(tx)))matches.set(key(tx),{tx,refunds:[]});
  matches.get(key(tx)).refunds.push(r);
  matched++;
 }
 for(const [id,{tx,refunds:group}] of matches){
  // One bank charge must not receive multiple independently identified
  // Amazon orders. Different order IDs can mean split settlements.
  if(new Set(group.map(r=>r.orderId)).size!==1){unmatched+=group.length;matched-=group.length;continue}
  const seen=new Set(),unique=[];
  for(const r of group){
   const signature=[r.orderId,r.transactionDate,r.amountCents].join('|');
   if(seen.has(signature))continue;seen.add(signature);unique.push(r);
  }
  const sum=unique.reduce((n,r)=>n+r.amountCents,0);
  if(sum>cents(tx)){unmatched+=group.length;matched-=group.length;continue}
  const date=unique.map(r=>r.transactionDate).sort().at(-1);
  const value={version:1,source:'amazon-browser',accountId:String(tx.accountId),
   purchaseCents:cents(tx),amountCents:sum,date,orderId:unique[0].orderId};
  const previous=old[id];
  if(previous&&validSaved(previous,tx)&&previous.orderId===value.orderId&&
   previous.amountCents===sum&&previous.date===date)continue;
  next[id]=value;changed++;
 }
 return {refunds:next,matched,unmatched,changed,read:refunds.length};
}
module.exports={prepare,validSaved};
