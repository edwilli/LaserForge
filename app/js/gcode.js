/* LaserForge: Tabs, layer placement and clipping, job bounds, and G-code for jobs, framing and spots.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- Tabs (sprues) ---------------- */
// Tabs are stored per layer as {p: path index, f: position along the path as a fraction 0..1}.
function cumLen(pts){const c=[0];for(let i=1;i<pts.length;i++)c.push(c[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));return c}
function pointAt(pts,c,s){
  let lo=1,hi=c.length-1; while(lo<hi){const m=(lo+hi)>>1; if(c[m]<s) lo=m+1; else hi=m}
  const i=Math.max(1,lo),seg=c[i]-c[i-1],t=seg?clamp((s-c[i-1])/seg,0,1):0;
  return [pts[i-1][0]+(pts[i][0]-pts[i-1][0])*t,pts[i-1][1]+(pts[i][1]-pts[i-1][1])*t];
}
function slicePath(pts,c,a,b){ // part of an open polyline between arc lengths a<b
  const out=[pointAt(pts,c,a)]; for(let i=0;i<pts.length;i++) if(c[i]>a+1e-9&&c[i]<b-1e-9) out.push(pts[i]); out.push(pointAt(pts,c,b)); return out;
}
function sliceLoop(pts,c,L,a,b){ // same for a closed path; a..b may wrap past the start
  while(a<0){a+=L;b+=L} while(a>=L){a-=L;b-=L}
  if(b<=L+1e-9) return slicePath(pts,c,a,Math.min(b,L));
  const p1=slicePath(pts,c,a,L),p2=slicePath(pts,c,0,b-L); return p1.concat(p2.slice(1));
}
// Split one path into the pieces burned during the passes (runs) and the tab pieces cut at the end.
function tabbedRuns(path,fracs,w){
  const pts=path.pts,c=cumLen(pts),L=c[c.length-1];
  if(!fracs.length||!(L>0)||!(w>0)) return {runs:[pts],tabs:[],cut:false};
  let iv=fracs.map(f=>[f*L-w/2,f*L+w/2]);
  if(!path.closed) iv=iv.map(([a,b])=>[Math.max(0,a),Math.min(L,b)]).filter(([a,b])=>b-a>1e-9);
  iv.sort((x,y)=>x[0]-y[0]);
  const m=[]; for(const v of iv){ if(m.length&&v[0]<=m[m.length-1][1]) m[m.length-1][1]=Math.max(m[m.length-1][1],v[1]); else m.push(v.slice()); }
  if(path.closed&&m.length>1&&m[m.length-1][1]-L>=m[0][0]){ const l=m.pop(); m[0]=[l[0]-L,Math.max(m[0][1],l[1]-L)]; }
  const tabLen=m.reduce((t,[a,b])=>t+b-a,0);
  if(tabLen>=L-1e-6) return {runs:[],tabs:[path.closed?sliceLoop(pts,c,L,0,L):pts],cut:true};
  const runs=[],tabs=[];
  if(path.closed){
    m.forEach(([a,b],k)=>{ tabs.push(sliceLoop(pts,c,L,a,b)); const na=k+1<m.length?m[k+1][0]:m[0][0]+L; if(na-b>1e-6) runs.push(sliceLoop(pts,c,L,b,na)); });
  } else {
    let s=0; for(const [a,b] of m){ if(a-s>1e-6) runs.push(slicePath(pts,c,s,a)); tabs.push(slicePath(pts,c,a,b)); s=b; }
    if(L-s>1e-6) runs.push(slicePath(pts,c,s,L));
  }
  return {runs,tabs,cut:true};
}
// Nearest point on a path: distance and arc length.
function nearestOnPath(pts,[px,py]){
  let best={d:Infinity,s:0},acc=0;
  for(let i=1;i<pts.length;i++){const [ax,ay]=pts[i-1],[bx,by]=pts[i],dx=bx-ax,dy=by-ay,L2=dx*dx+dy*dy,len=Math.sqrt(L2),
    t=L2?clamp(((px-ax)*dx+(py-ay)*dy)/L2,0,1):0,d=Math.hypot(px-ax-t*dx,py-ay-t*dy);
    if(d<best.d) best={d,s:acc+t*len}; acc+=len}
  return {...best,L:acc};
}
// Tab layout of a layer in its own (unscaled) units; null when it has no tabs or is not a cut layer.
// Fill engraves the inside of closed shapes. An open line has no inside, so in a Fill layer it's traced
// as a line instead. Ends within 0.5 mm count as closed (imported shapes often have a tiny gap).
const fillable=(p,scale=1)=>p.closed||(p.pts.length>2&&Math.hypot(p.pts[0][0]-p.pts[p.pts.length-1][0],p.pts[0][1]-p.pts[p.pts.length-1][1])*scale<=0.5);
/* ---- Splitting a layer by what's inside what (e.g. an SVG of several standees imported as one layer) ---- */
const polyArea=pts=>{ let a=0; for(let i=0,n=pts.length;i<n;i++){const [x1,y1]=pts[i],[x2,y2]=pts[(i+1)%n]; a+=x1*y2-x2*y1;} return Math.abs(a)/2; };
function pointInPoly([x,y],pts){ let inside=false;
  for(let i=0,j=pts.length-1;i<pts.length;j=i++){ const [xi,yi]=pts[i],[xj,yj]=pts[j];
    if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi) inside=!inside; }
  return inside; }
/* For each path, the index of the outermost closed path around it (itself if nothing is around it).
   A path counts as inside another when most of a handful of its points are. */
function outermostOf(paths,scale=1){
  const boxes=paths.map(p=>bbox(p.pts));
  const closed=paths.map((p,i)=>({i,p,bb:boxes[i],area:fillable(p,scale)?polyArea(p.pts):0})).filter(c=>c.area>0);
  const inside=(p,c)=>{ const n=p.pts.length,k=Math.min(5,n),hits=[...Array(k)].filter((_,j)=>pointInPoly(p.pts[Math.floor(j*n/k)],c.p.pts)).length; return hits*2>k; };
  const within=(a,b)=>a[0]>=b[0]-1e-6&&a[1]>=b[1]-1e-6&&a[2]<=b[2]+1e-6&&a[3]<=b[3]+1e-6;   // quick box test first
  const parent=paths.map((p,i)=>{ const myArea=fillable(p,scale)?polyArea(p.pts):0;
    let best=-1,bestArea=-1;   // the biggest closed path that contains this one
    for(const c of closed) if(c.i!==i&&c.area>myArea&&c.area>bestArea&&within(boxes[i],c.bb)&&inside(p,c)){best=c.i;bestArea=c.area;}
    return best<0?i:best; });
  return parent;
}
/* Fill: closed polygons (bed mm) grouped into separate shapes. A shape and everything inside it (holes,
   islands in holes) is one group; groups whose boxes overlap are merged, so overlapping shapes keep the
   even-odd result they always had and the burned area is exactly the same as filling everything at once. */
function fillGroups(polys){
  if(polys.length<2) return polys.length?[polys]:[];
  const paths=polys.map(pts=>({pts,closed:true})), top=outermostOf(paths), root=new Map();
  polys.forEach((p,i)=>{ const r=top[i]; if(!root.has(r)) root.set(r,[]); root.get(r).push(i); });
  let groups=[...root.values()].map(ix=>({ix,bb:bbox(ix.flatMap(i=>polys[i]))}));
  const hit=(a,b)=>a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3];
  for(let merged=true;merged;){ merged=false;
    outer: for(let i=0;i<groups.length;i++) for(let j=i+1;j<groups.length;j++) if(hit(groups[i].bb,groups[j].bb)){
      const ix=[...groups[i].ix,...groups[j].ix]; groups[i]={ix,bb:bbox(ix.flatMap(n=>polys[n]))}; groups.splice(j,1); merged=true; break outer; } }
  return groups.map(g=>g.ix.map(i=>polys[i]));
}
/* The four ways to run a shape's scan rows (top or bottom first, left or right first), each as a list of
   [fromX, toX, y] in burn order, so the job can start each shape from the corner nearest the head. */
function fillPlans(rows){
  const flat=rs=>rs.flatMap(r=>r.segs.map(([a,b])=>[a,b,r.y]));
  const flipRow=r=>({y:r.y,segs:r.segs.slice().reverse().map(([a,b])=>[b,a])});
  const down=rows, up=rows.slice().reverse();
  return [flat(down),flat(down.map(flipRow)),flat(up),flat(up.map(flipRow))];
}
/* The order layers burn in. 'auto': images, then fills, then lines (engrave before cutting, so parts don't drop
   or shift before they're engraved), each in layer-list order. 'list': straight down the layer list. */
const burnRank=o=>o.type==='image'?0:o.mode==='fill'?1:2;
function burnSequence(objects,order){
  const b=objects.filter(o=>!o.reference&&!o.maskOnly&&!o.hidden);
  return order==='list'?b:b.slice().sort((x,y)=>burnRank(x)-burnRank(y));
}
// Open lines (bed mm) thickened to `w` mm wide with round ends and joins, merged where they overlap: closed outlines.
function thickenLines(lines,w){
  const co=new ClipperLib.ClipperOffset(2,0.01*CL); co.AddPaths(lines.map(clIn),ClipperLib.JoinType.jtRound,ClipperLib.EndType.etOpenRound);
  const out=new ClipperLib.Paths(); co.Execute(out,w/2*CL);
  return clOut(out).map(p=>[...p,p[0]]);
}
const hasTabs=o=>o.type==='vector'&&o.mode==='line'&&o.tabs?.length>0;
function layerTabs(o){
  if(!hasTabs(o)) return null; const w=(o.tabWidth??1)/o.scale;
  return o.paths.map((p,idx)=>tabbedRuns(p,o.tabs.filter(t=>t.p===idx).map(t=>t.f),w));
}

// A layer's placement: x,y = top-left of its unrotated box, scale, and rot (degrees, clockwise on screen) about its centre.
// A layer is mirrored inside its own box (flipX: left-right, flipY: top-bottom), then rotated about its centre.
function layerXf(o){
  const w=o.w0*o.scale,h=o.h0*o.scale,cx=o.x+w/2,cy=o.y+h/2,a=(o.rot||0)*Math.PI/180,c=Math.cos(a),sn=Math.sin(a);
  const mx=o.flipX?-1:1,my=o.flipY?-1:1;
  return {w,h,cx,cy,a,mx,my,
    f:(px,py)=>{const ux=(px*o.scale-w/2)*mx,uy=(py*o.scale-h/2)*my; return [cx+ux*c-uy*sn,cy+ux*sn+uy*c]},       // layer units -> bed mm
    inv:(x,y)=>{const dx=x-cx,dy=y-cy; return [((dx*c+dy*sn)*mx+w/2)/o.scale,((-dx*sn+dy*c)*my+h/2)/o.scale]}}; // bed mm -> layer units
}
const unflipped=o=>o.flipX||o.flipY?{...o,flipX:false,flipY:false}:o;
// Grab handles of a selected layer, in bed mm: 4 corners (0=top-left,1=top-right,2=bottom-right,3=bottom-left) + rotate knob.
function layerHandles(o,k){ const T=layerXf(o),cs=layerCorners(o),c=Math.cos(T.a),sn=Math.sin(T.a),off=26/k;
  const top=[(cs[0][0]+cs[1][0])/2,(cs[0][1]+cs[1][1])/2]; return {corners:cs,top,knob:[top[0]+off*sn,top[1]-off*c],T}; }
const layerCorners=o=>{const T=layerXf(unflipped(o)); return [T.f(0,0),T.f(o.w0,0),T.f(o.w0,o.h0),T.f(0,o.h0)]};   // the box, in visual order
// Smooth curve through control points (centripetal Catmull-Rom). Returns one point list per segment.
function splineSegments(c,closed){
  const n=c.length; if(n<2) return [];
  const P=i=>closed?c[(i%n+n)%n]:c[clamp(i,0,n-1)], segs=[], cnt=closed?n:n-1;
  for(let i=0;i<cnt;i++){
    const p0=P(i-1),p1=P(i),p2=P(i+1),p3=P(i+2), d=(a,b)=>Math.max(1e-4,Math.pow(Math.hypot(b[0]-a[0],b[1]-a[1]),0.5));
    const t0=0,t1=t0+d(p0,p1),t2=t1+d(p1,p2),t3=t2+d(p2,p3);
    const L=Math.hypot(p2[0]-p1[0],p2[1]-p1[1]), m=clamp(Math.ceil(L/0.3),4,240), out=[];
    for(let j=(i===0?0:1);j<=m;j++){ const t=t1+(t2-t1)*j/m, lerp=(a,b,ta,tb)=>{const u=tb===ta?0:(t-ta)/(tb-ta);return [a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u]};
      const A1=lerp(p0,p1,t0,t1),A2=lerp(p1,p2,t1,t2),A3=lerp(p2,p3,t2,t3),B1=lerp(A1,A2,t0,t2),B2=lerp(A2,A3,t1,t3); out.push(lerp(B1,B2,t1,t2)); }
    segs.push(out);
  }
  return segs;
}
const splinePts=(c,closed)=>{const pts=splineSegments(c,closed).flat(); if(closed&&pts.length) pts.push(pts[0].slice()); return pts};
// Rebuild a curve layer from control points given in bed mm.
function curveLayer(base,ctrlD,closed){
  const n=normalizePaths([{pts:splinePts(ctrlD,closed),closed}]);
  return {...base,type:'vector',kind:'curve',closed,ctrl:ctrlD.map(([x,y])=>[x-n.minX,y-n.minY]),x:n.minX,y:n.minY,paths:n.paths,w0:n.w0,h0:n.h0,scale:1,rot:0,flipX:false,flipY:false};
}
// Closed outlines of a layer in bed mm (used as a clip shape).
const closedPolys=o=>{ if(!o||o.type!=='vector') return []; const T=layerXf(o); return o.paths.filter(p=>p.closed).map(p=>p.pts.map(([x,y])=>T.f(x,y))); };
const canClip=o=>o&&o.type==='vector'&&o.paths.some(p=>p.closed);
// 1 for raster pixels whose centre is inside the polygons (even-odd), 0 outside.
function rasterMask(polys,cols,rows,x0,y0,lpmm){
  const m=new Uint8Array(cols*rows), edges=[];
  for(const pts of polys) for(let i=0;i<pts.length-1;i++){const a=pts[i],b=pts[i+1]; if(a[1]!==b[1]) edges.push(a[1]<b[1]?[a[0],a[1],b[0],b[1]]:[b[0],b[1],a[0],a[1]]);}
  for(let r=0;r<rows;r++){ const y=y0+(r+0.5)/lpmm, xs=[];
    for(const [ax,ay,bx,by] of edges) if(y>=ay&&y<by) xs.push(ax+(y-ay)*(bx-ax)/(by-ay));
    xs.sort((p,q)=>p-q);
    for(let i=0;i+1<xs.length;i+=2){ const c0=Math.max(0,Math.ceil((xs[i]-x0)*lpmm-0.5)),c1=Math.min(cols-1,Math.floor((xs[i+1]-x0)*lpmm-0.5)); for(let c=c0;c<=c1;c++) m[r*cols+c]=1; } }
  return m;
}
const pathsIds=new WeakMap(); let pathsSeq=0; const pathsId=a=>{ if(!pathsIds.has(a)) pathsIds.set(a,++pathsSeq); return pathsIds.get(a); };

function objectBounds(o){ if(!o.rot) return [o.x,o.y,o.x+o.w0*o.scale,o.y+o.h0*o.scale]; return bbox(layerCorners(o)); }
const normDeg=d=>{d=((d+180)%360+360)%360-180; return Math.abs(d)<1e-9?0:+d.toFixed(4)};
// Bounds of what actually burns: a clipped image only covers the overlap with its clip shape.
// Exactly what burns, in bed mm: images by their burning pixels (after clipping), vectors by their real geometry.
const clipFor=(o,all)=>o.type==='image'&&o.clipId!=null&&all?all.find(x=>x.id===o.clipId):null;
const layerPoints=o=>{const T=layerXf(o); return o.paths.flatMap(p=>p.pts.map(([x,y])=>T.f(x,y)))};
function burnBounds(o,all){
  if(o.type==='image'){ try{ const R=getRaster(o,clipFor(o,all)); if(!R.burn) return null; const [x0,y0]=objectBounds(o),l=o.lpmm;
      return [x0+R.burn[0]/l,y0+R.burn[1]/l,x0+(R.burn[2]+1)/l,y0+(R.burn[3]+1)/l]; }catch(e){ return objectBounds(o); } }
  const pts=layerPoints(o); return pts.length?bbox(pts):null; }
function convexHull(pts){
  const P=[...pts].sort((a,b)=>a[0]-b[0]||a[1]-b[1]); if(P.length<3) return P;
  const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]), lo=[],up=[];
  for(const p of P){ while(lo.length>=2&&cr(lo[lo.length-2],lo[lo.length-1],p)<=0) lo.pop(); lo.push(p); }
  for(let i=P.length-1;i>=0;i--){ const p=P[i]; while(up.length>=2&&cr(up[up.length-2],up[up.length-1],p)<=0) up.pop(); up.push(p); }
  return lo.slice(0,-1).concat(up.slice(0,-1));
}
// Closed outlines to trace when framing in "outline" mode, in bed mm.
function layerOutlines(o,all){
  const c=clipFor(o,all); if(canClip(c)) return closedPolys(c);
  if(o.type==='image'){ try{ const R=getRaster(o,null),[x0,y0]=objectBounds(o),l=o.lpmm,pts=[];
      for(let r=0;r<R.rows;r++) if(R.rowFirst[r]>=0){ const xa=x0+R.rowFirst[r]/l,xb=x0+(R.rowLast[r]+1)/l,ya=y0+r/l,yb=y0+(r+1)/l; pts.push([xa,ya],[xa,yb],[xb,ya],[xb,yb]); }
      return pts.length?[convexHull(pts)]:[]; }catch(e){ const [a,b,cx,d]=objectBounds(o); return [[[a,b],[cx,b],[cx,d],[a,d]]]; } }
  const pts=layerPoints(o); return pts.length?[convexHull(pts)]:[]; }
function jobBounds(objects,all){
  if(!objects.length) return null; let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;
  for(const o of objects){const bb=burnBounds(o,all); if(!bb) continue; const [x0,y0,x1,y1]=bb; a=Math.min(a,x0);b=Math.min(b,y0);c=Math.max(c,x1);d=Math.max(d,y1)}
  return isFinite(a)?[a,b,c,d]:null;
}

function generateGcode(objects,s){
  const L=[`; LaserForge v${APP_VERSION} job`,'G21 ; millimetres','G90 ; absolute coordinates','M4 S0 ; dynamic laser power (requires $32=1)'];
  let x=0,y=0,t=0,lastF=null,lastS=null; const RAPID=6000;
  // Each shape on each pass is a "segment", so a running job can skip the shape it is burning.
  const segOf=L.map(()=>-1), tl=L.map(()=>0), segs=[]; let cur=-1, pendT=0; // tl: estimated seconds per line
  const push=line=>{L.push(line); segOf.push(cur); tl.push(pendT); pendT=0; const g=cur>=0&&segs[cur];
    if(g){ g.bb[0]=Math.min(g.bb[0],x);g.bb[1]=Math.min(g.bb[1],y);g.bb[2]=Math.max(g.bb[2],x);g.bb[3]=Math.max(g.bb[3],y); if(g.pts) g.pts.push([x,y]); } };
  const beginSeg=(key,name,passes,label,poly)=>{ cur=segs.length; segs.push({key,name,passes,label,bb:[x,y,x,y],pts:poly?[[x,y]]:null}); lastS=null; lastF=null; };
  const endSeg=()=>{cur=-1};
  const MY=yd=>s.origin==='bottom-left'?s.bedH-yd:yd;
  const SV=pct=>Math.round(clamp(pct,0,100)/100*s.maxS);
  const g0=(nx,ny)=>{const dt=Math.hypot(nx-x,ny-y)/RAPID; t+=dt; pendT=dt*60; x=nx;y=ny; push(`G0 X${f3(nx)} Y${f3(ny)}`)};
  const g1=(nx,ny,S,F)=>{const dt=Math.hypot(nx-x,ny-y)/F; t+=dt; pendT=dt*60; let l=`G1 X${f3(nx)} Y${f3(ny)}`;
    if(S!==lastS){l+=` S${S}`;lastS=S} if(F!==lastF){l+=` F${F}`;lastF=F} x=nx;y=ny; push(l)};
  const tabCache=new Map();
  const byId=new Map(objects.map(o=>[o.id,o])), clipOf=o=>o.clipId!=null?byId.get(o.clipId):null;
  const sorted=burnSequence(objects,s.burnOrder);
  for(const o of sorted){
    push(`; --- ${o.name}${o.presetLabel?` [${o.presetLabel}]`:''} (${o.type==='image'?'image':o.mode}) speed ${o.speed} power ${o.power}% passes ${o.passes}`);
    const passTag=pass=>o.passes>1?`, pass ${pass+1}/${o.passes}`:'';
    for(let pass=0;pass<o.passes;pass++){
      if(o.type==='vector'&&o.mode==='line'){
        const S=SV(o.power), tm=o.tabs?.length?(tabCache.get(o)||tabCache.set(o,layerTabs(o)).get(o)):null;
        const T=layerXf(o), toM=pts=>pts.map(([px,py])=>{const [bx,by]=T.f(px,py); return [bx,MY(by)]});
        const paths=tm?o.paths.flatMap((p,idx)=>tm[idx].cut?tm[idx].runs.map(r=>({idx,closed:false,pts:toM(r)})):[{idx,closed:p.closed,pts:toM(p.pts)}])
                      :o.paths.map((p,idx)=>({idx,closed:p.closed,pts:toM(p.pts)}));
        for(const {pts,idx} of orderPaths(paths,x,y)){
          const nm=`${o.name}${o.paths.length>1?` part ${idx+1}`:''}`; beginSeg(`${o.id}:${idx}`,nm,o.passes,nm+passTag(pass),true);
          g0(pts[0][0],pts[0][1]); for(let i=1;i<pts.length;i++) g1(pts[i][0],pts[i][1],S,o.speed); endSeg(); }
      } else if(o.type==='vector'){
        // Each separate shape (with its holes) is filled on its own, nearest first, so the head doesn't
        // sweep across the gaps between shapes on every row. Each one is a "shape" for Next shape.
        const S=SV(o.power), iv=Math.max(0.02,o.interval);
        const T=layerXf(o), toB=p=>p.pts.map(([px,py])=>T.f(px,py));
        const fillPolys=o.paths.filter(p=>fillable(p,o.scale)).map(toB);
        const groups=o.kind==='qr'?(fillPolys.length?[fillPolys]:[]):fillGroups(fillPolys);   // a QR code is one dense pattern: sweep it whole
        let open=o.paths.filter(p=>!fillable(p,o.scale)).map(toB);
        // Line width: open lines are thickened to that width (round ends) and filled like the shapes, instead of traced
        if(o.lineWidth>0&&open.length){ groups.push(...fillGroups(thickenLines(open,o.lineWidth))); open=[]; }
        const plans=groups.map(g=>fillPlans(scanFill(g,iv))).filter(v=>v[0].length);
        const many=plans.length+(open.length?1:0)>1;
        for(let k=0;plans.length;k++){
          // the shape whose nearest starting corner is closest to the head, started from that corner
          const here=[x,MY(y)]; let best=null;
          plans.forEach((vs,gi)=>vs.forEach(v=>{const d=Math.hypot(v[0][0]-here[0],v[0][2]-here[1]); if(!best||d<best.d) best={d,gi,v};}));
          plans.splice(best.gi,1);
          const nm=many?`${o.name} shape ${k+1}`:o.name; beginSeg(`${o.id}:f${k}`,nm,o.passes,nm+passTag(pass),false);
          // Overscan: each row starts a little before the shape and runs a little past it with the laser off, so the
          // head is at full speed while it burns (no darker edges). Gaps inside a row are crossed at speed, laser off.
          const ov=Math.max(0,s.overscan), cx=v=>clamp(v,0,s.bedW), segs=best.v;
          for(let i=0;i<segs.length;i++){ const [a,b,yy]=segs[i], Y=MY(yy), d=Math.sign(b-a)||1;
            if(!ov){ g0(a,Y); g1(b,Y,S,o.speed); continue; }
            if(i>0&&segs[i-1][2]===yy) g1(a,Y,0,o.speed); else { g0(cx(a-d*ov),Y); g1(a,Y,0,o.speed); }
            g1(b,Y,S,o.speed);
            if(!(i+1<segs.length&&segs[i+1][2]===yy)) g1(cx(b+d*ov),Y,0,o.speed); }
          endSeg(); }
        if(open.length){ const nm=many?`${o.name} lines`:o.name; beginSeg(`${o.id}:open`,nm,o.passes,nm+passTag(pass),false);
          for(const {pts} of orderPaths(open.map((pts,idx)=>({idx,closed:false,pts:pts.map(([px,py])=>[px,MY(py)])})),x,y)){
            g0(pts[0][0],pts[0][1]); for(let i=1;i<pts.length;i++) g1(pts[i][0],pts[i][1],S,o.speed); }
          endSeg(); }
      } else {
        beginSeg(String(o.id),o.name,o.passes,o.name+passTag(pass),false);
        const R=getRaster(o,clipOf(o)),px=1/o.lpmm,ov=Math.max(0,s.overscan),minP=Math.min(o.minPower||0,o.power),[ox,oy]=objectBounds(o);
        const val=v=>v<=0.001?0:SV(minP+v*(o.power-minP)); let n=0;
        for(let r=0;r<R.rows;r++){
          const off=r*R.cols; let first=-1,last=-1;
          for(let c=0;c<R.cols;c++) if(R.data[off+c]>0.001){if(first<0)first=c;last=c}
          if(first<0) continue;
          const Y=MY(oy+(r+0.5)*px), ltr=(n++%2===0);
          const runs=[]; let c=first;
          while(c<=last){const v=val(R.data[off+c]); let e=c; while(e+1<=last&&val(R.data[off+e+1])===v) e++; runs.push([c,e,v]); c=e+1;}
          if(ltr){ const sx=ox+first*px,ex=ox+(last+1)*px;
            g0(clamp(sx-ov,0,s.bedW),Y); g1(sx,Y,0,o.speed);
            for(const [a,b,v] of runs) g1(ox+(b+1)*px,Y,v,o.speed);
            g1(clamp(ex+ov,0,s.bedW),Y,0,o.speed);
          } else { const sx=ox+(last+1)*px,ex=ox+first*px;
            g0(clamp(sx+ov,0,s.bedW),Y); g1(sx,Y,0,o.speed);
            for(let i=runs.length-1;i>=0;i--){const [a,b,v]=runs[i]; g1(ox+a*px,Y,v,o.speed);}
            g1(clamp(ex-ov,0,s.bedW),Y,0,o.speed);
          }
        }
        endSeg();
      }
    }
  }
  // Tabs (sprues) are cut last of all, so every part stays held until the very end.
  const tabJobs=[];
  for(const o of sorted){ if(!hasTabs(o)||o.cutTabsAtEnd===false) continue;
    const tm=tabCache.get(o)||layerTabs(o);
    const T=layerXf(o); tm.forEach((r,idx)=>r.tabs.forEach(tp=>tabJobs.push({o,idx,pts:tp.map(([px,py])=>{const [bx,by]=T.f(px,py); return [bx,MY(by)]})}))); }
  if(tabJobs.length){
    push('; --- Cut tabs');
    const n={}; const left=[...tabJobs];
    while(left.length){ // nearest tab next
      let bi=0,bd=Infinity,rev=false;
      left.forEach((t,i)=>{const a=t.pts[0],b=t.pts[t.pts.length-1],da=Math.hypot(a[0]-x,a[1]-y),db=Math.hypot(b[0]-x,b[1]-y); if(da<bd){bd=da;bi=i;rev=false} if(db<bd){bd=db;bi=i;rev=true}});
      const t=left.splice(bi,1)[0],o=t.o,S=SV(o.power); n[o.id]=(n[o.id]||0)+1;
      const pts=rev?[...t.pts].reverse():t.pts;
      beginSeg(`${o.id}:tab:${n[o.id]}`,`${o.name} tab ${n[o.id]}`,1,`${o.name} tab ${n[o.id]}`,true);
      g0(pts[0][0],pts[0][1]);
      for(let pass=0;pass<o.passes;pass++){ const seq=pass%2?[...pts].reverse():pts; for(let i=1;i<seq.length;i++) g1(seq[i][0],seq[i][1],S,o.speed); }
      endSeg();
    }
  }
  push('M5 ; laser off'); push('G0 X0 Y0');
  return {gcode:L.join('\n'),seconds:t*60,lines:L.length,L,segOf,tl,segs};
}
// True when keyboard focus is in a text box or dropdown (so shortcuts should not fire); checkboxes and buttons don't count.
const isTyping=()=>{const el=document.activeElement; if(!el) return false; if(el.isContentEditable||el.tagName==='TEXTAREA'||el.tagName==='SELECT') return true;
  return el.tagName==='INPUT'&&!['checkbox','radio','button','submit','file','range','color'].includes(el.type)};
function frameGcode(objects,s,all,mode='box'){
  const MY=yd=>s.origin==='bottom-left'?s.bedH-yd:yd;
  const S=Math.round(clamp(s.framePower,0,100)/100*s.maxS), F=s.frameSpeed;
  let loops;
  if(mode==='outline'){ loops=objects.flatMap(o=>layerOutlines(o,all)).filter(p=>p.length>=2); if(!loops.length) return null; }
  else { const b=jobBounds(objects,all); if(!b) return null; loops=[[[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]]]]; }
  const L=['G21','G90',S>0?'M3 S0':'M4 S0']; let x=0,y=0; const left=loops.map(l=>l.map(([px,py])=>[px,MY(py)]));
  while(left.length){ // nearest loop next, starting at its nearest point
    let bi=0,bk=0,bd=Infinity; left.forEach((l,i)=>l.forEach(([px,py],k)=>{const d=Math.hypot(px-x,py-y); if(d<bd){bd=d;bi=i;bk=k}}));
    const l=left.splice(bi,1)[0], seq=l.slice(bk).concat(l.slice(0,bk)); seq.push(seq[0]);
    L.push(`G0 X${f3(seq[0][0])} Y${f3(seq[0][1])}`); let first=true;
    for(const [px,py] of seq.slice(1)){ L.push(`G1 X${f3(px)} Y${f3(py)}${first?` S${S} F${F}`:''}`); first=false; }
    [x,y]=seq[0]; }
  L.push('M5'); return L;
}
/* Spots: visit points and flash a low-power dot at each (needs laser mode, $32=1).
   In laser mode GRBL only fires while in G1 mode, so each flash is "G1 + M3" with no move, a dwell, then M5. */
function spotGcode(spots,s){
  const S=Math.round(clamp(s.spotPower,0,10)/100*s.maxS), on=(Math.max(20,s.spotOn)/1000).toFixed(2), off=(Math.max(20,s.spotOff)/1000).toFixed(2);
  const L=['G21','G90','M5'];
  spots.forEach((p,i)=>{
    L.push(`G0 X${f3(p.x)} Y${f3(p.y)}`);
    for(let k=0;k<Math.max(1,s.spotFlashes);k++) L.push(`G1 F1000 M3 S${S}`,`G4 P${on}`,'M5',`G4 P${off}`);
    if(i<spots.length-1&&s.spotPause>0) L.push(`G4 P${(+s.spotPause).toFixed(1)}`);
  });
  L.push('M5'); return L;
}
const fmtTime=sec=>{sec=Math.round(sec);const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;return h?`${h}h ${m}m`:m?`${m}m ${s}s`:`${s}s`};

