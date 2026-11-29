import sharp from 'sharp';
const SRC = 'public/assets/seating-characters.jpeg';
const img = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { data, info } = img;
const { width: W, height: H, channels: C } = info;
const nearWhite = (i) => {
  const r = data[i], g = data[i+1], b = data[i+2];
  return r > 226 && g > 226 && b > 226 && Math.max(r,g,b) - Math.min(r,g,b) < 20;
};
// Background = near-white connected to a border (flood fill so interior whites stay).
const bg = new Uint8Array(W*H);
const stack = [];
const seed = (x,y) => { const p=y*W+x; if(!bg[p] && nearWhite(p*C)){ bg[p]=1; stack.push(p);} };
for (let x=0;x<W;x++){ seed(x,0); seed(x,H-1);} for (let y=0;y<H;y++){ seed(0,y); seed(W-1,y);}
while (stack.length){ const p=stack.pop(); const x=p%W, y=(p-x)/W;
  const nb=[[x-1,y],[x+1,y],[x,y-1],[x,y+1]];
  for (const [nx,ny] of nb){ if(nx<0||ny<0||nx>=W||ny>=H) continue; const q=ny*W+nx; if(!bg[q]&&nearWhite(q*C)){ bg[q]=1; stack.push(q);} }
}
// RGBA with transparent background
const out = Buffer.alloc(W*H*4);
for (let p=0;p<W*H;p++){ const s=p*C, d=p*4; out[d]=data[s]; out[d+1]=data[s+1]; out[d+2]=data[s+2]; out[d+3]= bg[p]?0:255; }
const full = sharp(out, { raw: { width: W, height: H, channels: 4 } });
// connected components of opaque pixels
const label = new Int32Array(W*H).fill(-1);
const comps = [];
for (let p=0;p<W*H;p++){
  if (bg[p] || label[p] !== -1) continue;
  const id = comps.length; const sp=[p]; label[p]=id;
  let minX=W,minY=H,maxX=-1,maxY=-1,n=0;
  while (sp.length){ const q=sp.pop(); const x=q%W, y=(q-x)/W; n++;
    if(x<minX)minX=x; if(y<minY)minY=y; if(x>maxX)maxX=x; if(y>maxY)maxY=y;
    for (const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]){ if(nx<0||ny<0||nx>=W||ny>=H) continue; const r=ny*W+nx; if(!bg[r]&&label[r]===-1){ label[r]=id; sp.push(r);} }
  }
  comps.push({ minX,minY,maxX,maxY,w:maxX-minX+1,h:maxY-minY+1,n });
}
const chars = comps.filter(c => c.n > 4000 && c.h > 80).sort((a,b)=>a.minX-b.minX);
console.log('total comps', comps.length, '=> chars', chars.length);
const NAMES = ['mummy','robot','jason','ninja','ghost'];
const manifest = [];
for (let i=0;i<chars.length;i++){
  const c = chars[i];
  const pad = 2;
  const left = Math.max(0, c.minX-pad), top = Math.max(0, c.minY-pad);
  const width = Math.min(W-left, c.w+pad*2), height = Math.min(H-top, c.h+pad*2);
  const name = `seat-${NAMES[i] ?? 'c'+i}`;
  await sharp(out, { raw: { width: W, height: H, channels: 4 } }).extract({ left, top, width, height }).png().toFile(`public/sprites/${name}.png`);
  manifest.push({ name, w: width, h: height, anchor: { x: Math.round(width/2), y: height }, spot: i });
  console.log(name, left+','+top, width+'x'+height, 'px', c.n);
}
await full.png().toFile('.preview/seating-keyed.png');
await full.resize({width:1500}).jpeg({quality:82}).toFile('.preview/seating-keyed.jpg');
const fs = await import('node:fs');
fs.writeFileSync('src/data/seating.json', JSON.stringify(manifest, null, 2)+'\n');
console.log('wrote src/data/seating.json + sprites');
