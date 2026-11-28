/* LaserForge: SVG import, image processing, toolpaths, and drawing and text tools.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- SVG import ---------------- */
function lenToMM(str){
  if(!str) return null;
  const m=/^\s*([\d.eE+-]+)\s*([a-z%]*)\s*$/.exec(str); if(!m) return null;
  const k={mm:1,cm:10,in:25.4,pt:25.4/72,pc:25.4/6,px:25.4/96,'':25.4/96}[m[2]];
  return k?parseFloat(m[1])*k:null;
}
function rdp(pts,eps){
  if(pts.length<3) return pts;
  const keep=new Uint8Array(pts.length); keep[0]=keep[pts.length-1]=1;
  const stack=[[0,pts.length-1]];
  while(stack.length){
    const [a,b]=stack.pop(); const [ax,ay]=pts[a],[bx,by]=pts[b];
    const dx=bx-ax,dy=by-ay,L=Math.hypot(dx,dy); let md=-1,mi=-1;
    for(let i=a+1;i<b;i++){const [px,py]=pts[i];
      const d=L?Math.abs(dy*px-dx*py+bx*ay-by*ax)/L:Math.hypot(px-ax,py-ay);
      if(d>md){md=d;mi=i}}
    if(md>eps){keep[mi]=1;stack.push([a,mi],[mi,b])}
  }
  return pts.filter((_,i)=>keep[i]);
}
function parseSVG(text){
  const doc=new DOMParser().parseFromString(text,'image/svg+xml');
  const root=doc.documentElement;
  if(!root||root.nodeName.toLowerCase()!=='svg') throw new Error('Not a valid SVG file');
  const host=document.createElement('div');
  host.style.cssText='position:absolute;left:-100000px;top:0;visibility:hidden';
  const svg=document.importNode(root,true); host.appendChild(svg); document.body.appendChild(host);
  try{
    let vb=null; const vbA=svg.getAttribute('viewBox');
    if(vbA){const p=vbA.trim().split(/[\s,]+/).map(Number); if(p.length===4&&p[2]>0&&p[3]>0) vb=p;}
    const wmm=lenToMM(svg.getAttribute('width')),hmm=lenToMM(svg.getAttribute('height'));
    if(!vb){vb=[0,0,wmm?wmm*96/25.4:300,hmm?hmm*96/25.4:300]}
    const mmPerUnit=wmm?wmm/vb[2]:25.4/96;
    svg.setAttribute('width',vb[2]);svg.setAttribute('height',vb[3]);
    svg.setAttribute('viewBox',vb.join(' '));svg.setAttribute('preserveAspectRatio','none');
    const stepU=0.1/mmPerUnit; const paths=[];
    for(const el of svg.querySelectorAll('path,line,polyline,polygon,rect,circle,ellipse')){
      if(el.closest('defs,clipPath,mask,symbol,marker,pattern')) continue;
      let total; try{total=el.getTotalLength()}catch(e){continue}
      if(!(total>0)) continue;
      const m=el.getCTM(); if(!m) continue;
      // Samples are evenly spaced along the path, so a jump much longer than one step is a move to a new
      // subpath (M). Chrome's sampling of curves isn't exactly even, so allow 3 steps or 0.25 mm.
      const n=Math.min(200000,Math.max(2,Math.ceil(total/stepU))); const gap=Math.max(3*total/n,0.25/mmPerUnit);
      let cur=[],prev=null;
      const flush=()=>{if(cur.length>1) paths.push(cur); cur=[]};
      for(let i=0;i<=n;i++){
        const p=el.getPointAtLength(total*i/n);
        if(prev&&Math.hypot(p.x-prev.x,p.y-prev.y)>gap) flush();
        const q=new DOMPoint(p.x,p.y).matrixTransform(m);
        cur.push([q.x*mmPerUnit,q.y*mmPerUnit]); prev=p;
      }
      flush();
    }
    if(!paths.length) throw new Error('No drawable shapes found. If the design has text, convert text to paths first.');
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    const out=paths.map(pts=>{
      const f=pts[0],l=pts[pts.length-1]; const closed=Math.hypot(f[0]-l[0],f[1]-l[1])<0.15;
      if(closed) pts[pts.length-1]=[f[0],f[1]];
      const s=rdp(pts,0.01);
      for(const [x,y] of s){if(x<minX)minX=x;if(y<minY)minY=y;if(x>maxX)maxX=x;if(y>maxY)maxY=y}
      return {pts:s,closed};
    });
    for(const p of out) p.pts=p.pts.map(([x,y])=>[x-minX,y-minY]);
    return {paths:out,w0:Math.max(maxX-minX,0.01),h0:Math.max(maxY-minY,0.01)};
  } finally { host.remove(); }
}

/* ---------------- Image processing ---------------- */
const rasterCache=new Map();
function rasterKey(o,clip){return [o.id,o.w0*o.scale,o.h0*o.scale,o.rot||0,o.flipX?1:0,o.flipY?1:0,o.lpmm,o.dither,o.invert,o.brightness,o.contrast,
  clip?[clip.id,clip.x,clip.y,clip.scale,clip.rot||0,pathsId(clip.paths)].join(':'):'',clip?objectBounds(o).join(':'):''].join('|')}
// clip: optional closed vector layer; the image is only engraved inside it.
function getRaster(o,clip){
  if(clip&&!canClip(clip)) clip=null;
  const key=rasterKey(o,clip); if(rasterCache.has(key)) return rasterCache.get(key);
  const w=o.w0*o.scale,h=o.h0*o.scale,[bx0,by0,bx1,by1]=objectBounds(o);
  const cols=Math.max(1,Math.round((bx1-bx0)*o.lpmm)),rows=Math.max(1,Math.round((by1-by0)*o.lpmm));
  if(cols*rows>12e6) throw new Error(`"${o.name}" is too large at ${o.lpmm} lines/mm (${cols}×${rows} px). Lower lines/mm or shrink it.`);
  const c=document.createElement('canvas'); c.width=cols; c.height=rows;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle='#fff'; ctx.fillRect(0,0,cols,rows); ctx.imageSmoothingQuality='high';
  if(o.rot||o.flipX||o.flipY){ ctx.translate(cols/2,rows/2); ctx.rotate((o.rot||0)*Math.PI/180); ctx.scale(o.flipX?-1:1,o.flipY?-1:1);
    ctx.drawImage(o.img,-w*o.lpmm/2,-h*o.lpmm/2,w*o.lpmm,h*o.lpmm); ctx.setTransform(1,0,0,1,0,0); }
  else ctx.drawImage(o.img,0,0,cols,rows);
  const px=ctx.getImageData(0,0,cols,rows).data; const d=new Float32Array(cols*rows);
  const C=o.contrast*2.55, cf=(259*(C+255))/(255*(259-C));
  for(let i=0;i<d.length;i++){
    let v=(0.299*px[i*4]+0.587*px[i*4+1]+0.114*px[i*4+2])/255;
    v=clamp((v+o.brightness/100-0.5)*cf+0.5,0,1);
    let burn=1-v; if(o.invert) burn=1-burn; d[i]=burn;
  }
  const mask=clip?rasterMask(closedPolys(clip),cols,rows,bx0,by0,o.lpmm):null;
  if(mask) for(let i=0;i<d.length;i++) if(!mask[i]) d[i]=0;
  if(o.dither==='floyd'){
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=y*cols+x,old=d[i],nw=old>=0.5?1:0,e=old-nw; d[i]=nw;
      if(x+1<cols) d[i+1]+=e*7/16;
      if(y+1<rows){ if(x>0) d[i+cols-1]+=e*3/16; d[i+cols]+=e*5/16; if(x+1<cols) d[i+cols+1]+=e/16; }
    }
  } else if(o.dither==='threshold'){ for(let i=0;i<d.length;i++) d[i]=d[i]>=0.5?1:0; }
  else { for(let i=0;i<d.length;i++) d[i]=Math.round(clamp(d[i],0,1)*50)/50; }
  if(mask) for(let i=0;i<d.length;i++) if(!mask[i]) d[i]=0; // dithering can spill error past the edge
  const pv=document.createElement('canvas'); pv.width=cols; pv.height=rows;
  const pctx=pv.getContext('2d'); const id=pctx.createImageData(cols,rows);
  // burn marks drawn light on the dark bed; strength shows as opacity
  for(let i=0;i<d.length;i++){id.data[i*4]=236; id.data[i*4+1]=200; id.data[i*4+2]=146; id.data[i*4+3]=Math.round(clamp(d[i],0,1)*235);}
  pctx.putImageData(id,0,0);
  // where it actually burns: first/last burning column per row (-1 = nothing)
  const rowFirst=new Int32Array(rows).fill(-1),rowLast=new Int32Array(rows).fill(-1); let burn=null;
  for(let y=0;y<rows;y++){ const off=y*cols; for(let x=0;x<cols;x++) if(d[off+x]>0.001){ if(rowFirst[y]<0) rowFirst[y]=x; rowLast[y]=x; }
    if(rowFirst[y]>=0){ if(!burn) burn=[rowFirst[y],y,rowLast[y],y]; else { burn[0]=Math.min(burn[0],rowFirst[y]); burn[2]=Math.max(burn[2],rowLast[y]); burn[3]=y; } } }
  const r={cols,rows,data:d,preview:pv,rowFirst,rowLast,burn}; // position is not cached: it comes from objectBounds(o) at use
  rasterCache.set(key,r); if(rasterCache.size>24) rasterCache.delete(rasterCache.keys().next().value);
  return r;
}

/* ---------------- Toolpaths ---------------- */
function bbox(pts){let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;for(const [x,y] of pts){if(x<a)a=x;if(y<b)b=y;if(x>c)c=x;if(y>d)d=y}return [a,b,c,d]}
function orderPaths(paths,sx,sy){
  // inner shapes cut before the shapes that contain them, then nearest-neighbour within each level
  const items=paths.map(p=>({...p,bb:bbox(p.pts)}));
  for(const it of items){ it.depth=0;
    for(const o of items){ if(o===it||!o.closed) continue;
      if(o.bb[0]<=it.bb[0]&&o.bb[1]<=it.bb[1]&&o.bb[2]>=it.bb[2]&&o.bb[3]>=it.bb[3]&&
         (o.bb[2]-o.bb[0])*(o.bb[3]-o.bb[1])>(it.bb[2]-it.bb[0])*(it.bb[3]-it.bb[1])) it.depth++; } }
  const levels=[...new Set(items.map(i=>i.depth))].sort((a,b)=>b-a);
  const out=[]; let x=sx,y=sy;
  for(const lv of levels){
    const pool=items.filter(i=>i.depth===lv);
    while(pool.length){
      let bi=0,bd=Infinity,rev=false;
      for(let i=0;i<pool.length;i++){const p=pool[i].pts;
        const d1=Math.hypot(p[0][0]-x,p[0][1]-y); if(d1<bd){bd=d1;bi=i;rev=false}
        if(!pool[i].closed){const l=p[p.length-1],d2=Math.hypot(l[0]-x,l[1]-y); if(d2<bd){bd=d2;bi=i;rev=true}}
        else{const cx=(pool[i].bb[0]+pool[i].bb[2])/2,cy=(pool[i].bb[1]+pool[i].bb[3])/2,d3=Math.hypot(cx-x,cy-y); if(d3<bd){bd=d3;bi=i;rev=false}}
      }
      const it=pool.splice(bi,1)[0]; let pts=rev?[...it.pts].reverse():it.pts;
      if(it.closed&&pts.length>2){ // start the loop at the vertex nearest the head
        const core=pts.slice(0,-1); let k=0,kd=Infinity;
        for(let i=0;i<core.length;i++){const d=Math.hypot(core[i][0]-x,core[i][1]-y); if(d<kd){kd=d;k=i}}
        pts=core.slice(k).concat(core.slice(0,k)); pts.push(pts[0]);
      }
      out.push({pts,idx:it.idx}); const l=pts[pts.length-1]; x=l[0]; y=l[1];
    }
  }
  return out;
}
function scanFill(polys,interval){
  const edges=[]; let minY=Infinity,maxY=-Infinity;
  for(const pts of polys){ const n=pts.length;
    for(let i=0;i<n;i++){ const a=pts[i],b=pts[(i+1)%n];
      if(a[1]===b[1]) continue;
      const e=a[1]<b[1]?{y0:a[1],y1:b[1],x0:a[0],x1:b[0]}:{y0:b[1],y1:a[1],x0:b[0],x1:a[0]};
      edges.push(e); if(e.y0<minY)minY=e.y0; if(e.y1>maxY)maxY=e.y1; } }
  edges.sort((a,b)=>a.y0-b.y0);
  const rows=[]; let active=[],ei=0,flip=false;
  for(let y=minY+interval/2;y<maxY;y+=interval){
    while(ei<edges.length&&edges[ei].y0<=y) active.push(edges[ei++]);
    active=active.filter(e=>e.y1>y);
    const xs=active.map(e=>e.x0+(y-e.y0)*(e.x1-e.x0)/(e.y1-e.y0)).sort((a,b)=>a-b);
    let segs=[]; for(let i=0;i+1<xs.length;i+=2) if(xs[i+1]-xs[i]>1e-6) segs.push([xs[i],xs[i+1]]);
    if(!segs.length) continue;
    if(flip) segs=segs.reverse().map(([a,b])=>[b,a]);
    rows.push({y,segs}); flip=!flip;
  }
  return rows;
}
/* ---------------- Drawing & text ---------------- */
const FONT_LOCAL='vendor/fonts/';                              // bundled copies (work offline)
const FONT_CDN='https://cdn.jsdelivr.net/npm/@fontsource/';  // fallback if the bundled file can't be read
const FONTS=[
  ['roboto','Roboto','roboto','400'],['roboto-bold','Roboto Bold','roboto','700'],
  ['roboto-slab','Roboto Slab','roboto-slab','400'],['roboto-mono','Roboto Mono','roboto-mono','400'],
  ['oswald','Oswald','oswald','400'],['bebas-neue','Bebas Neue','bebas-neue','400'],
  ['cinzel','Cinzel','cinzel','400'],['cinzel-bold','Cinzel Bold','cinzel','700'],
  ['playfair','Playfair Display','playfair-display','400'],['black-ops','Black Ops One','black-ops-one','400'],
  ['pacifico','Pacifico','pacifico','400'],['great-vibes','Great Vibes','great-vibes','400'],
].map(([key,name,pkg,w])=>({key,name,local:`${FONT_LOCAL}${pkg}-latin-${w}-normal.woff`,url:`${FONT_CDN}${pkg}@5.2.5/files/${pkg}-latin-${w}-normal.woff`}));
const fontCache=new Map(); // key -> Promise<opentype.Font>
function loadFont(key){
  if(fontCache.has(key)) return fontCache.get(key);
  const f=FONTS.find(x=>x.key===key);
  if(!f) return Promise.reject(new Error('That font file is no longer loaded. Load it again or pick another font.'));
  const pr=(async()=>{
    if(!window.opentype) throw new Error('The font engine did not load. Check your internet connection and reload.');
    let r=null; try{r=await fetch(f.local); if(!r.ok) r=null}catch(e){r=null}
    if(!r){ r=await fetch(f.url).catch(()=>null);
      if(!r||!r.ok) throw new Error(`Could not load the ${f.name} font. Run LaserForge from its server (python laserforge_server.py) so the bundled fonts can be read.`); }
    return opentype.parse(await r.arrayBuffer());
  })();
  pr.catch(()=>fontCache.delete(key)); fontCache.set(key,pr); return pr;
}
const fontData=new Map(); // custom font key -> base64 bytes (saved inside projects)
const bufToB64=buf=>{const b=new Uint8Array(buf);let s='';for(let i=0;i<b.length;i+=0x8000) s+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000));return btoa(s)};
const b64ToBuf=b64=>{const s=atob(b64),b=new Uint8Array(s.length);for(let i=0;i<s.length;i++) b[i]=s.charCodeAt(i);return b.buffer};
async function addFontFile(file){
  if(!window.opentype) throw new Error('The font engine did not load. Check your internet connection and reload.');
  const buf=await file.arrayBuffer(); let font; try{font=opentype.parse(buf)}
  catch(e){throw new Error(/wOF2/i.test(e.message)?'WOFF2 fonts are not supported. Use a .ttf, .otf or .woff file.':`Could not read ${file.name}: ${e.message}`)}
  const name=(font.names.fullName?.en||font.names.fontFamily?.en||file.name).slice(0,60), key='file:'+name;
  fontCache.set(key,Promise.resolve(font)); fontData.set(key,bufToB64(buf)); return {key,name};
}
// Turn font outline commands (y down, mm) into polylines.
function flattenCommands(cmds){
  const out=[]; let cur=null,sx=0,sy=0,px=0,py=0;
  const add=(x,y)=>{cur.push([x,y]);px=x;py=y};
  const close=()=>{ if(cur&&cur.length>1){ if(px!==sx||py!==sy) cur.push([sx,sy]); out.push(cur) } cur=null; px=sx; py=sy; };
  for(const c of cmds){
    if(c.type==='M'){ if(cur&&cur.length>1) out.push(cur); cur=[[c.x,c.y]]; sx=px=c.x; sy=py=c.y; }
    else if(!cur){ cur=[[px,py]]; sx=px; sy=py; }
    if(c.type==='L') add(c.x,c.y);
    else if(c.type==='Q'){ const x0=px,y0=py,n=clamp(Math.ceil((Math.hypot(c.x1-x0,c.y1-y0)+Math.hypot(c.x-c.x1,c.y-c.y1))/0.2),2,64);
      for(let i=1;i<=n;i++){const t=i/n,u=1-t; add(u*u*x0+2*u*t*c.x1+t*t*c.x,u*u*y0+2*u*t*c.y1+t*t*c.y)} }
    else if(c.type==='C'){ const x0=px,y0=py,n=clamp(Math.ceil((Math.hypot(c.x1-x0,c.y1-y0)+Math.hypot(c.x2-c.x1,c.y2-c.y1)+Math.hypot(c.x-c.x2,c.y-c.y2))/0.2),2,96);
      for(let i=1;i<=n;i++){const t=i/n,u=1-t; add(u*u*u*x0+3*u*u*t*c.x1+3*u*t*t*c.x2+t*t*t*c.x,u*u*u*y0+3*u*u*t*c.y1+3*u*t*t*c.y2+t*t*t*c.y)} }
    else if(c.type==='Z') close();
  }
  if(cur&&cur.length>1) out.push(cur);
  return out.map(pts=>{const f=pts[0],l=pts[pts.length-1]; return {pts:rdp(pts,0.005),closed:Math.hypot(f[0]-l[0],f[1]-l[1])<1e-6}});
}
// Shift paths so their bounding box starts at 0,0.
function normalizePaths(paths){
  let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;
  for(const p of paths) for(const [x,y] of p.pts){if(x<a)a=x;if(y<b)b=y;if(x>c)c=x;if(y>d)d=y}
  if(!isFinite(a)) return {paths:[],minX:0,minY:0,w0:0,h0:0};
  return {paths:paths.map(p=>({closed:p.closed,pts:p.pts.map(([x,y])=>[x-a,y-b])})),minX:a,minY:b,w0:Math.max(c-a,0.01),h0:Math.max(d-b,0.01)};
}
function textGeom(font,o){
  const lines=o.text.split('\n'), size=o.fontSize, lh=size*o.lineHeight, asc=size*font.ascender/font.unitsPerEm;
  const widths=lines.map(l=>font.getAdvanceWidth(l,size)), maxW=Math.max(0,...widths), raw=[];
  lines.forEach((l,i)=>{ if(!l.trim()) return;
    const x0=o.align==='center'?(maxW-widths[i])/2:o.align==='right'?maxW-widths[i]:0;
    raw.push(...flattenCommands(font.getPath(l,x0,asc+i*lh,size).commands)); });
  const n=normalizePaths(raw);
  return n.paths.length?{paths:n.paths,w0:n.w0,h0:n.h0}:{paths:[],w0:size*0.6,h0:size};
}
function roundedRect(w,h,r){
  r=clamp(r||0,0,Math.min(w,h)/2);
  if(r<0.01) return [[0,0],[w,0],[w,h],[0,h],[0,0]];
  const pts=[], arc=(cx,cy,a0)=>{const n=Math.max(4,Math.ceil(r*Math.PI/2/0.2)); for(let i=0;i<=n;i++){const a=a0+i/n*Math.PI/2; pts.push([cx+r*Math.cos(a),cy+r*Math.sin(a)])}};
  arc(w-r,r,-Math.PI/2); arc(w-r,h-r,0); arc(r,h-r,Math.PI/2); arc(r,r,Math.PI); pts.push(pts[0].slice()); return pts;
}
function ellipsePts(w,h){
  const rx=w/2,ry=h/2,per=Math.PI*(3*(rx+ry)-Math.sqrt((3*rx+ry)*(rx+3*ry))),n=clamp(Math.ceil(per/0.3),24,1440),pts=[];
  for(let i=0;i<n;i++){const a=i/n*2*Math.PI; pts.push([rx+rx*Math.cos(a),ry+ry*Math.sin(a)])}
  pts.push(pts[0].slice()); return pts;
}
const shapeGeom=(kind,w,h,r)=>({paths:[{pts:kind==='ellipse'?ellipsePts(w,h):roundedRect(w,h,r),closed:true}],w0:w,h0:h,scale:1});
const textName=t=>{const l=t.split('\n').find(x=>x.trim())||'';return l?`“${l.trim().slice(0,24)}${l.trim().length>24?'…':''}”`:'Text'};

