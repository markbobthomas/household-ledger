'use strict';
// Private first daily server-issued forecast, compared only with an observed
// balance on the exact target day and using the same account and balance basis.
const horizons=[7,14,30,60,90];
const dayMs=86400000;
const cents=value=>Number.isFinite(value)&&Number.isSafeInteger(Math.round(value*100))?Math.round(value*100):null;
function observe(history=[],accounts,date){
 const cutoff=new Date(Date.parse(date)-365*dayMs).toISOString().slice(0,10);
 const retained=history.filter(row=>row.date>=cutoff&&row.date!==date);
 for(const a of accounts){
  if(a.subtype!=='checking'||a.type!=='depository')continue;
  const previous=history.find(row=>row.date===date&&row.id===a.id);
  retained.push({...previous,date,id:a.id,current:cents(a.current),available:cents(a.available)});
 }
 return retained;
}
function issue(history,ready){
 if(!ready?.bundle.projection.household.complete)return history;
 const projection=ready.bundle.projection;
 let changed=false;
 const next=history.map(row=>{
  if(row.date!==ready.asOf||row.targets)return row;
  const account=projection.accounts.find(a=>a.id===row.id);
  if(!account?.valid||account.balanceStatus!=='fresh')return row;
  const basis=account.openingAvailable===null?'current':'available';
  if(row[basis]===null||row[basis]!==cents(basis==='current'?account.openingCurrent:account.openingAvailable))return row;
  const targets=horizons.map(days=>{
   const point=account.series[days];
   return {days,date:point?.date,value:cents(point?.balance),currentValue:cents(point?.currentBalance)};
  });
  if(targets.some(t=>!t.date||t.value===null))return row;
  changed=true;
  return {...row,basis,targets};
 });
 return changed?next:history;
}
function summary(history=[],accountId){
 const rows=history.filter(row=>row.id===accountId);
 const actuals=new Map(rows.map(r=>[r.date,r]));
 return horizons.map(days=>{
  let count=0,total=0,absolute=0,issued=0;
  let attributed=0,currentErrorTotal=0,availabilityErrorTotal=0;
  for(const row of rows){
   const target=row.targets?.find(t=>t.days===days);
   if(!target)continue;
   issued++;
   const observation=actuals.get(target.date);
   const actual=observation?.[row.basis];
   if(!Number.isSafeInteger(actual))continue;
   const error=target.value-actual;
   count++;total+=error;absolute+=Math.abs(error);
   // The change in the current/available gap can be isolated without
   // guessing which individual purchase or deposit caused the residual.
   if(Number.isSafeInteger(target.currentValue)&&Number.isSafeInteger(observation.current)){
    const currentError=target.currentValue-observation.current;
    attributed++;
    currentErrorTotal+=currentError;
    availabilityErrorTotal+=error-currentError;
   }
  }
  return {days,issued,count,meanError:count?total/count/100:null,meanAbsoluteError:count?absolute/count/100:null,
   attributed,meanCurrentError:attributed?currentErrorTotal/attributed/100:null,
   meanAvailabilityError:attributed?availabilityErrorTotal/attributed/100:null};
 });
}
module.exports={observe,issue,summary};
