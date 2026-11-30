'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../planner.js'),'utf8');
const from=source.indexOf('function legacyReviewKey('),to=source.indexOf('function updateReviewTabCount(',from);
assert.ok(from>=0&&to>from,'Use the actual recommendation matching and active Review queue');

const accounts=[{id:'checking',name:'Checking',accountType:'checking'}];
const saved=(key,merchant,amount,frequency='monthly',id='old')=>({
 key,merchant,accountId:'checking',type:'expense',amount,frequency,
 lastDate:'2026-08-05',occurrences:3,
 examples:[{id,date:'2026-08-05',amount,merchant}]
});
let candidates=[],prefs={predictions:{}};
const context={
 state:()=>prefs,activeAccounts:()=>accounts,
 window:{
  HouseholdPlannerHistory:{
   recommendedRepeating:()=>candidates,guessFrequency:()=>null
  },
  HouseholdPlannerTransactions:{historicalScheduleMatches:()=>[]}
 },
 model:{categoryReviewQueue:()=>({transactions:[],plans:[]})},
 reviewCatalogSave:Promise.resolve(),savePlanning:()=>Promise.resolve()
};
vm.runInNewContext(source.slice(from,to)+'\nthis.reviewQueue=reviewQueue;this.legacyReviewKey=legacyReviewKey;',context);
const estimate=(seriesKey,merchant,amount,ids,frequency='monthly')=>({
 seriesKey,merchant,amount,accountId:'checking',type:'expense',
 cadence:frequency,historicalIds:ids,date:'2026-12-05'
});
const bundle=(rows)=>({rows:[],overduePayments:[],
 recurrenceMigration:{approvedOnly:false,legacySeries:rows}});
const check=rows=>context.reviewQueue(bundle(rows),{asOf:'2026-11-30',accounts});

const old=saved('fixed-amount-60','Fictional Internet',60);
prefs.predictions.repeatingRecommendations={[old.key]:old};
prefs.predictions.repeatingRecommendationDecisions={[old.key]:'ignored'};
candidates=[{...saved('variable-amount','Fictional Internet',64,'monthly','new'),
 lastDate:'2026-11-05'}];
const internet=estimate('series|internet|monthly','Fictional Internet',64,['new']);
let q=check([internet]);
assert.equal(q.outstanding,0,'A previously ignored single pattern stays ignored after ALL sample IDs and amount change');
assert.equal(q.legacyIgnored.length,1);
assert.equal(q.legacyPending.length,0);
assert.equal(q.legacyIgnored[0].owner.key,old.key,'Reuses uniquely identified previous decision');
assert.equal(prefs.predictions.repeatingRecommendationDecisions[context.legacyReviewKey(internet.seriesKey)],
 'ignored','Migrate old ignored recommendation to stable future-stream key');
assert.equal(q.pending.length,0,'No duplicate newly keyed suggestion is counted');
assert.equal(q.recommendations.filter(r=>r.status==='pending').length,0);

const salaryA=estimate('series|payroll|phase-a','Fictional Payroll',3100,['p-a-new'],'every-4-weeks');
const salaryB=estimate('series|payroll|phase-b','Fictional Payroll',3200,['p-b-new'],'every-4-weeks');
const keyA=context.legacyReviewKey(salaryA.seriesKey),keyB=context.legacyReviewKey(salaryB.seriesKey);
prefs={predictions:{
 repeatingRecommendations:{},
 repeatingRecommendationDecisions:{[keyA]:'ignored'}
}};
candidates=[
 {...saved('pay-a-new','Fictional Payroll',3100,'every-4-weeks','p-a-new'),type:'income'},
 {...saved('pay-b-new','Fictional Payroll',3200,'every-4-weeks','p-b-new'),type:'income'}
];
salaryA.type=salaryB.type='income';
q=check([salaryA,salaryB]);
assert.equal(q.legacyIgnored.length,1,'Ignored A paycheck phase stays ignored across a refresh');
assert.equal(q.legacyIgnored[0].auto.seriesKey,salaryA.seriesKey);
assert.equal(q.legacyPending.length,1,'Independent B paycheck still needs review');
assert.equal(q.legacyPending[0].auto.seriesKey,salaryB.seriesKey);
assert.equal(q.outstanding,1,'The visible badge excludes A but not independent B');
assert.equal(prefs.predictions.repeatingRecommendationDecisions[keyB],undefined,
 'Do not silently ignore a different payroll phase');
prefs.predictions.repeatingRecommendationDecisions[keyB]='ignored';
q=check([salaryA,salaryB]);
assert.equal(q.outstanding,0,'Ignoring both distinct streams clears the badge');
delete prefs.predictions.repeatingRecommendationDecisions[keyA];
q=check([salaryA,salaryB]);
assert.equal(q.outstanding,1,'Undoing one stream restores exactly one task');
console.log('PASS persisted ignored recurring identity across changed samples; preserve independent payroll phase and active totals');
