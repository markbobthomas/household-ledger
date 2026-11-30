'use strict';
/** Palette-driven Home Screen PNGs. No image libraries or network required.
 * Static icons use brand-palette.css; the private server may pass its saved
 * pink/green selection at request time for both Full and Lite artwork. Running
 * `node scripts/brand-icons.cjs --write` refreshes committed static copies for
 * Pages/offline use; `--check` verifies that copies match the source tokens.
 * Original artwork lives in assets/ and is never rewritten.
 */
const fs=require('node:fs');
const path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
const ORIGINAL={
  pink:'#f23796', // Midtone of approved house artwork; reference, not a UI color.
  green:'#8bdcab' // Original mint-dollar center; reference, not a UI color.
};
const FORMATS={
 'ledger-icon.png':180,
 'ledger-icon-192.png':192,
 'ledger-icon-512.png':512
};
const PNG_SIGNATURE=Buffer.from('89504e470d0a1a0a','hex');
const CRC_TABLE=Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0});
const hexRGB=value=>[1,3,5].map(i=>parseInt(value.slice(i,i+2),16));
function crc32(data){let c=0xffffffff;for(const byte of data)c=CRC_TABLE[(c^byte)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;}
function hsv(rgb){
 const [r,g,b]=rgb.map(v=>v/255),max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
 let h=0;
 if(d){
  if(max===r)h=((g-b)/d)%6;
  else if(max===g)h=(b-r)/d+2;
  else h=(r-g)/d+4;
  h=(h*60+360)%360;
 }
 return [h,max===0?0:d/max,max];
}
function rgb([h,s,v]){
 const c=v*s,x=c*(1-Math.abs((h/60)%2-1)),m=v-c;
 let t;
 if(h<60)t=[c,x,0];else if(h<120)t=[x,c,0];else if(h<180)t=[0,c,x];
 else if(h<240)t=[0,x,c];else if(h<300)t=[x,0,c];else t=[c,0,x];
 return t.map(n=>Math.max(0,Math.min(255,Math.round((n+m)*255))));
}
function palette(){
 const css=fs.readFileSync(path.join(ROOT,'brand-palette.css'),'utf8'),result={};
 for(const key of ['pink','green']){
  const expression=new RegExp('(?:^|[;\\s])--ledger-'+key+'\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;','g');
  const matches=[...css.matchAll(expression)];
  if(matches.length!==1)throw Error('Brand palette must define exactly one --ledger-'+key+' hex value');
  result[key]=matches[0][1].toLowerCase();
 }
 return result;
}
function changeColor(value,type,theme){
 const [h,s,v]=hsv(value);
 if(type==='pink'&&!(h>=300&&h<=354&&s>.05))return value;
 if(type==='green'&&!(h>=85&&h<=182&&s>.08))return value;
 const old=hsv(hexRGB(ORIGINAL[type])),next=hsv(hexRGB(theme[type]));
 const newHue=(h+next[0]-old[0]+360)%360;
 return rgb([newHue,Math.min(1,s*next[1]/old[1]),Math.min(1,v*next[2]/old[2])]);
}
function renderIcon(name,selectedPalette=null){
 const size=FORMATS[name];if(!size)throw Error('Unsupported icon name');
 const source=fs.readFileSync(path.join(ROOT,'assets',`house-icon-original-${size}.png`));
 if(!source.subarray(0,8).equals(PNG_SIGNATURE))throw Error('Original icon is not a PNG');
 const theme=selectedPalette?{...palette(),...selectedPalette}:palette(),parts=[PNG_SIGNATURE];
 let start=8,sawPalette=false,checkedImage=false;
 while(start<source.length){
  if(start+12>source.length)throw Error('Truncated PNG');
  const length=source.readUInt32BE(start),type=source.toString('ascii',start+4,start+8),end=start+12+length;
  if(end>source.length)throw Error('Malformed PNG chunk: '+type);
  let chunk=source.subarray(start,end);
  if(type==='IHDR'){
   checkedImage=true;
   if(source.readUInt32BE(start+8)!==size||source.readUInt32BE(start+12)!==size||source[start+17]!==3)
    throw Error('Icon template must be indexed-color PNG with the advertised dimensions');
  }
  if(type==='PLTE'){
   sawPalette=true;
   const data=Buffer.from(source.subarray(start+8,end-4));
   for(let i=0;i<data.length;i+=3){
    const previous=[...data.subarray(i,i+3)];
    let next=changeColor(previous,'pink',theme);
    next=changeColor(next,'green',theme);
    for(let k=0;k<3;k++)data[i+k]=next[k];
   }
   chunk=Buffer.alloc(12+data.length);chunk.writeUInt32BE(data.length,0);
   chunk.write('PLTE',4,'ascii');data.copy(chunk,8);
   chunk.writeUInt32BE(crc32(chunk.subarray(4,chunk.length-4)),chunk.length-4);
  }
  parts.push(chunk);start=end;
  if(type==='IEND')break;
 }
 if(!checkedImage||!sawPalette||start!==source.length)throw Error('Incomplete icon template');
 return Buffer.concat(parts);
}
function renderManifest(name,selectedPalette=null){
 if(!['manifest.webmanifest','lite.webmanifest'].includes(name))throw Error('Unsupported manifest');
 const data=JSON.parse(fs.readFileSync(path.join(ROOT,name),'utf8'));
 // Both Full and Lite install metadata follow the saved theme. A different
 // asset URL for every pink/green pair avoids reusing an older icon response.
 const colors={...palette(),...selectedPalette};
 const version='palette-v2-'+colors.pink.slice(1)+'-'+colors.green.slice(1);
 data.theme_color=colors.pink;
 for(const icon of data.icons||[]){
  const original=String(icon.src||'').split('?')[0];
  if(!/^\/ledger-icon-(?:192|512)\.png$/.test(original))
   throw Error('Unsupported icon in manifest');
  icon.src=original+'?v='+version;
 }
 return Buffer.from(JSON.stringify(data,null,2)+'\n');
}
function renderLiteManifest(selectedPalette=null){
 return renderManifest('lite.webmanifest',selectedPalette);
}
function renderFullManifest(selectedPalette=null){
 return renderManifest('manifest.webmanifest',selectedPalette);
}
function verifyIcons(write=false){
 for(const name of Object.keys(FORMATS)){
  const generated=renderIcon(name),target=path.join(ROOT,name);
  if(write){fs.writeFileSync(target,generated);continue}
  if(!fs.existsSync(target)||!fs.readFileSync(target).equals(generated))
   throw Error(name+' is not synchronized with brand-palette.css; run node scripts/brand-icons.cjs --write');
 }
 for(const [name,generate] of [['lite.webmanifest',renderLiteManifest],['manifest.webmanifest',renderFullManifest]]){
  const target=path.join(ROOT,name),manifest=generate();
  if(write)fs.writeFileSync(target,manifest);
  else if(!fs.readFileSync(target).equals(manifest))
   throw Error(name+' theme/icon URLs are stale; run node scripts/brand-icons.cjs --write');
 }
 return true;
}
module.exports={palette,renderIcon,renderLiteManifest,renderFullManifest,verifyIcons};
if(require.main===module){
 const mode=process.argv[2];
 if(!['--check','--write'].includes(mode))throw Error('Usage: node scripts/brand-icons.cjs --check|--write');
 verifyIcons(mode==='--write');
 console.log('PASS house icon '+(mode==='--check'?'verification':'regeneration')+' for '+JSON.stringify(palette()));
}