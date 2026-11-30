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
   {name:'Blush',hex:'#e7afc0'},
   {name:'Porcelain',hex:'#fae5e7'},
   {name:'Peach Blossom',hex:'#edaa96'},
   {name:'Ballet Rose',hex:'#f2c4c0'},
   {name:'Soft Coral',hex:'#d98d8d'},
   {name:'Dusty Rose',hex:'#cb8498'},
   {name:'Rosewood',hex:'#a86b7a'},
   {name:'Berry Milk',hex:'#c676ad'},
   {name:'Orchid Pink',hex:'#c4a1d6'},
   {name:'Pink Lemonade',hex:'#f49ccc'},
   {name:'Muted Plum',hex:'#987da2'},
   {name:'Warm Apricot',hex:'#efd0a7'}
  ]),
  green:Object.freeze([
   {name:'Forest',hex:'#406e56'},
   {name:'Pale Sage',hex:'#bec5a0'},
   {name:'Olive',hex:'#92964c'},
   {name:'Deep Pine',hex:'#234c3f'},
   {name:'Mint Sage',hex:'#98cebb'},
   {name:'Fern',hex:'#53844e'},
   {name:'Blue Spruce',hex:'#4e7686'},
   {name:'Moss',hex:'#535c3c'},
   {name:'Evergreen',hex:'#2a856b'},
   {name:'Deep Cypress',hex:'#132c22'},
   {name:'Soft Jade',hex:'#78a998'},
   {name:'Clay Olive',hex:'#96896a'}
  ]),
  accent:Object.freeze([
   {name:'Lavender',hex:'#b3a0cb'},
   {name:'Aubergine',hex:'#745a86'},
   {name:'Periwinkle',hex:'#8dace5'},
   {name:'Slate Blue',hex:'#557a96'},
   {name:'Seafoam',hex:'#6aada5'},
   {name:'Sky',hex:'#a2cadf'},
   {name:'Honey',hex:'#d4ac60'},
   {name:'Terracotta',hex:'#cc866d'},
   {name:'Coral',hex:'#deafa0'},
   {name:'Sandstone',hex:'#b6a38b'},
   {name:'Smoky Gray',hex:'#87939d'},
   {name:'Pistachio',hex:'#beca8c'}
  ])
 });

 // Keep previously saved household choices valid after the visible menu changes.
 // They appear as a single "Previously saved" swatch only when selected.
 const previouslyOffered=Object.freeze({
  pink:new Set(["#e7afc0","#f0bccb","#f2c8d8","#eab9c6","#d9a2b5","#edc1cc","#e2a3bb","#d2a2b7","#f2d0d7","#c98fa7","#eebed8","#d8a5ac"]),
  green:new Set(["#406e56","#557d67","#658371","#335d4e","#627a59","#4d7659","#6b7958","#476d62","#536c50","#2f604d","#5b806a","#4e746f"]),
  accent:new Set(["#b3a0cb","#ad95bf","#9d87bd","#8a83bd","#9da9cf","#a4b9c9","#7e9ba9","#8e9caf","#ac9c96","#c2a18c","#d1bd91","#85b1aa"])
 });
 const defaults=Object.freeze({pink:'#e7afc0',green:'#406e56',accent:'#b3a0cb'});
 const keys=Object.freeze(['pink','green','accent']);
 function valid(value){
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&
   Object.keys(value).length<=keys.length&&
   Object.entries(value).every(([key,hex])=>keys.includes(key)&&
    typeof hex==='string'&&(palettes[key].some(option=>option.hex===hex)||
     previouslyOffered[key].has(hex)));
 }
 function normalize(value){
  const selected={...defaults};
  if(valid(value))for(const key of keys)if(value[key])selected[key]=value[key];
  return selected;
 }
 // One palette-specific asset identifier for the header, favicon and both
 // install manifests. Changing either visible color refreshes each icon size.
 function assetVersion(value){
  const colors=normalize(value);
  return 'palette-v2-'+colors.pink.slice(1)+'-'+colors.green.slice(1);
 }
 return Object.freeze({palettes,defaults,keys,valid,normalize,assetVersion});
});
