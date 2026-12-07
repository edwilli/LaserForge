/* 3D preview for the box maker: the box assembled from its real pieces (fingers, hinge wall, rails),
   with sliders to pull it apart and to open it. Drag to turn it, scroll to zoom. Uses three.js (vendor). */
const WOOD=[0xd9b382,0xcfa676,0xe2bf90,0xc89b68,0xddb98a,0xd4ab7b];
const CARD=[0xc8a57a,0xbf9c70,0xd0ae84];

// The hinge wall's centreline, in the bottom plate's drawing (y down from the back): point and inward normal
function wallAt(S,s,t){
  const q=S.find(q=>s<=q.s1+1e-9)||S[S.length-1], d=s-q.s0;
  if(q.line) return {p:[q.p[0]+q.d[0]*d+q.nrm[0]*t/2,q.p[1]+q.d[1]*d+q.nrm[1]*t/2],n:q.nrm};
  const a=(q.a0*Math.PI/180)+d/q.rc, c=[Math.cos(a),Math.sin(a)];
  return {p:[q.c[0]+q.rc*c[0],q.c[1]+q.rc*c[1]],n:[-c[0],-c[1]]};
}
// A curved band of wall between s0 and s1 (along the centreline), from height z0 to z1, as a closed mesh
function wallGeom(b,s0,s1,z0,z1){
  const {S,t,Y}=b, ss=new Set([s0,s1]);
  for(const q of S){ if(q.s0>s0&&q.s0<s1) ss.add(q.s0); if(q.arc) for(let i=1;i<16;i++){ const v=q.s0+q.len*i/16; if(v>s0&&v<s1) ss.add(v); } }
  const xs=[...ss].sort((a,b)=>a-b), pos=[], idx=[];
  for(const s of xs){ const {p,n}=wallAt(S,s,t);
    for(const [side,z] of [[-1,z0],[-1,z1],[1,z1],[1,z0]]) pos.push(p[0]+n[0]*side*t/2,Y-(p[1]+n[1]*side*t/2),z); }   // outer bottom, outer top, inner top, inner bottom
  const q=(a,b,c,d)=>idx.push(a,b,c,a,c,d);
  for(let i=0;i+1<xs.length;i++){ const A=i*4,B=A+4; for(let j=0;j<4;j++){ const j2=(j+1)%4; q(A+j,B+j,B+j2,A+j2); } }
  const L=(xs.length-1)*4; q(0,1,2,3); q(L+3,L+2,L+1,L);
  const g=new THREE.BufferGeometry(); g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// A flat part: its outline (and holes) extruded by the thickness, moved to where it sits in the box
function flatGeom(polys,place,t){
  const area=p=>{ let a=0; for(let i=0;i+1<p.length;i++) a+=p[i][0]*p[i+1][1]-p[i+1][0]*p[i][1]; return a/2; };
  const ps=polys.filter(p=>p.length>=4).map(p=>({p,a:area(p)})).sort((x,y)=>Math.abs(y.a)-Math.abs(x.a));
  if(!ps.length) return null;
  const sign=Math.sign(ps[0].a), shapes=[];
  for(const {p,a} of ps){ const v=p.slice(0,-1).map(([x,y])=>new THREE.Vector2(x,y));
    if(Math.sign(a)===sign||!shapes.length) shapes.push(new THREE.Shape(v)); else shapes[0].holes.push(new THREE.Path(v)); }
  const g=new THREE.ExtrudeGeometry(shapes,{depth:t,bevelEnabled:false,curveSegments:4});
  const {o,eu,ev,ek}=place, m=new THREE.Matrix4();
  m.set(eu[0],ev[0],ek[0],o[0], eu[1],ev[1],ek[1],o[1], eu[2],ev[2],ek[2],o[2], 0,0,0,1);
  g.applyMatrix4(m);
  if(m.determinant()<0){   // a mirrored placement turns the triangles inside out: wind them back
    for(const name of ['position','normal','uv']){ const at=g.getAttribute(name); if(!at) continue; const n=at.itemSize, a=at.array;
      for(let i=0;i<a.length;i+=3*n) for(let j=0;j<n;j++){ const t1=a[i+n+j]; a[i+n+j]=a[i+2*n+j]; a[i+2*n+j]=t1; } } }
  return g;
}
const poly=(pts)=>[...pts,pts[0]];

/* The meshes for a box: [{geoms, anim, travel, pivot}] in box coordinates (z up). */
function box3dParts(opt){
  const b=makeBox({...opt,kerf:0},1e9), out=[];
  if(b.card){ const {L,W,H,tc,T,Wl,Hb,g,dh,e,tw,tr}=b.card, th=Math.max(tc,0.4);
    const add=(pts,place,anim)=>out.push({geoms:[flatGeom([poly(pts)],place,th)],anim,hinge:[W,Hb]});
    const rect=(w,h)=>[[0,0],[w,0],[w,h],[0,h]];
    add(rect(L,W),placeAt(0,0,1,W,2,-th));                      // bottom
    add(rect(L,H),placeAt(0,0,2,H,1,-th));                      // front wall
    add(rect(L,Hb),placeAt(0,0,2,Hb,1,W));                      // back wall
    add(rect(W,H),placeAt(1,0,2,H,0,-th)); add(rect(W,H),placeAt(1,0,2,H,0,L));   // side walls
    const tp=Math.min(4,H/4), front=[[0,e],[g,tp],[g,H-tp],[0,H-e]], back=[[g,e],[0,tp],[0,Hb-tp],[g,Hb-e]];
    add(front,placeAt(1,0,2,H,0,0)); add(front,placeAt(1,0,2,H,0,L-th));          // glue flaps, inside the side walls
    add(back,placeAt(1,W-g,2,Hb,0,0)); add(back,placeAt(1,W-g,2,Hb,0,L-th));
    // the lid, its dust flaps and the tuck flap swing together about the top of the back wall
    add(rect(L+2*tc,Wl),placeAt(0,-tc,1,W,2,Hb),'flap');
    const td=Math.min(dh,Wl/4), dust=[[e,0],[Wl-e,0],[Wl-td,dh],[td,dh]];
    add(dust,placeAt(1,-tc,2,Hb,0,th),'flap'); add(dust,placeAt(1,-tc,2,Hb,0,L-2*th),'flap');
    const tx=(L-tw)/2, arc=(cx,cy,a0,a1)=>[...Array(9)].map((_,i)=>{const a=a0+(a1-a0)*i/8; return [cx+tr*Math.cos(a),cy+tr*Math.sin(a)]});
    add([[tx,0],[tx+tw,0],...arc(tx+tw-tr,T-tr,0,Math.PI/2),...arc(tx+tr,T-tr,Math.PI/2,Math.PI)],placeAt(0,0,2,Hb,1,0),'flap');
    return {parts:out,card:true};
  }
  for(const p of b.parts){
    if(p.bend){ const B=p.bend, gs=[wallGeom(B,B.from,B.to,B.z0,B.z1)];
      for(const [a,c] of B.tabs) gs.push(wallGeom(B,a,c,0,B.z0+0.01));
      out.push({geoms:gs,name:p.name}); continue; }
    if(p.place) out.push({geoms:[flatGeom(p.polys,p.place,b.t)],anim:p.anim,travel:p.travel,name:p.name});
  }
  if(b.turn){ const m=new THREE.Matrix4().makeRotationZ(Math.PI/2);   // opens on the side: turn it so the front faces right
    for(const p of out) p.geoms.forEach(g=>g&&g.applyMatrix4(m)); }
  return {parts:out,card:false,turn:b.turn};
}

function Box3D({opt,onClose}){
  const host=useRef(null), st=useRef(null);
  const [explode,setExplode]=useState(0), [open,setOpen]=useState(0), [err,setErr]=useState('');
  // the scene, camera and controls, once
  useEffect(()=>{
    const el=host.current, R=new THREE.WebGLRenderer({antialias:true,alpha:true});
    R.setPixelRatio(Math.min(2,window.devicePixelRatio||1)); el.appendChild(R.domElement);
    const scene=new THREE.Scene(), cam=new THREE.PerspectiveCamera(32,1,1,10000);
    scene.add(new THREE.HemisphereLight(0xffffff,0x554433,0.6));
    const sun=new THREE.DirectionalLight(0xffffff,0.75); sun.position.set(0.6,0.9,0.8); sun.intensity=0.7; scene.add(sun);
    const back=new THREE.DirectionalLight(0xffffff,0.25); back.position.set(-0.8,0.3,-1); scene.add(back);
    const root=new THREE.Group(); root.rotation.x=-Math.PI/2; scene.add(root);   // box coordinates are z up
    const s={R,scene,cam,root,yaw:-0.6,pitch:0.5,dist:300,center:new THREE.Vector3(),items:[]}; st.current=s;
    const size=()=>{ const w=el.clientWidth||400,h=el.clientHeight||300; R.setSize(w,h); cam.aspect=w/h; cam.updateProjectionMatrix(); s.draw(); };
    s.draw=()=>{ const c=s.center, d=s.dist;
      cam.position.set(c.x+d*Math.cos(s.pitch)*Math.sin(s.yaw),c.y+d*Math.sin(s.pitch),c.z+d*Math.cos(s.pitch)*Math.cos(s.yaw)); cam.lookAt(c); R.render(scene,cam); };
    let drag=null;
    const down=e=>{ drag=[e.clientX,e.clientY]; R.domElement.setPointerCapture(e.pointerId); };
    const move=e=>{ if(!drag) return; s.yaw-=(e.clientX-drag[0])*0.008; s.pitch=Math.max(-1.45,Math.min(1.45,s.pitch+(e.clientY-drag[1])*0.008)); drag=[e.clientX,e.clientY]; s.draw(); };
    const up=()=>{ drag=null; };
    const wheel=e=>{ e.preventDefault(); s.dist=Math.max(20,Math.min(5000,s.dist*Math.exp(e.deltaY*0.001))); s.draw(); };
    const c=R.domElement; c.addEventListener('pointerdown',down); c.addEventListener('pointermove',move); c.addEventListener('pointerup',up); c.addEventListener('wheel',wheel,{passive:false});
    const ro=new ResizeObserver(size); ro.observe(el); size();
    return ()=>{ ro.disconnect(); R.dispose(); el.innerHTML=''; };
  },[]);
  // the box, whenever the form changes
  useEffect(()=>{ const s=st.current; if(!s) return;
    for(const it of s.items){ s.root.remove(it.obj); it.obj.traverse(x=>{ x.geometry?.dispose(); }); } s.items=[];
    let r; try{ r=box3dParts(opt); setErr(''); }catch(e){ setErr(e.message); s.draw(); return; }
    const pal=r.card?CARD:WOOD, all=new THREE.Box3();
    r.parts.forEach((p,i)=>{
      const mat=new THREE.MeshStandardMaterial({color:pal[i%pal.length],roughness:0.85,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
      const grp=new THREE.Group(), inner=new THREE.Group();
      for(const g of p.geoms.filter(Boolean)){ inner.add(new THREE.Mesh(g,mat));
        inner.add(new THREE.LineSegments(new THREE.EdgesGeometry(g,25),new THREE.LineBasicMaterial({color:0x4a3520,transparent:true,opacity:0.55}))); }
      const bb=new THREE.Box3().setFromObject(inner); all.union(bb);
      if(p.anim==='flap'){ const [hy,hz]=p.hinge; grp.position.set(0,hy,hz); inner.position.set(0,-hy,-hz); }   // swings about the hinge
      grp.add(inner); s.root.add(grp); s.items.push({obj:grp,inner,p,mid:bb.getCenter(new THREE.Vector3())});
    });
    const mid=all.getCenter(new THREE.Vector3()), dim=all.getSize(new THREE.Vector3());
    s.boxMid=mid; s.boxDim=dim; s.card=r.card; s.turn=r.turn;
    s.center.set(mid.x,mid.z,-mid.y);   // box coords to the scene's (y up)
    if(!s.placed){ s.dist=Math.max(dim.x,dim.y,dim.z)*(r.card?4:3.2); s.placed=true; }
    s.layout?.(); },[JSON.stringify(opt)]);
  // explode and open
  useEffect(()=>{ const s=st.current; if(!s) return;
    s.layout=()=>{ const m=s.boxMid||new THREE.Vector3();
      for(const it of s.items){ const {p,inner,obj}=it, d=it.mid.clone().sub(m);
        const ex=s.card?new THREE.Vector3():d.multiplyScalar(explode*0.9);
        if(p.anim==='lid') ex.z+=open*s.boxDim.z*0.8;
        if(p.anim==='slide'||p.anim==='drawer'){ if(s.turn) ex.x+=open*(p.travel||0); else ex.y-=open*(p.travel||0); }
        if(p.anim==='flap') obj.rotation.x=-open*1.95;
        else obj.position.copy(ex); }
      s.draw(); };
    s.layout(); },[explode,open]);
  const openWord=opt.material==='card'||opt.style==='lid'?'Open the lid':opt.style==='drawer'?'Pull the drawer':'Slide the lid';
  return html`<div className="box3d">
    <div className="box3dh"><b>3D preview</b><span className="meta">Drag to turn, scroll to zoom</span><button className="x" title="Close the 3D preview" onClick=${onClose}>×</button></div>
    <div className="box3dview" ref=${host}></div>
    ${err?html`<div className="box3derr">${err}</div>`:null}
    <div className="box3dctl">
      ${opt.material!=='card'?html`<label>Pull apart<input type="range" min="0" max="1" step="0.01" value=${explode} onInput=${e=>setExplode(+e.target.value)}/></label>`:null}
      <label>${openWord}<input type="range" min="0" max="1" step="0.01" value=${open} onInput=${e=>setOpen(+e.target.value)}/></label>
    </div>
  </div>`;
}
