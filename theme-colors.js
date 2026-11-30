/* Shared, allowlisted household brand colors. No bank data or browser storage. */
(function(root,factory){
 'use strict';
 const theme=factory();
 if(typeof module==='object'&&module.exports)module.exports=theme;
 if(root)root.HouseholdLedgerTheme=theme;
})(typeof window==='object'?window:null,function(){
 'use strict';
 const palettes=Object.freeze({
  pink:Object.freeze([
   {name:'Blush',hex:'#e7afc0'},{name:'Rosewater',hex:'#f0bccb'},
   {name:'Petal',hex:'#f2c8d8'},{name:'Powder Pink',hex:'#eab9c6'},
   {name:'Dusty Rose',hex:'#d9a2b5'},{name:'Ballet',hex:'#edc1cc'},
   {name:'Peony',hex:'#e2a3bb'},{name:'Mauve Pink',hex:'#d2a2b7'},
   {name:'Shell',hex:'#f2d0d7'},{name:'Soft Berry',hex:'#c98fa7'},
   {name:'Cotton Candy',hex:'#eebed8'},{name:'Vintage Rose',hex:'#d8a5ac'}
  ]),
  green:Object.freeze([
   {name:'Forest',hex:'#406e56'},{name:'Eucalyptus',hex:'#557d67'},
   {name:'Sage Forest',hex:'#658371'},{name:'Pine',hex:'#335d4e'},
   {name:'Moss',hex:'#627a59'},{name:'Fern',hex:'#4d7659'},
   {name:'Olive Leaf',hex:'#6b7958'},{name:'Juniper',hex:'#476d62'},
   {name:'Cedar',hex:'#536c50'},{name:'Evergreen',hex:'#2f604d'},
   {name:'Laurel',hex:'#5b806a'},{name:'Soft Spruce',hex:'#4e746f'}
  ]),
  accent:Object.freeze([
   {name:'Lavender',hex:'#b3a0cb'},{name:'Lilac',hex:'#ad95bf'},
   {name:'Wisteria',hex:'#9d87bd'},{name:'Iris',hex:'#8a83bd'},
   {name:'Periwinkle',hex:'#9da9cf'},{name:'Mist Blue',hex:'#a4b9c9'},
   {name:'Slate Blue',hex:'#7e9ba9'},{name:'Dusk',hex:'#8e9caf'},
   {name:'Warm Taupe',hex:'#ac9c96'},{name:'Clay',hex:'#c2a18c'},
   {name:'Buttercream',hex:'#d1bd91'},{name:'Sea Glass',hex:'#85b1aa'}
  ])
 });
 const defaults=Object.freeze({pink:'#e7afc0',green:'#406e56',accent:'#b3a0cb'});
 const keys=Object.freeze(['pink','green','accent']);
 function valid(value){
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&
   Object.keys(value).length<=keys.length&&
   Object.entries(value).every(([key,hex])=>keys.includes(key)&&
    typeof hex==='string'&&palettes[key].some(option=>option.hex===hex));
 }
 function normalize(value){
  const selected={...defaults};
  if(valid(value))for(const key of keys)if(value[key])selected[key]=value[key];
  return selected;
 }
 return Object.freeze({palettes,defaults,keys,valid,normalize});
});
