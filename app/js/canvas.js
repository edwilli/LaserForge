/* LaserForge: The bed canvas: drawing, selecting, handles and the tools.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- Bed canvas ---------------- */
const TOOLS=[
  {id:'select',key:'v',tip:'Select and move (V)',svg:'<path d="M5 3l10 6.5-4.6 1.2L8.2 15z"/>'},
  {id:'line',key:'l',tip:'Line (L): click points, double-click to finish',svg:'<path d="M3 15l5-9 5 6 4-9"/><circle cx="3" cy="15" r="1.3"/><circle cx="8" cy="6" r="1.3"/><circle cx="13" cy="12" r="1.3"/>'},
  {id:'rect',key:'r',tip:'Rectangle (R)',svg:'<rect x="3" y="4.5" width="14" height="11" rx="1"/>'},
  {id:'ellipse',key:'e',tip:'Ellipse (E)',svg:'<ellipse cx="10" cy="10" rx="7.5" ry="5.5"/>'},
  {id:'curve',key:'c',tip:'Curve (C): click points for a smooth line, click the first point to close',svg:'<path d="M3 15C5 4 10 4 11 10s5 6 6-5"/><circle cx="3" cy="15" r="1.3"/><circle cx="11" cy="10" r="1.3"/><circle cx="17" cy="5" r="1.3"/>'},
  {id:'pen',key:'p',tip:'Freehand (P)',svg:'<path d="M3 14c2.5-6 4.5 3 7.5-2.5S14.5 6 17 8"/>'},
  {id:'text',key:'t',tip:'Text (T)',svg:'<path d="M4 4.5h12M10 4.5V16M7.5 16h5"/>'},
  {id:'qr',key:'q',tip:'QR code (Q): click where it goes',svg:'<rect x="3" y="3" width="5" height="5"/><rect x="12" y="3" width="5" height="5"/><rect x="3" y="12" width="5" height="5"/><path d="M12 12h2v2h-2zM15 15h2v2h-2zM12 16h1M16 12h1"/>'},
  {id:'measure',key:'m',tip:'Measure (M): drag between two points',svg:'<path d="M3 13.5L13.5 3l3.5 3.5L6.5 17z"/><path d="M6.5 10l1.5 1.5M8.8 7.7l1.5 1.5M11.1 5.4l1.5 1.5"/>'},
  {id:'tab',key:'b',tip:'Tabs (B): click a cut line to add a tab, click a tab to remove it',svg:'<path d="M3 10h5M12 10h5"/><path d="M8 7.5v5M12 7.5v5" stroke-width="2.4"/>'},
];
const TOOL_HINT={
  line:'Click to add points. Enter, Esc, right-click or double-click finishes an open line; click the first point to close a shape. Shift snaps to 15°.',
  curve:'Click points along the outline; the line bends smoothly through them. Click the first point to close the shape (needed for clipping). Enter, Esc, right-click or double-click finishes an open curve.',
  rect:'Drag to draw a rectangle. Hold Shift for a square.',
  ellipse:'Drag to draw an ellipse. Hold Shift for a circle.',
  pen:'Drag to draw freehand.',
  qr:'Click where the QR code goes (its top-left corner), then type its text or link in the panel.',
  text:'Click where the text should start.',
  tab:'Click a cut line to add a tab, click a tab to remove it. Tabs hold parts in place and are cut at the end of the job.',
  measure:'Drag between two points to measure, e.g. two marks on the ruler in your photo. Drag an end to adjust. Shift snaps to 15°.',
  pickA:'Click point A on the design, e.g. the blade tip. Zoom in for accuracy.',
  pickB:'Click point B on the design, e.g. the heel. Pick it far from A for the best rotation.',
};
function BedCanvas({settings,objects,selId,selIds,head,laserOn,spots,tool,setTool,onSelect,onToggle,onMove,onAddSpot,onCreate,onTab,alignMarks,onPick,measure,setMeasure,measureCard,onTransform,onCurve,preview,previewBar,overlay}){
  const cdrag=useRef(null);
  const selCurve=()=>{const o=objects.find(x=>x.id===selId); return o&&o.kind==='curve'&&!o.locked&&!o.hidden&&tool==='select'?o:null};
  const ctrlAt=(sx,sy)=>{ const o=selCurve(); if(!o) return -1; const T=layerXf(o);
    return o.ctrl.findIndex(([x,y])=>{const [bx,by]=T.f(x,y); return Math.hypot(view.ox+bx*view.k-sx,view.oy+by*view.k-sy)<=7}); };
  const dbl=e=>{ if(isPoly(draft)){ finishLine(false); return; }
    const o=selCurve(); if(!o) return; const r=rel(e), i=ctrlAt(r.x,r.y);
    if(i>=0){ onCurve(o,{remove:i}); return; }
    const [mx,my]=toMM(e), T=layerXf(o), segs=splineSegments(o.ctrl,o.closed); let best=-1,bd=Infinity;
    segs.forEach((sg,si)=>sg.forEach(([x,y])=>{const [bx,by]=T.f(x,y),d=Math.hypot(bx-mx,by-my); if(d<bd){bd=d;best=si}}));
    if(best>=0&&bd*view.k<=10) onCurve(o,{insert:best+1,at:[mx,my]}); };
  const mdrag=useRef(null), xf=useRef(null); const [xfLabel,setXfLabel]=useState(null); const [hoverCur,setHoverCur]=useState(null);
  // which grab handle (if any) is under a screen point
  const handleAt=(sx,sy)=>{ const o=objects.find(x=>x.id===selId); if(!o||o.locked||o.hidden||tool!=='select') return null;
    const hd=layerHandles(o,view.k),S=([x,y])=>[view.ox+x*view.k,view.oy+y*view.k];
    const [kx,ky]=S(hd.knob); if(Math.hypot(kx-sx,ky-sy)<=8) return {o,kind:'rotate',hd};
    for(let i=0;i<4;i++){const [hx,hy]=S(hd.corners[i]); if(Math.abs(hx-sx)<=7&&Math.abs(hy-sy)<=7) return {o,kind:'resize',i,hd};}
    return null; };
  const cv=useRef(),wrap=useRef(),drag=useRef(null); const [size,setSize]=useState({w:800,h:600});
  const [draft,setDraft]=useState(null);
  useEffect(()=>{setDraft(null)},[tool]);
  const snap=v=>Math.round(v*10)/10;
  const constrain=(a,p,on)=>{ if(!on||!a) return p; const dx=p[0]-a[0],dy=p[1]-a[1],L=Math.hypot(dx,dy),t=Math.round(Math.atan2(dy,dx)/(Math.PI/12))*(Math.PI/12);
    return [snap(a[0]+L*Math.cos(t)),snap(a[1]+L*Math.sin(t))] };
  const isPoly=d=>d&&(d.kind==='line'||d.kind==='curve');
  const finishLine=closed=>{ if(!isPoly(draft)) return;
    const pts=draft.pts.filter((p,i,a)=>!i||Math.hypot(p[0]-a[i-1][0],p[1]-a[i-1][1])>0.05);
    if(draft.kind==='curve'){ if(pts.length>=2) onCreate('curve',{pts,closed:closed&&pts.length>=3}); setDraft(null); return; }
    if(closed&&pts.length>=3) pts.push(pts[0].slice());
    if(pts.length>=2) onCreate('poly',{pts,closed:closed&&pts.length>=4});
    setDraft(null); };
  useEffect(()=>{ const k=e=>{ if(isTyping()) return;
      if(e.key==='Escape'){ if(isPoly(draft)&&draft.pts.length>=2) finishLine(false); else if(draft) setDraft(null); else setTool('select'); }
      else if(e.key==='Enter'&&isPoly(draft)){ e.preventDefault(); finishLine(false); } };
    window.addEventListener('keydown',k); return()=>window.removeEventListener('keydown',k); });
  useEffect(()=>{const ro=new ResizeObserver(([e])=>setSize({w:e.contentRect.width,h:e.contentRect.height})); ro.observe(wrap.current); return()=>ro.disconnect()},[]);
  const base=useMemo(()=>{const pad=34,padL=92,k=Math.max(0.01,Math.min((size.w-padL-pad)/settings.bedW,(size.h-pad*2)/settings.bedH));
    return {k,ox:padL+(size.w-padL-pad-settings.bedW*k)/2,oy:(size.h-settings.bedH*k)/2}},[size,settings.bedW,settings.bedH]);
  const [zv,setZv]=useState({z:1,px:0,py:0});
  const view={k:base.k*zv.z,ox:base.ox+zv.px,oy:base.oy+zv.py};
  const ZMIN=0.5,ZMAX=60;
  const zoomAt=(f,sx,sy)=>setZv(v=>{const k=base.k*v.z,ox=base.ox+v.px,oy=base.oy+v.py,z=clamp(v.z*f,ZMIN,ZMAX),k2=base.k*z;
    return {z,px:sx-(sx-ox)/k*k2-base.ox,py:sy-(sy-oy)/k*k2-base.oy}});
  const zoomCenter=f=>zoomAt(f,(46+size.w)/2,size.h/2);
  const fitBed=()=>setZv({z:1,px:0,py:0});
  const zoomTo=([x0,y0,x1,y1])=>{ const pad=50,cx=(46+size.w)/2;
    const z=clamp(Math.min((size.w-46-pad*2)/Math.max(x1-x0,1)/base.k,(size.h-pad*2)/Math.max(y1-y0,1)/base.k),ZMIN,ZMAX),k2=base.k*z;
    setZv({z,px:cx-(x0+x1)/2*k2-base.ox,py:size.h/2-(y0+y1)/2*k2-base.oy}) };
  const selSet=new Set(selIds), selObjs=objects.filter(o=>selSet.has(o.id));
  const selBounds=selObjs.length?selObjs.map(objectBounds).reduce((a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]):null;
  const box=useRef(null); const [boxRect,setBoxRect]=useState(null);   // Ctrl+drag selection box
  const pan=useRef(null),pointers=useRef(new Map()),pinch=useRef(null),space=useRef(false);
  useEffect(()=>{const c=cv.current;
    const h=e=>{e.preventDefault(); const r=c.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY*(e.ctrlKey?0.01:0.0015)),e.clientX-r.left,e.clientY-r.top)};
    c.addEventListener('wheel',h,{passive:false}); return()=>c.removeEventListener('wheel',h)});
  useEffect(()=>{ const typing=()=>isTyping();
    const kd=e=>{ if(typing()||e.ctrlKey||e.metaKey||e.altKey) return;
      if(e.key===' '){space.current=true; e.preventDefault()}
      else if(e.key==='+'||e.key==='=') zoomCenter(1.25); else if(e.key==='-'||e.key==='_') zoomCenter(0.8); else if(e.key==='0') fitBed(); };
    const ku=e=>{if(e.key===' ') space.current=false};
    window.addEventListener('keydown',kd); window.addEventListener('keyup',ku);
    return()=>{window.removeEventListener('keydown',kd);window.removeEventListener('keyup',ku)} });
  const toMM=e=>{const r=cv.current.getBoundingClientRect();return [(e.clientX-r.left-view.ox)/view.k,(e.clientY-r.top-view.oy)/view.k]};

  useEffect(()=>{
    const c=cv.current,dpr=window.devicePixelRatio||1; c.width=size.w*dpr; c.height=size.h*dpr;
    const ctx=c.getContext('2d'); ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,size.w,size.h);
    const css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const {k,ox,oy}=view,W=settings.bedW,H=settings.bedH,X=v=>ox+v*k,Y=v=>oy+v*k;
    ctx.fillStyle='#16191e'; ctx.fillRect(X(0),Y(0),W*k,H*k);
    const vx0=clamp(-ox/k,0,W),vx1=clamp((size.w-ox)/k,0,W),vy0=clamp(-oy/k,0,H),vy1=clamp((size.h-oy)/k,0,H);
    const [minor,major]=[[0.1,1],[0.5,5],[1,10],[5,50],[10,50],[25,100],[50,100]].find(([m])=>m*k>=7)||[50,100];
    const isMajor=g=>Math.abs(g/major-Math.round(g/major))<1e-6;
    ctx.lineWidth=1;
    for(let i=Math.ceil(vx0/minor-1e-9);i*minor<=vx1+1e-9;i++){const g=i*minor; ctx.strokeStyle=isMajor(g)?css('--grid2'):css('--grid');
      ctx.beginPath();ctx.moveTo(Math.round(X(g))+.5,Math.max(Y(0),0));ctx.lineTo(Math.round(X(g))+.5,Math.min(Y(H),size.h));ctx.stroke()}
    for(let i=Math.ceil(vy0/minor-1e-9);i*minor<=vy1+1e-9;i++){const g=i*minor; ctx.strokeStyle=isMajor(g)?css('--grid2'):css('--grid');
      ctx.beginPath();ctx.moveTo(Math.max(X(0),0),Math.round(Y(g))+.5);ctx.lineTo(Math.min(X(W),size.w),Math.round(Y(g))+.5);ctx.stroke()}
    ctx.strokeStyle='#3a414c'; ctx.strokeRect(X(0)+.5,Y(0)+.5,W*k,H*k);
    const oyMM=settings.origin==='bottom-left'?H:0; ctx.fillStyle=css('--accent'); ctx.beginPath(); ctx.arc(X(0),Y(oyMM),4,0,Math.PI*2); ctx.fill();
    const shown=objects.filter(o=>!o.hidden), drawOrder=[...shown.filter(o=>o.reference),...shown.filter(o=>!o.reference)];
    if(preview) ctx.globalAlpha=0.22;   // previewing: the design fades back, the toolpaths go on top
    for(const o of drawOrder){
      const T=layerXf(o),w=T.w,h=T.h;
      if(o.type==='image'){
        if(o.reference){ ctx.save(); ctx.globalAlpha=clamp((o.opacity??60)/100,0.05,1); ctx.translate(X(T.cx),Y(T.cy)); ctx.rotate(T.a); ctx.scale(T.mx,T.my);
          ctx.drawImage(o.img,-w*k/2,-h*k/2,w*k,h*k); ctx.restore(); }
        else try{const R=getRaster(o,o.clipId!=null?objects.find(x=>x.id===o.clipId):null),[rx,ry]=objectBounds(o); ctx.imageSmoothingEnabled=R.cols<w*k; ctx.drawImage(R.preview,X(rx),Y(ry),R.cols/o.lpmm*k,R.rows/o.lpmm*k)}
        catch(e){ctx.save();ctx.globalAlpha=.5;ctx.translate(X(T.cx),Y(T.cy));ctx.rotate(T.a);ctx.scale(T.mx,T.my);ctx.drawImage(o.img,-w*k/2,-h*k/2,w*k,h*k);ctx.restore()}
      } else {
        const col=o.maskOnly?'#b48cff':o.mode==='fill'?css('--fill'):css('--cut');
        const trace=ps=>{ctx.beginPath(); for(const p of ps){p.pts.forEach(([px,py],i)=>{const [bx,by]=T.f(px,py),sx=X(bx),sy=Y(by); i?ctx.lineTo(sx,sy):ctx.moveTo(sx,sy)})}};
        if(o.mode==='fill'&&!o.maskOnly){ trace(o.paths.filter(p=>fillable(p,o.scale))); ctx.fillStyle=col+'55'; ctx.fill('evenodd'); }   // open lines aren't filled
        trace(o.paths);
        if(o.maskOnly) ctx.setLineDash([6,4]); ctx.strokeStyle=col; ctx.lineWidth=o.maskOnly?1.6:1.2; ctx.stroke(); ctx.setLineDash([]);
      }
      if(hasTabs(o)){ const tm=layerTabs(o); ctx.save(); ctx.strokeStyle=css('--warn'); ctx.fillStyle=css('--warn'); ctx.lineCap='round';
        for(const r of tm) for(const tp of r.tabs){ ctx.lineWidth=Math.max(3,(o.tabWidth??1)*0.25*k);
          ctx.beginPath(); tp.forEach(([px,py],i)=>{const [bx,by]=T.f(px,py),sx=X(bx),sy=Y(by); i?ctx.lineTo(sx,sy):ctx.moveTo(sx,sy)}); ctx.stroke();
          const [bx,by]=T.f(...tp[Math.floor(tp.length/2)]); ctx.beginPath(); ctx.arc(X(bx),Y(by),3.5,0,Math.PI*2); ctx.fill(); }
        ctx.restore(); }
      if(selSet.has(o.id)){ctx.setLineDash([5,4]);ctx.strokeStyle=css('--accent');ctx.lineWidth=1;ctx.beginPath();
        layerCorners(o).forEach(([bx,by],i)=>i?ctx.lineTo(X(bx),Y(by)):ctx.moveTo(X(bx),Y(by))); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);}
      if(o.id===selId){
        if(o.kind==='curve'&&!o.locked&&tool==='select'){ ctx.fillStyle=css('--accent'); ctx.strokeStyle='#fff'; ctx.lineWidth=1.2;
          for(const [cx2,cy2] of o.ctrl){const [bx,by]=T.f(cx2,cy2); ctx.beginPath(); ctx.moveTo(X(bx),Y(by)-5.5); ctx.lineTo(X(bx)+5.5,Y(by)); ctx.lineTo(X(bx),Y(by)+5.5); ctx.lineTo(X(bx)-5.5,Y(by)); ctx.closePath(); ctx.fill(); ctx.stroke();} }
        if(!o.locked&&tool==='select'){ const hd=layerHandles(o,k); ctx.fillStyle='#fff'; ctx.strokeStyle=css('--accent'); ctx.lineWidth=1.5;
          ctx.beginPath(); ctx.moveTo(X(hd.top[0]),Y(hd.top[1])); ctx.lineTo(X(hd.knob[0]),Y(hd.knob[1])); ctx.stroke();
          for(const [hx,hy] of hd.corners){ctx.fillRect(X(hx)-4.5,Y(hy)-4.5,9,9);ctx.strokeRect(X(hx)-4.5,Y(hy)-4.5,9,9)}
          ctx.beginPath(); ctx.arc(X(hd.knob[0]),Y(hd.knob[1]),5.5,0,Math.PI*2); ctx.fill(); ctx.stroke(); } }
    }
    ctx.globalAlpha=1;
    if(preview) drawPreview(ctx,preview.data,preview.t,view,{travel:preview.travel,burnWidth:0.1});
    if(boxRect){ const [ax,ay]=boxRect.a,[bx,by]=boxRect.b; ctx.save(); ctx.fillStyle='rgba(255,122,26,.08)'; ctx.strokeStyle=css('--accent'); ctx.setLineDash([4,3]); ctx.lineWidth=1;
      ctx.fillRect(X(Math.min(ax,bx)),Y(Math.min(ay,by)),Math.abs(bx-ax)*k,Math.abs(by-ay)*k); ctx.strokeRect(X(Math.min(ax,bx))+.5,Y(Math.min(ay,by))+.5,Math.abs(bx-ax)*k,Math.abs(by-ay)*k); ctx.restore(); }
    if(xf.current&&xfLabel){ ctx.save(); ctx.font='bold 12px system-ui'; const tw=ctx.measureText(xfLabel.text).width;
      ctx.fillStyle='rgba(13,15,18,.85)'; ctx.fillRect(xfLabel.x+12,xfLabel.y+10,tw+12,20); ctx.fillStyle=css('--accent'); ctx.textAlign='left'; ctx.fillText(xfLabel.text,xfLabel.x+18,xfLabel.y+24); ctx.restore(); }
    if(draft){ ctx.save(); ctx.strokeStyle=css('--accent'); ctx.fillStyle=css('--accent'); ctx.setLineDash([4,3]); ctx.lineWidth=1.3; ctx.beginPath();
      let label=null,lx=0,ly=0;
      if(draft.kind==='rect'||draft.kind==='ellipse'){ const [ax,ay]=draft.a,[bx,by]=draft.b,x0=Math.min(ax,bx),y0=Math.min(ay,by),w=Math.abs(bx-ax),h=Math.abs(by-ay);
        if(draft.kind==='rect') ctx.rect(X(x0),Y(y0),w*k,h*k); else ctx.ellipse(X(x0+w/2),Y(y0+h/2),w*k/2,h*k/2,0,0,Math.PI*2);
        label=`${f3(w)} × ${f3(h)} mm`; lx=X(bx)+8; ly=Y(by)+16; }
      else { const raw=isPoly(draft)&&draft.hover?[...draft.pts,draft.hover]:draft.pts, pts=draft.kind==='curve'&&raw.length>1?splinePts(raw,false):raw;
        pts.forEach(([x,y],i)=>i?ctx.lineTo(X(x),Y(y)):ctx.moveTo(X(x),Y(y)));
        if(isPoly(draft)&&draft.hover&&draft.pts.length){const a=draft.pts[draft.pts.length-1],b=draft.hover; label=`${f3(Math.hypot(b[0]-a[0],b[1]-a[1]))} mm`; lx=X(b[0])+8; ly=Y(b[1])+16;} }
      ctx.stroke(); ctx.setLineDash([]);
      if(isPoly(draft)) for(const [x,y] of draft.pts){ctx.beginPath();ctx.arc(X(x),Y(y),2.5,0,Math.PI*2);ctx.fill()}
      if(label){ctx.font='11px system-ui';ctx.textAlign='left';ctx.fillText(label,lx,ly)}
      ctx.restore(); }
    if(measure){ const [ax,ay]=measure.a,[bx,by]=measure.b,L=Math.hypot(bx-ax,by-ay);
      if(L>0){ ctx.save(); const col='#7ee787',sx=X(ax),sy=Y(ay),ex=X(bx),ey=Y(by),ux=(ey-sy)/(L*k),uy=-(ex-sx)/(L*k);
        ctx.strokeStyle=col; ctx.lineWidth=1.5; ctx.beginPath(); ctx.moveTo(sx,sy); ctx.lineTo(ex,ey);
        for(const [px,py] of [[sx,sy],[ex,ey]]){ctx.moveTo(px+ux*8,py+uy*8);ctx.lineTo(px-ux*8,py-uy*8)} ctx.stroke();
        ctx.fillStyle=col; for(const [px,py] of [[sx,sy],[ex,ey]]){ctx.beginPath();ctx.arc(px,py,3,0,Math.PI*2);ctx.fill()}
        const lab=`${L.toFixed(2)} mm · ${(L/25.4).toFixed(3)} in`; ctx.font='bold 12px system-ui'; const tw=ctx.measureText(lab).width,mxp=(sx+ex)/2,myp=(sy+ey)/2;
        ctx.fillStyle='rgba(13,15,18,.85)'; ctx.fillRect(mxp-tw/2-6,myp-26,tw+12,19); ctx.fillStyle=col; ctx.textAlign='center'; ctx.fillText(lab,mxp,myp-12);
        ctx.restore(); } }
    if(alignMarks){ ctx.save(); ctx.font='bold 11px system-ui'; ctx.textAlign='left';
      const mark=(p,col,lab,cross)=>{ if(!p) return; const sx=X(p[0]),sy=Y(p[1]); ctx.strokeStyle=col; ctx.fillStyle=col; ctx.lineWidth=1.6; ctx.beginPath();
        if(cross){ctx.moveTo(sx-7,sy-7);ctx.lineTo(sx+7,sy+7);ctx.moveTo(sx+7,sy-7);ctx.lineTo(sx-7,sy+7)} else {ctx.arc(sx,sy,6,0,Math.PI*2);ctx.moveTo(sx-11,sy);ctx.lineTo(sx+11,sy);ctx.moveTo(sx,sy-11);ctx.lineTo(sx,sy+11)}
        ctx.stroke(); ctx.fillText(lab,sx+9,sy-9); };
      const line=(p,q,col)=>{ if(!p||!q) return; ctx.save(); ctx.setLineDash([5,4]); ctx.strokeStyle=col; ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(X(p[0]),Y(p[1])); ctx.lineTo(X(q[0]),Y(q[1])); ctx.stroke(); ctx.restore(); };
      const cA='#3fd0e0',cM='#e05fd0';
      line(alignMarks.a,alignMarks.b,cA); line(alignMarks.ma,alignMarks.mb,cM);
      mark(alignMarks.a,cA,'A'); mark(alignMarks.b,cA,'B'); mark(alignMarks.ma,cM,'A′',true); mark(alignMarks.mb,cM,'B′',true);
      ctx.restore(); }
    spots.forEach((p,i)=>{const sx=X(p.x),sy=Y(settings.origin==='bottom-left'?H-p.y:p.y);
      ctx.strokeStyle=css('--warn');ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(sx,sy,6,0,Math.PI*2);ctx.moveTo(sx-10,sy);ctx.lineTo(sx+10,sy);ctx.moveTo(sx,sy-10);ctx.lineTo(sx,sy+10);ctx.stroke();
      ctx.fillStyle=css('--warn');ctx.font='bold 11px system-ui';ctx.textAlign='left';ctx.fillText(i+1,sx+8,sy-8);});
    if(head){const hx=X(head[0]),hy=Y(settings.origin==='bottom-left'?H-head[1]:head[1]);
      ctx.save(); const col=laserOn?'#3d8bff':css('--ok');
      if(laserOn){ const g=ctx.createRadialGradient(hx,hy,0,hx,hy,22); g.addColorStop(0,'rgba(61,139,255,.55)'); g.addColorStop(1,'rgba(61,139,255,0)');
        ctx.fillStyle=g; ctx.beginPath(); ctx.arc(hx,hy,22,0,Math.PI*2); ctx.fill(); ctx.shadowColor='#3d8bff'; ctx.shadowBlur=10; }
      ctx.strokeStyle=col;ctx.lineWidth=laserOn?2:1.5;ctx.beginPath();ctx.moveTo(hx-9,hy);ctx.lineTo(hx+9,hy);ctx.moveTo(hx,hy-9);ctx.lineTo(hx,hy+9);ctx.stroke();
      ctx.beginPath();ctx.arc(hx,hy,4,0,Math.PI*2);ctx.stroke();
      if(laserOn){ ctx.fillStyle='#cfe2ff'; ctx.beginPath(); ctx.arc(hx,hy,1.8,0,Math.PI*2); ctx.fill(); }
      ctx.restore();}
    // rulers: stick to the visible edge when the bed edge is off screen
    const lab=[0.5,1,2,5,10,20,25,50,100,200].find(v=>v*k>=46)||200, fmt=v=>String(+v.toFixed(1));
    const ly=Math.min(Y(H)+13,size.h-6), lx=Math.max(X(0)-5,88);
    ctx.font='10px system-ui'; ctx.fillStyle='rgba(13,15,18,.75)';
    if(Y(H)+13>size.h-6) ctx.fillRect(0,size.h-17,size.w,17);
    if(X(0)-5<88) ctx.fillRect(54,0,38,size.h);
    ctx.fillStyle=css('--muted'); ctx.textAlign='center';
    for(let i=Math.ceil(vx0/lab-1e-9);i*lab<=vx1+1e-9;i++){const g=i*lab; if(X(g)>92) ctx.fillText(fmt(g),X(g),ly)}
    ctx.textAlign='right';
    const m0=settings.origin==='bottom-left'?H-vy1:vy0, m1=settings.origin==='bottom-left'?H-vy0:vy1;
    for(let i=Math.ceil(m0/lab-1e-9);i*lab<=m1+1e-9;i++){const m=i*lab,yy=Y(settings.origin==='bottom-left'?H-m:m); if(yy<size.h-20) ctx.fillText(fmt(m),lx,yy+3)}
  });

  const rel=e=>{const r=cv.current.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}};
  const startPinch=()=>{const [a,b]=[...pointers.current.values()];
    pinch.current={d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),mx:(a.x+b.x)/2,my:(a.y+b.y)/2,z:zv.z,k:view.k,ox:view.ox,oy:view.oy};
    drag.current=null; pan.current=null; setDraft(null)};
  const down=e=>{
    pointers.current.set(e.pointerId,rel(e)); try{cv.current.setPointerCapture(e.pointerId)}catch(_){}
    if(pointers.current.size===2){startPinch();return}
    if(pointers.current.size>2) return;
    const [mx,my]=toMM(e);
    if(e.button===1||space.current){ e.preventDefault(); pan.current={x:e.clientX,y:e.clientY,px:zv.px,py:zv.py,moved:true}; return; }
    if(e.button===2&&isPoly(draft)){ finishLine(false); return; }   // right-click finishes a line where it is
    if(tool!=='select'&&e.button!==0) return;
    if(tool==='rect'||tool==='ellipse'){ const p=[snap(mx),snap(my)]; setDraft({kind:tool,a:p,b:p}); cv.current.setPointerCapture(e.pointerId); return; }
    if(tool==='pen'){ setDraft({kind:'pen',pts:[[mx,my]]}); cv.current.setPointerCapture(e.pointerId); return; }
    if(tool==='text'){ onCreate('text',{x:snap(mx),y:snap(my)}); return; }
    if(tool==='qr'){ onCreate('qr',{x:snap(mx),y:snap(my)}); return; }
    if(tool==='measure'){ const p=[+mx.toFixed(3),+my.toFixed(3)];
      const near=q=>q&&Math.hypot(q[0]-mx,q[1]-my)*view.k<=9;
      if(measure&&near(measure.b)) mdrag.current='b'; else if(measure&&near(measure.a)) mdrag.current='a';
      else { setMeasure({a:p,b:p}); mdrag.current='b'; }
      return; }
    if(tool==='pickA'||tool==='pickB'){ onPick(tool==='pickA'?'a':'b',[+mx.toFixed(2),+my.toFixed(2)]); return; }
    if(tool==='tab'){ let best=null;
      for(const o of objects){ if(o.type!=='vector'||o.mode!=='line'||o.hidden) continue;
        const lp=layerXf(o).inv(mx,my);
        o.paths.forEach((p,idx)=>{const r=nearestOnPath(p.pts,lp),d=r.d*o.scale; if(r.L>0&&(!best||d<best.d)) best={o,idx,d,f:r.s/r.L,s:r.s,L:r.L}}); }
      if(best&&best.d*view.k<=10) onTab(best);
      else if(objects.some(o=>o.type==='vector'&&o.mode!=='line')&&!objects.some(o=>o.type==='vector'&&o.mode==='line')) onTab(null);
      return; }
    if(tool==='line'||tool==='curve'){ const last=draft?.kind===tool?draft.pts[draft.pts.length-1]:null, p=constrain(last,[snap(mx),snap(my)],e.shiftKey);
      if(!last){ setDraft({kind:tool,pts:[p],hover:p}); return; }
      const f=draft.pts[0]; if(draft.pts.length>=3&&Math.hypot(f[0]-p[0],f[1]-p[1])*view.k<9){ finishLine(true); return; }
      setDraft({...draft,pts:[...draft.pts,p],hover:p}); return; }
    const ci=ctrlAt(rel(e).x,rel(e).y);
    if(ci>=0){ cdrag.current={o:selCurve(),i:ci,t:Date.now()}; return; }
    const hh=handleAt(rel(e).x,rel(e).y);
    if(hh){ const T=layerXf(hh.o); xf.current={...hh,o0:hh.o,t:Date.now(),anchor:hh.kind==='resize'?hh.hd.corners[(hh.i+2)%4]:null,
        a0:Math.atan2(my-T.cy,mx-T.cx)}; return; }
    if(e.shiftKey){ if(mx>=0&&mx<=settings.bedW&&my>=0&&my<=settings.bedH) onAddSpot(Math.round(mx*10)/10,Math.round((settings.origin==='bottom-left'?settings.bedH-my:my)*10)/10); return; }
    const multi=e.ctrlKey||e.metaKey;
    for(let i=objects.length-1;i>=0;i--){const o=objects[i]; if(o.locked||o.hidden) continue; const [lx,ly]=layerXf(o).inv(mx,my);
      if(lx>=0&&lx<=o.w0&&ly>=0&&ly<=o.h0){
        // a layer in a group stands for the whole group (Alt+click picks the one layer)
        const mine=o.group!=null&&!e.altKey?objects.filter(x=>x.group===o.group&&!x.locked&&!x.hidden):[o], mineIds=mine.map(x=>x.id);
        if(multi){ if(mine.length===1){ onToggle(o.id); return; }   // Ctrl+click adds or removes a layer (or its group)
          const all=mineIds.every(id=>selSet.has(id)); onSelect(all?selIds.filter(id=>!mineIds.includes(id)):[...selIds,...mineIds.filter(id=>!selSet.has(id))]); return; }
        // drag the whole selection if this layer is part of it, otherwise just this layer (or its group)
        const inSel=selSet.has(o.id)&&selIds.length>1&&!e.altKey;
        const group=inSel?selObjs.filter(x=>!x.locked):mine;
        if(!inSel) onSelect(mineIds);
        drag.current={starts:Object.fromEntries(group.map(x=>[x.id,[x.x,x.y]])),mx,my,sx:e.clientX,sy:e.clientY,moved:false,clicked:mineIds,t:Date.now()};
        cv.current.setPointerCapture(e.pointerId); return; } }
    if(multi&&tool==='select'){ box.current={a:[mx,my]}; setBoxRect({a:[mx,my],b:[mx,my]}); return; }
    pan.current={x:e.clientX,y:e.clientY,px:zv.px,py:zv.py,moved:false}; };
  const move=e=>{
    if(pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId,rel(e));
    if(mdrag.current&&measure){ const [mx,my]=toMM(e),k2=mdrag.current,other=measure[k2==='a'?'b':'a'];
      let p=[mx,my]; if(e.shiftKey){ const dx=p[0]-other[0],dy=p[1]-other[1],L=Math.hypot(dx,dy),t=Math.round(Math.atan2(dy,dx)/(Math.PI/12))*(Math.PI/12); p=[other[0]+L*Math.cos(t),other[1]+L*Math.sin(t)]; }
      setMeasure({...measure,[k2]:[+p[0].toFixed(3),+p[1].toFixed(3)]}); return; }
    if(pinch.current&&pointers.current.size===2){ const [a,b]=[...pointers.current.values()],p=pinch.current;
      const z=clamp(p.z*Math.hypot(a.x-b.x,a.y-b.y)/p.d,ZMIN,ZMAX),k2=base.k*z,mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
      setZv({z,px:mx-(p.mx-p.ox)/p.k*k2-base.ox,py:my-(p.my-p.oy)/p.k*k2-base.oy}); return; }
    if(box.current){ const [mx,my]=toMM(e); setBoxRect({a:box.current.a,b:[mx,my]}); return; }
    if(pan.current){ const p=pan.current,dx=e.clientX-p.x,dy=e.clientY-p.y;
      if(Math.abs(dx)+Math.abs(dy)>3) p.moved=true;
      if(p.moved) setZv(v=>({...v,px:p.px+dx,py:p.py+dy})); return; }
    if(draft){ const [mx,my]=toMM(e);
      if(draft.kind==='rect'||draft.kind==='ellipse'){ let b=[snap(mx),snap(my)];
        if(e.shiftKey){const dx=b[0]-draft.a[0],dy=b[1]-draft.a[1],m=Math.max(Math.abs(dx),Math.abs(dy)); b=[draft.a[0]+Math.sign(dx||1)*m,draft.a[1]+Math.sign(dy||1)*m]}
        setDraft({...draft,b}); }
      else if(draft.kind==='pen'){ const l=draft.pts[draft.pts.length-1]; if(Math.hypot(mx-l[0],my-l[1])>0.3) setDraft({...draft,pts:[...draft.pts,[mx,my]]}); }
      else if(isPoly(draft)) setDraft({...draft,hover:constrain(draft.pts[draft.pts.length-1],[snap(mx),snap(my)],e.shiftKey)});
      return; }
    if(cdrag.current){ const [mx,my]=toMM(e),g=cdrag.current; onCurve(g.o,{move:g.i,to:[mx,my]},`curve:${g.o.id}:${g.t}`); return; }
    if(xf.current){ const [mx,my]=toMM(e),g=xf.current,o=g.o0,T=layerXf(o),r=rel(e);
      if(g.kind==='rotate'){ let deg=(o.rot||0)+(Math.atan2(my-T.cy,mx-T.cx)-g.a0)*180/Math.PI; if(e.shiftKey) deg=Math.round(deg/15)*15;
        deg=normDeg(+deg.toFixed(2)); onTransform(o,{rot:deg},`rot:${o.id}:${g.t}`); setXfLabel({x:r.x,y:r.y,text:`${deg.toFixed(1)}°`}); return; }
      // resize: work in the layer's own (unrotated) frame, anchored at the opposite corner
      const c=Math.cos(T.a),sn=Math.sin(T.a),A=g.anchor,vx=mx-A[0],vy=my-A[1],lx=vx*c+vy*sn,ly=-vx*sn+vy*c;
      const sx=(g.i===1||g.i===2)?1:-1, sy=(g.i===2||g.i===3)?1:-1, free=(o.kind==='rect'||o.kind==='ellipse')&&!e.shiftKey;
      let nw,nh;
      if(free){ nw=Math.max(0.5,lx*sx); nh=Math.max(0.5,ly*sy); }
      else { const f=Math.max(0.5/Math.min(T.w,T.h),(lx*sx*T.w+ly*sy*T.h)/(T.w*T.w+T.h*T.h)); nw=T.w*f; nh=T.h*f; }
      nw=+nw.toFixed(2); nh=+nh.toFixed(2);
      const ccx=A[0]+(sx*nw/2)*c-(sy*nh/2)*sn, ccy=A[1]+(sx*nw/2)*sn+(sy*nh/2)*c;   // new centre
      onTransform(o,{w:nw,h:nh,cx:ccx,cy:ccy},`size:${o.id}:${g.t}`);
      setXfLabel({x:r.x,y:r.y,text:`${f3(nw)} × ${f3(nh)} mm`}); return; }
    if(!drag.current&&!pan.current&&!pinch.current&&tool==='select'){ const r=rel(e),hh=handleAt(r.x,r.y);
      const cur=ctrlAt(r.x,r.y)>=0?'move':!hh?null:hh.kind==='rotate'?'grab':(hh.i%2===0?'nwse-resize':'nesw-resize'); if(cur!==hoverCur) setHoverCur(cur); }
    const d=drag.current; if(!d) return; const [mx,my]=toMM(e);
    if(!d.moved&&Math.abs(e.clientX-d.sx)+Math.abs(e.clientY-d.sy)<=3) return;   // a click, not a drag (yet)
    d.moved=true; onMove(d.starts,Math.round((mx-d.mx)*10)/10,Math.round((my-d.my)*10)/10,d.t)};
  const up=e=>{
    pointers.current.delete(e.pointerId);
    if(cdrag.current){ cdrag.current=null; return; }
    if(xf.current){ xf.current=null; setXfLabel(null); return; }
    if(mdrag.current){ mdrag.current=null; if(measure&&Math.hypot(measure.b[0]-measure.a[0],measure.b[1]-measure.a[1])<0.01) setMeasure(null); return; }
    if(pinch.current){ if(pointers.current.size<2) pinch.current=null; return; }
    if(box.current){ const r=boxRect||{a:box.current.a,b:box.current.a}; box.current=null; setBoxRect(null);
      const x0=Math.min(r.a[0],r.b[0]),x1=Math.max(r.a[0],r.b[0]),y0=Math.min(r.a[1],r.b[1]),y1=Math.max(r.a[1],r.b[1]);
      if((x1-x0)*view.k<3&&(y1-y0)*view.k<3) return;
      // layers completely inside the box join the selection
      const inside=objects.filter(o=>!o.hidden&&!o.locked).filter(o=>{const [a,b,c,d]=objectBounds(o); return a>=x0&&b>=y0&&c<=x1&&d<=y1}).map(o=>o.id);
      if(inside.length) onSelect([...selIds,...inside.filter(id=>!selSet.has(id))]); return; }
    if(pan.current){ if(!pan.current.moved) onSelect([]); pan.current=null; return; }
    if(drag.current&&!drag.current.moved&&selIds.length>drag.current.clicked.length) onSelect(drag.current.clicked);   // clicked one layer (or group) of a selection: select just it
    drag.current=null;
    if(!draft) return;
    if(draft.kind==='rect'||draft.kind==='ellipse'){ const [ax,ay]=draft.a,[bx,by]=draft.b,w=Math.abs(bx-ax),h=Math.abs(by-ay);
      if(w>=0.5&&h>=0.5) onCreate(draft.kind,{x:Math.min(ax,bx),y:Math.min(ay,by),w:snap(w),h:snap(h)}); setDraft(null); }
    else if(draft.kind==='pen'){ if(draft.pts.length>=2) onCreate('poly',{pts:rdp(draft.pts,0.05),closed:false,sketch:true}); setDraft(null); } };
  return html`<div className="main" ref=${wrap}>
    <canvas ref=${cv} style=${{cursor:xf.current?.kind==='rotate'?'grabbing':xf.current?(xf.current.i%2===0?'nwse-resize':'nesw-resize'):pan.current?.moved?'grabbing':tool==='select'?(hoverCur||'default'):tool==='text'?'text':'crosshair'}}
      onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} onAuxClick=${e=>e.preventDefault()} onContextMenu=${e=>e.preventDefault()} onDoubleClick=${dbl}></canvas>
    <div className="tools">${TOOLS.map(t=>html`<button key=${t.id} className=${tool===t.id?'on':''} title=${t.tip} onClick=${()=>setTool(t.id)}>
      <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML=${{__html:t.svg}}></svg></button>`)}</div>
    ${measureCard}
    ${previewBar}
    ${overlay}
    ${isPoly(draft)?html`<div className="drawbar">
      <span>${draft.pts.length} point${draft.pts.length===1?'':'s'}</span>
      <button className="primary" disabled=${draft.pts.length<2} title="Keep it as an open line (Enter, Esc or right-click)" onClick=${()=>finishLine(false)}>Finish line</button>
      <button disabled=${draft.pts.length<3} title="Join the last point back to the first" onClick=${()=>finishLine(true)}>Close shape</button>
      <button title="Throw this line away" onClick=${()=>setDraft(null)}>Cancel</button></div>`:null}
    <div className="zoombar">
      <button title="Zoom out (−)" onClick=${()=>zoomCenter(0.8)}>−</button>
      <span className="zl" title="Scroll to zoom, drag empty space to pan">${Math.round(zv.z*100)}%</span>
      <button title="Zoom in (+)" onClick=${()=>zoomCenter(1.25)}>+</button>
      <button title="Fit the whole bed (0)" onClick=${fitBed}>Fit</button>
      <button title="Zoom to the selection" disabled=${!selBounds} onClick=${()=>selBounds&&zoomTo(selBounds)}>Selection</button>
    </div>
    <div className="hint" hidden=${!!preview}>${TOOL_HINT[tool]||(objects.length?'Drag a layer to move it, drag empty space to pan, scroll to zoom. Ctrl+click or Ctrl+drag selects several layers. Arrow keys nudge, Delete removes, Ctrl+D duplicates, Shift+click adds a spot.':'Import an SVG, DXF or image, or draw with the tools at top left. You can also drop a file here.')}</div></div>`;
}

