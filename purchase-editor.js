/* Shared Full/Lite native purchase editor. No bank mutation or network access. */
(function(root,factory){const api=factory(root,root.HouseholdPurchaseAllocations);root.HouseholdPurchaseEditor=api;})(typeof globalThis==='object'?globalThis:this,function editorFactory(root,A){
 'use strict';
 const allowed=categories=>[...new Set(categories||[])].filter(c=>typeof c==='string'&&!['Uncategorized','Income','Transfer','Savings'].includes(c));
 const currency=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
 function create(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
 function button(text,action,cls){const b=create('button',text,cls);b.type='button';b.onclick=action;return b}
 function picker(categories,selected,label,onchange,placeholder){
  const select=create('select');select.setAttribute('aria-label',label);
  if(placeholder){const o=create('option',placeholder);o.value='';o.disabled=true;select.append(o)}
  for(const category of categories){const o=create('option',category);o.value=category;select.append(o)}
  select.value=selected||'';select.onchange=()=>onchange(select.value);return select;
 }
 function initial(total,categories,current,allocation){
  const original=allowed(categories),fallback=original.includes(current)?current:original[0];
  if(!fallback||original.length<2)throw Error('At least two spending categories are required');
  if(allocation?.amountCents===total&&Array.isArray(allocation.lines)){
   const grouped=new Map();let valid=true;
   for(const l of allocation.lines){
    if(!original.includes(l.category)||!Number.isSafeInteger(l.cents)||l.cents<0){valid=false;break}
    grouped.set(l.category,(grouped.get(l.category)||0)+l.cents);
   }
   const lines=[...grouped].map(([category,cents])=>({category,cents})).filter(l=>l.cents>0);
   if(valid&&lines.length>=2&&lines.reduce((sum,l)=>sum+l.cents,0)===total)
    return {amountCents:total,lines,remainder:lines.some(l=>l.category===allocation.remainder)?allocation.remainder:lines[0].category};
   if(valid&&lines.length===1&&lines[0].cents===total)
    return A.start(total,lines[0].category,original.find(c=>c!==lines[0].category));
  }
  return A.start(total,fallback,original.find(c=>c!==fallback));
 }
 let activeEditor=null;
 function dismissWithin(container){
  if(activeEditor&&container?.contains(activeEditor.panel))activeEditor.detach(false);
 }
 function open(options){
  const trigger=options.trigger,anchor=options.anchor||trigger;
  if(!anchor?.isConnected||!trigger?.isConnected)throw Error('An inline purchase editor requires a transaction anchor');
  if(activeEditor){
   const same=activeEditor.trigger===trigger&&activeEditor.panel.isConnected;
   if(activeEditor.panel.isConnected&&!activeEditor.close())return activeEditor.panel;
   if(activeEditor)activeEditor.detach(false);
   if(same)return null;
  }
  const categories=allowed(options.categories),total=options.amountCents;
  let draft=initial(total,categories,options.category,options.allocation),saving=false,removeMode=false;
  const panel=create('section',undefined,'purchase-split-inline');
  panel.dataset.purchaseSplitEditor='';panel.setAttribute('role','group');panel.setAttribute('aria-label','Split purchase');
  const suspended=(options.disableWhileOpen||[]).filter(Boolean).map(el=>({el,disabled:el.disabled}));
  const concealed=(options.hideWhileOpen||[]).filter(Boolean);
  const heading=create('h2',options.allocation||options.needsReview?'Edit purchase split':'Split purchase');
  const merchant=create('p',String(options.merchant||'Purchase')+' · '+currency(total),'purchase-split-merchant');
  const instruction=create('p','Set each amount. Only the remainder category adjusts.','purchase-split-help');
  const rows=create('div',undefined,'purchase-split-rows'),addRow=create('div',undefined,'purchase-split-add'),status=create('p','','purchase-split-status');
  status.setAttribute('role','status');
  const totalLabel=create('strong','Total '+currency(total),'purchase-split-total');
  const save=button('Save split',()=>submit(false),'purchase-split-primary'),cancel=button('Cancel',close,'purchase-split-secondary');
  const footer=create('div',undefined,'purchase-split-footer');footer.append(totalLabel,save,cancel);
  const bottom=create('div',undefined,'purchase-split-remove');
  panel.append(heading,merchant,instruction,rows,addRow,status,footer,bottom);
  let removedCategory=categories.includes(options.category)?options.category:categories[0];
  let controls=[];
  function detach(focus){
   const wasConnected=panel.isConnected;
   panel.remove();trigger.setAttribute('aria-expanded','false');
   for(const {el,disabled} of suspended)el.disabled=disabled;
   for(const el of concealed)el.classList.remove('purchase-split-concealed');
   if(activeEditor?.panel===panel)activeEditor=null;
   if(focus&&wasConnected&&trigger.isConnected)trigger.focus({preventScroll:true});
  }
  function close(){if(saving)return false;detach(true);return true}
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}});
  function update(){
   const invalid=controls.find(c=>c.invalid);
   for(const {category,range,value,choose,remove,isRemainder,invalid:bad} of controls){
    const line=draft.lines.find(l=>l.category===category),rem=draft.lines.find(l=>l.category===draft.remainder);
    if(!line||!rem)continue;
    if(!bad&&(isRemainder||document.activeElement!==value))value.value=(line.cents/100).toFixed(2);
    value.setAttribute('aria-invalid',String(!!bad));
    choose.disabled=!!invalid;
    remove.disabled=!!invalid||isRemainder||draft.lines.length<=2;
    if(range){range.max=String(Math.floor((line.cents+rem.cents)/100));range.value=String(Math.min(Math.floor((line.cents+rem.cents)/100),Math.floor(line.cents/100)))}
   }
   addRow.querySelectorAll('select').forEach(el=>{el.disabled=!!invalid});
   bottom.querySelectorAll('button').forEach(el=>{el.disabled=!!invalid});
   status.textContent=invalid?invalid.invalid:'';
   save.disabled=saving||!!invalid||!A.validate(draft,total,categories);
  }
  function render(){
   rows.replaceChildren();addRow.replaceChildren();bottom.replaceChildren();controls=[];
   if(removeMode){
    instruction.textContent='Use one category for the full purchase.';
    rows.append(picker(categories,removedCategory,'Single category',v=>{removedCategory=v}));
    save.textContent='Save single category';save.onclick=()=>submit(true);save.disabled=saving;
    bottom.append(button('Back to split',()=>{removeMode=false;render()},'purchase-split-secondary'));
    return;
   }
   instruction.textContent='Set each amount. Only the remainder category adjusts.';
   if(options.needsReview)instruction.textContent='The bank amount or a category changed. Recheck the split before saving. Previous allocations: '+(options.allocation?.lines||[]).map(l=>l.category+' '+currency(l.cents)).join('; ')+'.';
   save.textContent='Save split';save.onclick=()=>submit(false);
   // Presentation only: keep the automatic remainder after all adjustable lines.
   const ordered=draft.lines.filter(l=>l.category!==draft.remainder);
   ordered.push(draft.lines.find(l=>l.category===draft.remainder));
   for(const line of ordered){
    const name=line.category,isRemainder=name===draft.remainder,block=create('div',undefined,'purchase-split-row'),top=create('div',undefined,'purchase-split-line');
    const choose=picker(categories,name,'Category '+name,v=>{
      if(v!==name&&draft.lines.some(l=>l.category===v)){
       // Swap labels, not amounts, when the selected category already has a row.
       const swap=c=>c===name?v:c===v?name:c;
       draft={...draft,remainder:swap(draft.remainder),lines:draft.lines.map(l=>({...l,category:swap(l.category)}))};
      }else if(v!==name)draft=A.replace(draft,name,v);
      render();
     });
    const amount=create('div',undefined,'purchase-split-amount'),symbol=create('span','$'),value=create('input');
    symbol.setAttribute('aria-hidden','true');
    value.type='text';value.inputMode='decimal';value.value=(line.cents/100).toFixed(2);
    value.setAttribute('aria-label','Exact amount for '+name);
    value.readOnly=isRemainder;
    value.size=Math.max(6,Math.min(12,(total/100).toFixed(2).length));
    if(isRemainder){value.tabIndex=-1;amount.classList.add('purchase-split-amount-readonly')}
    amount.append(symbol,value);
    const control={category:name,value,choose,isRemainder,invalid:false,range:null,remove:null};
    if(!isRemainder){
     value.addEventListener('focus',()=>value.select());
     value.addEventListener('input',()=>{
      const raw=value.value.trim().replace(/^\./,'0.').replace(/\.$/,'');
      const cents=A.parseExact(raw);
      const current=draft.lines.find(l=>l.category===name),rem=draft.lines.find(l=>l.category===draft.remainder);
      if(cents===null)control.invalid='Enter a valid dollar amount for '+name+'.';
      else if(cents>current.cents+rem.cents)control.invalid='Amount for '+name+' cannot exceed '+currency(current.cents+rem.cents)+'.';
      else{draft=A.adjust(draft,name,cents);control.invalid=false}
      update();
     });
     value.addEventListener('blur',()=>{if(!control.invalid)value.value=(draft.lines.find(l=>l.category===name).cents/100).toFixed(2)});
     value.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(!control.invalid)value.blur()}});
    }
    const remove=button('×',()=>{draft=A.remove(draft,name);render()},'purchase-split-secondary purchase-split-x');
    remove.setAttribute('aria-label','Remove '+name);remove.disabled=isRemainder||draft.lines.length<=2;
    control.remove=remove;top.append(choose,amount,remove);block.append(top);
    let range=null;
    if(isRemainder){block.append(create('p','Automatic remainder','purchase-split-remainder'))}
    else{
     range=create('input');range.type='range';range.min='0';range.max=String(Math.floor(total/100));range.step='1';
     range.setAttribute('aria-label','Amount for '+name);range.disabled=total<100;
     range.oninput=()=>{try{draft=A.adjust(draft,name,Number(range.value)*100,true);control.invalid=false;value.value=(draft.lines.find(l=>l.category===name).cents/100).toFixed(2);update()}catch(e){status.textContent=e.message}};
     block.append(range);
    }
    control.range=range;controls.push(control);rows.append(block);
   }
   const unused=categories.filter(c=>!draft.lines.some(l=>l.category===c));
   if(unused.length)addRow.append(picker(unused,'','Add category',v=>{if(v){draft=A.add(draft,v);render()}},'+ Add category'));
   if(options.onRemove&&options.existing)bottom.append(button('Remove split',()=>{removeMode=true;render()},'purchase-split-secondary'));
   update();
  }
  async function submit(single){
   if(saving||(!single&&controls.some(c=>c.invalid)))return;
   let choice;
   try{choice=single?{action:'remove',category:removedCategory}:{action:'save',split:A.prepareSave(draft,total,categories)}}catch(e){status.textContent=e.message;return}
   saving=true;panel.querySelectorAll('button,input,select').forEach(el=>{el.disabled=true});status.textContent='Saving…';
   try{await (single?options.onRemove(choice):options.onSave(choice));saving=false;close()}
   catch(e){saving=false;render();cancel.disabled=false;status.textContent=String(e.message||e)+'. No new split was confirmed.'}
  }
  render();anchor.after(panel);trigger.setAttribute('aria-expanded','true');
  for(const {el} of suspended)el.disabled=true;
  for(const el of concealed)el.classList.add('purchase-split-concealed');
  activeEditor={panel,trigger,close,detach};
  // Keep the current transaction in view; never open a native select on iOS.
  panel.tabIndex=-1;panel.focus({preventScroll:true});
  return panel;
 }
 return {open,initial,allowed,dismissWithin};
});
