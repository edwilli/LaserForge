/* Box maker. Wood: finger-jointed boxes (lid box, optionally with living-hinge rounded corners; drawer box;
   sliding-lid box). Card: a one-piece mailer tray with a tuck lid, with fold lines.
   Everything is in mm, y down. A generator returns groups of parts; each part becomes a layer:
   {group, name, role:'cut'|'fold', polys:[closed pts], lines:[open pts]}. Uses the Clipper helpers in saya.js. */
const BOX_DEFAULTS={material:'wood',style:'lid',rounded:false,dims:'inside',w:80,d:60,h:40,
  t:3,kerf:0.1,clearance:0.2,finger:0,radius:12,opens:'front',pull:'lip',
  cardT:0.4,folds:'score'};
const BOX_STYLES=[['lid','Lid box'],['drawer','Drawer box'],['slide','Sliding lid']];

const closeP=p=>p.length&&(p[0][0]!==p[p.length-1][0]||p[0][1]!==p[p.length-1][1])?[...p,p[0].slice()]:p;
const rectP=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]];
const circleP=(cx,cy,r,n=64)=>[...Array(n+1)].map((_,i)=>[cx+r*Math.cos(i/n*2*Math.PI),cy+r*Math.sin(i/n*2*Math.PI)]);
// Where a flat part sits in the assembled box (x right, y front to back, z up): the point (a,b) of the
// drawing at depth w into the sheet is at o + a*eu + b*ev + w*ek. The drawing's y runs down, so ev points
// down the face: a face spanning v0..V1 on axis v is placed at V1.
const E3=[[1,0,0],[0,1,0],[0,0,1]];
const placeAt=(u,U0,v,V1,k,k0,off=[0,0,0])=>{ const o=[0,0,0]; o[u]+=U0; o[v]+=V1; o[k]+=k0;
  return {o:o.map((x,i)=>x+off[i]),eu:E3[u],ev:E3[v].map(x=>-x),ek:E3[k]}; };
const toCl=polys=>polys.map(p=>clIn(p));
const fromCl=paths=>clOut(paths).map(closeP);
// union of `add`, minus `cut`, then grown by kerf/2 so the burned part comes out at its drawn size
function solid(add,cut=[],kerf=0){
  let r=clBool(ClipperLib.ClipType.ctUnion,toCl(add));
  if(cut.length) r=clBool(ClipperLib.ClipType.ctDifference,r,toCl(cut));
  if(kerf>0) r=clOffset(r,kerf/2);
  return fromCl(r);
}

/* Inside dimensions from what the user typed. Outside means the assembled box, lid included. */
function boxInside(o){
  const t=o.t,c=o.clearance;
  if(o.dims!=='outside') return {W:o.w,D:o.d,H:o.h};
  if(o.material==='card') return {W:o.w-2*o.cardT,D:o.d-2*o.cardT,H:o.h-o.cardT};
  if(o.style==='slide') return {W:o.w-4*t,D:o.d-2*t,H:o.h-2*t-c-railH(t)};
  if(o.style==='drawer') return {W:o.w-4*t-c,D:o.d-4*t-c,H:o.h-3*t-c};
  return {W:o.w-2*t,D:o.d-2*t,H:o.h-2*t};
}
const railH=t=>Math.max(t,4);

/* ---- finger joints ----
   A face is a slab: n = its normal axis (0 x, 1 y, 2 z), box = [[x0,x1],[y0,y1],[z0,z1]], pri = who wins
   corners (bottom/top 3, front/back 2, sides 1). Where two faces overlap, the overlap is split along the
   edge into fingers that belong alternately to one and the other; a corner cube where three faces meet
   belongs to the highest priority one. */
function fingerFace(P,faces,t,finger){
  const k=P.n, [u,v]=[0,1,2].filter(a=>a!==k), cut=[];
  for(const Q of faces){ if(Q===P||Q.n===k) continue;
    const I=[0,1,2].map(a=>[Math.max(P.box[a][0],Q.box[a][0]),Math.min(P.box[a][1],Q.box[a][1])]);
    if(I.some(([a,b])=>b-a<1e-6)) continue;
    const e=[u,v].find(a=>a!==Q.n), [a0,a1]=I[e], others=[0,1,2].filter(a=>a!==e);
    const corner=lo=>{ for(const R of faces){ if(R===P||R===Q||R.n!==e) continue;
        const [r0,r1]=R.box[e], hit=lo?r0<=a0+1e-6&&r1>=a0+t-1e-6:r0<=a1-t+1e-6&&r1>=a1-1e-6;
        if(hit&&others.every(a=>Math.min(R.box[a][1],I[a][1])-Math.max(R.box[a][0],I[a][0])>1e-6))
          return [P,Q,R].reduce((m,f)=>f.pri>m.pri?f:m); }
      return null; };
    const c0=corner(true), c1=corner(false), s0=a0+(c0?t:0), s1=a1-(c1?t:0), segs=[];
    if(c0) segs.push([a0,s0,c0]); if(c1) segs.push([s1,a1,c1]);
    // The fingers at the ends go to the face that owns a corner there (if it's one of these two), so its corner
    // cube is joined to it along both edges; otherwise to the lower-priority face.
    const lo=P.pri<Q.pri?P:Q, hi=lo===P?Q:P, L=s1-s0, cw=[c0,c1].find(c=>c===P||c===Q);
    const ends=cw||lo, other=ends===P?Q:P;
    let n=Math.round(L/finger); if(n%2===0) n+=1; if(n<3) n=L>=3*Math.max(1.5,t*0.6)?3:1;
    for(let i=0;i<n;i++) segs.push([s0+i*L/n,s0+(i+1)*L/n,i%2===0?ends:other]);
    for(const [b0,b1,own] of segs){ if(own===P) continue;
      const r=[]; r[e]=[b0,b1]; r[Q.n]=I[Q.n];
      cut.push(rectP(r[u][0],r[v][0],r[u][1],r[v][1])); }
  }
  // to 2D: u across, v up (so it is drawn the right way up)
  const [U0,U1]=P.box[u],[V0,V1]=P.box[v], flip=p=>p.map(([a,b])=>[a-U0,V1-b]);
  return {base:rectP(U0,V0,U1,V1),cut,flip,u,v,U0,V1};
}
function fingerParts(faces,t,finger,kerf,prefix,off,anim){
  return faces.map(P=>{ const f=fingerFace(P,faces,t,finger);
    return {group:prefix+P.name,name:`${prefix}${P.name}`,role:'cut',polys:solid([f.base],f.cut,kerf).map(f.flip),lines:[],
      place:placeAt(f.u,f.U0,f.v,f.V1,P.n,P.box[P.n][0],off),anim}; });
}
const boxFaces=(X,Y,Z,{top=false,front=true,frontZ=Z}={})=>{
  const t=boxFaces.t, F=[];
  F.push({name:'bottom',n:2,pri:3,box:[[0,X],[0,Y],[0,t]]});
  if(top) F.push({name:'top',n:2,pri:3,box:[[0,X],[0,Y],[Z-t,Z]]});
  if(front) F.push({name:'front',n:1,pri:2,box:[[0,X],[0,t],[0,frontZ]]});
  F.push({name:'back',n:1,pri:2,box:[[0,X],[Y-t,Y],[0,Z]]});
  F.push({name:'left side',n:0,pri:1,box:[[0,t],[0,Y],[0,Z]]});
  F.push({name:'right side',n:0,pri:1,box:[[X-t,X],[0,Y],[0,Z]]});
  return F; };
const plate=(name,w,h,kerf,place,anim)=>({group:name,name,role:'cut',polys:solid([rectP(0,0,w,h)],[],kerf),lines:[],place,anim});

/* ---- living hinge ---- straight slits across the strip, in columns `pitch` apart; odd columns stop short
   of both edges, even columns run off the edges, offset by half a slit, so the strip bends. */
function hingeLines(x0,x1,h,pitch=1.5,bridge=3,slit=18){
  const m=Math.max(1,Math.round((h-bridge)/(slit+bridge))), Ls=(h-bridge)/m-bridge, P=Ls+bridge, out=[];
  if(Ls<2) return out;
  let col=0;
  for(let x=x0+pitch/2;x<x1-pitch/4;x+=pitch,col++){
    if(col%2===0) for(let k=0;k<m;k++){ const y=bridge+k*P; out.push([[x,y],[x,y+Ls]]); }
    else for(let k=0;k<=m;k++){ const c=bridge/2+k*P, a=Math.max(0,c-Ls/2), b=Math.min(h,c+Ls/2); if(b-a>0.5) out.push([[x,a],[x,b]]); }
  }
  return out;
}

/* ---- the styles ---- */
function lidBox(o,I){
  const t=o.t,c=o.clearance,k=o.kerf,f=o.finger||Math.max(4,2.5*t);
  const X=I.W+2*t,Y=I.D+2*t,Z=I.H+t; boxFaces.t=t;
  return [...fingerParts(boxFaces(X,Y,Z),t,f,k,'Box '),
    plate('Box lid',X,Y,k,placeAt(0,0,1,Y,2,Z),'lid'),
    plate('Box lid lip (glue under the lid, centred)',I.W-2*c,I.D-2*c,k,placeAt(0,t+c,1,Y-t-c,2,Z-t),'lid')];
}
function roundedBox(o,I,maxLen){
  const t=o.t,c=o.clearance,k=o.kerf,f=o.finger||Math.max(4,2.5*t);
  const X=I.W+2*t,Y=I.D+2*t,H=I.H, r=Math.max(t+1,Math.min(o.radius,Math.min(X,Y)/2));
  const rc=r-t/2, A=Math.PI/2*rc, Lx=X-2*r, Ly=Y-2*r, ext=2;   // centreline arcs; hinge runs 2 mm past each arc
  // walk the wall's centreline clockwise from the middle of the back; straights know where they are on the plate
  const S=[{line:1,len:Lx/2,p:[X/2,0],d:[1,0],nrm:[0,1],ends:['seam','arc']},{arc:1,len:A,c:[X-r,r],a0:-90,rc},
    {line:1,len:Ly,p:[X,r],d:[0,1],nrm:[-1,0],ends:['arc','arc']},{arc:1,len:A,c:[X-r,Y-r],a0:0,rc},
    {line:1,len:Lx/2,p:[X-r,Y],d:[-1,0],nrm:[0,-1],ends:['arc','seam']},{line:1,len:Lx/2,p:[X/2,Y],d:[-1,0],nrm:[0,-1],ends:['seam','arc']},{arc:1,len:A,c:[r,Y-r],a0:90,rc},
    {line:1,len:Ly,p:[0,Y-r],d:[0,-1],nrm:[1,0],ends:['arc','arc']},{arc:1,len:A,c:[r,r],a0:180,rc},
    {line:1,len:Lx/2,p:[r,0],d:[1,0],nrm:[0,1],ends:['arc','seam']}];
  let s=0; for(const q of S){ q.s0=s; s+=q.len; q.s1=s; } const total=s;
  const tabs=[], notches=[], flex=[];
  for(const q of S){
    if(q.arc){ flex.push([q.s0-ext,q.s1+ext]); continue; }
    const m0=q.ends[0]==='arc'?ext+1:0.5, m1=q.ends[1]==='arc'?ext+1:0.5, U=q.len-m0-m1; if(U<2*t) continue;
    let n=Math.round(U/f); if(n%2===0) n+=1; n=Math.max(3,n);
    for(let i=1;i<n;i+=2){ const a=m0+i*U/n, b=m0+(i+1)*U/n; tabs.push([q.s0+a,q.s0+b]);
      const P=(d)=>[q.p[0]+q.d[0]*d,q.p[1]+q.d[1]*d], A0=P(a),B0=P(b), N=q.nrm;
      notches.push(closeP([A0,B0,[B0[0]+N[0]*t,B0[1]+N[1]*t],[A0[0]+N[0]*t,A0[1]+N[1]*t]])); }
  }
  // one strip, or two halves (seams in the middle of the back and of the front) if it won't fit the bed
  const cuts=total<=maxLen?[[0,total]]:[[0,total/2],[total/2,total]];
  const walls=cuts.map(([a,b],i)=>{
    const add=[rectP(0,0,b-a,H)];
    for(const [x0,x1] of tabs) if(x0>=a-1e-6&&x1<=b+1e-6) add.push(rectP(x0-a,H-0.01,x1-a,H+t));
    const lines=[]; for(const [x0,x1] of flex){ const lo=Math.max(a,x0),hi=Math.min(b,x1); if(hi>lo) lines.push(...hingeLines(lo-a,hi-a,H)); }
    const name=cuts.length===1?'Box wall (bends round the corners)':`Box wall ${i+1} of 2 (bends round the corners)`;
    return {group:name,name,role:'cut',polys:solid(add,[],k),lines,
      bend:{S,from:a,to:b,t,Y,z0:t,z1:H+t,tabs:tabs.filter(([x0,x1])=>x0>=a-1e-6&&x1<=b+1e-6)}}; });
  const rr=(w,h,rad)=>closeP(roundedRect(w,h,rad));
  const Z=H+t;
  return [{group:'Box bottom',name:'Box bottom',role:'cut',polys:solid([rr(X,Y,r)],notches,k),lines:[],place:placeAt(0,0,1,Y,2,0)},...walls,
    {group:'Box lid',name:'Box lid',role:'cut',polys:solid([rr(X,Y,r)],[],k),lines:[],place:placeAt(0,0,1,Y,2,Z),anim:'lid'},
    {group:'Box lid lip',name:'Box lid lip (glue under the lid, centred)',role:'cut',polys:solid([rr(X-2*t-2*c,Y-2*t-2*c,Math.max(0.5,r-t-c))],[],k),lines:[],
      place:placeAt(0,t+c,1,Y-t-c,2,Z-t),anim:'lid'}];
}
function slideBox(o,I){
  const t=o.t,c=o.clearance,k=o.kerf,f=o.finger||Math.max(4,2.5*t),rh=railH(t);
  const X=I.W+4*t,Y=I.D+2*t,Zf=t+I.H,Z=Zf+t+c+rh; boxFaces.t=t;
  const lw=X-2*t-c, ll=Y-t-c, nr=Math.min(7,lw/6), lipD=Math.max(6,2*t);
  return [...fingerParts(boxFaces(X,Y,Z,{frontZ:Zf}),t,f,k,'Box '),
    plate('Box liner 1 (inside the left side)',I.D,I.H,k,placeAt(1,t,2,t+I.H,0,t)), plate('Box liner 2 (inside the right side)',I.D,I.H,k,placeAt(1,t,2,t+I.H,0,X-2*t)),
    plate('Box side rail 1',Y-t,rh,k,placeAt(1,0,2,Z,0,t)), plate('Box side rail 2',Y-t,rh,k,placeAt(1,0,2,Z,0,X-2*t)),
    plate('Box back rail',I.W,rh,k,placeAt(0,2*t,2,Z,1,Y-2*t)),
    {group:'Box lid',name:o.pull==='notch'?'Box sliding lid (notch at the front)':'Box sliding lid',role:'cut',
      polys:solid([rectP(0,0,lw,ll)],o.pull==='notch'?[circleP(lw/2,ll,nr)]:[],k),lines:[],place:placeAt(0,t+c/2,1,ll,2,Zf),anim:'slide',travel:ll*0.85},
    // the pull: a strip glued on top of the lid along its front edge, between the rails
    ...(o.pull==='lip'?[{...plate('Box lid pull (glue on top of the lid, along the front edge)',I.W-2*c,lipD,k,placeAt(0,2*t+c,1,lipD,2,Zf+t),'slide'),travel:ll*0.85}]:[])];
}
function drawerBox(o,I){
  const t=o.t,c=o.clearance,k=o.kerf,f=o.finger||Math.max(4,2.5*t); boxFaces.t=t;
  const dx=I.W+2*t,dy=I.D+2*t,dz=I.H+t, X=dx+c+2*t,Y=dy+c+t,Z=dz+c+2*t, nr=Math.min(10,Z/4,X/6);
  const caseFaces=boxFaces(X,Y,Z,{top:true,front:false}), drawerFaces=boxFaces(dx,dy,dz), travel=dy*0.8;
  return [...fingerParts(caseFaces,t,f,k,'Case '),
    ...fingerParts(drawerFaces,t,f,k,'Drawer ',[t+c/2,0,t],'drawer').map(p=>({...p,travel})),
    {group:'Drawer face',name:'Drawer face (glue on the drawer front)',role:'cut',polys:solid([rectP(0,0,X,Z)],[circleP(X/2,0,nr)],k),lines:[],
      place:placeAt(0,0,2,Z,1,-t),anim:'drawer',travel}];
}

const mailerSizes=(L,W,H,tc)=>{ const T=Math.max(6,Math.min(H-2,H*0.7));
  return {T,Wl:W+tc,Hb:H+tc,g:Math.min(W*0.45,25),dh:Math.min(H-1,20),e:0.6,tw:L-2*tc-1,tr:Math.min(T/2,8)}; };
/* ---- card: mailer tray with a tuck lid ---- one piece: cut outline plus fold lines. */
function mailer(o,I){
  const L=I.W,W=I.D,H=I.H,tc=o.cardT;
  const {T,Wl,Hb,g,dh,e,tw,tr}=mailerSizes(L,W,H,tc);
  const yl=T, yb0=yl+Wl, yb=yb0+Hb, yf=yb+W, y1=yf+H;
  const tx=(L-tw)/2;
  const add=[], tap=(x0,y0,x1,y1,w,side,taper)=>{   // a flap on a vertical fold at x0..: trapezoid outward
    const s=side, a=[x0,y0+e], b=[x0+s*w,y0+taper], c2=[x0+s*w,y1-taper], d=[x0,y1-e]; return closeP([a,b,c2,d]); };
  // tuck flap with rounded far corners
  const arc=(cx,cy,a0,a1)=>[...Array(13)].map((_,i)=>{const a=a0+(a1-a0)*i/12; return [cx+tr*Math.cos(a),cy+tr*Math.sin(a)]});
  const tuck=[[tx,yl],...arc(tx+tr,tr,Math.PI,1.5*Math.PI),...arc(tx+tw-tr,tr,1.5*Math.PI,2*Math.PI),[tx+tw,yl]];
  add.push(closeP(tuck));
  add.push(rectP(-tc,yl,L+tc,yb0));                       // lid
  add.push(tap(-tc,yl,-tc,yb0,dh,-1,Math.min(dh,Wl/4))); add.push(tap(L+tc,yl,L+tc,yb0,dh,1,Math.min(dh,Wl/4)));   // lid dust flaps
  add.push(rectP(0,yb0,L,yb));                             // back wall
  add.push(tap(0,yb0,0,yb,g,-1,Math.min(4,Hb/4))); add.push(tap(L,yb0,L,yb,g,1,Math.min(4,Hb/4)));   // its glue flaps
  add.push(rectP(0,yb,L,yf));                              // bottom
  add.push(rectP(-H,yb,0,yf)); add.push(rectP(L,yb,L+H,yf)); // side walls
  add.push(rectP(0,yf,L,y1));                              // front wall
  add.push(tap(0,yf,0,y1,g,-1,Math.min(4,H/4))); add.push(tap(L,yf,L,y1,g,1,Math.min(4,H/4)));
  const thumb=circleP(L/2,y1,Math.min(8,L/6,H/3));
  const outline=solid(add,[thumb],0);
  const folds=[[[tx,yl],[tx+tw,yl]],[[0,yb0],[L,yb0]],[[0,yb],[L,yb]],[[0,yf],[L,yf]],[[0,yb],[0,yf]],[[L,yb],[L,yf]],
    [[-tc,yl+e],[-tc,yb0-e]],[[L+tc,yl+e],[L+tc,yb0-e]],[[0,yb0+e],[0,yb-e]],[[L,yb0+e],[L,yb-e]],[[0,yf+e],[0,y1-e]],[[L,yf+e],[L,y1-e]]];
  const dashed=o.folds==='perforate'?folds.flatMap(([a,b])=>{ const len=Math.hypot(b[0]-a[0],b[1]-a[1]), n=Math.max(1,Math.floor((len+2)/5)), out=[];
    for(let i=0;i<n;i++){ const s0=i*5/len, s1=Math.min(1,(i*5+3)/len); out.push([[a[0]+(b[0]-a[0])*s0,a[1]+(b[1]-a[1])*s0],[a[0]+(b[0]-a[0])*s1,a[1]+(b[1]-a[1])*s1]]); } return out; }):folds;
  return [{group:'Mailer',name:'Mailer box folds',role:'fold',polys:[],lines:dashed},
          {group:'Mailer',name:'Mailer box cut',role:'cut',polys:outline,lines:[]}];
}

/* All the parts for a box, or throws an Error with a message for the user. */
function makeBox(opt,maxLen=380){
  const o0={...BOX_DEFAULTS,...opt}, turn=o0.material==='wood'&&o0.opens==='side'&&(o0.style==='slide'||o0.style==='drawer');
  // opening on the side: the same box built with width and depth swapped, its "front" (the end that opens) on the side
  const o=turn?{...o0,w:o0.d,d:o0.w}:o0, G=boxInside(o), I=turn?{W:G.D,D:G.W,H:G.H}:G, t=o.material==='card'?o.cardT:o.t;
  if(!(t>0)) throw new Error('Set the material thickness.');
  for(const [v,nm] of [[I.W,'width'],[I.D,'depth'],[I.H,'height']])
    if(!(v>=Math.max(5,3*t))) throw new Error(`The inside ${nm} would be ${v.toFixed(1)} mm: make the box bigger${o.dims==='outside'?' (outside sizes include the walls and lid)':''}.`);
  if(o.material==='card') return {parts:mailer(o,I),inside:I,card:{L:I.W,W:I.D,H:I.H,tc:o.cardT,...mailerSizes(I.W,I.D,I.H,o.cardT)}};
  const parts=o.style==='slide'?slideBox(o,G):o.style==='drawer'?drawerBox(o,G):o.rounded?roundedBox(o,G,maxLen):lidBox(o,G);
  return {parts,inside:I,t:o.t,turn};
}

/* Pack rectangles (each {w,h}) onto as few W x H plates as possible, `gap` mm apart: MaxRects with the
   best-short-side fit, biggest pieces first, turning a piece 90 degrees when that fits better.
   Returns one {plate (0-based), x, y, turned} per rectangle, in the order given. */
function packPlates(sizes,W,H,gap=4){
  const bins=[], out=new Array(sizes.length);
  const newBin=()=>{ const b={free:[{x:0,y:0,w:W+gap,h:H+gap}]}; bins.push(b); return b; };
  const place=(b,r)=>{   // split every free rectangle the new one overlaps, then drop the ones inside others
    const next=[];
    for(const f of b.free){
      if(r.x>=f.x+f.w||r.x+r.w<=f.x||r.y>=f.y+f.h||r.y+r.h<=f.y){ next.push(f); continue; }
      if(r.x>f.x) next.push({x:f.x,y:f.y,w:r.x-f.x,h:f.h});
      if(r.x+r.w<f.x+f.w) next.push({x:r.x+r.w,y:f.y,w:f.x+f.w-r.x-r.w,h:f.h});
      if(r.y>f.y) next.push({x:f.x,y:f.y,w:f.w,h:r.y-f.y});
      if(r.y+r.h<f.y+f.h) next.push({x:f.x,y:r.y+r.h,w:f.w,h:f.y+f.h-r.y-r.h});
    }
    b.free=next.filter((a,i)=>!next.some((c,j)=>j!==i&&a.x>=c.x&&a.y>=c.y&&a.x+a.w<=c.x+c.w&&a.y+a.h<=c.y+c.h&&(j<i||a.w!==c.w||a.h!==c.h||a.x!==c.x||a.y!==c.y)));
  };
  const order=sizes.map((s,i)=>i).sort((a,b)=>sizes[b].w*sizes[b].h-sizes[a].w*sizes[a].h);
  for(const i of order){
    const w=sizes[i].w+gap, h=sizes[i].h+gap; let best=null;
    const tryBin=(b,bi)=>{ for(const f of b.free) for(const [ww,hh,turned] of [[w,h,false],[h,w,true]]){
        if(ww>f.w+1e-9||hh>f.h+1e-9) continue;
        const sc=[bi,Math.min(f.w-ww,f.h-hh),Math.max(f.w-ww,f.h-hh)];   // fewest plates first, then the snuggest fit
        if(!best||sc[0]<best.sc[0]||(sc[0]===best.sc[0]&&(sc[1]<best.sc[1]||(sc[1]===best.sc[1]&&sc[2]<best.sc[2])))) best={sc,b,bi,x:f.x,y:f.y,w:ww,h:hh,turned}; } };
    bins.forEach(tryBin);
    if(!best){ const b=newBin(); tryBin(b,bins.length-1); }
    if(!best){ out[i]={plate:bins.length-1,x:0,y:0,turned:false,tooBig:true}; continue; }   // bigger than a plate
    place(best.b,{x:best.x,y:best.y,w:best.w,h:best.h});
    out[i]={plate:best.bi,x:best.x,y:best.y,turned:best.turned};
  }
  return out;
}
