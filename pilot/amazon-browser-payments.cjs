'use strict';
// Strict boundary between the user's local Amazon browser and private Ledger.
// A browser-observed order page cannot prove shipment-level item identity,
// prices, or a bank transaction ID. Treat every product list as order-scoped.
const MAX=100,DAY=86400000;
const validDate=s=>{
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
 const d=new Date(s+'T12:00:00Z');
 return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===s;
};
function validate(body,now=new Date()){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).join(',')!=='payments'||
    !Array.isArray(body.payments)||!body.payments.length||body.payments.length>MAX)
  throw Error('Expected 1–100 Amazon payment transactions');
 const floor=new Date(now.getTime()-47*DAY).toISOString().slice(0,10),
  ceiling=new Date(now.getTime()+2*DAY).toISOString().slice(0,10),
  seen=new Set(),payments=[];
 for(const row of body.payments){
  if(!row||typeof row!=='object'||Array.isArray(row)||
     !validDate(row.transactionDate)||row.transactionDate<floor||
     row.transactionDate>ceiling||
     !Number.isSafeInteger(row.amountCents)||row.amountCents<1||row.amountCents>20000000||
     !/^(?:\d{3}|D01)-\d{7}-\d{7}$/.test(String(row.orderId||''))||
     !['charge','refund','authorization'].includes(row.kind)||row.productScope!=='order'||
     (row.orderIds!==undefined&&(row.kind!=='charge'||!Array.isArray(row.orderIds)||
      row.orderIds.length<2||row.orderIds.length>5||new Set(row.orderIds).size!==row.orderIds.length||
      row.orderIds[0]!==row.orderId||row.orderIds.some(id=>typeof id!=='string'||!/^(?:\d{3}|D01)-\d{7}-\d{7}$/.test(id))||
      row.orderIds.join('|')!==[...row.orderIds].sort().join('|')))||
     (row.kind==='refund'?row.status!=='credited':row.kind==='authorization'?row.status!=='pending':row.status!==undefined)||
     !['read','unreadable','not-checked'].includes(row.detailStatus||'read')||
     !Array.isArray(row.titles)||row.titles.length>40||
     ((row.detailStatus||'read')==='read'?row.titles.length<1:row.titles.length!==0)||
     row.titles.some(t=>typeof t!=='string'||t.trim().length<5||t.length>240||
      /[\x00-\x1f]/.test(t)))throw Error('Amazon payment report contains an incomplete or unverified row');
  const key=[row.kind,(row.orderIds||[row.orderId]).join('|'),row.transactionDate,row.amountCents].join('|');
  if(seen.has(key))continue;seen.add(key);
  payments.push({transactionDate:row.transactionDate,amountCents:row.amountCents,
   orderId:row.orderId,...(row.orderIds?{orderIds:[...row.orderIds]}:{}),kind:row.kind,
   ...(row.kind==='refund'?{status:'credited'}:row.kind==='authorization'?{status:'pending'}:{}),productScope:'order',
   titles:[...new Set(row.titles.map(t=>t.trim()))],
   detailStatus:row.detailStatus||'read'});
 }
 if(!payments.length)throw Error('No valid Amazon settlements were read');
 return payments;
}
module.exports={validate};
