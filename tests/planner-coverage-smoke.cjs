'use strict';
const assert=require('node:assert/strict');
global.document={addEventListener(){}};
const C=require('../planner-coverage.js');
const date='2026-10-21',accounts=[
 {id:'checking',name:'Checking',type:'depository'},
 {id:'other',name:'Savings',type:'depository'},
 {id:'visa',name:'Household Visa',mask:'4321',type:'credit'}
];
const day=(iso,n)=>{const d=new Date(iso+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const historic=[];
for(const m of ['2026-07','2026-08','2026-09','2026-10'])
 historic.push({date:m+'-02',type:'expense',amount:2590,merchant:'Home Mortgage ACH',accountId:'checking'});
for(const d of ['2026-08-07','2026-08-21','2026-09-04','2026-09-18','2026-10-02','2026-10-16'])
 historic.push({date:d,type:'income',amount:3100,merchant:'ACME Employer',accountId:'checking'});
for(const m of ['2026-07','2026-08','2026-09'])
 historic.push({date:m+'-09',type:'expense',amount:650,merchant:'Auto Insurance',accountId:'checking'});
const ledger=[
 {kind:'event',type:'expense',date:'2026-11-02',merchant:'Home Mortgage ACH',accountId:'checking',amount:2590},
 {kind:'event',type:'expense',date:'2026-12-02',merchant:'Home Mortgage ACH',accountId:'checking',amount:2590},
 {kind:'event',type:'income',date:'2026-10-30',merchant:'ACME Employer',accountId:'checking',amount:3100},
 {kind:'event',type:'income',date:'2026-11-13',merchant:'ACME Employer',accountId:'checking',amount:3100},
 {kind:'event',type:'income',date:'2026-11-27',merchant:'ACME Employer',accountId:'checking',amount:3200},
 {kind:'event',type:'income',date:'2026-12-11',merchant:'ACME Employer',accountId:'checking',amount:3100},
 {kind:'movement',date:'2026-11-05',fromAccountId:'checking',toAccountId:'visa',
  amount:900,merchant:'Household Visa autopay',origin:'card-autopay'},
 {kind:'movement',date:'2026-12-05',fromAccountId:'checking',toAccountId:'visa',
  amount:800,merchant:'Household Visa autopay',origin:'card-autopay'},
 {kind:'event',type:'expense',date:'2026-11-09',merchant:'Auto Insurance',accountId:'checking',amount:650},
 {kind:'event',type:'expense',date:'2026-12-09',merchant:'Auto Insurance',accountId:'checking',amount:650}
];
const rule={billingStartDate:'2026-09-01',billingEndDate:'2026-09-30',
 nextPaymentDate:'2026-11-05',nextDueDate:'2026-11-05',method:'statement',
 fromAccountId:'checking',autopayEnabled:true};
const opts={snapshot:{asOf:date},chosen:accounts[0],accounts,days:60,
 prefs:{paymentRules:{visa:rule}},ready:()=>true,bundle:{
 ledger,rows:historic,payments:{statements:[]}
}};
const get=(result,id,key)=>result.rows.find(r=>r.id===id).cells.find(c=>c.month===key);
const normal=C.analyze(opts);
// Pending transactions are financially observed the same as posted for monthly
// coverage; keeping their provider status must not mark a paid bill as missing.
const pendingCoverage=C.analyze({...opts,bundle:{...opts.bundle,
 rows:historic.map(row=>({...row,pending:true}))}});
for(const month of ['2026-11','2026-12'])
 for(const item of ['mortgage','income','other-bills'])
  assert.equal(get(pendingCoverage,item,month).status,get(normal,item,month).status,
   'Pending bank history retains '+item+' coverage in '+month);
assert.equal(normal.months.length,3,'60 days spans partial October, all November, part of December');
assert.deepEqual(normal.months.map(m=>m.full),[false,true,false]);
for(const month of ['2026-11','2026-12']){
 for(const row of ['mortgage','income','card|visa','other-bills'])
  assert.equal(get(normal,row,month).status,'covered',row+' must be predicted in '+month);
}
assert.equal(get(normal,'mortgage','2026-10').status,'na',
 'A payment due October 2 is not missing from an October 22 onward forecast');
assert.equal(get(normal,'card|visa','2026-10').status,'na');
assert.equal(get(normal,'income','2026-10').status,'covered',
 'Existing biweekly payroll correctly projects one upcoming October paycheck');
assert.ok(C.render(normal).includes('Household Visa ••4321'));
assert.match(C.render(normal),/Major payments/);
const withoutCard=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:ledger.filter(x=>x.date!=='2026-12-05')}});
assert.equal(get(withoutCard,'card|visa','2026-11').status,'covered');
assert.equal(get(withoutCard,'card|visa','2026-12').status,'missing',
 'A valid statement preview is not enough if the future debit is missing');
const withoutMortgage=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:ledger.filter(x=>!(x.type==='expense'&&x.date==='2026-12-02'))}});
assert.equal(get(withoutMortgage,'mortgage','2026-12').status,'missing',
 'When historical mortgage recurs monthly, one skipped future month must be exposed');
const withoutIncome=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:ledger.filter(x=>x.date!=='2026-11-27')}});
assert.equal(get(withoutIncome,'income','2026-11').status,'missing',
 'A second biweekly paycheck missing in a month must not be passed by one paycheck');
const withoutInsurance=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:ledger.filter(x=>x.date!=='2026-11-09')}});
assert.equal(get(withoutInsurance,'other-bills','2026-11').status,'missing',
 'Known non-mortgage major repeating bills are checked as well');
const duplicateMortgage=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:ledger.concat([{kind:'event',type:'expense',date:'2026-11-03',
 merchant:'Home Mortgage ACH',accountId:'checking',amount:2590}])}});
assert.equal(get(duplicateMortgage,'mortgage','2026-11').status,'review',
 'Duplicate mortgage predicted in one month should be flagged');
const notConfigured=C.analyze({...opts,prefs:{paymentRules:{}},ready:()=>false});
assert.equal(get(notConfigured,'card|visa','2026-11').status,'setup');
const autopayOff=C.analyze({...opts,prefs:{paymentRules:{visa:{...rule,autopayEnabled:false}}},
 bundle:{...opts.bundle,ledger:ledger.filter(x=>x.toAccountId!=='visa')},
 ready:()=>true});
assert.equal(get(autopayOff,'card|visa','2026-11').status,'setup',
 'Autopay off with no future manual movement cannot be counted as a checking debit');
const manualPlan=C.analyze({...opts,prefs:{paymentRules:{visa:{...rule,autopayEnabled:false}}},
 ready:()=>true});
assert.equal(get(manualPlan,'card|visa','2026-11').status,'covered',
 'A real manually entered linked card withdrawal still counts as a projected payment');
assert.match(C.render(manualPlan),/Household Visa/);
assert.equal(get(normal,'card|visa','2026-11').items[0].merchant,'Household Visa autopay',
 'Card receipt detail identifies the exact payment source, not a generic Payment label');
const otherSource=C.analyze({...opts,prefs:{paymentRules:{visa:{...rule,fromAccountId:'other'}}},
 bundle:{...opts.bundle,ledger:ledger.map(x=>x.toAccountId==='visa'?{...x,fromAccountId:'other'}:x)}});
assert.equal(get(otherSource,'card|visa','2026-11').status,'external',
 'Payment from savings is real but not included in selected checking curve');
const paidAlready=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:ledger.filter(x=>x.date!=='2026-11-05'),
 payments:{statements:[{cardId:'visa',withdrawalDate:'2026-11-05',alreadyPaid:true,
  actualPaymentAmount:900,actualPaymentDate:'2026-10-20'}]}}});
assert.equal(get(paidAlready,'card|visa','2026-11').status,'posted',
 'Do not schedule a duplicate withdrawal for a reconciled posted card payment');
const unknownMortgage=C.analyze({...opts,bundle:{...opts.bundle,rows:historic.filter(r=>!r.merchant.includes('Mortgage')),
 ledger:ledger.filter(r=>!r.merchant.includes('Mortgage'))}});
assert.equal(get(unknownMortgage,'mortgage','2026-11').status,'unknown',
 'No evidence must not turn an unknown mortgage into a confident check mark');
// Real source often has a different future merchant label than the historical
// ACH. If that dated withdrawal is in Predictions, never say it is absent.
const renamed=ledger.map(e=>e.merchant==='Home Mortgage ACH'?
 {...e,merchant:'Lender Autodraft',_forecastOriginalMerchant:'Home Mortgage ACH'}:e);
const renamedForecast=C.analyze({...opts,bundle:{...opts.bundle,ledger:renamed}});
for(const month of ['2026-11','2026-12']){
 assert.equal(get(renamedForecast,'mortgage',month).status,'covered',
  'Edited mortgage payee labels must still link through the originating mortgage stream');
}
const unlinked=ledger.map(e=>e.merchant==='Home Mortgage ACH'?
 {...e,merchant:'Autodraft Servicing Co'}:e);
const amountMatched=C.analyze({...opts,bundle:{...opts.bundle,ledger:unlinked}});
for(const month of ['2026-11','2026-12']){
 const cell=get(amountMatched,'mortgage',month);
 assert.equal(cell.status,'review',
  'A unique amount/date-matched mortgage-looking debit is present: review identity, not missing');
 assert.match(cell.detail,/not missing from the balance/i);
 assert.equal(cell.items[0].merchant,'Autodraft Servicing Co');
}
const projectionEvents=ledger.filter(e=>e.kind==='event').map(e=>({...e,kind:
 e.type==='expense'?'expense':'income'}));
const authoritative=C.analyze({...opts,bundle:{...opts.bundle,ledger:ledger.filter(e=>
 e.merchant!=='Home Mortgage ACH'),projection:{events:projectionEvents}}});
assert.equal(get(authoritative,'mortgage','2026-11').status,'covered',
 'Coverage must use the same projected account events displayed in Predictions');
const moved=ledger.map(e=>e.merchant==='Home Mortgage ACH'?
 {...e,accountId:'other'}:e);
const anotherBank=C.analyze({...opts,bundle:{...opts.bundle,ledger:moved},
 chosen:accounts[0],prefs:{paymentRules:{visa:rule}}});
assert.equal(get(anotherBank,'mortgage','2026-11').status,'review',
 'An account mismatch requires review rather than claiming the mortgage is entirely missing');
assert.match(get(anotherBank,'mortgage','2026-11').detail,/Savings/);
const onFunding=C.analyze({...opts,bundle:{...opts.bundle,ledger:moved},
 chosen:accounts[1],prefs:{paymentRules:{visa:rule}}});
assert.equal(get(onFunding,'mortgage','2026-11').status,'covered',
 'Switching to the actual mortgage funding account shows the planned payment');
const classifiedActual={...historic[0],merchant:'Servicer ACH-32',
 description:'Monthly mortgage principal & interest'};
const classification=C.analyze({...opts,bundle:{...opts.bundle,
 rows:[...historic.filter(r=>r.merchant!=='Home Mortgage ACH'),classifiedActual],
 ledger:ledger.map(e=>e.merchant==='Home Mortgage ACH'?{...e,merchant:'Servicer ACH-32'}:e)}});
assert.notEqual(get(classification,'mortgage','2026-11').status,'missing',
 'Mortgage identification also consults bank transaction descriptions, not merchant name alone');
// Mortgage checking must use the SAME outgoing cash movements as Predictions.
// A linked transfer to a connected non-credit account is still a dated cash
// withdrawal, including when an ACH was labeled transfer instead of expense.
const mortgageTransfers=[
 {kind:'movement',id:'loan-nov',date:'2026-11-02',fromAccountId:'checking',toAccountId:'other',
  amount:2590,merchant:'Home Mortgage ACH'},
 {kind:'movement',id:'loan-dec',date:'2026-12-02',fromAccountId:'checking',toAccountId:'other',
  amount:2590,merchant:'Home Mortgage ACH'}
];
const projectedTransfers=mortgageTransfers.flatMap(p=>[
 {...p,kind:'transfer_out',type:'transfer',accountId:'checking',transferGroupId:p.id},
 {...p,kind:'transfer_in',type:'transfer',accountId:'other',transferGroupId:p.id}
]);
const transferMortgage=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:mortgageTransfers,projection:{events:projectedTransfers}}});
for(const m of ['2026-11','2026-12']){
 assert.equal(get(transferMortgage,'mortgage',m).status,'covered',
  'A mortgage outgoing transfer must count as a projected mortgage debit');
 assert.equal(get(transferMortgage,'mortgage',m).items[0].amount,2590);
}
const missingTransfer=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:mortgageTransfers.filter(p=>p.date!=='2026-12-02'),
 projection:{events:projectedTransfers.filter(e=>e.date!=='2026-12-02')}}});
assert.equal(get(missingTransfer,'mortgage','2026-11').status,'covered');
assert.equal(get(missingTransfer,'mortgage','2026-12').status,'missing',
 'A truly missing mortgage payment in December must still be flagged');
const renamedTransfer=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:mortgageTransfers.map(p=>({...p,merchant:'Lender ACH'})),
 projection:{events:projectedTransfers.map(p=>({...p,merchant:'Lender ACH',sourceMerchant:'Home Mortgage ACH'}))}}});
assert.equal(get(renamedTransfer,'mortgage','2026-11').status,'covered',
 'An ACH transfer renamed for display must match its actual source merchant');
const unlinkedTransfer=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:mortgageTransfers.map(p=>({...p,merchant:'Servicer Debit',amount:3000})),
 projection:{events:projectedTransfers.map(p=>({...p,merchant:'Servicer Debit',sourceMerchant:null,amount:3000}))}}});
assert.equal(get(unlinkedTransfer,'mortgage','2026-11').status,'review',
 'A plausible mortgage-size cash debit is present: classify as review, not missing');
const ambiguousTransfers=C.analyze({...opts,bundle:{...opts.bundle,projection:{events:[
 ...projectedTransfers.filter(x=>x.date==='2026-12-02'),
 {kind:'expense',type:'expense',accountId:'checking',date:'2026-11-03',
  merchant:'ACH Debit A',amount:2590},
 {kind:'expense',type:'expense',accountId:'checking',date:'2026-11-04',
  merchant:'ACH Debit B',amount:2590}
 ]},ledger:[]}});
assert.equal(get(ambiguousTransfers,'mortgage','2026-11').status,'review',
 'Multiple comparable withdrawals need review rather than a false missing warning');
const postedLate=[...historic.filter(x=>!x.merchant.includes('Mortgage')),
 ...historic.filter(x=>x.merchant.includes('Mortgage')&&x.date<'2026-10'),
 {date:'2026-10-19',type:'expense',amount:2590,merchant:'Home Mortgage ACH',accountId:'checking'}];
const userScheduled=C.analyze({...opts,bundle:{...opts.bundle,rows:postedLate},
 prefs:{...opts.prefs,futureRecurringRules:[{
  id:'explicit-home-loan',originalAccountId:'checking',accountId:'checking',
  type:'expense',merchant:'Mortgage',anchorDate:'2026-11-02',frequency:'monthly',amount:2590
 }]}});
assert.equal(get(userScheduled,'mortgage','2026-11').status,'covered',
 'User confirmed next payment date should outrank potentially different historic posting dates');
assert.equal(get(userScheduled,'mortgage','2026-12').status,'covered');
const creditOnly=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:[],projection:{events:[{kind:'transfer_out',type:'transfer',
  date:'2026-11-02',amount:2590,accountId:'checking',toAccountId:'visa',
  merchant:'Home Mortgage ACH',transferGroupId:'linked-card'}]}}});
assert.equal(get(creditOnly,'mortgage','2026-11').status,'missing',
 'An internal transfer to a credit card must not satisfy a mortgage even if mislabeled');

// A real lender can have an opaque Plaid descriptor with no 'mortgage'
// keyword or recognized category. Never keep reporting unverified after the
// owner identifies the existing recurring series in Summary.
const opaque=[
 {kind:'event',type:'expense',date:'2026-11-03',amount:2570,
  merchant:'ACH AUTO DEBIT 00421',sourceMerchant:'ACH AUTO DEBIT 00421',
  accountId:'checking',seriesKey:'series|loan|monthly'},
 {kind:'event',type:'expense',date:'2026-12-03',amount:2570,
  merchant:'ACH AUTO DEBIT 00421',sourceMerchant:'ACH AUTO DEBIT 00421',
  accountId:'checking',seriesKey:'series|loan|monthly'},
 {kind:'event',type:'expense',date:'2026-11-07',amount:1700,
  merchant:'Rent second property',accountId:'checking',seriesKey:'series|rent'},
 {kind:'event',type:'expense',date:'2026-12-07',amount:1700,
  merchant:'Rent second property',accountId:'checking',seriesKey:'series|rent'}
];
const noMortgageEvidence=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:opaque,rows:historic.filter(r=>r.merchant!=='Home Mortgage ACH')}});
assert.equal(get(noMortgageEvidence,'mortgage','2026-11').status,'unknown',
 'Unknown lender label must remain unverified until user identifies the mortgage');
const option=noMortgageEvidence.rows.find(r=>r.id==='mortgage')
 .choices.find(c=>c.identity.seriesKey==='series|loan|monthly');
assert.ok(option,'Summary provides the exact future recurring series for one-click identification');
const savedSource={checking:option.identity};
const identified=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:opaque,rows:historic.filter(r=>r.merchant!=='Home Mortgage ACH')},
 prefs:{...opts.prefs,mortgageCoverageRules:savedSource}});
assert.equal(get(identified,'mortgage','2026-11').status,'covered',
 'Identified mortgage recurring stream must show as included in November');
assert.equal(get(identified,'mortgage','2026-12').status,'covered',
 'The same forecast series in December is also covered without a second confirmation');
const changedLabel=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:opaque.map(e=>e.seriesKey==='series|loan|monthly'?
  {...e,merchant:'BANK PMT RENAMED',sourceMerchant:'NEW SOURCE'}:e),
 rows:historic.filter(r=>r.merchant!=='Home Mortgage ACH')},
 prefs:{...opts.prefs,mortgageCoverageRules:savedSource}});
assert.equal(get(changedLabel,'mortgage','2026-12').status,'covered',
 'Stable recurring ID survives renamed loan servicers');
const justOne=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:opaque.filter(e=>e.date!=='2026-12-03'),
 rows:historic.filter(r=>r.merchant!=='Home Mortgage ACH')},
 prefs:{...opts.prefs,mortgageCoverageRules:savedSource}});
assert.equal(get(justOne,'mortgage','2026-12').status,'missing',
 'Once identified, a truly missing mortgage month still produces a warning');
assert.equal(get(justOne,'mortgage','2026-11').status,'covered');
assert.equal(get(identified,'other-bills','2026-11').status,
 get(noMortgageEvidence,'other-bills','2026-11').status,
 'Mortgage identification never mutates other bill predictions or actual bank facts');
const linkedTransfer=projectedTransfers.map(e=>({...e,merchant:'LOAN AUTOPAY REF#091',
 sourceMerchant:'LOAN AUTOPAY REF#091',seriesKey:'recurring|loan-transfer'}));
const transferOwner=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:[],projection:{events:linkedTransfer},rows:historic.filter(r=>r.merchant!=='Home Mortgage ACH')}});
const transferOption=transferOwner.rows.find(r=>r.id==='mortgage').choices
 .find(c=>c.identity.seriesKey==='recurring|loan-transfer');
assert.ok(transferOption,'An outgoing linked mortgage cash transfer may be identified too');
const linkedSelected=C.analyze({...opts,bundle:{...opts.bundle,
 ledger:[],projection:{events:linkedTransfer},rows:historic.filter(r=>r.merchant!=='Home Mortgage ACH')},
 prefs:{...opts.prefs,mortgageCoverageRules:{checking:transferOption.identity}}});
assert.equal(get(linkedSelected,'mortgage','2026-11').status,'covered');
assert.equal(get(linkedSelected,'mortgage','2026-12').status,'covered');
assert.equal(JSON.stringify(opaque).includes('Mortgage'),false,
 'Identification never depends on a mortgage keyword');


// Learning applies to named forecast streams, not to bank history. Individual
// categories can include several recurring series; a missing phase stays missing.
const learnedEntries=[
 {kind:'event',type:'income',date:'2026-11-01',amount:3000,
  merchant:'Opaque Payroll ACH',sourceMerchant:'Opaque Payroll ACH',
  cadence:'every-4-weeks',seriesKey:'payroll|phase-A',accountId:'checking'},
 {kind:'event',type:'income',date:'2026-11-15',amount:3300,
  merchant:'Opaque Payroll ACH',sourceMerchant:'Opaque Payroll ACH',
  cadence:'every-4-weeks',seriesKey:'payroll|phase-B',accountId:'checking'},
 {kind:'event',type:'income',date:'2026-11-29',amount:3000,
  merchant:'Opaque Payroll ACH',sourceMerchant:'Opaque Payroll ACH',
  cadence:'every-4-weeks',seriesKey:'payroll|phase-A',accountId:'checking'},
 {kind:'event',type:'income',date:'2026-12-13',amount:3300,
  merchant:'Opaque Payroll ACH',sourceMerchant:'Opaque Payroll ACH',
  cadence:'every-4-weeks',seriesKey:'payroll|phase-B',accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-11-05',amount:950,
  merchant:'Bank ACH X',sourceMerchant:'Bank ACH X',cadence:'monthly',
  seriesKey:'card|visa-manual',accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-12-05',amount:950,
  merchant:'Bank ACH X',sourceMerchant:'Bank ACH X',cadence:'monthly',
  seriesKey:'card|visa-manual',accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-11-12',amount:240,
  merchant:'Electricity',cadence:'monthly',seriesKey:'utilities|pse',
  accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-12-12',amount:280,
  merchant:'Electricity',cadence:'monthly',seriesKey:'utilities|pse',
  accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-11-17',amount:320,
  merchant:'Auto Insurance',cadence:'monthly',seriesKey:'insurance|auto',
  accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-12-17',amount:320,
  merchant:'Auto Insurance',cadence:'monthly',seriesKey:'insurance|auto',
  accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-11-02',amount:2590,
  merchant:'Mortgage Loan',cadence:'monthly',seriesKey:'mortgage|identity',
  accountId:'checking'},
 {kind:'event',type:'expense',date:'2026-12-02',amount:2590,
  merchant:'Mortgage Loan',cadence:'monthly',seriesKey:'mortgage|identity',
  accountId:'checking'}
];
const emptyEvidence={...opts,bundle:{...opts.bundle,rows:[],
 ledger:learnedEntries},prefs:{paymentRules:{}}};
const candidateTest=C.analyze(emptyEvidence);
const categories=candidateTest.rows;
assert.ok(categories.find(r=>r.id==='income').choices.some(c=>c.identity.seriesKey==='payroll|phase-A'));
assert.ok(categories.find(r=>r.id==='income').choices.some(c=>c.identity.seriesKey==='payroll|phase-B'),
 'Two income phases must be separately selectable');
assert.ok(categories.find(r=>r.id==='card|visa').choices.some(c=>c.identity.seriesKey==='card|visa-manual'),
 'A recurring card withdrawal mislabeled as an expense can be identified as Visa');
assert.ok(categories.find(r=>r.id==='other-bills').choices.some(c=>c.identity.seriesKey==='insurance|auto'),
 'Bills can be selected even if historical repetition was not identified');
const assignment=(id)=>categories.find(r=>r.id===id).choices;
const bySeries=(row,series)=>assignment(row).find(c=>c.identity.seriesKey===series).identity;
const assignments={
 'income|checking':[
  bySeries('income','payroll|phase-A'),bySeries('income','payroll|phase-B')],
 'card|visa|checking':[bySeries('card|visa','card|visa-manual')],
 'other-bills|checking':[
  bySeries('other-bills','utilities|pse'),bySeries('other-bills','insurance|auto')]
};
const learnedMortgage={accountId:'checking',seriesKey:'mortgage|identity',ruleId:'',
 merchant:'mortgage loan',display:'Mortgage Loan'};
const learnedOpts={...emptyEvidence,prefs:{paymentRules:{},
 coverageAssignments:assignments,mortgageCoverageRules:{checking:learnedMortgage}}};
const learned=C.analyze(learnedOpts);
for(const m of ['2026-11','2026-12']){
 for(const row of ['income','card|visa','other-bills','mortgage'])
  assert.equal(get(learned,row,m).status,'covered',row+' learns all matching future streams in '+m);
}
assert.equal(get(learned,'income','2026-11').items.length,3,
 'Both independent payroll phases are included, not merged by payee');
assert.equal(get(learned,'other-bills','2026-11').items.length,2);
assert.ok(!learned.rows.find(r=>r.id==='other-bills').choices
 .some(c=>c.identity.seriesKey==='mortgage|identity'),
 'Already identified mortgage is excluded from other bill choices');
const phaseMissing=C.analyze({...learnedOpts,bundle:{...learnedOpts.bundle,
 ledger:learnedEntries.filter(e=>e.seriesKey!=='payroll|phase-A'||e.date!=='2026-11-29')}});
assert.equal(get(phaseMissing,'income','2026-11').status,'missing',
 'Learning retains separately expected A/B paychecks and flags missing second occurrence');
const billMissing=C.analyze({...learnedOpts,bundle:{...learnedOpts.bundle,
 ledger:learnedEntries.filter(e=>e.seriesKey!=='insurance|auto'||e.date!=='2026-12-17')}});
assert.equal(get(billMissing,'other-bills','2026-12').status,'missing',
 'After learning a monthly insurance payment, December cannot silently omit it');
const cardMissing=C.analyze({...learnedOpts,bundle:{...learnedOpts.bundle,
 ledger:learnedEntries.filter(e=>e.seriesKey!=='card|visa-manual'||e.date!=='2026-12-05')}});
assert.equal(get(cardMissing,'card|visa','2026-12').status,'missing',
 'An unrecognized credit-card withdrawal in the second month must be detected');
const noCategoryAssumptions=C.analyze(emptyEvidence);
assert.notEqual(get(noCategoryAssumptions,'card|visa','2026-11').status,'covered',
 'Merely seeing an obscure checking debit cannot imply the connected credit card is paid');
const originalEntries=JSON.stringify(learnedEntries);
C.analyze(learnedOpts);
assert.equal(JSON.stringify(learnedEntries),originalEntries,
 'Classification learning is entirely read-only and never edits recurring schedules or real transactions');

for(const n of [30,60,90,120,180,360]){
 const m=C.months(date,n);
 assert.ok(m.length>=1&&m.length<=13);
 assert.equal(m[0].start,'2026-10-22');
 assert.equal(m.at(-1).end,day(date,n));
}
assert.equal(JSON.stringify(opts.bundle.ledger),JSON.stringify(ledger),
 'Coverage audit never mutates bank facts or future ledger');
console.log('PASS month-by-month income, mortgage, credit card and major bill forecast coverage: missing, duplicated, paid, unconfigured, partial and external-account cases');
