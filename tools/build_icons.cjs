// Regenerate both committed icon files after changing the Relay mark.
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
process.chdir(path.resolve(__dirname, '..'));
const mark = fs.readFileSync('app/mark.svg','utf8').split('>').slice(1,-2).join('>') + '>';
const art = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
 <defs><linearGradient id="base" x2=".3" y2="1"><stop stop-color="#202B48"/><stop offset="1" stop-color="#080D1A"/></linearGradient></defs>
 <rect x="3" y="3" width="58" height="58" rx="13" fill="url(#base)" stroke="#34405C" stroke-width=".6"/>
 <g transform="translate(10.4,13)">${mark}</g>
</svg>`);
async function build(){
  const sizes = [16,24,32,48,64,128,256,512,1024];
  const png = new Map();
  for (const size of sizes) png.set(size, await sharp(art).resize(size).png().toBuffer());
  const icoSizes = sizes.slice(0,7);
  const head = Buffer.alloc(6 + icoSizes.length*16);
  head.writeUInt16LE(1,2);
  head.writeUInt16LE(icoSizes.length,4);
  let pos = head.length;
  icoSizes.forEach((s,i)=>{
    const off = 6+16*i;
    head[off] = head[off+1] = s%256;
    head.writeUInt16LE(1,off+4);
    head.writeUInt16LE(32,off+6);
    head.writeUInt32LE(png.get(s).length,off+8);
    head.writeUInt32LE(pos,off+12);
    pos += png.get(s).length;
  });
  fs.mkdirSync('assets',{recursive:true});
  fs.writeFileSync('assets/Relay.ico',Buffer.concat([head,...icoSizes.map(s=>png.get(s))]));
  const block = (name,data)=>{
    const header = Buffer.alloc(8);
    header.write(name);
    header.writeUInt32BE(data.length+8,4);
    return Buffer.concat([header,data]);
  };
  const mac = {icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024,ic11:32,ic12:64,ic13:256,ic14:512};
  fs.writeFileSync('assets/Relay.icns',block('icns',Buffer.concat(Object.entries(mac).map(([key,s])=>block(key,png.get(s))))));
}
build().catch(error=>{ console.error(error); process.exitCode = 1; });
