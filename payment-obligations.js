/* Payment-source and card statement forecasting.
 * Statements/forecast adjustments never mutate a bank source record.
 * Confirmed last statements are supplied by the owner; later amounts are estimates.
 */
(function(root){
'use strict';
const date=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''))&&!Number.isNaN(Date.parse(s+'T12:00:00Z'));
const round=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
const plus=(iso,months)=>{const [y,m,d]=iso.split('-').map(Number),first=new Date(Date.UTC(y,m-1+months,1));
 const max=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
 return first.toISOString().slice(0,7)+'-'+String(Math.min(d,max)).padStart(2,'0')};
const shift=(d,n)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const closeFor=(month,day)=>{const max=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate();
 return month+'-'+String(Math.min(Number(day),max)).padStart(2,'0')};
// Shared DISPLAY grouping for statement-period activity. Uses the same
// anchored issuer closing dates as build(); never treats a payment or an
// account's outstanding debt as new statement spending.
function statementPeriodFor(rule,when){
 if(!rule||!date(when))return null;
 const anchor=String(rule.billingEndDate||rule.lastStatementClose||'');
 if(!date(anchor))return null; // No guessed cycles for unconfigured cards.
 const closingDay=Number(rule.closingDay||anchor.slice(8,10));
 if(!Number.isInteger(closingDay)||closingDay<1||closingDay>31)return null;
 const monthNumber=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
 let n=monthNumber(when)-monthNumber(anchor);
 const closeAt=offset=>offset===0?anchor:
  closeFor(plus(anchor,offset).slice(0,7),closingDay);
 if(when>closeAt(n))n++;
 const end=closeAt(n),
  start=n===0&&date(rule.billingStartDate)?rule.billingStartDate:shift(closeAt(n-1),1);
 return when>=start&&when<=end?{start,end}:null;
}
const cash=a=>['checking','savings','depository'].includes(String(a.accountType||a.type||'').toLowerCase());
const credit=a=>String(a.accountType||a.type||'').toLowerCase()==='credit';
const validAmount=n=>n!==null&&n!==undefined&&n!==''&&Number.isFinite(Number(n))&&Number(n)>=0;
const cardNameEvidence=(row,card)=>{
 const name=String(card?.name||'').toLowerCase(),
  description=(' '+String(row.merchant||'')+' '+String(row.description||'')+' ')
   .toLowerCase().replace(/[^a-z0-9]+/g,' ');
 if(/\b(?:amex|american express)\b/.test(name)&&
    /\b(?:amex|american express)\b/.test(description))return true;
 const generic=new Set(['bank','card','credit','visa','mastercard','payment',
  'autopay','account','checking','debit','rewards','reward','cash','platinum',
  'preferred','signature','travel','online','business','automatic','express']);
 return name.replace(/[^a-z0-9]+/g,' ').split(' ')
  .some(word=>word.length>=4&&!generic.has(word)&&
   description.includes(' '+word+' '));
};
const cardPaymentNarrative=row=>{
 const text=(' '+String(row.merchant||'')+' '+String(row.description||'')+' ')
  .toLowerCase().replace(/[^a-z0-9]+/g,' ');
 return {
  paymentLanguage:/\b(?:payment|payments|pmt|pymt|paymnt|epay|epayment|autopay|autopayment|auto pay|billpay|bill payment|bill pay|ccpmt)\b/.test(text),
  loanOrOtherBill:/\b(?:mortgage|mtg|loan|rent|insurance|utilities|utility|tuition|property tax)\b/.test(text),
  explicitCardLabel:/\b(?:credit card|cardmember|cc pmt|cc payment|card pmt)\b/.test(text)
 };
};
 // Credit-card settlements are transfers, not new purchases or merchant
 // refunds. Enforce this again at the statement engine boundary so an
 // imported provisional type cannot distort the bill calculation.
const cardActivity=t=>['expense','refund'].includes(t?.type)&&
 !['card_payment','internal_transfer'].includes(t?.accountingKind)&&
 !t?.pairedTransactionId;
// A connected card's historical purchases are always read-only. Its future
// purchases/payment obligations cannot enter the forecast until configured.
const ready=(rule,card,accounts=[])=>Boolean(rule&&card&&credit(card)&&
 date(rule.billingEndDate||rule.lastStatementClose)&&
 date(rule.billingStartDate||rule.lastStatementClose)&&
 date(rule.nextPaymentDate)&&date(rule.nextDueDate||rule.nextPaymentDate)&&
 ['statement','full','minimum','fixed'].includes(rule.method||'statement')&&
 (rule.autopayEnabled===false||
  accounts.some(a=>String(a.id)===String(rule.fromAccountId)&&cash(a))));
// Plaid transactions provide amounts, but not a reliable issuer due date or
// funding account on their own. Only independently paired checking→card
// settlements can establish a provisional recurring checking debit.
function inferPayment(card,accounts,records,asOf){
 const same=(t,a)=>{
  const key=String(t.accountId||t.account||'');
  if(key===String(a.id))return true;
  const found=accounts.filter(x=>x.name===key||x.transactionAccount===key);
  return found.length===1&&String(found[0].id)===String(a.id);
 };
 const posted=new Map(records.filter(t=>t?.id&&!t.pending).map(t=>[String(t.id),t]));
 const matches=[];
 for(const t of records){
  if(!t||t.pending||t.type!=='transfer'||t.accountingKind!=='card_payment'||
   t.cashDirection!=='out'||!t.pairedTransactionId||!date(t.date)||t.date>asOf)continue;
  const other=posted.get(String(t.pairedTransactionId));
  if(!other||other.type!=='transfer'||other.cashDirection!=='in'||
   !same(other,card)||Math.abs(Number(other.amount)-Number(t.amount))>.011)continue;
  const from=accounts.find(a=>cash(a)&&same(t,a));
  if(from)matches.push({date:t.date,amount:Number(t.amount),fromAccountId:String(from.id)});
 }
 const groups=new Map();
 for(const p of matches){
  const key=p.fromAccountId;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(p);
 }
 const recent=[...groups.entries()].map(([id,rows])=>{
  const payments=[...rows].sort((a,b)=>a.date.localeCompare(b.date));
  const last=payments.at(-1),before=payments.at(-2),
   daysBetween=before?Math.round((Date.parse(last.date)-Date.parse(before.date))/86400000):null;
  return {id,payments,last,interval:daysBetween};
 }).filter(g=>g.payments.length>=2&&g.interval>=26&&g.interval<=36&&
  (Date.parse(asOf)-Date.parse(g.last.date))/86400000<=48)
 .sort((a,b)=>b.last.date.localeCompare(a.last.date));
 const net=(from,to)=>{
  let total=0,count=0;
  for(const t of records)if(same(t,card)&&t.date>=from&&t.date<=to&&
   cardActivity(t)){
    total+=(t.type==='refund'?-1:1)*Number(t.amount||0);count++;
  }
  return {amount:round(Math.max(0,total)),count};
 };
 const lastThirty=net(shift(asOf,-29),asOf);
 const result={cardId:String(card.id),cardName:card.name,
  observedCharges:lastThirty.amount,observedCount:lastThirty.count,
  evidence:recent[0]?.payments.length||0};
 if(recent.length!==1)return {...result,eligible:false,
  reason:recent.length>1?'Payments appear to use multiple funding accounts':
   'No reliable pair of monthly checking-to-card payments was found'};
 const match=recent[0],debt=Number(card.current);
 if(card.current==null||!Number.isFinite(debt)||debt<=0)
  return {...result,eligible:false,reason:'Current bank card balance is unavailable; confirm the account before forecasting a payment'};
 // A date passing without a posted bank payment cannot advance the series.
 const next=plus(match.last.date,1);
 return {...result,eligible:true,fromAccountId:match.id,
  fromName:accounts.find(a=>String(a.id)===match.id)?.name||match.id,
  nextPaymentDate:next,lastPaymentDate:match.last.date,
  reason:'Estimated from posted card charges and recurring matched bank transfers'};
}
function build(snapshot,records=[],expected=[],predictions={},options={}){
 const asOf=String(snapshot.asOf||''),days=options.days||90,through=shift(asOf,days);
 const postingDate=typeof options.effectiveDate==='function'?options.effectiveDate:d=>d;
 const nextBusiness=from=>{
  let d=shift(from,1);
  while(typeof options.bankBusinessDay==='function'?!options.bankBusinessDay(d):
   [0,6].includes(new Date(d+'T12:00:00Z').getUTCDay()))d=shift(d,1);
  return d;
 };
 const overdueSince=shift(asOf,-90);
 // Today is not overdue. Earlier unpaid statement withdrawals remain on
 // the current CALENDAR day (including weekends); only the original
 // scheduled due date is adjusted for bank holidays/weekends.
 const expectedWithdrawal=due=>due<asOf?asOf:postingDate(due);
 if(!date(asOf))throw Error('Missing as-of date');
 const accounts=snapshot.accounts||[],byId=new Map(accounts.map(a=>[String(a.id),a]));
 // A confirmed recurring purchase still present after bank reconciliation
 // can post later today, including a missed bill carried to this snapshot.
 const stillExpected=t=>t.date>asOf||t.date===asOf&&t.source==='user-recurring'&&t.type==='expense';
 const cards=predictions.paymentRules||{},bills=predictions.paymentBills||[];
 const plans=[],billEvents=[],obligations=[],warnings=[],warningActions=[],statements=[],historyStatements=[],suppressedExpectedIds=[],
  cardEstimates=[],paymentDetails=[],pendingPaymentMatches=[];
 // Keep near-term payment anomalies visible without repeating the same
 // long-range scenario for every future billing cycle. Cycle-level evidence
 // remains preserved on each statement for a detailed audit.
 const overbalanceWarnings=new Map();
 for(const card of accounts.filter(credit))
  if(!ready(cards[card.id],card,accounts)){
   const candidate=cards[card.id]?{
    cardId:String(card.id),cardName:card.name,eligible:false,
    reason:'Saved card payment settings are incomplete; finish or remove them in Settings'
   }:inferPayment(card,accounts,records,asOf);
   cardEstimates.push(candidate);
   if(candidate.eligible){
    // An observed payment rhythm suggests a tentative date, NOT an amount.
    // Include only individual posted charges, refunds and dated forecasts.
    const own=t=>String(t.accountId||t.account||'')===String(card.id)||
     String(t.accountId||t.account||'')===String(card.name);
    const entries=(rows,start,end,postedOnly)=>rows.filter(t=>own(t)&&
     t.date>=start&&t.date<=end&&cardActivity(t)&&
     (postedOnly?!t.pending&&t.date<=asOf:stillExpected(t))).map(t=>({
      id:String(t.id||''),date:t.date,merchant:String(t.merchant||t.description||'Card transaction'),
      type:t.type,amount:round(Number(t.amount)),source:postedOnly?'posted':'scheduled'
     })).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
    for(let when=candidate.nextPaymentDate,n=0;when<=through;when=plus(when,1),n++){
     if(when<overdueSince)continue;
     const from=shift(plus(candidate.lastPaymentDate,n),1),
      actual=entries(records,from,when,true),
      scheduled=entries(expected,from,when,false),
      raw=round([...actual,...scheduled].reduce((v,t)=>v+
       (t.type==='refund'?-Number(t.amount):Number(t.amount)),0));
     const debt=Number(card.current),
      chargeDelta=scheduled.reduce((v,t)=>v+(t.type==='refund'?-t.amount:t.amount),0),
      maxAvailable=round(Math.max(0,debt+chargeDelta));
     // The current card balance already includes posted activity.
     // Avoid scheduling a transfer larger than observed debt plus dated charges.
     const amount=round(Math.max(0,n===0?Math.min(raw,maxAvailable):raw));
     if(!(amount>0))continue;
     // An inferred card-payment series also needs checking-first
     // reconciliation. The last fully paired payment may be a month old
     // while the newly posted checking ACH debit is waiting for its issuer
     // credit. Only clear a uniquely attributable, settled cash debit.
     const possiblePosted=records.filter(t=>{
      if(!t||!t.id||t.pending||t.pairedTransactionId||
       t.cashDirection!=='out'||!(Number(t.amount)>0)||
       !date(t.date)||t.date>asOf||t.date<=candidate.lastPaymentDate||
       Math.abs((Date.parse(t.date)-Date.parse(when))/86400000)>7)return false;
      const from=accounts.find(a=>String(a.id)===candidate.fromAccountId);
      if(!from)return false;
      const key=String(t.accountId||t.account||'');
      const aliases=accounts.filter(a=>String(a.name)===key||
       String(a.transactionAccount||'')===key);
      if(key!==String(from.id)&&
       !(aliases.length===1&&String(aliases[0].id)===String(from.id)))return false;
      const named=accounts.filter(credit).filter(a=>cardNameEvidence(t,a)),
       uniquelyNamed=named.length===1&&String(named[0].id)===String(card.id);
      if(named.length&&!uniquelyNamed)return false;
      const classified=t.type==='transfer'&&t.accountingKind==='card_payment';
      const narrative=cardPaymentNarrative(t);
      if(!classified&&!(narrative.paymentLanguage&&!narrative.loanOrOtherBill&&
       (uniquelyNamed||narrative.explicitCardLabel)))return false;
      // Generic card-payment labels cannot be attached to one of several
      // cards on the same day without issuer evidence. Require a close amount
      // when the payee is not named, even if bank classification says card.
      if(!uniquelyNamed){
       if(accounts.filter(credit).length!==1)return false;
       if(Math.abs(Number(t.amount)-amount)>Math.max(5,amount*.05))return false;
      }
      return true;
     });
     if(possiblePosted.length===1){
      warnings.push(card.name+': checking-side card payment posted before the issuer credit matched; the estimated withdrawal for '+when+' is not predicted again.');
      continue;
     }
     const id='card-history-estimate|'+card.id+'|'+when;
     plans.push({id,fromAccountId:candidate.fromAccountId,toAccountId:String(card.id),
      anchorDate:expectedWithdrawal(when),
      ...(when<=asOf?{originalDueDate:when,_unpostedEstimated:true,_overdueFrom:when}:{}),
      amount,frequency:'once',
      merchant:card.name+' Credit-card payment (transaction-based)',
      origin:'card-history-estimate',status:'estimated',
      amountEstimate:'transaction-based'});
     paymentDetails.push({id,cardId:String(card.id),cardName:card.name,
      fromAccountId:candidate.fromAccountId,withdrawalDate:expectedWithdrawal(when),
      periodStart:from,periodEnd:when,periodSource:'inferred-payment-window',
      method:'statement',amount,calculated:round(Math.max(0,raw)),
      postedTransactions:actual,predictedTransactions:scheduled,
      confirmed:false,periodComplete:false,pendingExcluded:records.filter(t=>
       own(t)&&t.pending&&t.date>=from&&t.date<=when).length,
      caveat:'Payment dates are inferred from linked bank transfers; the issuer statement closing date is not known. '+
       'Only posted charges and specifically dated predictions are counted.'});
    }
    if(!paymentDetails.some(p=>p.cardId===String(card.id))){
     candidate.eligible=false;
     candidate.reason='A recurring payment date was found, but no identifiable posted or scheduled card transactions support an amount';
     warnings.push(card.name+': payment timing is inferred, but no posted or specifically scheduled charges justify a checking withdrawal. Review card billing dates.');
    }else warnings.push(card.name+': transaction-based card payment uses only posted purchases and dated forecasts. Confirm payment and statement dates in Settings.');
   }else warnings.push(card.name+': credit-card setup required; no checking withdrawal can be predicted yet. '+
    candidate.reason+'. Set payment dates and funding account in Settings.');
  }
 const settled=new Map(records.filter(t=>t&&t.id).map(t=>[String(t.id),t]));
 const matchesAccount=(row,account)=>{
  const key=String(row.accountId||row.account||''),id=String(account.id);
  if(key===id)return true;
  const aliases=accounts.filter(a=>String(a.name)===key||String(a.transactionAccount||'')===key);
  return aliases.length===1&&aliases[0].id===id;
 };
 // Suggestions are read-only evidence, not settled payments. We search both
 // the configured funding account and the issuer, but never promote an
 // unpaired credit, generic descriptor or split into a paid checking debit.
 const paymentDifferenceSuggestions=(from,card,due,cycleClose,difference,known)=>{
  if(!(difference>.01)||!from||!card)return [];
  const counted=new Set();
  for(const p of known){
   counted.add(String(p.id));
   const original=settled.get(String(p.id));
   if(original?.pairedTransactionId)counted.add(String(original.pairedTransactionId));
  }
  const creditAccounts=accounts.filter(credit);
  const plausible=records.filter(t=>{
   if(!t||!t.id||!date(t.date)||t.date>asOf||t.date<=cycleClose||
      Math.abs((Date.parse(t.date)-Date.parse(due))/86400000)>10||
      !Number.isFinite(Number(t.amount))||Number(t.amount)<=0||
      counted.has(String(t.id))||counted.has(String(t.pairedTransactionId||'')))return false;
   const onCash=matchesAccount(t,from),onCard=matchesAccount(t,card);
   if(!onCash&&!onCard)return false;
   const narrative=cardPaymentNarrative(t);
   if(narrative.loanOrOtherBill)return false;
   if(onCash){
    if(t.cashDirection!=='out')return false;
    const named=creditAccounts.filter(c=>cardNameEvidence(t,c));
    if(named.length&&!(named.length===1&&String(named[0].id)===String(card.id)))return false;
    return t.type==='transfer'&&t.accountingKind==='card_payment'||
     narrative.paymentLanguage&&(narrative.explicitCardLabel||named.length===1);
   }
   return t.cashDirection==='in'&&
    (t.type==='transfer'&&t.accountingKind==='card_payment'||
     narrative.paymentLanguage&&t.type==='refund');
  }).map(t=>({
   ids:[String(t.id)],date:t.date,amount:round(t.amount),pending:Boolean(t.pending),
   side:matchesAccount(t,from)?'Funding account':'Credit card',
   name:String(t.merchant||t.description||'Payment-like transaction'),
   reason:matchesAccount(t,from)?
    'Possible separate checking withdrawal; issuer link not confirmed':
    'Possible issuer-side credit; checking withdrawal not confirmed'
  })).sort((a,b)=>Number(a.pending)-Number(b.pending)||
   Math.abs(Date.parse(a.date)-Date.parse(due))-
    Math.abs(Date.parse(b.date)-Date.parse(due))||a.date.localeCompare(b.date));
  // Show exact delta matches first. Two separate checking-side withdrawals
  // may also explain a split, but a card credit and checking debit describe
  // the same transfer and must NEVER be added together.
  const exact=plausible.filter(p=>Math.abs(p.amount-difference)<.011)
   .map(p=>({...p,kind:'single'}));
  const cashRows=plausible.filter(p=>p.side==='Funding account');
  const splits=[];
  for(let i=0;i<cashRows.length;i++)for(let j=i+1;j<cashRows.length;j++){
   const a=cashRows[i],b=cashRows[j];
   if(Math.abs(round(a.amount+b.amount)-difference)>.011)continue;
   splits.push({ids:[...a.ids,...b.ids],date:a.date+' / '+b.date,
    amount:round(a.amount+b.amount),pending:a.pending||b.pending,
    side:'Funding account',name:a.name+' + '+b.name,kind:'split',
    reason:'Two possible checking withdrawals total the difference; both need confirmation'});
  }
  return [...exact,...splits].slice(0,3);
 };
 // Only actual, reconciled transfers between the chosen funding account and
 // the particular card qualify as actual card payments. Amounts need not equal
 // our estimate (which may not include unplanned charges or account credits).
 const actualSettlements=(from,card)=>{
  if(!from||!card)return [];
  const postedCash=t=>t&&!t.pending&&t.type==='transfer'&&
   t.accountingKind==='card_payment'&&t.cashDirection==='out'&&
   Number(t.amount)>0&&date(t.date)&&t.date<=asOf;
  const postedIssuer=t=>t&&!t.pending&&t.type==='transfer'&&
   t.accountingKind==='card_payment'&&t.cashDirection==='in'&&
   Number(t.amount)>0&&date(t.date)&&t.date<=asOf&&
   accounts.some(a=>credit(a)&&matchesAccount(t,a));
  const close=(a,b)=>Math.abs(Number(a.amount)-Number(b.amount))<.011&&
   Math.abs(Date.parse(a.date)-Date.parse(b.date))<=5*86400000;
  // Reconciled counterpart IDs are authoritative. Some Plaid imports retain
  // both unmistakable settlement legs but no pair ID. Recover only a globally
  // unique, equal-dollar cash/card pair; never infer from a payee or due date
  // alone, or attach a checking debit to the wrong connected card.
  const candidates=records.filter(t=>postedCash(t)&&matchesAccount(t,from));
  const issuers=records.filter(postedIssuer);
  return candidates.flatMap(t=>{
   if(t.pairedTransactionId){
    const other=settled.get(String(t.pairedTransactionId));
    return other&&postedIssuer(other)&&matchesAccount(other,card)&&
     Math.abs(Number(t.amount)-Number(other.amount))<.011?
     [{id:String(t.id),date:t.date,amount:round(t.amount)}]:[];
   }
   const credits=issuers.filter(x=>!x.pairedTransactionId&&close(t,x));
   if(credits.length!==1||!matchesAccount(credits[0],card))return [];
   const debits=records.filter(x=>!x.pairedTransactionId&&postedCash(x)&&
    accounts.some(a=>cash(a)&&matchesAccount(x,a))&&close(x,credits[0]));
   return debits.length===1?
    [{id:String(t.id),date:t.date,amount:round(t.amount),exactUnpaired:true}]:[];
  }).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 };

 // Card issuers can report their credit after checking already shows the
 // completed withdrawal. A unique posted checking debit must not be forecast
 // again, even when its card-side entry has not yet paired with it.
 const unpairedByCycle=new Map();
 for(const row of records){
  if(!row||!row.id||row.pending||row.pairedTransactionId||
     row.cashDirection!=='out'||!(Number(row.amount)>0)||
     !date(row.date)||row.date>asOf)continue;
  // The real bank adapter can label an ACH card debit as a purchase when the
  // institution uses PMT/EPAY instead of "payment". Treat an explicit
  // card-payment descriptor as evidence even before accounting pairs the
  // issuer credit. Never promote a generic merchant expense or loan payment.
  const namedCards=accounts.filter(credit).filter(card=>cardNameEvidence(row,card));
  const {paymentLanguage,loanOrOtherBill,explicitCardLabel}=cardPaymentNarrative(row);
  const categorizedCardPayment=row.type==='transfer'&&row.accountingKind==='card_payment';
  const namedCardPayment=paymentLanguage&&!loanOrOtherBill&&
   (namedCards.length>0||explicitCardLabel);
  if(!categorizedCardPayment&&!namedCardPayment)continue;
  const candidates=[];
  for(const [cardId,rule] of Object.entries(cards)){
   const card=byId.get(String(cardId)),from=byId.get(String(rule.fromAccountId||'')),
    closingDay=Number(rule.closingDay),lastClose=String(rule.billingEndDate||rule.lastStatementClose||'');
   if(!ready(rule,card,accounts)||rule.autopayEnabled===false||
      !from||!cash(from)||!matchesAccount(row,from)||
      !Number.isInteger(closingDay)||closingDay<1||closingDay>31||
      rule.nextPaymentDate<=lastClose)continue;
   for(let n=0;n<=Math.ceil(days/28)+2;n++){
    const due=plus(rule.nextPaymentDate,n);
    if(due>through)break;
    const cycleClose=n===0?lastClose:closeFor(plus(lastClose,n).slice(0,7),closingDay);
    if(row.date>cycleClose&&
       Math.abs((Date.parse(row.date)-Date.parse(due))/86400000)<=7)
     candidates.push({cardId:String(cardId),due});
   }
  }
  if(!candidates.length)continue;
  // If a debit names an issuer, never assign it to a different connected
  // card merely because that card has a nearby due date.
  const eligible=namedCards.length?candidates.filter(c=>namedCards.some(card=>
    String(card.id)===c.cardId)):candidates;
  if(eligible.length!==1)continue;
  const target=eligible[0],key=target.cardId+'|'+target.due;
  if(!unpairedByCycle.has(key))unpairedByCycle.set(key,[]);
  unpairedByCycle.get(key).push({...row,issuerMatched:namedCards.length===1&&
   String(namedCards[0].id)===target.cardId});
 }
 // Two indistinguishable posted debits cannot clear one card obligation.
 const oneSidedSettlements=new Map([...unpairedByCycle.entries()]
  .filter(([,rows])=>rows.length===1&&
   // If issuer credits are present but ambiguous, this is NOT checking-only
   // proof. Leave the source unresolved rather than clearing the wrong card.
   !records.some(t=>t&&!t.pending&&!t.pairedTransactionId&&
    t.type==='transfer'&&t.cashDirection==='in'&&
    t.accountingKind==='card_payment'&&
    accounts.some(a=>credit(a)&&matchesAccount(t,a))&&date(t.date)&&
    Math.abs(Number(t.amount)-Number(rows[0].amount))<.011&&
    Math.abs(Date.parse(t.date)-Date.parse(rows[0].date))<=5*86400000))
  .map(([key,rows])=>[key,{id:String(rows[0].id),date:rows[0].date,
   amount:round(rows[0].amount),checkingOnly:true,
   issuerMatched:Boolean(rows[0].issuerMatched)}]));
 for(const [id,rule] of Object.entries(cards)){
  const card=byId.get(id),from=byId.get(String(rule.fromAccountId||''));
  const autopay=rule.autopayEnabled!==false;
  if(!ready(rule,card,accounts)){
   warnings.push((card?.name||'Credit card')+': complete statement dates, payment date and payment method in Settings');continue;
  }
  const postedPayments=actualSettlements(from,card);
  if(!card||!credit(card)){warnings.push('A configured credit card is not connected');continue}
  if(autopay&&(!from||!cash(from))){
   warnings.push(card.name+': select the checking/savings account paying this card');continue;
  }
  const explicit=Boolean(rule.billingStartDate&&rule.billingEndDate);
  const lastClose=String(explicit?rule.billingEndDate:rule.lastStatementClose||'');
  const anchorStart=explicit?String(rule.billingStartDate):
   shift(closeFor(plus(lastClose,-1).slice(0,7),rule.closingDay),1);
  if(!date(lastClose)||!date(anchorStart)||!date(rule.nextPaymentDate)||
   !date(rule.nextDueDate||rule.nextPaymentDate)||
   !Number.isInteger(Number(rule.closingDay))||Number(rule.closingDay)<1||Number(rule.closingDay)>31||
   (!explicit&&!validAmount(rule.lastStatementBalance))){
   warnings.push(card.name+': billing dates or next payment dates need confirmation');continue;
  }
  if(!autopay)warnings.push(card.name+': statement is estimated, but no automatic withdrawal is scheduled. Choose a payment account if this card is paid from checking.');
  const method=rule.method||'statement',hasIssued=validAmount(rule.lastStatementBalance);
  if(!['statement','full','minimum','fixed'].includes(method)||
    method==='minimum'&&!validAmount(rule.minimumAmount)||
    method==='fixed'&&!validAmount(rule.fixedAmount)){
   warnings.push(card.name+': invalid card payment method');continue;
  }
  if(rule.nextPaymentDate<=lastClose){
   warnings.push(card.name+': next autopay must follow the billing-period end');continue;
  }
  // Prior periods are reconstructed from settled card activity, not called
  // verified bank-issued statements. Retrieved history may be incomplete and
  // does not reveal carried balances, interest or adjustments reliably.
  for(let n=-6;n<=0;n++){
   const close=n===0?lastClose:closeFor(plus(lastClose,n).slice(0,7),rule.closingDay);
   if(close>asOf)continue;
   const start=n===0?anchorStart:
    shift(closeFor(plus(lastClose,n-1).slice(0,7),rule.closingDay),1);
   const entries=records.filter(t=>matchesAccount(t,card)&&
    t.date>=start&&t.date<=close&&cardActivity(t));
   const purchases=round(entries.filter(t=>t.type==='expense').reduce((sum,t)=>sum+Number(t.amount),0));
   const refunds=round(entries.filter(t=>t.type==='refund').reduce((sum,t)=>sum+Number(t.amount),0));
   historyStatements.push({cardId:id,cardName:card.name,periodStart:start,periodEnd:close,
    purchases,refunds,netActivity:round(purchases-refunds),count:entries.length,
    issuedBalance:n===0&&validAmount(rule.lastStatementBalance)?round(rule.lastStatementBalance):null,
    source:'Reconstructed from available posted card transactions'});
  }
  // Past cycles can inform review, but never inflate a payment with averages.
  let plannedCardPayments=0,unreconciledOverdue=false;
  // The statement is calculated from the *card's own* settled purchases and
  // refunds during each billing cycle, plus future explicitly predicted charges.
  // An account balance is not itself a statement balance (it may carry debt).
  for(let n=0;n<=Math.ceil(days/28)+2;n++){
   const due=plus(rule.nextPaymentDate,n),actualDue=plus(String(rule.nextDueDate||rule.nextPaymentDate),n);
   if(due>through)break;
   if(due<overdueSince)continue;
   const cycleClose=n===0?lastClose:closeFor(plus(lastClose,n).slice(0,7),rule.closingDay);
   const cycleStart=n===0?anchorStart:
    shift(closeFor(plus(lastClose,n-1).slice(0,7),rule.closingDay),1);
   const matchesCard=t=>matchesAccount(t,card);
   const cycleRows=records.filter(t=>matchesCard(t)&&
    t.date>=cycleStart&&t.date<=cycleClose&&t.date<=asOf&&
    cardActivity(t));
   const purchases=round(cycleRows.filter(t=>t.type==='expense')
    .reduce((sum,t)=>sum+Number(t.amount),0));
   const refunds=round(cycleRows.filter(t=>t.type==='refund')
    .reduce((sum,t)=>sum+Number(t.amount),0));
   const bankPurchases=round(purchases-refunds);
   const pendingRows=records.filter(t=>matchesCard(t)&&t.pending&&
    t.date>=cycleStart&&t.date<=cycleClose&&cardActivity(t));
   const predictedRows=expected.filter(t=>matchesCard(t)&&t.date>=cycleStart&&
    t.date<=cycleClose&&stillExpected(t)&&cardActivity(t));
   const futureCharges=round(predictedRows.reduce((sum,t)=>
    sum+(t.type==='refund'?-Number(t.amount):Number(t.amount)),0));
   const calculated=round(Math.max(0,bankPurchases+futureCharges));
    // Posted activity is an exact bank-ledger sum, distinct from both the
   // projection for a not-yet-closed period and the issued card statement.
   const actualPeriodNet=round(bankPurchases);
   const periodComplete=cycleClose<=asOf;
   const postedTransactions=cycleRows.map(t=>({
    id:String(t.id||''),date:t.date,merchant:String(t.merchant||t.description||'Card transaction'),
    type:t.type,amount:round(Number(t.amount))
   })).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
   const predictedTransactions=predictedRows.map(t=>({
    id:String(t.id||''),date:t.date,merchant:String(t.merchant||'Scheduled card transaction'),
    type:t.type,amount:round(Number(t.amount)),source:t.source||'scheduled',
    recurringRuleId:t.ruleId||t.recurringRuleId||null
   })).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
   // Only a user-confirmed ISSUED amount after closing supersedes the
   // posted-and-scheduled transaction sum.
   const confirmedFirst=n===0&&hasIssued&&cycleClose<=asOf;
   // Compare like-for-like issued and reconstructed statement periods.
   // A provider balance is usable only with its issue date and matching
   // due date; account current debt is NOT an issued statement balance.
   const issuer=card.liabilities||card.statement||{};
   const issueDate=String(issuer.last_statement_issue_date||issuer.lastStatementIssueDate||'');
   const issuerDue=String(issuer.next_payment_due_date||issuer.nextPaymentDueDate||'');
   const issuerRaw=issuer.last_statement_balance??issuer.lastStatementBalance;
   const issueLag=date(issueDate)?
    Math.round((Date.parse(issueDate)-Date.parse(cycleClose))/86400000):null;
   const issuerMatches=n===0&&periodComplete&&validAmount(issuerRaw)&&
    issueLag!==null&&issueLag>=0&&issueLag<=5&&
    (!date(issuerDue)||issuerDue===actualDue);
   const reference=issuerMatches?round(Number(issuerRaw)):
    confirmedFirst?round(Number(rule.lastStatementBalance)):null;
   const statementReconciliation={
    status:reference===null?'no-period-matched-issued-amount':
     cycleRows.length===0?'history-not-covered':
     Math.abs(reference-calculated)>.011?'difference':'matched',
    source:issuerMatches?'issuer-reported':confirmedFirst?'user-entered':null,
    sourceAmount:reference,calculated,periodStart:cycleStart,periodEnd:cycleClose,
    difference:reference===null?null:round(reference-calculated),
    observedTransactions:cycleRows.length
   };
   if(reference!==null&&cycleRows.length&&Math.abs(reference-calculated)>.011){
    const message=card.name+': '+(issuerMatches?'issuer-reported':'entered issued')+
     ' statement '+reference.toFixed(2)+' differs from identified card activity '+
     calculated.toFixed(2)+' for '+cycleStart+' to '+cycleClose+
     ' (difference '+Math.abs(round(reference-calculated)).toFixed(2)+
     '). Check missing purchases, credits, fees and prior balances before changing payment.';
    warnings.unshift(message);
    warningActions.push({message,kind:'card-statement-difference',
     cardId:id,periodEnd:cycleClose,difference:round(reference-calculated),
     signature:[cycleStart,cycleClose,reference.toFixed(2),calculated.toFixed(2),
      statementReconciliation.source].join('|')});
   }
   if(issuerMatches&&confirmedFirst&&
      Math.abs(Number(rule.lastStatementBalance)-Number(issuerRaw))>.011){
    warnings.unshift(card.name+': issuer-reported and saved issued statement amounts disagree for '+
     cycleClose+'. Verify the saved amount; Ledger did not change the forecast automatically.');
   }
   const statementAmount=round(confirmedFirst?Number(rule.lastStatementBalance):calculated);
   // Full current balance means the modeled card debt that would exist at
   // withdrawal, including forecast charges up to that date, minus any earlier
   // planned card payments. It is not a bank-issued payoff quotation.
   const futureToDue=round(expected.filter(t=>matchesCard(t)&&stillExpected(t)&&
    t.date<=due&&cardActivity(t)).reduce((sum,t)=>
    sum+(t.type==='refund'?-Number(t.amount):Number(t.amount)),0));
   const currentDebt=Number(card.current);
   const fullAmount=Number.isFinite(currentDebt)&&card.current!==null&&card.current!==undefined?
    round(Math.max(0,currentDebt+futureToDue-plannedCardPayments)):null;
   const requestedAmount=round(method==='statement'?statementAmount:
    method==='full'?(fullAmount??0):
    method==='minimum'?Number(rule.minimumAmount):Number(rule.fixedAmount));
   // The observed card balance already includes posted bank activity; dated
   // future card purchases add to it, while earlier modeled payments reduce it.
   // An unverified *estimated statement* must not create a negative card debt
   // simply because a prior period contains more transactions than remain owed.
   // Never silently cap an owner-entered issued, fixed or minimum obligation:
   // those require issuer confirmation rather than an invented payment change.
   const estimatedOverpayment=fullAmount!==null&&
    requestedAmount>fullAmount+.011;
   const limitEstimated=estimatedOverpayment&&method==='statement'&&!confirmedFirst&&
    due>asOf&&!unreconciledOverdue;
   const amount=limitEstimated?round(Math.max(0,fullAmount)):requestedAmount;
   if(method==='full'&&fullAmount===null){
    warnings.push(card.name+': full balance needs a current bank-reported card balance');continue;
   }
   const confidence=confirmedFirst?'User-entered issued statement':
    'Estimated from available card purchases, refunds and scheduled charges';
   if(due>actualDue&&autopay)warnings.push(card.name+': planned checking withdrawal '+due+
    ' falls after the due date '+actualDue);
   if(n===0&&!cycleRows.length&&!predictedRows.length&&!confirmedFirst)
    warnings.push(card.name+': no settled card transactions found in '+cycleStart+' to '+
     cycleClose+'. Verify the bank history before using this estimate.');
   // Plaid posting date is factual; nextPaymentDate is only the user's
   // configured future withdrawal date, not a bank-confirmed scheduled debit.
   const postedForCycle=autopay?postedPayments.filter(t=>
    t.date>cycleClose&&
    Math.abs((Date.parse(t.date)-Date.parse(due))/86400000)<=7):[];
   const checkingOnly=oneSidedSettlements.get(id+'|'+due);
   // Generic card-payment descriptors require a close amount as well as
   // an unambiguous date/account. A named issuer may pay a different sum.
   const safelyAttributed=checkingOnly&&(checkingOnly.issuerMatched||
    Math.abs(checkingOnly.amount-amount)<=Math.max(5,amount*.05));
   if(safelyAttributed&&!postedForCycle.length)postedForCycle.push(checkingOnly);
   if(safelyAttributed&&postedForCycle.some(t=>t.checkingOnly))
    warnings.push(card.name+': checking withdrawal posted, but its card credit is not yet matched. Verify the card credit when it arrives.');
   // One matching posted payment is enough to require reconciliation. Never
   // schedule the full amount again when part/all may already have been paid.
   const paid=postedForCycle.length>0;
   if(!paid&&estimatedOverpayment){
    const message=card.name+': '+(limitEstimated?'limited':'review')+
     ' a projected card payment '+requestedAmount.toFixed(2)+
     ' against modeled available card debt '+fullAmount.toFixed(2)+
     ' for '+actualDue+'. Confirm issuer balance and missing card activity.';
    const group=overbalanceWarnings.get(id)||{count:0,cardName:card.name,firstHiddenCycle:null};
    group.count++;
    if(group.count<=2){
     warnings.push(message);
     warningActions.push({message,kind:'card-payment-overbalance',
      cardId:id,periodEnd:cycleClose,difference:round(requestedAmount-fullAmount),
      signature:[cycleClose,requestedAmount.toFixed(2),fullAmount.toFixed(2),
       confirmedFirst?'issued':'estimated',method].join('|')});
    }else if(!group.firstHiddenCycle)group.firstHiddenCycle=cycleClose;
    overbalanceWarnings.set(id,group);
   }

   // An earlier overdue statement may be reconciled later by the canonical
   // bank-match pass. Until then its planned payment is still counted in this
   // engine, so subtracting it from current card debt a second time would
   // produce a falsely low payment cap for the following statement.
   if(due<asOf&&!paid)unreconciledOverdue=true;
   const postedPaymentTotal=round(postedForCycle.reduce((n,t)=>n+t.amount,0));
   // A bank payment is authoritative even when it differs from Ledger's
   // reconstructed statement estimate. Variance alone is not an unpaid bill.
   // Only an entered, already-issued FULL statement with a smaller recorded
   // settlement justifies a balance-check reminder (not bank approval).
   const issuedShortfall=paid&&confirmedFirst&&method==='statement'&&
    postedPaymentTotal+.011<amount;
   if(issuedShortfall){
    const message=card.name+': bank-recorded payment '+postedPaymentTotal.toFixed(2)+
     ' is below the entered issued statement amount '+amount.toFixed(2)+
     '. Check with the issuer whether any balance remains; the bank payment is unchanged.';
    warnings.push(message);
    // Suggested matches are advisory; they never create additional payments.
    warningActions.push({message,kind:'card-payment-difference',
     cardId:id,periodEnd:cycleClose,
     signature:[amount.toFixed(2),postedPaymentTotal.toFixed(2),
      ...postedForCycle.map(p=>String(p.id)+'@'+p.date+':'+p.amount.toFixed(2)).sort()].join('|'),
     difference:round(amount-postedPaymentTotal),
     suggestions:paymentDifferenceSuggestions(from,card,due,cycleClose,
      round(amount-postedPaymentTotal),postedForCycle)});
   }
   // A pending transfer is provisional, not posted. Suppress a second debit
   // only if the bank-reported available balance covers every pending outflow
   // and exactly one hold belongs to this card and expected installment.
   const pendingOutflows=autopay&&from?records.filter(t=>t.pending&&
    matchesAccount(t,from)&&Number(t.amount)>0&&
    (t.type==='expense'||t.type==='transfer'&&t.cashDirection==='out')):[];
   const pendingTotal=pendingOutflows.reduce((sum,t)=>sum+Number(t.amount),0);
   const availableHold=from&&from.current!=null&&from.available!=null&&
    Number.isFinite(Number(from.current))&&Number.isFinite(Number(from.available))&&
    Number(from.current)-Number(from.available)+.01>=pendingTotal&&pendingTotal>0;
   const candidates=pendingOutflows.filter(t=>t.type==='transfer'&&
    t.accountingKind==='card_payment'&&t.cashDirection==='out'&&
    date(t.date)&&t.date<=asOf&&Math.abs((Date.parse(t.date)-Date.parse(due))/86400000)<=7&&
    Math.abs(Number(t.amount)-amount)<=Math.max(.01,amount*.02));
   const pendingReserved=Boolean(!paid&&availableHold&&candidates.length===1);
   if(pendingReserved)pendingPaymentMatches.push({
    id:'autopay|'+id+'|'+due,accountId:from.id,cardId:id,
    bankId:String(candidates[0].id),status:'pending',reservedInAvailable:true
   });
   const recentPostedPayment=postedPayments[0]||null;
   // A uniquely matched pending bank debit fulfills this installment for
   // Statements just as posted cash does; retain its distinct settlement
   // state for display and audit, without inventing a posted card credit.
   const recordedPayment=paid?postedForCycle[0]:pendingReserved?candidates[0]:null;
   const paymentStatus=paid?'posted':pendingReserved?'pending':'expected';
   const statement={id:'autopay|'+id+'|'+due,
    cardId:id,cardName:card.name,fromAccountId:from?.id||null,
    fromName:from?.name||'No autopay source',periodStart:cycleStart,periodEnd:cycleClose,
    dueDate:actualDue,scheduledPaymentDate:due,withdrawalDate:expectedWithdrawal(due),closingDate:cycleClose,amount,
    statementBalance:statementAmount,bankPurchases,purchases,refunds,
    actualPeriodNet,periodComplete,statementReconciliation,postedTransactions,predictedTransactions,
    estimatedCharges:futureCharges,pendingExcluded:0,
    method,confidence,confirmed:confirmedFirst,estimated:!confirmedFirst,
    historicalAverage:null,fullBalanceEstimate:fullAmount,
    ...(estimatedOverpayment?{requestedPaymentAmount:requestedAmount,
     modeledPaymentLimit:fullAmount,estimatedPaymentLimited:limitEstimated}:{}),
    autopayEnabled:autopay,alreadyPaid:paid||pendingReserved,paymentStatus,
    ...(pendingReserved?{pendingReserved:true,pendingPaymentAmount:round(candidates[0].amount)}:{}),
    actualPayments:postedForCycle,
    actualPaymentAmount:recordedPayment?(paid?postedPaymentTotal:round(recordedPayment.amount)):0,
    actualPaymentDate:recordedPayment?.date||null,
    lastPostedPayment:recentPostedPayment,observedCount:cycleRows.length,scheduledCount:predictedRows.length,
    incompleteFuture:cycleClose>asOf};
   statements.push(statement);
   // A statement preview exists even when autopay is disabled. Only a
   // confirmed full-statement autopay rule schedules a checking withdrawal.
   if(amount>0&&autopay&&!paid&&!pendingReserved){
    const plan={id:'autopay|'+id+'|'+due,fromAccountId:from.id,toAccountId:id,
     anchorDate:expectedWithdrawal(due),
     ...(due<asOf?{originalDueDate:due,_unpostedEstimated:true,_overdueFrom:due}:{}),
     amount,frequency:'once',status:'scheduled',origin:'card-autopay',
     merchant:card.name+' Credit-card payment (autopay)',amountEstimate:confirmedFirst?null:'estimated-statement'};
    plans.push(plan);
    paymentDetails.push({id:plan.id,cardId:id,cardName:card.name,
     fromAccountId:from.id,scheduledPaymentDate:due,withdrawalDate:expectedWithdrawal(due),
     periodStart:cycleStart,periodEnd:cycleClose,periodSource:'configured-statement',
     method,amount,calculated,statementReconciliation,postedTransactions,predictedTransactions,
     confirmed:confirmedFirst,issuedAmount:confirmedFirst?Number(rule.lastStatementBalance):null,
     periodComplete,pendingExcluded:pendingRows.length,
     caveat:method==='statement'?'This statement estimate uses identified posted and scheduled card activity only.':
      'The selected payment method changes the transfer amount; identified card activity remains separately visible.'});
    plannedCardPayments=round(plannedCardPayments+amount);
    obligations.push({id:plan.id,date:expectedWithdrawal(due),amount,fromAccountId:from.id,
     merchant:card.name+' autopay',kind:'card_payment',confidence,cardId:id});
   }
  }
 }
 for(const [cardId,group] of overbalanceWarnings){
  if(group.count<=2)continue;
  const additional=group.count-2;
  const message=group.cardName+': '+additional+
   ' additional future card-payment cycles exceed modeled debt. See the individual statements before confirming payment amounts.';
  warnings.push(message);
  warningActions.push({message,kind:'card-payment-overbalance',
   cardId,periodEnd:group.firstHiddenCycle,
   signature:'grouped|'+group.firstHiddenCycle+'|'+additional});
 }
 for(const b of bills){
  if(b.enabled===false)continue;
  const account=byId.get(String(b.fromAccountId||'')),amount=Number(b.amount);
  if(!account||!cash(account)||!date(b.date)||!(amount>0)||!Number.isFinite(amount)){
   warnings.push((b.name||'Scheduled bill')+': valid funding account, date and amount required');continue;
  }
  for(let n=0;n<13;n++){
   const due=b.frequency==='monthly'?plus(b.date,n):n===0?b.date:null;
   if(!due||due>through)break;
   if(due<asOf)continue;
   const label=String(b.name||'Automatic payment').trim();
   // One mortgage is one checking withdrawal, even when the owner calls the
   // saved bill "Mortgage" and Plaid calls it "Home Mortgage ACH" or "PENNYMAC".
   // Reconcile by funding account, date proximity and mortgage semantics.
   const normalized=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
   const mortgage=s=>/\b(?:mortgage|mtg|home\s+loan|pennymac|loandepot|newrez|shellpoint|mr\s+cooper)\b/i.test(String(s||''));
   const sameMerchant=expected.filter(t=>t.type==='expense'&&matchesAccount(t,account)&&
    Math.abs(Date.parse(t.date)-Date.parse(due))<=6*86400000&&
    (normalized(t.merchant)===normalized(label)||mortgage(t.merchant)&&mortgage(label)));
   if(sameMerchant.length===1){
    if(Math.abs(Number(sameMerchant[0].amount)-amount)<.011)continue;
    // When bank history and the owner disagree on the bill amount, use one
    // owner-entered estimate and flag the disagreement for confirmation.
    if(sameMerchant[0].id)suppressedExpectedIds.push(String(sameMerchant[0].id));
    warnings.push(label+': entered amount differs from the bank-derived recurring estimate for '+due+'. Review before relying on the projected balance.');
   }else if(sameMerchant.length>1){
    warnings.push(label+': multiple competing predicted withdrawals near '+due+'; review for duplicates');
   }
   const e={id:'bill|'+b.id+'|'+due,accountId:account.id,account:account.name,
    type:'expense',amount,date:due,merchant:label,category:b.category||'Housing',source:'owner-bill',
    frequency:b.frequency,billId:b.id,cadence:b.frequency==='monthly'?'monthly':null};
   billEvents.push(e);
   obligations.push({id:e.id,date:postingDate(due),amount,fromAccountId:account.id,merchant:label,
    kind:'automatic_bill',confidence:'entered schedule / amount estimate'});
  }
 }
 return {plans,billEvents,suppressedExpectedIds,...(pendingPaymentMatches.length?{pendingPaymentMatches}:{}),obligations:obligations.sort((a,b)=>a.date.localeCompare(b.date)),warnings,warningActions,statements,
  cardEstimates,paymentDetails,historyStatements:historyStatements.slice().sort((a,b)=>b.periodEnd.localeCompare(a.periodEnd))};
}
// Previews and Upcoming must start at the first outstanding billing cycle.
// A posted previous payment remains in statement history, not the next bill.
function upcomingStatementsForCard(statements,cardId,asOf,count=2){
 return (Array.isArray(statements)?statements:[])
  .filter(s=>String(s.cardId)===String(cardId)&&!s.alreadyPaid&&
   date(s.withdrawalDate)&&s.withdrawalDate>=asOf)
  .sort((a,b)=>a.withdrawalDate.localeCompare(b.withdrawalDate)||
   String(a.dueDate||'').localeCompare(String(b.dueDate||'')))
  .slice(0,count);
}
const api={build,plus,closeFor,ready,inferPayment,statementPeriodFor,upcomingStatementsForCard};
root.HouseholdPaymentObligations=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
