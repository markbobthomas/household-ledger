/* Read-only parser for Amazon's signed-in Your Payments → Transactions page.
 * DOM/labels are deliberately treated as untrusted. If the page changes, fail
 * with an incomplete report, never silently turn an order total into a charge.
 * No credentials, cookies or bank transactions are read by this script.
 */
(function(root){
 'use strict';
 const ORDER=/\b(?:\d{3}|D01)-\d{7}-\d{7}\b/g,MAX_ROWS=100;
 const clean=value=>String(value||'').replace(/\s+/g,' ').trim();
 const textOf=node=>clean(node?.innerText||node?.textContent||'');
 const validId=id=>/^(?:\d{3}|D01)-\d{7}-\d{7}$/.test(id||'');
 const money=value=>{
  const m=clean(value).replace(/,/g,'').match(/^\$ ?(\d+)\.(\d{2})$/);
  if(!m)return null;
  const n=Number(m[1])*100+Number(m[2]);
  return Number.isSafeInteger(n)&&n>0&&n<=20000000?n:null;
 };
 function date(value){
  const s=clean(value),ymd=s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  let iso=ymd?ymd[0]:'';
  if(!iso){
   const m=s.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
   if(!m)return '';
   const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
   iso=m[3]+'-'+String(months.indexOf(m[1].slice(0,3).toLowerCase())+1).padStart(2,'0')+
    '-'+m[2].padStart(2,'0');
  }
  const test=new Date(iso+'T12:00:00Z');
  return Number.isNaN(test.getTime())||test.toISOString().slice(0,10)!==iso?'':iso;
 }
 function unique(values){return [...new Set(values.filter(Boolean))]}
 function orderLinks(node){
  const links=[];
  for(const a of node?.querySelectorAll?.('a[href]')||[]){
   const href=a.getAttribute('href')||'';
   if(!/(?:orderID|orderId|order-id)=|\/order-details\b/i.test(href))continue;
   const id=href.match(ORDER)?.[0];
   if(validId(id))links.push(id);
  }
  return unique(links);
 }
 function parsePayment(text,linkedIds=[]){
  const s=clean(text);
  if(s.length<18||s.length>4000)return {reason:'row-size'};
  if(/\b(?:refund|refunded|reversal|returned|authorization|pending)\b/i.test(s))
   return {reason:'not-settled-charge'};
  const ids=unique([...(s.match(ORDER)||[]),...linkedIds]);
  if(ids.length!==1)return {reason:'missing-or-ambiguous-order'};
  // A payment row can have multiple prices (item prices, subtotals or fees).
  // A unique visible amount is required; never guess which is the settlement.
  const values=unique((s.match(/\$\s*[\d,]+\.\d{2}\b/g)||[]).map(money));
  if(values.length!==1)return {reason:'missing-or-ambiguous-amount'};
  const labelled=s.match(/\b(?:transaction date|charged on|payment date|paid on)\s*:?\s*((?:[A-Za-z]+\s+\d{1,2},?\s+\d{4})|(?:\d{4}-\d{2}-\d{2}))/i);
  const dates=unique((s.match(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember|t)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/gi)||[]).map(date));
  const when=labelled?date(labelled[1]):dates.length===1?dates[0]:'';
  if(!when)return {reason:'missing-or-ambiguous-date'};
  return {row:{transactionDate:when,amountCents:values[0],orderId:ids[0],
   kind:'charge',productScope:'order',titles:[]}};
 }
 // Explicit pending debits may provide provisional products for a pending
 // bank authorization only. Never promote them to settled charges.
 function parsePending(block){
  const match=String(block||'').match(/^([\s\S]*?-\s*\$\s*[\d,]+\.\d{2})\s+Pending\b/i);
  if(!match||!/\bOrder\s*#/i.test(match[1])||
     /\b(?:refund|refunded|reversal|returned|charged|authorization|pending)\b/i.test(match[1])||
     /\+\s*\$/.test(match[1])||
     (match[1].match(/-\s*\$\s*[\d,]+\.\d{2}\b/g)||[]).length!==1)
   return {reason:'not-explicit-pending-debit'};
  const parsed=parsePayment(match[1]);
  return parsed.row?{row:{...parsed.row,kind:'authorization',status:'pending'}}:parsed;
 }
 // A real refund is a positive credited settlement, never a return request.
 // Require one order, one amount and one transaction date, not an order total.
 function parseRefund(text,linkedIds=[]){
  const s=clean(text);
  if(s.length<18||s.length>4000)return {reason:'row-size'};
  if(!/\b(?:refunded|refund credited|refund completed)\b/i.test(s)||
     /\b(?:refund (?:initiated|requested|pending|processing))\b/i.test(s)||
     /\bCharged\b/i.test(s))return {reason:'not-credited-refund'};
  const ids=unique([...(s.match(ORDER)||[]),...linkedIds]);
  if(ids.length!==1)return {reason:'missing-or-ambiguous-order'};
  const credits=unique((s.match(/\+\s*\$\s*[\d,]+\.\d{2}\b/g)||[]).map(v=>
   money(v.replace(/^\+\s*/,''))));
  // Some versions explicitly say "Refunded to Visa" without a + sign.
  // That language is sufficient only with a single observed amount.
  const explicit=/\b(?:refunded to|credited to|refund credited to)\b/i.test(s);
  const values=credits.length?credits:explicit?
   unique((s.match(/\$\s*[\d,]+\.\d{2}\b/g)||[]).map(money)):[];
  if(values.length!==1||!values[0])return {reason:'missing-or-ambiguous-refund-amount'};
  const dates=unique((s.match(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember|t)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/gi)||[]).map(date));
  const labelled=s.match(/\b(?:transaction date|refunded on|credited on)\s*:?\s*((?:[A-Za-z]+\s+\d{1,2},?\s+\d{4})|(?:\d{4}-\d{2}-\d{2}))/i);
  const when=labelled?date(labelled[1]):dates.length===1?dates[0]:'';
  if(!when)return {reason:'missing-or-ambiguous-date'};
  return {row:{transactionDate:when,amountCents:values[0],orderId:ids[0],
   kind:'refund',status:'credited',productScope:'order',titles:[]}};
 }
 // Shared month grammar for payment and refund anchors.
 function paymentDateAnchor(){return /(?:^|[\r\n])\s*(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}\s*[·•]\s*/gi;}
 function visibleRefundRows(doc){
  const raw=String(doc?.body?.innerText||doc?.body?.textContent||'').slice(0,240000);
  const bullet=paymentDateAnchor();
  const anchors=[...raw.matchAll(bullet)].slice(0,600);
  const rows=[],skipped={};let visibleRefunds=0,unparsedVisibleRefunds=0;
  for(let i=0;i<anchors.length;i++){
   const block=raw.slice(anchors[i].index,anchors[i+1]?.index||raw.length).slice(0,1500);
   if(!/\b(?:Refunded|Refund credited|Refund completed)\b/i.test(block)||
      !/Order\s*#/i.test(block))continue;
   visibleRefunds++;
   const parsed=parseRefund(block);
   if(!parsed.row){skipped[parsed.reason]=(skipped[parsed.reason]||0)+1;
    unparsedVisibleRefunds++;continue;}
   rows.push(parsed.row);
  }
  return {rows,skipped,visibleRefunds,unparsedVisibleRefunds};
 }
 // Amazon's visible Transactions list has complete date-bulleted charge
 // records, but its DOM wrappers/classes can change. Independently parse
 // only explicit "Charged" blocks, never refunds, order totals or credits.
 function visibleChargeRows(doc){
  const raw=String(doc?.body?.innerText||doc?.body?.textContent||'').slice(0,240000);
  const bullet=paymentDateAnchor();
  const anchors=[...raw.matchAll(bullet)].slice(0,600);
  const rows=[],authorizations=[],skipped={},blocked=new Set(),combined=[],reviewDetails=[];
  let visibleCharges=0,unparsedVisibleCharges=0,ambiguousCharges=0;
  for(let i=0;i<anchors.length;i++){
   const block=raw.slice(anchors[i].index,anchors[i+1]?.index||raw.length).slice(0,1500);
   const pending=parsePending(block);
   if(pending.row){authorizations.push(pending.row);continue;}
   if(!/\bCharged\b/i.test(block)||!/\bOrder\s*#/i.test(block)||
      !/\$\s*[\d,]+\.\d{2}/.test(block))continue;
   visibleCharges++;
   const unsettled=/\bRefund(?:ed)?\b|\bReversal\b|\bPending\b/i.test(block)||
      /\+\s*\$/.test(block);
   const parsed=unsettled?{reason:'not-settled-charge'}:parsePayment(block);
   if(!parsed.row){
    const reason=parsed.reason||'unknown';
    skipped[reason]=(skipped[reason]||0)+1;
    // A completed multi-order payment cannot be attributed to one order.
    // It is safely excluded and counted as ambiguous, not evidence that
    // the entire Payments page failed to load.
    const ambiguous=['not-settled-charge','missing-or-ambiguous-order',
     'missing-or-ambiguous-amount'].includes(reason);
    if(ambiguous){
     const day=date(anchors[i][0]),ids=unique(block.match(ORDER)||[]).sort(),
      amounts=unique((block.match(/\$\s*[\d,]+\.\d{2}\b/g)||[]).map(money)),
      debits=(block.match(/-\s*\$\s*[\d,]+\.\d{2}\b/g)||[]).map(x=>money(x.replace(/^-\s*/,'')));
     if(day)for(const cents of amounts)blocked.add(day+'|'+cents);
     // Only a single explicit debit in a visible charge block can establish
     // a combined settlement. Whole-order titles still remain Possible.
     if(!unsettled&&reason==='missing-or-ambiguous-order'&&day&&
       ids.length>=2&&ids.length<=5&&amounts.length===1&&debits.length===1&&
       debits[0]===amounts[0]&&amounts[0]>0){
      combined.push({transactionDate:day,amountCents:amounts[0],orderId:ids[0],
       orderIds:ids,kind:'charge',productScope:'order',titles:[]});
     }else{
      ambiguousCharges++;
      reviewDetails.push({date:day||null,amounts,orderCount:ids.length,reason});
     }
    }else unparsedVisibleCharges++;
    continue;
   }
   rows.push(parsed.row);
  }
  return {rows,authorizations,skipped,visibleCharges,unparsedVisibleCharges,
   ambiguousCharges,blocked:[...blocked],combined,reviewDetails};
 }
 // Only use unambiguous enabled history navigation on the dedicated tab.
 function nextControl(doc){
  const candidates=Array.from(doc.querySelectorAll('a[href],button,[role="button"]')).filter(node=>{
   if(node.disabled||node.getAttribute?.('aria-disabled')==='true'||
      node.closest?.('.a-disabled,[aria-disabled="true"],[hidden]')||
      node.getClientRects?.().length===0)return false;
   const label=clean(node.getAttribute?.('aria-label')||textOf(node));
   const href=node.getAttribute?.('href');
   if(href&&!/^(?:https:\/\/www\.amazon\.com)?\/cpe\/yourpayments\/transactions\/?(?:[?#]|$)|^[?#]/i.test(href))return false;
   return node.getAttribute?.('rel')==='next'||
    /^(?:next(?: page)?|load more(?: transactions)?|show more transactions|older transactions)[ ›»]*$/i.test(label);
  });
  return candidates.length===1?candidates[0]:null;
 }
 function scanPayments(doc){
  const elements=Array.from(doc.querySelectorAll(
   '[data-testid*="transaction"],[data-test-id*="transaction"],[class*="transaction"],tr,li,.a-box,[data-order-id]'));
  const rows=[],refunds=[],skipped={},seen=new Set(),refundSeen=new Set();
  // Smaller contained elements take precedence over outer grouping wrappers.
  elements.sort((a,b)=>textOf(a).length-textOf(b).length);
  for(const node of elements.slice(0,1400)){
   const text=textOf(node);
   if(text.length>4000||!text.includes('$'))continue;
   if(/\b(?:Refunded|Refund credited|Refund completed)\b/i.test(text)){
    const result=parseRefund(text,orderLinks(node));
    if(result.row){
     const row=result.row,key=[row.orderId,row.transactionDate,row.amountCents].join('|');
     if(!refundSeen.has(key)){refundSeen.add(key);refunds.push(row)}
    }
    continue;
   }
   const result=parsePayment(text,orderLinks(node));
   if(result.row){
    const row=result.row,key=[row.orderId,row.transactionDate,row.amountCents].join('|');
    if(seen.has(key))continue;
    seen.add(key);rows.push(row);
   }else if((text.match(ORDER)||[]).length||orderLinks(node).length){
    skipped[result.reason]=(skipped[result.reason]||0)+1;
   }
   if(rows.length>=MAX_ROWS)break;
  }
  const visible=visibleChargeRows(doc),returned=visibleRefundRows(doc);
  for(const row of returned.rows){
   const key=[row.orderId,row.transactionDate,row.amountCents].join('|');
   if(refundSeen.has(key))continue;
   refundSeen.add(key);refunds.push(row);
  }
  // Selector-based extraction alone can see only a handful of a full list.
  // Merge independently verified date-bulleted entries without guessing.
  for(const row of visible.rows){
   const key=[row.orderId,row.transactionDate,row.amountCents].join('|');
   if(seen.has(key))continue;
   seen.add(key);rows.push(row);
  }
  for(const [reason,count] of Object.entries(visible.skipped)){
   skipped[reason]=(skipped[reason]||0)+count;
  }
  // A DOM child can expose one order from a multi-order payment. Exclude
  // that amount/date from all candidates rather than attach a wrong item.
  const blocked=new Set(visible.blocked);
  const safeRows=rows.filter(row=>!blocked.has(row.transactionDate+'|'+row.amountCents));
  const reviewDetails=[...visible.reviewDetails];
  let ambiguousCharges=visible.ambiguousCharges;
  for(const row of visible.combined){
   const same=x=>x.transactionDate===row.transactionDate&&x.amountCents===row.amountCents;
   if(visible.combined.filter(same).length!==1||visible.rows.some(same)||
     visible.reviewDetails.some(x=>x.date===row.transactionDate&&x.amounts.includes(row.amountCents))){
    ambiguousCharges++;reviewDetails.push({date:row.transactionDate,amounts:[row.amountCents],
     orderCount:row.orderIds.length,reason:'competing-payment-entry'});continue;
   }
   safeRows.push(row);
  }
  // No "success" for a signed-in but unreadable page (the prior agent bug).
  // DOM wrappers are sorted by text length during extraction; restore
  // newest-first payment order before choosing up to 30 linked orders.
  const settledCount=safeRows.length;
  safeRows.push(...visible.authorizations.filter(p=>!blocked.has(p.transactionDate+'|'+p.amountCents)));
  safeRows.sort((a,b)=>b.transactionDate.localeCompare(a.transactionDate)||
   a.orderId.localeCompare(b.orderId)||a.amountCents-b.amountCents);
  refunds.sort((a,b)=>b.transactionDate.localeCompare(a.transactionDate)||
   a.orderId.localeCompare(b.orderId)||a.amountCents-b.amountCents);
  return {rows:safeRows.slice(0,MAX_ROWS),refunds:refunds.slice(0,MAX_ROWS),skipped,pages:1,
   visibleCharges:visible.visibleCharges,visibleRefunds:returned.visibleRefunds,
   ambiguousCharges,reviewDetails:reviewDetails.slice(0,40),
   combinedCharges:safeRows.filter(r=>r.orderIds).length,
   unparsedVisibleCharges:visible.unparsedVisibleCharges,
   unparsedVisibleRefunds:returned.unparsedVisibleRefunds,
   complete:(safeRows.length>0||refunds.length>0)&&
    visible.unparsedVisibleCharges===0&&returned.unparsedVisibleRefunds===0&&
    safeRows.length+refunds.length<=MAX_ROWS&&
    visible.visibleCharges<=settledCount+ambiguousCharges&&
    returned.visibleRefunds<=refunds.length};
 }
 // Digital invoices can show a title as plain text in the Items Ordered
 // column instead of linking a physical shipment. Require the order ID,
 // explicit item-table header and item metadata; never use totals as titles.
 function digitalTitles(doc){
  const tables=Array.from(doc.querySelectorAll('table'));
  const candidates=[];
  for(const table of tables){
   const rows=Array.from(table.querySelectorAll('tr'));
   const index=rows.findIndex(row=>Array.from(row.querySelectorAll('th,td')).some(c=>/^Items Ordered:?$/i.test(textOf(c))));
   if(index<0)continue;
   for(const row of rows.slice(index+1)){
    const cell=row.querySelector('td');
    if(!cell)continue;
    const value=textOf(cell);
    const match=value.match(/^(.+?)\s*(?:Quantity\s*:|Sold By\s*:)/i);
    if(!match)continue;
    const title=clean(match[1]);
    if(title.length>=5&&title.length<=240&&!/^(?:Order Total|Payment Information|Item\(s\) Subtotal|Grand Total)\b/i.test(title)&&!/\$\s*\d+\.\d{2}/.test(title))
     candidates.push(title);
   }
  }
  return unique(candidates).slice(0,41);
 }
 function scanOrder(doc,id){
  if(!validId(id))return [];
  const visible=textOf(doc.body||doc);
  if(!visible.includes(id)||/\b(?:sign in|enter your password|verify your identity)\b/i.test(
   visible.slice(0,250)))return [];
  const selectors=[
   '.shipment a[href*="/dp/"]','.shipment a[href*="/gp/product/"]',
   '[class*="shipment"] a[href*="/dp/"]',
   '[data-component="purchased-item"] a',
   '.a-fixed-left-grid a[href*="/dp/"]','.a-fixed-left-grid a[href*="/gp/product/"]',
   '[data-testid="order-item"] a[href*="/dp/"]'
  ].join(',');
  const generic=/^(?:view item|view order|order details|return item|write a review|buy it again|track package|image)$/i;
  const titles=[];
  for(const link of doc.querySelectorAll(selectors)){
   const t=textOf(link);
   if(t.length<5||t.length>240||generic.test(t)||validId(t)||titles.includes(t))continue;
   titles.push(t);
   if(titles.length>40)break;
  }
  // >40 products means an incomplete list; do not attach it to any payment.
  if(!titles.length&&id.startsWith('D01-'))titles.push(...digitalTitles(doc));
  return titles.length>40?[]:titles;
 }
 const api={parsePayment,parsePending,parseRefund,scanPayments,scanOrder,date,money,visibleChargeRows,visibleRefundRows,nextControl};
 root.LedgerAmazonPayments=api;
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
