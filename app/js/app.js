/* LaserForge: The main App component, and starting the page.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- Preview controls ---------------- */
function PreviewBar({pv,setPv}){
  const d=pv.data, layer=pvLayerAt(d,pv.t), set=p=>setPv(o=>o&&{...o,...p});
  const play=()=>set({playing:!pv.playing,t:!pv.playing&&pv.t>=d.total-1e-6?0:pv.t});
  return html`<div className="previewbar" onPointerDown=${e=>e.stopPropagation()}>
    <div className="row" style=${{margin:0,alignItems:'center'}}>
      <button className="primary playb" title=${pv.playing?'Pause':'Play'} onClick=${play}>${pv.playing?'❚❚':'▶'}</button>
      <input type="range" className="grow pvslider" min="0" max=${d.total} step=${d.total/2000||1} value=${pv.t} aria-label="Time in the job"
        onInput=${e=>set({t:+e.target.value,playing:false})} onChange=${e=>set({t:+e.target.value,playing:false})}/>
      <span className="mono pvtime">${fmtTime(pv.t)} / ${fmtTime(d.total)}</span>
    </div>
    <div className="row pvinfo" style=${{margin:'6px 0 0',alignItems:'center'}}>
      <span className="grow">${layer?html`<b>${layer.name}</b>`:'Start'} · burning ${fmtTime(d.burnSec)} · travel ${(d.travelMM/1000).toFixed(d.travelMM<10000?2:1)} m</span>
      <select value=${pv.speed} onChange=${e=>set({speed:+e.target.value})} title="Playback speed">
        ${[1,5,20,100,500].map(v=>html`<option key=${v} value=${v}>${v}×</option>`)}</select>
      <label className="check" style=${{margin:0}}><input type="checkbox" checked=${pv.travel} onChange=${e=>set({travel:e.target.checked})}/> Travel</label>
      <button title="Close the preview (Esc)" onClick=${()=>setPv(null)}>✕</button>
    </div>
  </div>`;
}

/* ---------------- App ---------------- */
function App(){
  const [settings,setSettingsRaw]=useServerSetting('machine','laserforge.settings',{...DEFAULTS},(v,cur)=>({...cur,...v}));
  const setSettings=p=>setSettingsRaw(s=>({...s,...p}));
  const [objects,setObjectsRaw]=useState([]);
  // Plates: a project can hold several beds' worth of layers (for parts that don't fit one board). Each layer
  // has a plate number (none = plate 1); the bed, the layer list and every burn use only the current plate.
  const [plate,setPlateRaw]=useState(1), [plateCount,setPlateCount]=useState(1), plateRef=useRef(1); plateRef.current=plate;
  const plateOf=o=>o.plate||1;
  const [burnOrder,setBurnOrder]=useState('auto');   // 'auto': engrave, then cut; 'list': down the layer list (saved in the project)
  const onPlate=objects.filter(o=>plateOf(o)===plate);
  const plates=Math.max(plateCount,...objects.map(plateOf));
  // Selection: selIds in the order they were picked (the first is the reference for "align to first").
  // selId is the one selected layer when exactly one is selected (its settings show in the panel).
  const [selIds,setSelIds]=useState([]); const selId=selIds.length===1?selIds[0]:null;
  const setSelId=id=>setSelIds(id==null?[]:[id]);
  // Undo history: every change to the layers goes through setObjects(fn,key). Changes with the same key
  // within a moment (dragging, typing in a field) merge into one step; key 'nohist' changes skip history.
  const hist=useRef({past:[],future:[],lastKey:null,lastAt:0});
  const setObjects=(fn,key=null)=>setObjectsRaw(prev=>{
    let next=typeof fn==='function'?fn(prev):fn; if(next===prev) return prev;
    const had=new Set(prev.map(o=>o.id));   // new layers go on the current plate
    if(next.some(o=>o.plate==null&&!had.has(o.id))) next=next.map(o=>o.plate==null&&!had.has(o.id)?{...o,plate:plateRef.current}:o);
    if(key!=='nohist'){ const h=hist.current,now=Date.now();
      if(!(key&&key===h.lastKey&&now-h.lastAt<1500)){ h.past.push(prev); if(h.past.length>200) h.past.shift(); }
      h.future=[]; h.lastKey=key; h.lastAt=now; }
    return next; });
  const undo=()=>setObjectsRaw(prev=>{const h=hist.current; if(!h.past.length) return prev; h.future.push(prev); h.lastKey=null; return h.past.pop()});
  const redo=()=>setObjectsRaw(prev=>{const h=hist.current; if(!h.future.length) return prev; h.past.push(prev); h.lastKey=null; return h.future.pop()});
  useEffect(()=>{ setSelIds(ids=>{ const n=ids.filter(id=>objects.some(o=>o.id===id)); return n.length===ids.length?ids:n; }) },[objects]);
  const [connected,setConnected]=useState(false); const [status,setStatus]=useState(null);
  const [log,setLog]=useState([]); const [job,setJob]=useState(null); const [cmd,setCmd]=useState('');
  const [estimate,setEstimate]=useState(null);
  // Preview: the toolpaths the G-code really makes. {data, t (seconds), playing, speed, travel}
  const [pv,setPv]=useState(null);
  const [presets,setPresets]=useState([]);
  const logRef=useRef(); const fileRef=useRef();
  useEffect(()=>{store.init().then(setPresets).catch(e=>addLog('Could not load the material library: '+e.message,'er'))},[]);
  const grbl=useMemo(()=>{ const h={
      log:(text,cls='')=>setLog(l=>[...l.slice(-300),{text,cls,id:Math.random()}]),
      status:st=>setStatus(st),
      closed:()=>{setConnected(false);setStatus(null)},
      machine:m=>setMachineInfo(o=>o&&o.parking===m.parking&&o.homed===m.homed&&o.version===m.version&&JSON.stringify(o.saved)===JSON.stringify(m.saved)?o:m),
      opened:m=>{ setConnected(true); if(m?.job&&!m.job.done&&!m.job.aborted) h.log('A job is running on the server. Reattached to it.','sy'); } };
    return new ServerGrbl(h); },[]);
  // The LaserForge server drives the laser (it needs pyserial), so jobs survive browser crashes.
  const [srv,setSrv]=useState(null); const [ports,setPorts]=useState([]); const [machineInfo,setMachineInfo]=useState({saved:null,homed:false,parking:false});
  useEffect(()=>{ if(!/^https?:$/.test(location.protocol)) return;
    fetch('/api/machine',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(m=>{ if(m) setSrv({available:!!m.available}) }).catch(()=>{}); },[]);
  useEffect(()=>{ grbl.startPolling(); return()=>grbl.stopPolling(); },[]);
  const refreshPorts=()=>fetch('/api/machine/ports',{cache:'no-store'}).then(r=>r.json()).then(d=>{ setPorts(d.ports||[]);
      if(!settings.serverPort){ const p=(d.ports||[]).find(x=>x.likely)||(d.ports||[])[0]; if(p) setSettings({serverPort:p.device}); } }).catch(()=>{});
  useEffect(()=>{ refreshPorts(); },[]);
  useEffect(()=>{if(logRef.current) logRef.current.scrollTop=1e9},[log]);
  useEffect(()=>{const t=setInterval(()=>{if(grbl.job) setJob({...grbl.job,paused:grbl.paused})},250);return()=>clearInterval(t)},[]);
  useEffect(()=>{setEstimate(null); setPv(null)},[objects,settings,burnOrder]);   // any change makes the preview out of date
  useEffect(()=>{ if(!pv?.playing) return; let last=performance.now(), raf;
    const step=now=>{ const dt=(now-last)/1000; last=now;
      setPv(p=>{ if(!p||!p.playing) return p; const t=Math.min(p.data.total,p.t+dt*p.speed); return {...p,t,playing:t<p.data.total}; });
      raf=requestAnimationFrame(step); };
    raf=requestAnimationFrame(step); return()=>cancelAnimationFrame(raf); },[pv?.playing]);
  const addLog=(t,c)=>setLog(l=>[...l.slice(-300),{text:t,cls:c,id:Math.random()}]);

  const sel=objects.find(o=>o.id===selId);
  const selMany=selIds.map(id=>objects.find(o=>o.id===id)).filter(Boolean);
  const toggleSel=id=>setSelIds(ids=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]);
  const burnable=onPlate.filter(o=>!o.reference&&!o.maskOnly&&!o.hidden);
  const [tool,setTool]=useState('select');
  const [fonts,setFonts]=useState(FONTS.map(f=>({key:f.key,name:f.name})));
  const lastFont=useRef('roboto'); const textJobs=useRef({}); const [focusText,setFocusText]=useState(null);
  const fontFileRef=useRef(); const textRef=useRef();
  useEffect(()=>{ if(!focusText) return; const t=setTimeout(()=>{ if(textRef.current){textRef.current.focus();textRef.current.select()} setFocusText(null) },0); return()=>clearTimeout(t) },[focusText]);
  const update=(id,p,key=`upd:${id}:${Object.keys(p).sort().join()}`)=>setObjects(os=>os.map(o=>o.id===id?{...o,...p}:o),key);
  const resize=(o,scale)=>update(o.id,{scale,...(settings.origin==='bottom-left'?{y:o.y+o.h0*o.scale-o.h0*scale}:{})});
  const remove=ids=>{ ids=[].concat(ids); setObjects(os=>os.filter(o=>!ids.includes(o.id))); setSelIds([]); };
  // Move several layers by (dx,dy) from where they started (starts: id -> [x,y]); one undo step per drag.
  const moveMany=(starts,dx,dy,key)=>setObjects(os=>os.map(o=>starts[o.id]?{...o,x:+(starts[o.id][0]+dx).toFixed(3),y:+(starts[o.id][1]+dy).toFixed(3)}:o),key);
  const nudge=(dx,dy)=>{ const ids=selMany.filter(o=>!o.locked).map(o=>o.id); if(!ids.length) return;
    setObjects(os=>os.map(o=>ids.includes(o.id)?{...o,x:+(o.x+dx).toFixed(3),y:+(o.y+dy).toFixed(3)}:o),'nudge:'+ids.join()); };
  useEffect(()=>{const k=e=>{ if(isTyping()) return;
      if((e.key==='Delete'||e.key==='Backspace')&&selIds.length){e.preventDefault();remove(selIds);return}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault(); setSelIds(onPlate.filter(o=>!o.hidden&&!o.locked).map(o=>o.id)); return}
      if(e.key.startsWith('Arrow')&&selIds.length&&tool==='select'&&!e.ctrlKey&&!e.metaKey&&!e.altKey){ e.preventDefault(); const d=e.shiftKey?10:1;
        nudge(e.key==='ArrowLeft'?-d:e.key==='ArrowRight'?d:0, e.key==='ArrowUp'?-d:e.key==='ArrowDown'?d:0); return}
      if(e.key==='Escape'&&pv){ setPv(null); return }
      if(e.key==='Escape'&&tool==='select'&&selIds.length){ setSelIds([]); return }
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault(); e.shiftKey?redo():undo(); return}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault(); redo(); return}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'&&selIds.length){e.preventDefault();duplicate(selIds);return}
      if(e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')&&selIds.length){ e.preventDefault(); nudgeOrder(e.key==='ArrowUp'?-1:1); return; }
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='g'){e.preventDefault(); e.shiftKey?ungroupSel():groupSel(); return}
      if(e.ctrlKey||e.metaKey||e.altKey) return;
      const t=TOOLS.find(t=>t.key===e.key.toLowerCase()); if(t) setTool(t.id); };
    window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k)});

  // ---- drawing & text ----
  const VEC={mode:'line',speed:300,power:100,passes:1,interval:0.1};
  const nameFor=base=>`${base} ${objects.filter(o=>o.name.startsWith(base+' ')).length+1}`;
  const addObject=o=>{setObjects(os=>[...os,o]); setSelId(o.id)};
  const regenText=next=>{
    const tok=(textJobs.current[next.id]||0)+1; textJobs.current[next.id]=tok;
    loadFont(next.font).then(font=>{ if(textJobs.current[next.id]!==tok) return;
        const g=textGeom(font,next), same=x=>x.text===next.text&&x.font===next.font&&x.fontSize===next.fontSize&&x.align===next.align&&x.lineHeight===next.lineHeight;
        setObjects(os=>os.map(x=>x.id===next.id&&same(x)?{...x,...g,name:textName(next.text)}:x),'nohist'); })
      .catch(e=>{ if(textJobs.current[next.id]===tok) addLog(e.message,'er') }); };
  // Curve control points (edits arrive in bed mm): move one, insert one, or remove one.
  const editCurve=(o0,op,key=null)=>{ const o=objects.find(x=>x.id===o0.id)||o0, T=layerXf(o); let c=o.ctrl.map(([x,y])=>T.f(x,y));
    if(op.move!=null) c[op.move]=op.to; else if(op.insert!=null) c.splice(op.insert,0,op.at);
    else if(op.remove!=null){ if(c.length<=(o.closed?3:2)){ addLog('A curve needs at least '+(o.closed?3:2)+' points.','er'); return; } c.splice(op.remove,1); }
    const n=curveLayer(o,c,o.closed); if(o.tabs?.length) n.tabs=[];
    setObjects(os=>os.map(x=>x.id===o.id?n:x),key); };
  const setClip=(img,clipId)=>{ const id=clipId===''?null:+clipId;
    setObjects(os=>{ const old=img.clipId; let next=os.map(x=>x.id===img.id?{...x,clipId:id}:x);
      if(id!=null) next=next.map(x=>x.id===id&&x.maskOnly==null?{...x,maskOnly:true}:x);
      if(old!=null&&old!==id&&!next.some(x=>x.clipId===old)) next=next.map(x=>x.id===old?{...x,maskOnly:undefined}:x);
      return next; });
    if(id!=null) addLog(`${img.name} is now clipped to ${objects.find(x=>x.id===id)?.name}`,'sy'); };

  // Grab handles: {rot} or {w,h,cx,cy} computed from the layer as it was when the drag started (o0).
  const transformLayer=(o0,t,key)=>{
    if(t.rot!=null){ update(o0.id,{rot:t.rot},key); return; }
    const cx=t.cx,cy=t.cy;
    if(o0.kind==='rect'||o0.kind==='ellipse'){ const g=shapeGeom(o0.kind,t.w,t.h,o0.radius); update(o0.id,{shapeW:t.w,shapeH:t.h,...g,x:cx-t.w/2,y:cy-t.h/2},key); return; }
    if(o0.kind==='text'){ const f=t.w/(o0.w0*o0.scale), fs=+(o0.fontSize*f).toFixed(2);
      editText(o0,{fontSize:fs,x:cx-o0.w0*f/2,y:cy-o0.h0*f/2},key); return; }
    const sc=t.w/o0.w0; update(o0.id,{scale:sc,x:cx-t.w/2,y:cy-o0.h0*sc/2},key); };
  const editText=(o,patch,key)=>{ if(o.tabs?.length){ patch={...patch,tabs:[]}; addLog(`Tabs on ${o.name} were cleared because the text changed.`,'sy'); }
    const next={...o,...patch}; update(o.id,patch,key); if(patch.font) lastFont.current=patch.font; regenText(next); };
  const editShape=(o,patch)=>{ const next={...o,...patch}, g=shapeGeom(next.kind,next.shapeW,next.shapeH,next.radius);
    update(o.id,{...patch,...g,...(settings.origin==='bottom-left'?{y:o.y+o.h0-g.h0}:{})}); };
  const createShape=(kind,d)=>{ const id=nextId++;
    if(kind==='rect'||kind==='ellipse'){
      addObject({id,type:'vector',kind,name:nameFor(kind==='rect'?'Rectangle':'Ellipse'),x:d.x,y:d.y,shapeW:d.w,shapeH:d.h,radius:0,...VEC,...shapeGeom(kind,d.w,d.h,0)});
    } else if(kind==='curve'){
      addObject(curveLayer({id,name:nameFor(d.closed?'Outline':'Curve'),...VEC},d.pts,d.closed));
    } else if(kind==='poly'){
      const n=normalizePaths([{pts:d.pts,closed:d.closed}]);
      addObject({id,type:'vector',kind:'path',name:nameFor(d.sketch?'Sketch':d.closed?'Shape':'Line'),x:n.minX,y:n.minY,paths:n.paths,w0:n.w0,h0:n.h0,scale:1,...VEC});
    } else if(kind==='qr'){
      const qr={...QR_DEFAULTS,...loadJSON('laserforge.qr',{}),text:QR_DEFAULTS.text}, g=qrPaths(qr);
      addObject({id,type:'vector',kind:'qr',name:nameFor('QR code'),qr,paths:g.paths,w0:g.w0,h0:g.h0,scale:QR_SIZE/g.w0,
        x:d.x,y:d.y,...VEC,mode:'fill',speed:3000,power:40});
      setTool('select'); setFocusText(id);
    } else if(kind==='text'){
      const o={id,type:'vector',kind:'text',name:'Text',text:'Text',font:lastFont.current,fontSize:10,lineHeight:1.2,align:'left',
        x:d.x,y:d.y,paths:[],w0:6,h0:10,scale:1,...VEC,mode:'fill',speed:3000,power:40};
      addObject(o); regenText(o); setTool('select'); setFocusText(id);
    } };
  // Change a QR code's text or settings: rebuild its modules, keeping its size on the bed.
  const editQr=(o,patch)=>{ const qr={...o.qr,...patch}; let g;
    try{ g=qrPaths(qr); }catch(e){ addLog(e.message,'er'); return; }
    const {text,...rest}=qr; saveJSON('laserforge.qr',rest);   // remember the settings for the next one
    update(o.id,{qr,paths:g.paths,w0:g.w0,h0:g.h0,scale:o.w0*o.scale/g.w0},'qr:'+o.id); };
  const toggleTab=hit=>{
    if(!hit){ addLog('Tabs go on cut lines. Switch the layer to Line (cut / score) first.','er'); return; }
    const o=objects.find(x=>x.id===hit.o.id); if(!o) return;
    const w=(o.tabWidth??1)/o.scale, tabs=o.tabs||[], p=o.paths[hit.idx];
    const near=tabs.findIndex(t=>{ if(t.p!==hit.idx) return false; let d=Math.abs(t.f-hit.f)*hit.L; if(p.closed) d=Math.min(d,hit.L-d); return d<=Math.max(w,3/o.scale); });
    const next=near>=0?tabs.filter((_,i)=>i!==near):[...tabs,{p:hit.idx,f:+hit.f.toFixed(5)}];
    update(o.id,{tabs:next,tabWidth:o.tabWidth??1,cutTabsAtEnd:o.cutTabsAtEnd??true}); setSelId(o.id);
    addLog(near>=0?`Removed a tab from ${o.name}`:`Added a tab to ${o.name} (${next.length} total)`,'sy'); };
  /* Split a vector layer: 'outlines' -> the outermost outlines (to cut) and everything inside them (to engrave);
     'parts' -> one layer per outermost outline with everything inside it. Loose pieces that meet end to end
     are joined first, so an outline drawn as several pieces still counts as one closed shape. */
  const splitLayer=(o,how)=>{
    if(objects.some(x=>x.clipId===o.id)){ addLog(`${o.name} is a clip shape for an image; unclip the image before splitting it.`,'er'); return; }
    const joined=dxfJoin(o.paths.map(p=>({pts:p.pts.map(q=>q.slice()),closed:p.closed})),0.05/o.scale);
    const parent=outermostOf(joined,o.scale);
    const makeLayer=(paths,name,extra={})=>{   // a layer with some of o's paths, in exactly the same place on the bed
      const id=nextId++;
      if(!o.rot&&!o.flipX&&!o.flipY){ const n=normalizePaths(paths);
        return {...o,...extra,id,name,kind:'path',paths:n.paths,w0:n.w0,h0:n.h0,x:+(o.x+n.minX*o.scale).toFixed(3),y:+(o.y+n.minY*o.scale).toFixed(3),tabs:undefined,presetId:extra.presetId??o.presetId}; }
      const T=layerXf(o), n=normalizePaths(paths.map(p=>({closed:p.closed,pts:p.pts.map(([x,y])=>T.f(x,y))})));   // rotated: bake it in
      return {...o,...extra,id,name,kind:'path',paths:n.paths,w0:n.w0,h0:n.h0,x:n.minX,y:n.minY,scale:1,rot:0,flipX:false,flipY:false,tabs:undefined}; };
    let made;
    if(how==='outlines'){
      const outer=joined.filter((p,i)=>parent[i]===i&&fillable(p,o.scale)), inner=joined.filter((p,i)=>!(parent[i]===i&&fillable(p,o.scale)));
      if(!outer.length){ addLog(`${o.name} has no closed outlines to separate. If its outline has gaps, close them in your design program.`,'er'); return; }
      if(!inner.length){ addLog(`Everything in ${o.name} is already an outline; there's nothing inside them to separate.`,'er'); return; }
      // details first in the list so they engrave before the outlines are cut
      made=[makeLayer(inner,`${o.name} – details`),makeLayer(outer,`${o.name} – outlines`,{mode:'line'})];
      addLog(`Split ${o.name} into ${outer.length} outline${outer.length===1?'':'s'} (to cut) and the details inside them (to engrave).`,'sy');
    } else {
      const groups=new Map(); joined.forEach((p,i)=>{ const r=parent[i]; if(!groups.has(r)) groups.set(r,[]); groups.get(r).push(p); });
      if(groups.size<2){ addLog(`${o.name} is one part: nothing to break apart.`,'er'); return; }
      // number the parts in reading order: rows top to bottom, then left to right
      const parts=[...groups.values()].map(ps=>{ const n=normalizePaths(ps); return {ps,x:n.minX,y:n.minY,h:n.h0}; });
      const rowH=Math.max(1e-6,parts.map(p=>p.h).sort((a,b)=>a-b)[Math.floor(parts.length/2)]/2);
      parts.sort((a,b)=>Math.round(a.y/rowH)-Math.round(b.y/rowH)||a.x-b.x);
      made=parts.map((p,k)=>makeLayer(p.ps,`${o.name} ${k+1}`));
      addLog(`Broke ${o.name} into ${made.length} parts.`,'sy');
    }
    setObjects(os=>os.flatMap(x=>x.id===o.id?made:[x]));   // one undo step
    setSelIds(made.map(m=>m.id)); };
  /* Saya: top, middle (spacer) and bottom cut layers from a blade outline. The middle piece goes where the
     blade is; top and bottom go either side of it. The outline itself is hidden so it isn't burned. */
  const [sayaFor,setSayaFor]=useState(null);   // id of the layer whose saya form is open
  const [sayaOpt,setSayaOptRaw]=useState(()=>({...SAYA_DEFAULTS,...loadJSON('laserforge.saya',{})}));
  const setSayaOpt=p=>setSayaOptRaw(o=>{ const n={...o,...p}; saveJSON('laserforge.saya',n); return n; });
  const bladeOf=o=>{ const T=layerXf(o); const closed=o.paths.filter(p=>fillable(p,o.scale)).map(p=>p.pts.map(([x,y])=>T.f(x,y)));
    return closed.sort((a,b)=>polyArea(b)-polyArea(a))[0]||null; };
  const openSaya=o=>{ const b=bladeOf(o); if(!b){ addLog(`${o.name} isn't a closed outline: click the first point to close it, then try again.`,'er'); return; }
    const mouth=guessMouth(b); setSayaOpt({mouth,spine:guessSpine(b,mouth)}); setSayaFor(o.id); };
  const createSaya=o=>{
    const blade=bladeOf(o); if(!blade) return;
    let r; try{ r=makeSaya(blade,sayaOpt); }catch(e){ return fail(e); }
    if(!r.outer.length||!r.middle.length) return fail(new Error('Could not make a saya from this outline.'));
    const [ox0,oy0,ox1,oy1]=bbox(r.outer.flat()), across=sayaOpt.mouth==='left'||sayaOpt.mouth==='right';
    const step=(across?oy1-oy0:ox1-ox0)+sayaOpt.gap;   // pieces sit side by side, across the blade
    const layer=(name,polys,k)=>{ const n=normalizePaths(polys.map(pts=>({pts,closed:true})));
      return {id:nextId++,type:'vector',kind:'path',name,paths:n.paths,w0:n.w0,h0:n.h0,scale:1,...VEC,
        x:+(n.minX+(across?0:k*step)).toFixed(3),y:+(n.minY+(across?k*step:0)).toFixed(3)}; };
    let made=[layer('Saya top',r.outer,-1),layer('Saya middle',r.middle,0),layer('Saya bottom',r.outer,1)];
    // pin holes: one layer, cut before the pieces, at the same spot on each (not in the middle when the pin
    // crosses the cavity, where there's no wood); move that layer and the holes stay lined up
    let pinNote='';
    if(sayaOpt.pin){
      const cx=(x,y,k)=>{ const rr=sayaOpt.pinDia/2, n=72, dx=across?0:k*step, dy=across?k*step:0;
        return [...Array(n+1)].map((_,i)=>[x+dx+rr*Math.cos(i/n*2*Math.PI),y+dy+rr*Math.sin(i/n*2*Math.PI)]); };
      if(r.pin){ const [px,py]=r.pin, inMiddle=r.middle.some(p=>pointInPoly([px,py],p));
        made.unshift(layer('Saya pin holes',[cx(px,py,-1),...(inMiddle?[cx(px,py,0)]:[]),cx(px,py,1)],0));
        pinNote=` The ${fmtT(sayaOpt.pinDia)} mm pin holes are in the choil (${(r.pinRoom-sayaOpt.pinDia/2).toFixed(1)} mm to spare); drag "Saya pin holes" to move them.`; }
      else pinNote=` No choil or finger notch with room for a ${fmtT(sayaOpt.pinDia)} mm pin was found in the outline, so there are no pin holes. Trace the notch into the outline, or add a circle where you want the pin.`; }
    const lo=Math.min(...made.map(m=>across?m.y:m.x));   // (the pin-hole layer is inside the pieces)   // keep it on the bed
    if(lo<0) made=made.map(m=>across?{...m,y:+(m.y-lo+2).toFixed(3)}:{...m,x:+(m.x-lo+2).toFixed(3)});
    setObjects(os=>[...os.map(x=>x.id===o.id?{...x,hidden:true}:x),...made]);   // one undo step
    setSelIds(made.map(m=>m.id)); setSayaFor(null);
    const hi=Math.max(...made.map(m=>across?m.y+m.h0:m.x+m.w0)), lim=across?settings.bedH:settings.bedW;
    addLog(`Made a saya from ${o.name}: top, middle and bottom (${(ox1-ox0).toFixed(1)} × ${(oy1-oy0).toFixed(1)} mm). ${o.name} is hidden so it isn't burned.`+
      pinNote+(hi>lim?' Some of it is off the bed: move it before burning.':''),hi>lim||(sayaOpt.pin&&!r.pin)?'er':'sy'); };
  // ---- material test grid ----
  const [testOpen,setTestOpen]=useState(false);
  const [testOpt,setTestOptRaw]=useState(()=>({...TEST_DEFAULTS,...loadJSON('laserforge.mattest',{})}));
  const setTestOpt=p=>setTestOptRaw(o=>{ const n={...o,...p}; saveJSON('laserforge.mattest',n); return n; });
  const testImg=sel?.type==='image'?sel:null;
  const createTest=async()=>{
    const o=testOpt; let font=null;
    if(o.labels){ try{ font=await loadFont('roboto'); }catch(e){ return fail(e); } }
    const geom={}, measure=t=>{ if(!geom[t]) geom[t]=textGeom(font,{text:t,fontSize:o.labelSize,lineHeight:1.2,align:'left'}); return {w:geom[t].w0,h:geom[t].h0}; };
    const img=o.mode==='image'?testImg:null;
    if(o.mode==='image'&&!img) return fail(new Error('Select the image to test first: the test is made of copies of it.'));
    const g=img?testImageGrid(o,img.h0/img.w0,img,measure):testGrid(o,measure);
    const x0=10, y0=settings.origin==='bottom-left'?settings.bedH-10-g.h:10;   // near the origin corner
    const fill=o.mode==='fill', r3=v=>+v.toFixed(3);
    const labels=g.labels.map(l=>({id:nextId++,type:'vector',kind:'text',name:textName(l.text),text:l.text,font:'roboto',fontSize:o.labelSize,lineHeight:1.2,align:'left',
      x:r3(x0+l.x),y:r3(y0+l.y),...geom[l.text],scale:1,...VEC,mode:'fill',speed:o.labelSpeed,power:o.labelPower,passes:1,interval:o.interval,testLabel:true}));
    if(img){
      const copies=g.cells.map(c=>{ const {presetId,presetLabel,clipId,...rest}=img;
        return {...rest,id:nextId++,name:c.name,x:r3(x0+c.x),y:r3(y0+c.y),scale:c.w/img.w0,rot:0,hidden:false,locked:false,
          lpmm:c.lpmm,dither:c.dither,power:c.power,testCell:{material:o.material.trim(),thickness:o.thickness}}; });
      const made=[...copies,...labels];
      setObjects(os=>[...os.map(x=>x.id===img.id?{...x,hidden:true}:x),...made]); setSelIds(made.map(m=>m.id)); setTestOpen(false);
      const off=x0+g.w>settings.bedW||g.h+20>settings.bedH;
      addLog(`Made an image test: ${copies.length} copies of ${img.name} (${g.res.join(', ')} lines/mm${o.imgRows==='dither'?', three ways of dithering':o.imgRows==='power'?`, ${g.rows.length} powers`:''}), ${g.w.toFixed(0)} × ${g.h.toFixed(0)} mm. `+
        `${img.name} is hidden so it isn't burned. Afterwards click the copy that looks best and press "Save as preset".`+
        (off?' Some of it is off the bed: use a smaller copy width or fewer steps.':''),off?'er':'sy');
      return; }
    const cells=g.cells.map(c=>({id:nextId++,type:'vector',kind:'rect',name:c.name,x:r3(x0+c.x),y:r3(y0+c.y),shapeW:c.w,shapeH:c.h,radius:0,
      ...VEC,...shapeGeom('rect',c.w,c.h,0),mode:fill?'fill':'line',speed:c.speed,power:c.power,passes:c.passes,interval:o.interval,
      testCell:{material:o.material.trim(),thickness:o.thickness}}));
    const made=[...labels,...cells];   // labels first, then the squares from lightest to darkest
    setObjects(os=>[...os,...made]); setSelIds(made.map(m=>m.id)); setTestOpen(false);
    const off=x0+g.w>settings.bedW||g.h+20>settings.bedH;
    addLog(`Made a material test: ${g.cells.length} squares (${g.powers.length} power × ${g.speeds.length} speed steps${g.passes.length>1?`, ${g.passes.length} grids for ${g.passes.join(', ')} passes`:g.passes[0]>1?`, ${g.passes[0]} passes`:''}), ${g.w.toFixed(0)} × ${g.h.toFixed(0)} mm. `+
      `They burn lightest first. Drag them all onto your material, Frame, then Start. Afterwards click the best square and press "Save as preset".`+
      (off?' Some of it is off the bed: use fewer steps or smaller squares.':''),off?'er':'sy'); };
  // ---- box maker ----
  const [boxOpen,setBoxOpen]=useState(false), [box3d,setBox3d]=useState(false);
  const [boxOpt,setBoxOptRaw]=useState(()=>({...BOX_DEFAULTS,...loadJSON('laserforge.box',{})}));
  const setBoxOpt=p=>setBoxOptRaw(o=>{ const n={...o,...p}; saveJSON('laserforge.box',n); return n; });
  const createBox=()=>{
    const o=boxOpt, card=o.material==='card'; let r;
    try{ r=makeBox(o,settings.bedW-20); }catch(e){ return fail(e); }
    // parts of one piece (a die line and its folds) stay together; pieces are packed in rows from the front-left
    const groups=[]; for(const p of r.parts){ let g=groups.find(g=>g.key===p.group); if(!g) groups.push(g={key:p.group,parts:[]}); g.parts.push(p); }
    for(const g of groups){ const [x0,y0,x1,y1]=bbox(g.parts.flatMap(p=>[...p.polys.flat(),...p.lines.flat()])); g.bb=[x0,y0]; g.w=x1-x0; g.h=y1-y0; }
    // packed from the front-left, turning pieces when that fits better; what doesn't fit goes on the next plate
    const gap=4, maxW=settings.bedW-20, maxH=settings.bedH-20;
    const spots=packPlates(groups.map(g=>({w:g.w,h:g.h})),maxW,maxH,gap);
    groups.forEach((g,i)=>{ const sp=spots[i]; g.turned=sp.turned; g.px=sp.x; g.py=sp.y; g.pl=plate+sp.plate; g.big=!!sp.tooBig;
      if(g.turned){ [g.w,g.h]=[g.h,g.w]; g.bb=[g.bb[1],g.bb[0]]; } });   // turned a quarter: (x,y) -> (y,x) mirrored back below
    const pi=Math.max(0,...groups.map(g=>g.pl-plate));
    const front=settings.origin==='bottom-left', made=[];
    for(const g of groups) for(const p of g.parts){
      const tq=g.turned?pts=>pts.map(([x,y])=>[y,-x]):pts=>pts;   // a quarter turn (not a mirror image)
      if(g.turned&&!g.tb){ const all=g.parts.flatMap(q=>[...q.polys.flat(),...q.lines.flat()]).map(([x,y])=>[y,-x]); const [x0,y0]=bbox(all); g.bb=[x0,y0]; g.tb=1; }
      const n=normalizePaths([...p.polys.map(pts=>({pts:tq(pts),closed:true})),...p.lines.map(pts=>({pts:tq(pts),closed:false}))]);
      const gy=front?settings.bedH-10-g.py-g.h:10+g.py, fold=p.role==='fold';
      const burn=card?(fold?(o.folds==='perforate'?{power:60,speed:600}:{power:15,speed:1500}):{power:60,speed:600}):{};
      made.push({id:nextId++,type:'vector',kind:'path',name:p.name,paths:n.paths,w0:n.w0,h0:n.h0,scale:1,...VEC,...burn,plate:g.pl,
        x:+(10+g.px+n.minX-g.bb[0]).toFixed(3),y:+(gy+n.minY-g.bb[1]).toFixed(3)}); }
    setObjects(os=>[...os,...made]); setSelIds(made.filter(m=>m.plate===plate).map(m=>m.id)); setBoxOpen(false);
    if(pi>0) setPlateCount(c=>Math.max(c,plate+pi));
    const I=r.inside, f1=v=>+v.toFixed(1), how=card?' Score the folds first (that layer burns before the cut), fold up the walls, glue the flaps inside the side walls.'
      :o.style==='slide'?' Glue a liner inside each side (standing on the bottom), then the rails along the top inside edges, using the lid as a spacer so it slides freely.'
      :o.style==='drawer'?' Glue the drawer face onto the drawer front, its bottom edge level with the bottom of the case.'
      :o.rounded?' Wrap the wall round the bottom, tabs into the notches; it bends at the slotted parts. Glue the lip centred under the lid.'
      :' Glue the lip centred under the lid.';
    const off=groups.some(g=>g.big);   // a piece bigger than the bed itself
    addLog(`Made a ${card?'mailer box':BOX_STYLES.find(s=>s[0]===o.style)[1].toLowerCase()} (${made.length} layers), ${f1(I.W)} × ${f1(I.D)} × ${f1(I.H)} mm inside.`+how+
      (card?' Dial in the cut and fold settings on scrap first.':' Cut a corner on scrap first: if the joints are loose raise Kerf, if too tight lower it.')+
      (pi>0?` It takes ${pi+1} plates: the pieces that didn't fit on Plate ${plate} are on ${pi===1?`Plate ${plate+1}`:`Plates ${plate+1} to ${plate+pi}`}.`:'')+
      (off?' A piece is bigger than the bed: make the box smaller.':''),off?'er':'sy'); };
  /* Mirror layers left-right ('h') or top-bottom ('v') as they look on the bed: each layer is mirrored and,
     with several selected, they swap places across the group's middle. Rotation turns the other way. */
  const flipLayers=(ids,axis)=>{ const items=objects.filter(o=>ids.includes(o.id)&&!o.locked); if(!items.length) return;
    const U=items.map(objectBounds).reduce((a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]);
    const mid=axis==='h'?(U[0]+U[2])/2:(U[1]+U[3])/2, set=new Set(items.map(o=>o.id));
    setObjects(os=>os.map(o=>{ if(!set.has(o.id)) return o; const T=layerXf(o);
      const cx=axis==='h'?2*mid-T.cx:T.cx, cy=axis==='v'?2*mid-T.cy:T.cy;
      return {...o,[axis==='h'?'flipX':'flipY']:!(axis==='h'?o.flipX:o.flipY),rot:normDeg(-(o.rot||0)),
        x:+(cx-T.w/2).toFixed(3),y:+(cy-T.h/2).toFixed(3),tabs:o.tabs}; })); };
  const duplicate=ids=>{ const src=[].concat(ids).map(id=>objects.find(x=>x.id===id)).filter(Boolean); if(!src.length) return;
    let g=nextGroup(); const gmap={};   // copies of a group's layers make a new group
    const copies=src.map(o=>({...o,id:nextId++,name:o.name+' copy',x:o.x+5,y:o.y+5,
      ...(o.group!=null?{group:gmap[o.group]??=g++,groupName:`Group ${gmap[o.group]}`}:{})}));
    setObjects(os=>[...os,...copies]); setSelIds(copies.map(c=>c.id));
    addLog(src.length===1?`Duplicated ${src[0].name}`:`Duplicated ${src.length} layers`,'sy'); };
  // ---- groups: layers that select and move together; members sit together in the layer list ----
  const nextGroup=()=>Math.max(0,...objects.map(o=>o.group||0))+1;
  const groupMembers=g=>objects.filter(o=>o.group===g);
  const groupSel=()=>{ const ids=new Set(selIds); if(ids.size<2) return; const g=nextGroup(), name=`Group ${g}`;
    setObjects(os=>{ const at=os.findIndex(o=>ids.has(o.id)), mem=os.filter(o=>ids.has(o.id)).map(o=>({...o,group:g,groupName:name})), rest=os.filter(o=>!ids.has(o.id));
      const before=os.slice(0,at).filter(o=>!ids.has(o.id)).length;
      return [...rest.slice(0,before),...mem,...rest.slice(before)]; },'group');
    addLog(`Grouped ${ids.size} layers as ${name}. Click any of them to select the group; Alt+click picks one.`,'sy'); };
  const ungroupSel=()=>{ const gs=new Set(selMany.map(o=>o.group).filter(g=>g!=null)); if(!gs.size) return;
    setObjects(os=>os.map(o=>gs.has(o.group)?(({group,groupName,...r})=>r)(o):o),'ungroup');
    addLog(gs.size===1?'Ungrouped':`Ungrouped ${gs.size} groups`,'sy'); };
  // ---- layer order ----
  // Move layers before or after another one. Dropping onto a group's layer from outside lands before or after the
  // whole group; a group's layer dragged out of it leaves the group (a whole group keeps together).
  const reorder=(ids,targetId,after,whole=false)=>setObjects(os=>{
    const move=new Set(ids); if(move.has(targetId)) return os;
    const t=os.find(o=>o.id===targetId); if(!t) return os;
    let moving=os.filter(o=>move.has(o.id));
    const intoGroup=t.group!=null&&!whole&&moving.every(m=>m.group===t.group);
    if(!whole) moving=moving.map(m=>m.group!=null&&m.group!==t.group?(({group,groupName,...r})=>r)(m):m);
    const rest=os.filter(o=>!move.has(o.id));
    const anchor=t.group!=null&&!intoGroup?rest.filter(o=>o.group===t.group):[t];
    const idx=anchor.map(a=>rest.indexOf(a)), at=after?Math.max(...idx)+1:Math.min(...idx);
    return [...rest.slice(0,at),...moving,...rest.slice(at)]; },'order');
  // Alt+up / Alt+down: the selection one step up or down the list (past a whole group at a time)
  const nudgeOrder=dir=>{ if(!selIds.length) return; const sel=new Set(selIds), rows=onPlate;
    const pos=rows.map((o,i)=>sel.has(o.id)?i:-1).filter(i=>i>=0); if(!pos.length) return;
    const whole=[...new Set(selMany.map(o=>o.group))].length===1&&selMany[0]?.group!=null&&groupMembers(selMany[0].group).length===selMany.length;
    const i=dir<0?Math.min(...pos)-1:Math.max(...pos)+1; if(i<0||i>=rows.length) return;
    reorder(selIds,rows[i].id,dir>0,whole); };
  const dragRef=useRef(null); const [dropAt,setDropAt]=useState(null);
  const dragProps=(o,ids,whole)=>({draggable:true,
    onDragStart:e=>{ dragRef.current={ids,whole}; e.dataTransfer.effectAllowed='move'; try{e.dataTransfer.setData('text/plain',String(o.id))}catch(_){} },
    onDragOver:e=>{ if(!dragRef.current) return; e.preventDefault(); const r=e.currentTarget.getBoundingClientRect(), after=e.clientY>r.top+r.height/2;
      if(!dropAt||dropAt.id!==o.id||dropAt.after!==after) setDropAt({id:o.id,after}); },
    onDragLeave:()=>{},
    onDrop:e=>{ e.preventDefault(); const d=dragRef.current; dragRef.current=null; setDropAt(null); if(!d) return;
      const r=e.currentTarget.getBoundingClientRect(); reorder(d.ids,o.id,e.clientY>r.top+r.height/2,d.whole); },
    onDragEnd:()=>{ dragRef.current=null; setDropAt(null); }});
  // dragging a selected row drags the whole selection, except when the selection is just this layer's group:
  // then the row is being pulled out of the group on its own
  const dragIds=o=>{ if(!selIds.includes(o.id)||selIds.length<2) return [o.id];
    if(o.group!=null&&selMany.every(m=>m.group===o.group)&&groupMembers(o.group).length===selMany.length) return [o.id];
    return onPlate.filter(x=>selIds.includes(x.id)).map(x=>x.id); };
  const dropCls=o=>dropAt&&dropAt.id===o.id?(dropAt.after?' dropafter':' dropbefore'):'';
  const ordinal=n=>n+(n%100>=11&&n%100<=13?'th':({1:'st',2:'nd',3:'rd'})[n%10]||'th');
  const burnNo=new Map(burnSequence(onPlate,burnOrder).map((o,i)=>[o.id,i+1]));

  // ---- plates ----
  const switchPlate=n=>{ if(n===plate) return; setPlateRaw(n); setSelIds([]); setPv(null); setEstimate(null); };
  const addPlate=()=>{ const n=plates+1; setPlateCount(n); switchPlate(n); addLog(`Plate ${n} added. New layers go on it; burning uses only the plate you're on.`,'sy'); };
  const removePlate=n=>{ if(objects.some(o=>plateOf(o)===n)||plates<2) return;
    setObjects(os=>os.map(o=>plateOf(o)>n?{...o,plate:plateOf(o)-1}:o),'plates'); setPlateCount(plates-1); setPlateRaw(Math.min(plate>n?plate-1:plate,plates-1)); setSelIds([]); setPv(null); };
  // Move layers to another plate, with what belongs to them: their whole group, and clip shapes with their images
  const moveToPlate=(ids,n)=>{ if(n==='new') n=plates+1; n=+n; const move=new Set(ids);
    for(let grew=true;grew;){ grew=false; for(const o of objects){ if(move.has(o.id)) continue;
      const tie=objects.some(m=>move.has(m.id)&&((m.group!=null&&m.group===o.group)||m.clipId===o.id||o.clipId===m.id));
      if(tie){ move.add(o.id); grew=true; } } }
    setObjects(os=>os.map(o=>move.has(o.id)?{...o,plate:n}:o),'plates'); if(n>plateCount) setPlateCount(n);
    setSelIds([]); addLog(`Moved ${move.size} layer${move.size===1?'':'s'} to Plate ${n}${move.size>ids.length?' (with their group or clip shapes)':''}.`,'sy'); };
  const plateBar=html`<div className="platebar">
    ${[...Array(plates)].map((_,i)=>{ const n=i+1, cnt=objects.filter(o=>plateOf(o)===n).length;
      return html`<button key=${n} className=${'platetab'+(n===plate?' on':'')} title=${`Plate ${n}: ${cnt} layer${cnt===1?'':'s'}`} onClick=${()=>switchPlate(n)}>Plate ${n}<span>${cnt}</span>
        ${plates>1&&!cnt?html`<em className="x" title="Remove this empty plate" onClick=${e=>{e.stopPropagation(); removePlate(n)}}>×</em>`:null}</button>`; })}
    <button className="platetab add" title="Add a plate: another board's worth of layers" onClick=${addPlate}>+</button></div>`;
  const plateMenu=ids=>plates>1||ids.length?html`<label className="field"><span>Plate</span>
    <select value="" onChange=${e=>e.target.value&&moveToPlate(ids,e.target.value)}>
      <option value="">Move to plate…</option>
      ${[...Array(plates)].map((_,i)=>i+1!==plate?html`<option key=${i} value=${i+1}>Plate ${i+1}</option>`:null)}
      <option value="new">New plate (${plates+1})</option></select></label>`:null;
  const renameGroup=(g,name)=>setObjects(os=>os.map(o=>o.group===g?{...o,groupName:name}:o),`gname:${g}`);
  const [closedGroups,setClosedGroups]=useState([]);
  const groupRow=(o,mem)=>{ const ids=mem.map(m=>m.id), on=ids.every(id=>selIds.includes(id)), shut=closedGroups.includes(o.group), hid=mem.every(m=>m.hidden);
    return html`<div key=${'g'+o.group} className=${'obj objgrp'+(on?' sel':'')+(hid?' off':'')+dropCls(o)} ...${dragProps(o,ids,true)} title="Click to select the group; drag to move it in the order"
      onClick=${e=>{ if(e.ctrlKey||e.metaKey) setSelIds(on?selIds.filter(id=>!ids.includes(id)):[...selIds,...ids.filter(id=>!selIds.includes(id))]); else setSelIds(ids); }}>
      <button className="eye" title=${hid?'Hidden: click to show the group':'Click to hide the whole group'} onClick=${e=>{e.stopPropagation(); patchMany(ids,{hidden:!hid},'hide')}}
        dangerouslySetInnerHTML=${{__html:hid?EYE_OFF:EYE}}></button>
      <button className="caret" title=${shut?'Show its layers':'Fold up'} onClick=${e=>{e.stopPropagation(); setClosedGroups(c=>shut?c.filter(g=>g!==o.group):[...c,o.group])}}>${shut?'▸':'▾'}</button>
      <span className="nm">${o.groupName||`Group ${o.group}`}</span><span className="ty">${mem.length} layers</span></div>`; };
  // laser settings for several layers at once: one patch applied to all of them
  const patchMany=(ids,p,field)=>setObjects(os=>os.map(o=>ids.includes(o.id)?{...o,...(typeof p==='function'?p(o):p)}:o),`multi:${ids.join()}:${field}`);
  const assignPresetMany=(layers,p)=>{ const ids=layers.filter(o=>fitsLayer(p,o)).map(o=>o.id); if(!ids.length) return;
    patchMany(ids,{...(p.op!=='image'?{mode:p.op}:{}),...pick(p,PRESET_FIELDS[p.op]),presetId:p.id,presetLabel:presetLabel(p)},'preset');
    reveal(p); addLog(`Assigned ${presetLabel(p)} to ${ids.length} layers`,'sy'); };

  // ---- align and distribute (by each layer's bounding box on the bed) ----
  const [alignTo,setAlignTo]=useState('selection');   // 'selection' | 'first' | 'bed'
  const union=bs=>bs.reduce((a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]);
  const alignSel=how=>{ const items=selMany; if(!items.length) return;
    const B=new Map(items.map(o=>[o.id,objectBounds(o)]));
    const ref=alignTo==='bed'||items.length===1?[0,0,settings.bedW,settings.bedH]:alignTo==='first'?B.get(items[0].id):union([...B.values()]);
    const moves={};
    for(const o of items){ if(o.locked||(alignTo==='first'&&items.length>1&&o===items[0])) continue;
      const [x0,y0,x1,y1]=B.get(o.id); let dx=0,dy=0;
      if(how==='left') dx=ref[0]-x0; else if(how==='right') dx=ref[2]-x1; else if(how==='hcenter') dx=(ref[0]+ref[2])/2-(x0+x1)/2;
      else if(how==='top') dy=ref[1]-y0; else if(how==='bottom') dy=ref[3]-y1; else if(how==='vcenter') dy=(ref[1]+ref[3])/2-(y0+y1)/2;
      if(dx||dy) moves[o.id]=[dx,dy]; }
    setObjects(os=>os.map(o=>moves[o.id]?{...o,x:+(o.x+moves[o.id][0]).toFixed(3),y:+(o.y+moves[o.id][1]).toFixed(3)}:o)); };
  // Equal gaps between neighbours; the outermost two stay put.
  const distribute=axis=>{ const items=selMany.filter(o=>!o.locked); if(items.length<3) return;
    const i0=axis==='h'?0:1, i1=axis==='h'?2:3, B=items.map(o=>({o,b:objectBounds(o)})).sort((p,q)=>p.b[i0]-q.b[i0]);
    const span=B[B.length-1].b[i1]-B[0].b[i0], used=B.reduce((a,p)=>a+p.b[i1]-p.b[i0],0), gap=(span-used)/(B.length-1);
    let at=B[0].b[i1]+gap; const moves={};
    for(const p of B.slice(1,-1)){ moves[p.o.id]=at-p.b[i0]; at+=p.b[i1]-p.b[i0]+gap; }
    setObjects(os=>os.map(o=>moves[o.id]!=null?{...o,[axis==='h'?'x':'y']:+((axis==='h'?o.x:o.y)+moves[o.id]).toFixed(3)}:o)); };
  const loadFontFile=async file=>{ try{ const f=await addFontFile(file);
      setFonts(fs=>fs.some(x=>x.key===f.key)?fs:[...fs,f]); if(sel?.kind==='text') editText(sel,{font:f.key}); addLog(`Loaded font ${f.name}`,'sy'); }
    catch(e){ fail(e) } };

  // ---- material library ----
  const [libOpen,setLibOpenRaw]=useState(()=>loadJSON('laserforge.libOpen',true));
  const setLibOpen=v=>{setLibOpenRaw(v);saveJSON('laserforge.libOpen',v)};
  const [expanded,setExpanded]=useState(()=>new Set(loadJSON('laserforge.libExpanded',[])));
  const toggleExpanded=k=>setExpanded(s=>{const n=new Set(s); n.has(k)?n.delete(k):n.add(k); saveJSON('laserforge.libExpanded',[...n]); return n});
  const [picked,setPicked]=useState(null); const [form,setForm]=useState(null);
  const replaceIn=(list,saved)=>list.filter(x=>x.id!==saved.id&&keyOf(x)!==keyOf(saved)).concat(saved);
  const reveal=p=>{setPicked(p.id); setExpanded(s=>s.has(p.material.toLowerCase())?s:new Set(s).add(p.material.toLowerCase()))};
  useEffect(()=>{const p=sel&&presets.find(x=>x.id===sel.presetId); if(p) reveal(p)},[selId]);
  const fail=e=>{addLog(e.message,'er');alert(e.message)};

  const assignPreset=p=>{ if(!fitsLayer(p,sel)) return;
    update(sel.id,{...(p.op!=='image'?{mode:p.op}:{}),...pick(p,PRESET_FIELDS[p.op]),presetId:p.id,presetLabel:presetLabel(p)});
    reveal(p); addLog(`Assigned ${presetLabel(p)} to ${sel.name}`,'sy'); };
  const saveForm=async()=>{
    const f=form; if(!f||!f.material.trim()) return;
    const meta={material:f.material.trim(),thickness:Math.max(0,Number(f.thickness)||0),title:f.title.trim()||OP_LABEL[f.op],notes:f.notes.trim()};
    try{
      if(f.mode==='new'){
        if(!sel) return;
        const p={...meta,op:opOf(sel),...pick(sel,PRESET_FIELDS[opOf(sel)])};
        const existing=presets.find(x=>keyOf(x)===keyOf(p));
        if(existing&&!confirm(`"${presetLabel(existing)}" already exists. Replace it with this layer's settings?\n\nOld: ${describePreset(existing)}\nNew: ${describePreset(p)}`)) return;
        const saved=await store.upsert(p,presets);
        setPresets(ps=>replaceIn(ps,saved)); update(sel.id,{presetId:saved.id,presetLabel:presetLabel(saved)});
        addLog(`Saved preset ${presetLabel(saved)}`,'sy'); reveal(saved);
      } else {
        const old=presets.find(x=>x.id===f.id); if(!old) return setForm(null);
        const saved=await store.update(old.id,{...old,...meta},presets);
        setPresets(ps=>ps.map(x=>x.id===saved.id?saved:x));
        setObjects(os=>os.map(o=>o.presetId===saved.id?{...o,presetLabel:presetLabel(saved)}:o),'nohist');
        addLog(`Renamed to ${presetLabel(saved)}`,'sy'); reveal(saved);
      }
      setForm(null);
    }catch(e){fail(e)} };
  const updateFromLayer=async p=>{ if(!fitsLayer(p,sel)) return;
    const op=opOf(sel), next={...p,op,...pick(sel,PRESET_FIELDS[op])};
    if(!confirm(`Replace the settings in "${presetLabel(p)}" with ${sel.name}'s?\n\nOld: ${OP_LABEL[p.op]} · ${describePreset(p)}\nNew: ${OP_LABEL[op]} · ${describePreset(next)}`)) return;
    try{ const saved=await store.update(p.id,next,presets);
      setPresets(ps=>ps.map(x=>x.id===saved.id?saved:x)); update(sel.id,{presetId:saved.id,presetLabel:presetLabel(saved)});
      addLog(`Updated ${presetLabel(saved)} from ${sel.name}`,'sy'); }catch(e){fail(e)} };
  const deletePreset=async p=>{
    if(!confirm(`Delete "${presetLabel(p)}"?`)) return;
    try{ await store.remove(p.id,presets); setPresets(ps=>ps.filter(x=>x.id!==p.id)); if(picked===p.id) setPicked(null); }catch(e){fail(e)} };
  const exportPresets=()=>{
    const data={app:'LaserForge',version:2,exported:new Date().toISOString(),presets:presets.map(({id,...rest})=>rest)};
    const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    a.download='laserforge-materials.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000); };
  const importPresets=async file=>{
    try{ const data=JSON.parse(await file.text()); const arr=Array.isArray(data)?data:data?.presets;
      if(!Array.isArray(arr)) throw new Error('That file has no presets in it.');
      let list=presets,n=0,skipped=0;
      for(const raw of arr){ const p=cleanPreset(raw); if(!p){skipped++;continue}
        const saved=await store.upsert(p,list); list=replaceIn(list,saved); n++; }
      setPresets(list); addLog(`Imported ${n} preset${n===1?'':'s'}${skipped?` (${skipped} skipped as invalid)`:''}`,'sy'); }
    catch(e){ addLog('Import failed: '+e.message,'er'); alert('Import failed: '+e.message); } };

  const importFile=async file=>{
    try{
      const id=nextId++, name=file.name.replace(/\.[^.]+$/,'');
      let o;
      if(/svg/i.test(file.type)||/\.svg$/i.test(file.name)){
        const r=parseSVG(await file.text());
        o={id,type:'vector',name,...r,scale:1,x:10,y:10,mode:'line',speed:300,power:100,passes:1,interval:0.1};
      } else if(/\.dxf$/i.test(file.name)){
        const r=parseDXF(await file.text()); const {info}=r; delete r.info;
        o={id,type:'vector',name,...r,scale:1,x:10,y:10,mode:'line',speed:300,power:100,passes:1,interval:0.1};
        const closedN=r.paths.filter(p=>p.closed).length;
        addLog(`${file.name}: ${r.paths.length} path${r.paths.length===1?'':'s'} (${closedN} closed), units ${info.units}.`+
          (info.skipped.length?` Skipped: ${info.skipped.map(([k,n])=>`${n} ${k}`).join(', ')}.`:''),info.skipped.length?'er':'sy');
      } else if(file.type.startsWith('image/')){
        const src=await new Promise((res,rej)=>{const fr=new FileReader(); fr.onload=()=>res(fr.result); fr.onerror=()=>rej(new Error('Could not read that image')); fr.readAsDataURL(file)});
        const img=new Image();
        await new Promise((res,rej)=>{img.onload=res;img.onerror=()=>rej(new Error('Could not read that image'));img.src=src});
        o={id,type:'image',name,img,src,w0:100,h0:100*img.naturalHeight/img.naturalWidth,scale:1,x:10,y:10,
           speed:3000,power:40,minPower:0,passes:1,lpmm:10,dither:'floyd',invert:false,brightness:0,contrast:0};
      } else throw new Error('Unsupported file type: '+file.name);
      const fit=Math.min(1,(settings.bedW*0.9)/o.w0,(settings.bedH*0.9)/o.h0); o.scale=fit;
      if(settings.origin==='bottom-left') o.y=settings.bedH-10-o.h0*fit;
      setObjects(os=>[...os,o]); setSelId(id); addLog(`Imported ${file.name} (${f3(o.w0*fit)} × ${f3(o.h0*fit)} mm)`,'sy');
    }catch(e){addLog(e.message,'er');alert(e.message)}
  };
  const onDrop=e=>{e.preventDefault();for(const f of e.dataTransfer.files) importFile(f)};

  const connect=async()=>{
    const port=(settings.serverPort||'').trim(); if(!port){ addLog('Choose the laser’s port first (the one that says USB-SERIAL or CH340).','er'); return; }
    try{ await grbl.connect(port,settings.baud); setConnected(true); } catch(e){ addLog(e.message,'er'); } };
  const send=t=>{if(!t.trim())return;addLog('> '+t,'tx');grbl.send(t.trim())};
  const jog=(dx,dy)=>{const up=settings.origin==='bottom-left'?1:-1; send(`$J=G91 G21 X${f3(dx*settings.jogStep)} Y${f3(dy*settings.jogStep*up)} F${settings.jogSpeed}`)};

  const build=()=>{try{const r=generateGcode(onPlate,{...settings,burnOrder});setEstimate(r);return r}catch(e){addLog(e.message,'er');alert(e.message);return null}};
  const openPreview=()=>{ const r=build(); if(!r) return; const data=buildPreview(r,settings);
    if(!data.n){ addLog('Nothing to preview: the job has no moves.','er'); return; }
    setTool('select'); setPv({data,t:data.total,playing:false,speed:20,travel:false}); };
  const saveGcode=()=>{const r=build(); if(!r) return;
    const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([r.gcode],{type:'text/plain'}));
    a.download=(plates>1?`${projName} plate ${plate}`:(onPlate[0]?.name||'job'))+'.gcode'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000)};
  // ---- measure tool ----
  const [measure,setMeasure]=useState(null);
  const [realLen,setRealLen]=useState(''); const [realUnit,setRealUnit]=useState('in');
  const mLen=measure?Math.hypot(measure.b[0]-measure.a[0],measure.b[1]-measure.a[1]):0;
  const mAng=measure?Math.atan2(measure.b[1]-measure.a[1],measure.b[0]-measure.a[0]):0;
  const mTarget=sel||[...objects].reverse().find(o=>o.reference)||null;
  const scalable=o=>o&&!['text','rect','ellipse'].includes(o.kind);
  const realMM=(parseFloat(realLen)||0)*(realUnit==='in'?25.4:1);
  const aboutPoint=(o,P,f,delta)=>{ const T=layerXf(o),c=Math.cos(delta),sn=Math.sin(delta),dx=T.cx-P[0],dy=T.cy-P[1];
    const ncx=P[0]+f*(dx*c-dy*sn),ncy=P[1]+f*(dx*sn+dy*c),sc=o.scale*f;
    return {scale:sc,rot:normDeg((o.rot||0)+delta*180/Math.PI),x:ncx-o.w0*sc/2,y:ncy-o.h0*sc/2}; };
  const scaleToMeasure=()=>{ const o=mTarget; if(!o||!scalable(o)||!(realMM>0)||!(mLen>0)) return; const f=realMM/mLen;
    update(o.id,aboutPoint(o,measure.a,f,0),null);
    setMeasure({a:measure.a,b:[measure.a[0]+(measure.b[0]-measure.a[0])*f,measure.a[1]+(measure.b[1]-measure.a[1])*f]});
    addLog(`Scaled ${o.name} ×${f.toFixed(4)} so the measured line is ${realLen} ${realUnit}`,'sy'); };
  const levelToMeasure=()=>{ const o=mTarget; if(!o||!(mLen>0)) return;
    const target=Math.round(mAng/(Math.PI/2))*(Math.PI/2), d=target-mAng, c=Math.cos(d), sn=Math.sin(d), v=[measure.b[0]-measure.a[0],measure.b[1]-measure.a[1]];
    update(o.id,aboutPoint(o,measure.a,1,d),null);
    setMeasure({a:measure.a,b:[measure.a[0]+v[0]*c-v[1]*sn,measure.a[1]+v[0]*sn+v[1]*c]});
    addLog(`Rotated ${o.name} ${Math.abs(d*180/Math.PI).toFixed(2)}° so the measured line is ${Math.abs(target)%Math.PI<1e-9?'level':'vertical'}`,'sy'); };
  const visAng=-mAng*180/Math.PI; // shown counter-clockwise positive, like a protractor on the bed
  const measureCard=measure&&mLen>0?html`<div className="mcard" onPointerDown=${e=>e.stopPropagation()}>
    <div className="mhead"><b>Measure</b><span className="mono">${mLen.toFixed(2)} mm · ${(mLen/25.4).toFixed(3)} in · ${normDeg(visAng).toFixed(1)}°</span>
      <button className="mx" title="Clear measurement" onClick=${()=>setMeasure(null)}>×</button></div>
    <div className="mrow"><span className="meta">Real length</span>
      <input type="number" step="0.01" min="0" placeholder=${realUnit==='in'?'e.g. 9':'e.g. 228.6'} value=${realLen} onChange=${e=>setRealLen(e.target.value)}/>
      <select value=${realUnit} onChange=${e=>setRealUnit(e.target.value)}><option value="in">in</option><option value="mm">mm</option></select></div>
    <div className="row">
      <button className="primary grow" disabled=${!scalable(mTarget)||!(realMM>0)} title=${!mTarget?'Select the layer to scale':!scalable(mTarget)?'Text, rectangles and ellipses are sized with their own fields':''}
        onClick=${scaleToMeasure}>Scale ${mTarget?`“${mTarget.name}”`:'layer'} to match</button>
      <button disabled=${!mTarget} title="Rotate the layer so this line is level (or plumb)" onClick=${levelToMeasure}>Level</button>
    </div>
    ${realMM>0?html`<div className="meta">Scale factor ×${(realMM/mLen).toFixed(4)} (${((realMM/mLen-1)*100).toFixed(2)}%)</div>`:null}
  </div>`:null;

  // ---- two-point alignment ----
  const [align,setAlign]=useServerSetting('align','laserforge.align',{a:null,b:null,ma:null,mb:null},(v,cur)=>({...cur,...v}));
  const [scaleRef,setScaleRef]=useState(true); const [alignUndo,setAlignUndo]=useState(null);
  const alignC=alignCalc(align,settings);
  const toDesign=m=>m&&[m[0],settings.origin==='bottom-left'?settings.bedH-m[1]:m[1]];
  const alignMarks=(align.a||align.b||align.ma||align.mb)?{a:align.a,b:align.b,ma:toDesign(align.ma),mb:toDesign(align.mb)}:null;
  const pickAlign=(k,p)=>{ setAlign({...align,[k]:p}); setTool('select'); addLog(`Design point ${k.toUpperCase()} set`,'sy'); };
  const goToDesign=p=>{ const y=settings.origin==='bottom-left'?settings.bedH-p[1]:p[1]; send(`G90 G0 X${f3(p[0])} Y${f3(y)}`); };
  const applyAlign=()=>{ const c=alignC; if(!c||c.error) return;
    const hasRef=onPlate.some(o=>o.reference);   // only the plate on the bed moves
    setAlignUndo({objects:onPlate.map(o=>({id:o.id,x:o.x,y:o.y,rot:o.rot||0,scale:o.scale})),align});
    const cs=Math.cos(c.theta),sn=Math.sin(c.theta);
    setObjects(os=>os.map(o=>{ if(plateOf(o)!==plate) return o; const T=layerXf(o),k=o.reference&&scaleRef&&c.full?c.ratio:1,dx=T.cx-c.A[0],dy=T.cy-c.A[1];
      const ncx=c.A2[0]+k*(dx*cs-dy*sn),ncy=c.A2[1]+k*(dx*sn+dy*cs),sc=o.scale*k;
      return {...o,scale:sc,rot:normDeg((o.rot||0)+c.theta*180/Math.PI),x:ncx-o.w0*sc/2,y:ncy-o.h0*sc/2}; }));
    // the design points now sit on the material points
    const B=c.full?(hasRef&&scaleRef?c.B2:[c.A2[0]+(c.B[0]-c.A[0])*cs-(c.B[1]-c.A[1])*sn,c.A2[1]+(c.B[0]-c.A[0])*sn+(c.B[1]-c.A[1])*cs]):align.b&&[align.b[0]+c.A2[0]-c.A[0],align.b[1]+c.A2[1]-c.A[1]];
    setAlign({...align,a:c.A2,b:B?[+B[0].toFixed(3),+B[1].toFixed(3)]:null});
    addLog(`Aligned: rotated ${Math.abs(c.theta*180/Math.PI).toFixed(2)}° ${c.theta<0?'counter-clockwise':'clockwise'}, moved ${c.move.toFixed(2)} mm${c.full&&hasRef&&scaleRef&&Math.abs(c.ratio-1)>1e-4?`, reference scaled ×${c.ratio.toFixed(4)}`:''}`,'sy'); };
  const undoAlign=()=>{ if(!alignUndo) return; const m=new Map(alignUndo.objects.map(o=>[o.id,o]));
    setObjects(os=>os.map(o=>m.has(o.id)?{...o,...m.get(o.id)}:o)); setAlign(alignUndo.align); setAlignUndo(null); addLog('Alignment undone','sy'); };
  const flashAlign=()=>runSpots([align.ma,align.mb].filter(Boolean).map(([x,y])=>({x,y})));

  // ---- projects (.laserforge files: layers, embedded images, custom fonts, spots, alignment) ----
  const fileHandle=useRef(null), projInput=useRef(); const [projName,setProjName]=useState('Untitled');
  const savedRef=useRef(null); if(savedRef.current===null) savedRef.current=objects;
  const [,setSavedTick]=useState(0); const dirty=objects!==savedRef.current&&!(objects.length===0&&savedRef.current.length===0);
  const PICK={types:[{description:'LaserForge project',accept:{'application/json':['.laserforge']}}]};
  const serialize=()=>{ const images={},keys=new Map(); let n=0;
    const objs=objects.map(o=>{ const {img,src,...rest}=o; if(o.type==='image'){ let k=keys.get(src); if(!k){k='img'+(++n); keys.set(src,k); images[k]=src;} rest.image=k; } return rest; });
    const fonts={}; for(const o of objects) if(o.kind==='text'&&fontData.has(o.font)) fonts[o.font]=fontData.get(o.font);
    return JSON.stringify({app:'LaserForge',kind:'project',version:1,appVersion:APP_VERSION,saved:new Date().toISOString(),objects:objs,images,fonts,spots,align,plates,burnOrder}); };
  const markSaved=(name)=>{ savedRef.current=objects; if(name) setProjName(name.replace(/\.laserforge$/i,'').replace(/\.json$/i,'')); setSavedTick(t=>t+1); };
  const saveProject=async(as=false)=>{
    try{ const text=serialize();
      if(window.showSaveFilePicker){
        let h=fileHandle.current;
        if(as||!h){ h=await window.showSaveFilePicker({suggestedName:`${projName}.laserforge`,...PICK}); fileHandle.current=h; }
        const w=await h.createWritable(); await w.write(text); await w.close(); markSaved(h.name);
      } else {
        const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type:'application/json'})); a.download=`${projName}.laserforge`; a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),2000); markSaved();
      }
      addLog(`Saved ${projName==='Untitled'&&fileHandle.current?fileHandle.current.name:projName+'.laserforge'} (${(text.length/1048576).toFixed(1)} MB)`,'sy');
    }catch(e){ if(e.name!=='AbortError') fail(new Error('Could not save: '+e.message)); } };
  const loadProject=async(text,name)=>{
    let d; try{d=JSON.parse(text)}catch(e){throw new Error('That file is not a LaserForge project.')}
    if(d?.app!=='LaserForge'||d.kind!=='project'||!Array.isArray(d.objects)) throw new Error('That file is not a LaserForge project.');
    for(const [k,b64] of Object.entries(d.fonts||{})){ try{ const font=opentype.parse(b64ToBuf(b64)); fontCache.set(k,Promise.resolve(font)); fontData.set(k,b64);
        setFonts(fs=>fs.some(x=>x.key===k)?fs:[...fs,{key:k,name:k.replace(/^file:/,'')}]); }catch(e){ addLog(`A font in the project could not be loaded (${k}); its text keeps its shape but can't be retyped.`,'er'); } }
    const imgs={}; await Promise.all(Object.entries(d.images||{}).map(([k,src])=>new Promise((res,rej)=>{const im=new Image(); im.onload=()=>{imgs[k]=im;res()}; im.onerror=()=>rej(new Error('An image in the project could not be read.')); im.src=src;})));
    const objs=d.objects.map(o=>o.type==='image'?{...o,img:imgs[o.image],src:d.images[o.image]}:o).filter(o=>o.type!=='image'||o.img);
    rasterCache.clear(); nextId=Math.max(0,...objs.map(o=>+o.id||0))+1;
    hist.current={past:[],future:[],lastKey:null,lastAt:0};
    setObjectsRaw(objs); savedRef.current=objs; setSelId(null); setPlateCount(Math.max(1,+d.plates||1)); setPlateRaw(1); setBurnOrder(d.burnOrder==='list'?'list':'auto');
    if(Array.isArray(d.spots)) setSpots(d.spots); if(d.align) setAlign({a:null,b:null,ma:null,mb:null,...d.align});
    setProjName(name.replace(/\.laserforge$/i,'').replace(/\.json$/i,'')); setSavedTick(t=>t+1);
    addLog(`Opened ${name}: ${objs.length} layer${objs.length===1?'':'s'}`,'sy'); };
  const confirmDiscard=()=>!dirty||confirm('You have unsaved changes. Discard them?');
  const openProject=async()=>{ if(!confirmDiscard()) return;
    if(window.showOpenFilePicker){ try{ const [h]=await window.showOpenFilePicker(PICK); const f=await h.getFile(); await loadProject(await f.text(),f.name); fileHandle.current=h; }
      catch(e){ if(e.name!=='AbortError') fail(e); } }
    else projInput.current.click(); };
  const newProject=()=>{ if(!confirmDiscard()) return; hist.current={past:[],future:[],lastKey:null,lastAt:0}; const empty=[]; setObjectsRaw(empty); savedRef.current=empty; setPlateCount(1); setPlateRaw(1); setBurnOrder('auto');
    setSelId(null); fileHandle.current=null; setProjName('Untitled'); rasterCache.clear(); setSavedTick(t=>t+1); };
  useEffect(()=>{ const h=e=>{ if(dirty){ e.preventDefault(); e.returnValue=''; } }; window.addEventListener('beforeunload',h); return()=>window.removeEventListener('beforeunload',h); });
  useEffect(()=>{ const h=e=>{ if(!(e.ctrlKey||e.metaKey)) return; const k=e.key.toLowerCase();
      if(k==='s'){ e.preventDefault(); saveProject(e.shiftKey); } else if(k==='o'){ e.preventDefault(); openProject(); } };
    window.addEventListener('keydown',h); return()=>window.removeEventListener('keydown',h); });

  const [spots,setSpots]=useServerSetting('spots','laserforge.spots',[],v=>Array.isArray(v)?v.filter(p=>isFinite(p?.x)&&isFinite(p?.y)):[]);
  const MYm=yd=>settings.origin==='bottom-left'?settings.bedH-yd:yd; // design y -> machine Y
  const r1=v=>Math.round(v*10)/10;
  const cornersOf=([x0,y0,x1,y1])=>[[x0,y1],[x1,y1],[x1,y0],[x0,y0]].map(([x,y])=>({x:r1(x),y:r1(MYm(y))}));
  const spotsJob=()=>{const b=jobBounds(burnable,onPlate); if(b){setSpots(cornersOf(b)); addLog('Spots set to the 4 job corners','sy')}};
  const spotsLayer=()=>{ if(!sel) return; const T=layerXf(sel);
    setSpots([...layerCorners(sel).map(([x,y])=>({x:r1(x),y:r1(MYm(y))})),{x:r1(T.cx),y:r1(MYm(T.cy))}]); addLog(`Spots set to ${sel.name}'s corners and center`,'sy'); };
  const spotsHead=()=>{ if(head) setSpots([...spots,{x:r1(head[0]),y:r1(head[1])}]) };
  const spotWarned=useRef(false);
  const runSpots=list=>{
    const off=list.filter(p=>p.x<0||p.y<0||p.x>settings.bedW||p.y>settings.bedH);
    if(off.length){ alert(`${off.length} spot${off.length>1?'s are':' is'} outside the bed. Fix ${off.length>1?'them':'it'} first.`); return; }
    if(!spotWarned.current&&!confirm(`The laser will fire a ${settings.spotPower}% flash ${settings.spotFlashes}× at ${list.length===1?'this spot':`each of ${list.length} spots`}.\n\nWear eye protection.`)) return;
    spotWarned.current=true;
    addLog(list.length===1?`Spot ${spots.indexOf(list[0])+1}: X ${list[0].x} Y ${list[0].y}`:`Spot check: ${list.length} spots`,'sy');
    grbl.startJob(spotGcode(list,settings),[],'Spot check'); setJob({...grbl.job,paused:false}); };

  const frame=()=>{const mode=settings.frameMode||'box', l=frameGcode(burnable,settings,onPlate,mode);
    if(l){addLog(`Framing ${mode==='outline'?'the outlines':'the area that will burn'}${settings.framePower>0?' (low-power laser on)':''}`,'sy'); l.forEach(x=>grbl.send(x))}
    else addLog('Nothing to frame: no visible layer will burn.','er')};
  const start=()=>{const r=build(); if(!r) return;
    const nh=onPlate.filter(o=>o.hidden&&!o.reference&&!o.maskOnly).length; if(nh) addLog(`${nh} hidden layer${nh>1?'s are':' is'} skipped.`,'sy');
    if(!confirm(`Start the job?\n\n${r.lines.toLocaleString()} lines, about ${fmtTime(r.seconds)}.\n\nThe laser will fire. Wear eye protection and stay with the machine.`)) return;
    const lines=[]; r.L.forEach((t,i)=>{const c=t.replace(/;.*$/,'').trim(); if(c) lines.push({text:c,seg:r.segOf[i],t:r.tl[i]})});
    addLog(`Job started${plates>1?` (Plate ${plate} of ${plates})`:''}: ${lines.length.toLocaleString()} lines`,'sy'); grbl.startJob(lines,r.segs,plates>1?`${projName} · plate ${plate}`:projName); setJob({...grbl.job,paused:false})};
  const [skipping,setSkipping]=useState(false);
  // ---- save & stop for later / resume (server mode) ----
  const saveForLater=async()=>{
    if(!confirm('Save this job and stop?\n\nThe laser finishes the few moves already sent to it (a second or two), then stops. '+
      'You can then switch everything off.\n\nDon\'t move the material. To continue later: connect, press Home, then Resume.')) return;
    try{ await grbl.park(); }catch(e){ addLog(e.message,'er'); alert(e.message); } };
  const resumeSaved=async(force=false)=>{ try{ await grbl.resumeSaved(force); }
    catch(e){ if(/Home first/.test(e.message)&&!force){ addLog(e.message,'er'); } else { addLog(e.message,'er'); alert(e.message); } } };
  const discardSaved=async()=>{ if(!confirm('Discard the saved job? It can\'t be resumed afterwards.')) return; try{ await grbl.discardSaved(); }catch(e){ addLog(e.message,'er'); } };
  const nextShape=async()=>{ setSkipping(true);
    try{ const r=await grbl.skipShape(); if(r) addLog(`Skipped ${r.label}${r.next?`. Continuing with ${r.next}.`:'. That was the last shape.'}`,'sy'); }
    catch(e){ addLog(e.message,'er') } finally{ setSkipping(false); setJob(grbl.job?{...grbl.job,paused:grbl.paused}:null) } };

  const running=!!(job&&!job.done&&!job.aborted);
  // Time left: the generator's estimate, corrected by how fast the laser is really getting through it (last 3 min, pauses excluded).
  const eta=useRef({key:null,samples:[]});
  const timeLeft=(()=>{ const j=job; if(!j||!j.estTotal||j.done||j.aborted) return null; const E=eta.current,now=Date.now(), done=Math.max(0,(j.estDone||0)-(j.estLead||0)); // what has actually been burned
    if(E.key!==j.started){E.key=j.started;E.samples=[]}
    if(!j.paused&&/^Run/.test(status?.state||'')){ const s=E.samples; if(!s.length||now-s[s.length-1][0]>=200) s.push([now,done]); while(s.length&&now-s[0][0]>180000) s.shift(); }
    // blend from the plain estimate to the measured pace over the first 10 s of running
    let rate=1; const s=E.samples; if(s.length>2){ const dt=(s[s.length-1][0]-s[0][0])/1000,de=s[s.length-1][1]-s[0][1];
      if(dt>=3&&de>0){ const w=Math.min(1,dt/10); rate=(1-w)+w*clamp(de/dt,0.1,5); } }
    return Math.max(0,(j.estTotal-done)/rate); })();
  const fmtLeft=sec=>sec<10?'a few seconds':sec<120?`about ${Math.round(sec/5)*5} sec`:sec<3600?`about ${Math.round(sec/60)} min`:`about ${Math.floor(sec/3600)} h ${Math.round(sec%3600/60)} min`;
  const st=status?.state||(connected?'…':'Offline');
  const stCls=/^Idle/.test(st)?'ok':/^(Run|Jog|Home|Hold)/.test(st)?'warn':/^(Alarm|Door)/.test(st)?'err':'';
  const head=status?.wpos;
  // GRBL reports the laser power in the FS field; it is firing when that is above 0 and the machine isn't held/alarmed
  const laserOn=connected&&!!status&&(status.fs?.[1]||0)>0&&!/^(Hold|Alarm|Door|Sleep)/.test(status.state||'');

  return html`<div className="app" onDragOver=${e=>e.preventDefault()} onDrop=${onDrop}>
  <header>
    <div className="brand">Laser<b>Forge</b><span className="ver" title="LaserForge version">v${APP_VERSION}</span></div>
    ${machineInfo.version&&machineInfo.version!==APP_VERSION?html`<span className="chip warn" title="The server was restarted with a newer LaserForge while this page was open.">LaserForge v${machineInfo.version} is running: reload this page</span>`:null}
    <span className=${'chip '+(connected?'ok':'')}>${connected?'Connected':'Not connected'}</span>
    <span className=${'chip '+stCls}>${st}</span>
    ${head?html`<span className="chip mono">X ${head[0].toFixed(2)}  Y ${head[1].toFixed(2)}</span>`:null}
    <div className="spacer"></div>
    <span className="proj" title=${dirty?'Unsaved changes':'Saved'}>${projName}${dirty?html`<b> •</b>`:''}</span>
    <button title="Start a new, empty project" onClick=${newProject}>New</button>
    <button title="Open a project (Ctrl+O)" onClick=${openProject}>Open</button>
    <button title="Save (Ctrl+S). Save As: Ctrl+Shift+S" onClick=${()=>saveProject(false)}>Save</button>
    <input ref=${projInput} type="file" accept=".laserforge,.json,application/json" hidden onChange=${async e=>{const f=e.target.files[0]; e.target.value=''; if(f){ try{ await loadProject(await f.text(),f.name) }catch(err){ fail(err) } }}}/>
    <span className="hsep"></span>
    <button title="Undo (Ctrl+Z)" disabled=${!hist.current.past.length} onClick=${undo}>↶ Undo</button>
    <button title="Redo (Ctrl+Y)" disabled=${!hist.current.future.length} onClick=${redo}>↷ Redo</button>
    <button onClick=${()=>fileRef.current.click()}>Import SVG / DXF / image</button>
    <input ref=${fileRef} type="file" accept=".svg,.dxf,image/*" multiple hidden onChange=${e=>{for(const f of e.target.files) importFile(f); e.target.value=''}}/>
  </header>

  <aside>
    ${srv&&!srv.available?html`<div className="banner">The server can't reach the laser yet: run <span className="mono">pip install pyserial</span> on this computer and restart LaserForge. You can still design and save G-code.</div>`:null}
    <section>
      <h3>Machine</h3>
      ${!connected?html`<div className="row" style=${{marginBottom:6}}>
          <input type="text" className="wide mono" list="lf-ports" placeholder="Port, e.g. COM5" value=${settings.serverPort||''} onChange=${e=>setSettings({serverPort:e.target.value})} style=${{flex:1,width:'auto'}}/>
          <datalist id="lf-ports">${ports.map(p=>html`<option key=${p.device} value=${p.device}>${p.description}</option>`)}</datalist>
          <button title="Look for ports again" onClick=${refreshPorts}>↻</button>
        </div>
        ${ports.length?html`<div className="meta" style=${{marginBottom:6}}>${ports.map(p=>`${p.device}: ${p.description}`).join(' · ')}</div>`:null}`:null}
      <div className="row">
        ${connected?html`<button className="grow" onClick=${()=>grbl.disconnect()}>Disconnect</button>`
          :html`<button className="primary grow" disabled=${!srv?.available} onClick=${connect}>Connect laser</button>`}
        <select value=${settings.baud} onChange=${e=>setSettings({baud:+e.target.value})} disabled=${connected}>
          ${[115200,250000,230400,57600].map(b=>html`<option key=${b} value=${b}>${b}</option>`)}</select>
      </div>
      ${settings.baud!==115200?html`<div className="meta" style=${{color:'var(--warn)',marginTop:6}}>Falcon lasers use 115200. Other speeds will connect but get no sensible reply.</div>`:null}
      ${connected?html`<div className="meta" style=${{marginTop:6}}>Connected${grbl.port?` on ${grbl.port}`:''}. Jobs keep running if this browser closes.</div>`:null}
      <div className="row">
        <button className="grow" disabled=${!connected||running} onClick=${()=>send('$H')}>Home</button>
        <button className="grow" disabled=${!connected} onClick=${()=>send('$X')}>Unlock</button>
        <button className="grow" disabled=${!connected||running} onClick=${()=>send('$$')}>$$ Settings</button>
      </div>
    </section>
    <section>
      <h3>Jog</h3>
      <div className="row" style=${{alignItems:'flex-start',gap:12}}>
        <div className="jog">
          <span></span><button disabled=${!connected||running} onClick=${()=>jog(0,1)}>▲</button><span></span>
          <button disabled=${!connected||running} onClick=${()=>jog(-1,0)}>◀</button>
          <button title="Go to work origin" disabled=${!connected||running} onClick=${()=>send('G90 G0 X0 Y0')}>⌂</button>
          <button disabled=${!connected||running} onClick=${()=>jog(1,0)}>▶</button>
          <span></span><button disabled=${!connected||running} onClick=${()=>jog(0,-1)}>▼</button><span></span>
        </div>
        <div style=${{flex:1}}>
          <div className="seg">${[0.1,1,10,50].map(v=>html`<button key=${v} className=${settings.jogStep===v?'on':''} onClick=${()=>setSettings({jogStep:v})}>${v}</button>`)}</div>
          <div className="meta" style=${{marginTop:4}}>step (mm)</div>
          <${Num} label="Speed" value=${settings.jogSpeed} step=${100} min=${10} unit="mm/m" onChange=${v=>setSettings({jogSpeed:v})}/>
        </div>
      </div>
      <div className="row"><button className="grow" disabled=${!connected||running} onClick=${()=>{send('G10 L20 P1 X0 Y0');addLog('Work origin set to current head position','sy')}}>Set origin here</button></div>
    </section>
    <${SpotsPanel} spots=${spots} setSpots=${setSpots} settings=${settings} setSettings=${setSettings}
      canAddHead=${connected&&!!head} canRun=${connected&&!running&&!/^Alarm/.test(st)} canJob=${burnable.length>0} canLayer=${!!sel}
      onAddHead=${spotsHead} onJobCorners=${spotsJob} onLayerCorners=${spotsLayer} onGo=${i=>runSpots([spots[i]])} onRun=${()=>runSpots(spots)}/>
    <${AlignPanel} align=${align} setAlign=${setAlign} calc=${alignC} settings=${settings} connected=${connected} head=${head}
      canMove=${connected&&!running&&!/^Alarm/.test(st)} hasRef=${onPlate.some(o=>o.reference)} scaleRef=${scaleRef} setScaleRef=${setScaleRef}
      canUndo=${!!alignUndo} tool=${tool} setTool=${setTool} onGo=${goToDesign} onApply=${applyAlign} onUndo=${undoAlign} onFlash=${flashAlign}/>
    <section>
      <details>
        <summary>Machine settings</summary>
        <${Num} label="Bed width" value=${settings.bedW} min=${10} unit="mm" onChange=${v=>setSettings({bedW:v})}/>
        <${Num} label="Bed height" value=${settings.bedH} min=${10} unit="mm" onChange=${v=>setSettings({bedH:v})}/>
        <${Num} label="Max S ($30)" value=${settings.maxS} min=${1} unit="" onChange=${v=>setSettings({maxS:v})}/>
        <${Sel} label="Origin" value=${settings.origin} onChange=${v=>setSettings({origin:v})} options=${[['bottom-left','Front-left'],['top-left','Back-left']]}/>
        <${Num} label="Overscan" value=${settings.overscan} step=${0.5} min=${0} unit="mm" onChange=${v=>setSettings({overscan:v})}/>
        <div className="meta">For images and fills: each line starts this far before the shape and runs this far past it with the laser off, so the head is at full speed while it burns and the edges don't come out darker.</div>
        <${Num} label="Frame speed" value=${settings.frameSpeed} step=${100} min=${10} unit="mm/m" onChange=${v=>setSettings({frameSpeed:v})}/>
        <${Num} label="Frame power" value=${settings.framePower} step=${0.5} min=${0} max=${5} unit="%" onChange=${v=>setSettings({framePower:v})}/>
        <div className="meta">Frame power above 0 shows the outline with a faint beam (max 5%). Keep it low enough not to mark.</div>
      </details>
    </section>
    <section className="console">
      <h3>Console</h3>
      <div className="log mono" ref=${logRef}>${log.map(l=>html`<div key=${l.id} className=${l.cls}>${l.text}</div>`)}</div>
      <div className="row" style=${{marginTop:6}}>
        <input type="text" className="wide mono" placeholder=${connected?'Send a command, e.g. $$ or ?':'Connect to send commands'} disabled=${!connected} value=${cmd}
          onChange=${e=>setCmd(e.target.value)} onKeyDown=${e=>{if(e.key==='Enter'){send(cmd);setCmd('')}}}/>
      </div>
    </section>
  </aside>

  <${BedCanvas} overlay=${html`${plateBar}${boxOpen&&box3d?html`<${Box3D} opt=${boxOpt} onClose=${()=>setBox3d(false)}/>`:null}`} preview=${pv} previewBar=${pv?html`<${PreviewBar} pv=${pv} setPv=${setPv}/>`:null} settings=${settings} objects=${onPlate} selId=${selId} selIds=${selIds} head=${connected?head:null} laserOn=${laserOn} spots=${spots}
     tool=${tool} setTool=${setTool} onCreate=${createShape} onTab=${toggleTab} alignMarks=${alignMarks} onPick=${pickAlign}
     measure=${measure} setMeasure=${setMeasure} measureCard=${measureCard} onTransform=${transformLayer} onCurve=${editCurve}
     onSelect=${setSelIds} onToggle=${toggleSel} onMove=${(starts,dx,dy,t)=>moveMany(starts,dx,dy,`drag:${t}`)} onAddSpot=${(x,y)=>setSpots([...spots,{x,y}])}/>

  <aside className="right">
    <section>
      <h3>Layers</h3>
      <div className="objlist">
        ${onPlate.length?layerRows(onPlate,closedGroups).map(([kind,o,mem])=>kind==='group'?groupRow(o,mem):html`<div key=${o.id} className=${'obj'+(o.group!=null&&mem?' ingrp':'')+(selIds.includes(o.id)?' sel':'')+(o.hidden?' off':'')+dropCls(o)}
          ...${dragProps(o,dragIds(o),false)}
          title="Drag to change the order. Ctrl+click to add to the selection, Shift+click to select a range" onClick=${e=>{
            if(e.ctrlKey||e.metaKey) toggleSel(o.id);
            else if(e.shiftKey&&selIds.length){ const a=onPlate.findIndex(x=>x.id===selIds[selIds.length-1]),b=onPlate.findIndex(x=>x.id===o.id);
              const range=onPlate.slice(Math.min(a,b),Math.max(a,b)+1).map(x=>x.id); setSelIds([...selIds,...range.filter(id=>!selIds.includes(id))]); }
            else setSelId(o.id); }}>
          <button className="eye" title=${o.hidden?'Hidden: not shown and not burned. Click to show.':'Visible. Click to hide (hidden layers are not burned).'}
            onClick=${e=>{e.stopPropagation(); update(o.id,{hidden:!o.hidden},null)}} dangerouslySetInnerHTML=${{__html:o.hidden?EYE_OFF:EYE}}></button>
          <span className="ord" title=${burnNo.has(o.id)?`Burns ${ordinal(burnNo.get(o.id))}`:'Not burned (hidden, a reference or a clip shape)'}>${burnNo.get(o.id)||''}</span>
          <span className="sw" style=${{background:colorFor(o)}}></span><span className="nm">${o.name}</span>
          <span className="ty">${o.reference?`Reference${o.locked?' 🔒':''}`:o.maskOnly?'Clip shape':o.type==='image'?(o.clipId!=null?'Image ✂':'Image'):o.mode==='fill'?'Fill':'Line'}</span></div>`)
        :html`<div className="empty">No items yet.</div>`}
      </div>
    </section>

    ${selMany.length>1?html`<section className="multisel">
      <h3>${selMany.length} layers selected</h3>
      <div className="meta" style=${{marginBottom:8}}>${selMany.map(o=>o.name).join(', ')}</div>
      ${(()=>{ const gs=[...new Set(selMany.map(o=>o.group))], one=gs.length===1&&gs[0]!=null&&groupMembers(gs[0]).length===selMany.length?gs[0]:null;
        return html`<div className="groupbox">
          ${one!=null?html`<label className="field"><span>Group name</span><input type="text" className="wide2" value=${selMany[0].groupName||''} onChange=${e=>renameGroup(one,e.target.value)}/></label>`:null}
          <div className="row">
            ${one==null?html`<button className="grow" title="Keep these layers together: clicking one selects them all (Ctrl+G)" onClick=${groupSel}>Group</button>`:null}
            ${selMany.some(o=>o.group!=null)?html`<button className="grow" title="Split the group back into separate layers (Ctrl+Shift+G)" onClick=${ungroupSel}>Ungroup</button>`:null}
          </div></div>`; })()}
      <${MultiSettings} layers=${selMany} presets=${presets} onPatch=${patchMany} onAssign=${assignPresetMany}/>
      ${plateMenu(selIds)}
      <div className="cardh">Align</div>
      <div className="seg mini" style=${{marginBottom:6}} title="What the layers line up with">
        ${[['selection','Selection'],['first','First selected'],['bed','Bed']].map(([v,t])=>html`<button key=${v} className=${alignTo===v?'on':''} onClick=${()=>setAlignTo(v)}>${t}</button>`)}</div>
      <div className="alignbar">${ALIGN_BTNS.map(([how,tip,svg])=>html`<button key=${how} title=${tip} onClick=${()=>alignSel(how)}
          dangerouslySetInnerHTML=${{__html:`<svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor">${svg}</svg>`}}></button>`)}</div>
      ${alignTo==='first'?html`<div className="meta" style=${{margin:'4px 0 0'}}>Lines up with ${selMany[0].name}, which stays put.</div>`:null}
      <div className="cardh" style=${{marginTop:10}}>Distribute</div>
      <div className="row">
        <button className="grow" disabled=${selMany.length<3} title=${selMany.length<3?'Select 3 or more layers':'Equal gaps left to right; the outer two stay put'} onClick=${()=>distribute('h')}>↔ Horizontally</button>
        <button className="grow" disabled=${selMany.length<3} title=${selMany.length<3?'Select 3 or more layers':'Equal gaps top to bottom; the outer two stay put'} onClick=${()=>distribute('v')}>↕ Vertically</button>
      </div>
      <div className="cardh" style=${{marginTop:10}}>Flip</div>
      <div className="row">
        <button className="grow" title="Mirror the selection left–right: each layer flips and they swap sides" onClick=${()=>flipLayers(selIds,'h')}>⇆ Left–right</button>
        <button className="grow" title="Mirror the selection top–bottom" onClick=${()=>flipLayers(selIds,'v')}>⇅ Top–bottom</button>
      </div>
      <div className="row" style=${{margin:'10px 0 4px'}}>
        <button title="Duplicate (Ctrl+D)" className="grow" onClick=${()=>duplicate(selIds)}>Duplicate</button>
        <button className="danger grow" onClick=${()=>remove(selIds)}>Delete</button>
      </div>
      <div className="meta">Drag any of them to move them all; arrow keys nudge 1 mm (Shift: 10 mm). Esc clears the selection.</div>
    </section>`:sel?html`<section key=${sel.id}>
      <h3>${sel.name}</h3>
      ${plateMenu([sel.id])}
      ${sel.kind==='text'?html`<div className="textedit">
        <textarea ref=${textRef} rows="3" value=${sel.text} placeholder="Type your text" onChange=${e=>editText(sel,{text:e.target.value})}></textarea>
        <label className="field"><span>Font</span>
          <select className="picker" value=${sel.font} onChange=${e=>editText(sel,{font:e.target.value})}>
            ${fonts.map(f=>html`<option key=${f.key} value=${f.key}>${f.name}</option>`)}</select></label>
        <div className="row" style=${{justifyContent:'flex-end'}}>
          <button onClick=${()=>fontFileRef.current.click()} title="Use a .ttf, .otf or .woff font from your computer, e.g. from C:\\Windows\\Fonts">Load font file…</button>
          <input ref=${fontFileRef} type="file" accept=".ttf,.otf,.woff,font/ttf,font/otf,font/woff" hidden onChange=${e=>{if(e.target.files[0]) loadFontFile(e.target.files[0]); e.target.value=''}}/>
        </div>
        <${Num} label="Font size" value=${sel.fontSize} step=${0.5} min=${1} max=${300} unit="mm" onChange=${v=>editText(sel,{fontSize:v})}/>
        <${Num} label="Line spacing" value=${sel.lineHeight} step=${0.05} min=${0.6} max=${3} unit="×" onChange=${v=>editText(sel,{lineHeight:v})}/>
        <div className="seg" style=${{margin:'6px 0 10px'}}>${[['left','Left'],['center','Center'],['right','Right']].map(([v,t])=>html`
          <button key=${v} className=${sel.align===v?'on':''} onClick=${()=>editText(sel,{align:v})}>${t}</button>`)}</div>
      </div>`:null}
      ${sel.kind==='qr'?html`<div className="textedit">
        <textarea ref=${textRef} rows="2" value=${sel.qr.text} placeholder="A link, or any text" onChange=${e=>editQr(sel,{text:e.target.value})}></textarea>
        <div className="lbl" style=${{fontSize:11,color:'var(--muted)',margin:'4px 0'}}>Error correction (higher survives scratches and burn marks; makes more, smaller squares)</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['L','Low'],['M','Medium'],['Q','High'],['H','Max']].map(([v,t])=>html`<button key=${v} className=${sel.qr.ecc===v?'on':''} onClick=${()=>editQr(sel,{ecc:v})}>${t}</button>`)}</div>
        <${Num} label="Quiet zone" value=${sel.qr.quiet} step=${1} min=${0} max=${8} unit="squares" onChange=${v=>editQr(sel,{quiet:v})}/>
        <label className="check" style=${{margin:'2px 0 6px'}}><input type="checkbox" checked=${!!sel.qr.invert} onChange=${e=>editQr(sel,{invert:e.target.checked})}/> Invert (burn the light squares, for dark materials like slate)</label>
        <div className="meta" style=${{margin:'0 0 8px'}}>${sel.w0-2*sel.qr.quiet} × ${sel.w0-2*sel.qr.quiet} squares, each ${f3(sel.scale)} mm. Squares under about 0.5 mm get hard to scan: make it bigger, or use less text.</div>
      </div>`:null}
      ${sel.type==='image'?html`<div className="refbox">
        <label className="check" style=${{margin:0}}><input type="checkbox" checked=${!!sel.reference} onChange=${e=>update(sel.id,{reference:e.target.checked,locked:e.target.checked?sel.locked:false,opacity:sel.opacity??60})}/>
          <b>Reference only</b> (shown for positioning, never burned)</label>
        ${sel.reference?html`
          <${Num} label="Opacity" value=${sel.opacity??60} step=${5} min=${5} max=${100} unit="%" onChange=${v=>update(sel.id,{opacity:v})}/>
          <label className="check"><input type="checkbox" checked=${!!sel.locked} onChange=${e=>update(sel.id,{locked:e.target.checked})}/> Lock (can't be dragged on the bed)</label>`:null}
      </div>`:null}
      ${sel.testCell?html`<div className="testcell">
        <div className="cardh">Material test ${sel.type==='image'?'image':'square'}</div>
        <div className="meta">${sel.type==='image'?`${sel.lpmm} lines/mm · ${DITHER_SHORT[sel.dither]||sel.dither} · `:''}${sel.power}% power · ${sel.speed} mm/min${sel.passes>1?` · ${sel.passes} passes`:''}${sel.mode==='fill'?` · ${sel.interval} mm interval`:''}</div>
        <button className="primary" style=${{width:'100%',marginTop:6}} title="Save these settings to the material library"
          onClick=${()=>{ setLibOpen(true); setForm({...newForm(sel),material:sel.testCell.material||'',thickness:sel.testCell.thickness?String(sel.testCell.thickness):'',
            notes:`From a material test, ${new Date().toLocaleDateString()}`}); }}>Save as preset…</button>
      </div>`:null}
      ${!sel.reference?html`<${PresetPicker} sel=${sel} presets=${presets} onAssign=${assignPreset} onSaveNew=${()=>{setLibOpen(true);setForm(newForm(sel,presets.find(x=>x.id===sel.presetId)))}}/>`:null}
      ${sel.type==='vector'?html`<div className="seg" style=${{marginBottom:8}}>
        <button className=${sel.mode==='line'?'on':''} onClick=${()=>update(sel.id,{mode:'line',speed:300,power:100,passes:1})}>Line (cut / score)</button>
        <button className=${sel.mode==='fill'?'on':''} onClick=${()=>update(sel.id,{mode:'fill',speed:3000,power:40,passes:1})}>Fill (engrave)</button></div>`:null}
      <${Num} label="X" value=${sel.x} step=${0.1} unit="mm" onChange=${v=>update(sel.id,{x:v})}/>
      <${Num} label="Y" value=${settings.origin==='bottom-left'?settings.bedH-sel.y-sel.h0*sel.scale:sel.y} step=${0.1} unit="mm"
        onChange=${v=>update(sel.id,{y:settings.origin==='bottom-left'?settings.bedH-v-sel.h0*sel.scale:v})}/>
      ${sel.kind==='qr'?html`<${Num} label="Size" value=${sel.w0*sel.scale} step=${1} min=${5} unit="mm" onChange=${v=>resize(sel,v/sel.w0)}/>`
       :sel.kind==='text'?html`<div className="meta" style=${{margin:'2px 0 4px'}}>Size ${f3(sel.w0)} × ${f3(sel.h0)} mm. Change it with Font size.</div>`
       :sel.kind==='rect'||sel.kind==='ellipse'?html`
        <${Num} label="Width" value=${sel.shapeW} step=${0.1} min=${0.5} unit="mm" onChange=${v=>editShape(sel,{shapeW:v})}/>
        <${Num} label="Height" value=${sel.shapeH} step=${0.1} min=${0.5} unit="mm" onChange=${v=>editShape(sel,{shapeH:v})}/>
        ${sel.kind==='rect'?html`<${Num} label="Corner radius" value=${sel.radius} step=${0.5} min=${0} unit="mm" onChange=${v=>editShape(sel,{radius:v})}/>`:null}`
       :html`
        <${Num} label="Width" value=${sel.w0*sel.scale} step=${0.1} min=${0.1} unit="mm" onChange=${v=>resize(sel,v/sel.w0)}/>
        <${Num} label="Height" value=${sel.h0*sel.scale} step=${0.1} min=${0.1} unit="mm" onChange=${v=>resize(sel,v/sel.h0)}/>`}
      <label className="field" title="Degrees, positive turns clockwise on screen"><span>Rotation</span><div className="inp">
        <button className="rotb" title="Rotate 90° left" onClick=${()=>update(sel.id,{rot:normDeg((sel.rot||0)-90)})}>⟲</button>
        <button className="rotb" title="Rotate 90° right" onClick=${()=>update(sel.id,{rot:normDeg((sel.rot||0)+90)})}>⟳</button>
        <${RotNum} value=${sel.rot||0} onChange=${v=>update(sel.id,{rot:normDeg(v)})}/><em>°</em></div></label>
      <label className="field"><span>Flip</span><div className="inp">
        <button className=${'rotb'+(sel.flipX?' on':'')} title="Flip left–right (mirror)" onClick=${()=>flipLayers([sel.id],'h')}>⇆</button>
        <button className=${'rotb'+(sel.flipY?' on':'')} title="Flip top–bottom" onClick=${()=>flipLayers([sel.id],'v')}>⇅</button>
        ${sel.flipX||sel.flipY?html`<em style=${{marginLeft:6}}>mirrored</em>`:null}</div></label>
      <div className="row" style=${{margin:'6px 0 10px'}}>
        <button className="grow" onClick=${()=>update(sel.id,{x:(settings.bedW-sel.w0*sel.scale)/2,y:(settings.bedH-sel.h0*sel.scale)/2})}>Center on bed</button>
        <button title="Duplicate (Ctrl+D)" onClick=${()=>duplicate(sel.id)}>Duplicate</button>
        <button className="danger" onClick=${()=>remove(sel.id)}>Delete</button>
      </div>
      ${sel.type==='vector'&&!sel.maskOnly&&sel.kind!=='qr'?(sayaFor===sel.id?html`<div className="sayabox">
        <div className="cardh">Make a saya</div>
        <div className="meta" style=${{margin:'0 0 6px'}}>From this blade outline: a top, a U-shaped middle and a bottom, all to cut.</div>
        <div className="lbl">Handle side (the mouth)</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['left','Left'],['right','Right'],['top','Top'],['bottom','Bottom']].map(([v,t])=>html`<button key=${v} className=${sayaOpt.mouth===v?'on':''} onClick=${()=>{ const b=bladeOf(sel); setSayaOpt({mouth:v,...(b?{spine:guessSpine(b,v)}:{})}); }}>${t}</button>`)}</div>
        <div>
          <${Num} label="Wall" unit="mm" step=${0.5} min=${1} value=${sayaOpt.wall} onChange=${v=>setSayaOpt({wall:v})}/>
          <${Num} label="Clearance" unit="mm" step=${0.1} min=${0} value=${sayaOpt.clearance} onChange=${v=>setSayaOpt({clearance:v})}/>
          <${Num} label="Past the heel" unit="mm" step=${1} min=${0} value=${sayaOpt.extend} onChange=${v=>setSayaOpt({extend:v})}/>
          <${Num} label="Gap between" unit="mm" step=${1} min=${0} value=${sayaOpt.gap} onChange=${v=>setSayaOpt({gap:v})}/>
        </div>
        <label className="check" style=${{margin:'2px 0 4px'}}><input type="checkbox" checked=${!!sayaOpt.notch}
          onChange=${e=>setSayaOpt({notch:e.target.checked,...(e.target.checked&&sayaOpt.extend<5?{extend:15}:{})})}/> Handle notch (the blade sits deeper)</label>
        ${sayaOpt.notch?html`
          <div className="lbl">Spine side (the handle sits here)</div>
          <div className="seg mini" style=${{marginBottom:8}}>${(sayaOpt.mouth==='left'||sayaOpt.mouth==='right'?[['a','Top'],['b','Bottom']]:[['a','Left'],['b','Right']]).map(([v,t])=>html`<button key=${v} className=${sayaOpt.spine===v?'on':''} onClick=${()=>setSayaOpt({spine:v})}>${t}</button>`)}</div>
          <${Num} label="Handle depth" unit="mm" step=${1} min=${1} value=${sayaOpt.handleDepth} onChange=${v=>setSayaOpt({handleDepth:v})}/>
          <div className="meta" style=${{margin:'-4px 0 6px'}}>How far the handle reaches from the spine. "Past the heel" sets how far the edge side runs under it.</div>`:null}
        <label className="check" style=${{margin:'2px 0 4px'}}><input type="checkbox" checked=${!!sayaOpt.pin} onChange=${e=>setSayaOpt({pin:e.target.checked})}/> Retention pin hole, in the choil</label>
        ${sayaOpt.pin?html`<${Num} label="Pin hole Ø" unit="mm" step=${0.025} min=${0.5} value=${sayaOpt.pinDia} onChange=${v=>setSayaOpt({pinDia:v})}/>
          <div className="meta" style=${{margin:'-4px 0 6px'}}>1/8 in = 3.175 mm. The laser's kerf makes the hole a little bigger: a snug fit.</div>`:null}
        <div className="lbl">Outside shape</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['follow','Follow the blade'],['rect','Rectangle']].map(([v,t])=>html`<button key=${v} className=${sayaOpt.shape===v?'on':''} onClick=${()=>setSayaOpt({shape:v})}>${t}</button>`)}</div>
        <div className="row"><button className="primary grow" onClick=${()=>createSaya(sel)}>Create saya layers</button><button onClick=${()=>setSayaFor(null)}>Cancel</button></div>
      </div>`:html`<button style=${{width:'100%',margin:'-4px 0 10px'}} title="Make the top, middle and bottom layers of a sheath from this blade outline" onClick=${()=>openSaya(sel)}>🗡 Make saya…</button>`):null}
      ${sel.type==='vector'&&sel.paths.length>1&&!['text','rect','ellipse','qr'].includes(sel.kind)?html`<div className="row" style=${{margin:'-4px 0 10px'}}>
        <button className="grow" title="Put the outermost outlines in their own layer (to cut), and everything inside them in another (to engrave)" onClick=${()=>splitLayer(sel,'outlines')}>Separate outlines</button>
        <button className="grow" title="One layer per outline, with everything inside it, e.g. one per standee" onClick=${()=>splitLayer(sel,'parts')}>Break into parts</button>
      </div>`:null}
      ${!sel.reference?html`
      <${Num} label="Speed" value=${sel.speed} step=${50} min=${1} unit="mm/m" onChange=${v=>update(sel.id,{speed:v})}/>
      <${Num} label="Power" value=${sel.power} step=${1} min=${0} max=${100} unit="%" onChange=${v=>update(sel.id,{power:v})}/>
      <${Num} label="Passes" value=${sel.passes} step=${1} min=${1} max=${50} unit="" onChange=${v=>update(sel.id,{passes:Math.round(v)})}/>`:null}
      ${sel.type==='vector'&&(sel.maskOnly||objects.some(o=>o.clipId===sel.id))?html`<div className="clipbox">
        <div className="meta">Clip shape for ${objects.filter(o=>o.clipId===sel.id).map(o=>o.name).join(', ')||'no images yet'}.</div>
        <label className="check"><input type="checkbox" checked=${!!sel.maskOnly} onChange=${e=>update(sel.id,{maskOnly:e.target.checked})}/> Don't burn this outline</label>
      </div>`:null}
      ${sel.kind==='curve'&&tool==='select'?html`<div className="meta" style=${{margin:'0 0 8px'}}>Drag the diamond points to reshape. Double-click a point to remove it, or double-click the line to add one.</div>`:null}
      ${sel.type==='vector'&&sel.mode==='line'&&!sel.maskOnly?html`<div className="tabsbox">
        <div className="tabhead"><span>Tabs</span><span className="meta">${sel.tabs?.length?`${sel.tabs.length} tab${sel.tabs.length>1?'s':''}`:'None'}</span></div>
        ${sel.tabs?.length?html`
          <${Num} label="Tab width" value=${sel.tabWidth??1} step=${0.1} min=${0.1} max=${20} unit="mm" onChange=${v=>update(sel.id,{tabWidth:v})}/>
          <label className="check"><input type="checkbox" checked=${sel.cutTabsAtEnd!==false} onChange=${e=>update(sel.id,{cutTabsAtEnd:e.target.checked})}/> Cut the tabs at the end of the job</label>`
          :html`<div className="meta" style=${{marginBottom:6}}>Tabs hold parts in place during every pass. They are cut last, so parts drop at the very end.</div>`}
        <div className="row">
          <button className=${'grow'+(tool==='tab'?' primary':'')} onClick=${()=>setTool(tool==='tab'?'select':'tab')}>${tool==='tab'?'Done adding tabs':'Add tabs'}</button>
          <button disabled=${!sel.tabs?.length} onClick=${()=>update(sel.id,{tabs:[]})}>Clear</button>
        </div>
      </div>`:null}
      ${sel.type==='vector'&&sel.mode==='fill'&&sel.paths.some(p=>!fillable(p,sel.scale))?html`
        <${Num} label="Line width" value=${sel.lineWidth||0} step=${0.1} min=${0} unit="mm" onChange=${v=>update(sel.id,{lineWidth:v})}/>
        <div className="meta" style=${{margin:'-4px 0 6px'}}>${sel.paths.every(p=>!fillable(p,sel.scale))?'This is an open line, so there is nothing to fill.':'This layer has open lines as well as shapes.'}
          ${sel.lineWidth>0?` Its lines are engraved ${sel.lineWidth} mm wide, filled like a shape.`:' At 0 they are traced once, one dot wide; give a width to engrave them wider, filled like a shape.'}</div>`:null}
      ${sel.type==='vector'&&sel.mode==='fill'?html`<${Num} label="Line interval" value=${sel.interval} step=${0.01} min=${0.02} unit="mm" onChange=${v=>update(sel.id,{interval:v})}/>`:null}
      ${sel.type==='image'&&!sel.reference?html`
        <div className="clipbox">
          <label className="field"><span>Clip to shape</span>
            <select className="picker" value=${sel.clipId??''} onChange=${e=>setClip(sel,e.target.value)}>
              <option value="">None (whole image)</option>
              ${objects.filter(canClip).map(o=>html`<option key=${o.id} value=${o.id}>${o.name}</option>`)}
            </select></label>
          <div className="meta">${sel.clipId!=null?'Only the part inside the shape is engraved.'
            :objects.some(canClip)?'Pick a closed shape to engrave only inside it.':'Draw a closed outline with the Curve tool (C) around the part to keep, then pick it here.'}</div>
        </div>
        <${Sel} label="Mode" value=${sel.dither} onChange=${v=>update(sel.id,{dither:v})} options=${[['floyd','Dither (Floyd–Steinberg)'],['threshold','Threshold'],['grayscale','Grayscale (varies power)']]}/>
        ${sel.dither==='grayscale'?html`<${Num} label="Min power" value=${sel.minPower} step=${1} min=${0} max=${100} unit="%" onChange=${v=>update(sel.id,{minPower:v})}/>`:null}
        <${Num} label="Resolution" value=${sel.lpmm} step=${1} min=${1} max=${30} unit="lines/mm" onChange=${v=>update(sel.id,{lpmm:v})}/>
        <${Num} label="Brightness" value=${sel.brightness} step=${5} min=${-100} max=${100} unit="" onChange=${v=>update(sel.id,{brightness:v})}/>
        <${Num} label="Contrast" value=${sel.contrast} step=${5} min=${-100} max=${100} unit="" onChange=${v=>update(sel.id,{contrast:v})}/>
        <label className="check"><input type="checkbox" checked=${sel.invert} onChange=${e=>update(sel.id,{invert:e.target.checked})}/> Invert (for dark materials or slate)</label>`:null}
    </section>`:null}

    <${Library} presets=${presets} open=${libOpen} setOpen=${setLibOpen} sel=${sel}
      picked=${picked} setPicked=${setPicked} expanded=${expanded} toggleExpanded=${toggleExpanded} form=${form} setForm=${setForm}
      onAssign=${assignPreset} onSaveForm=${saveForm} onUpdateFromLayer=${updateFromLayer} onDelete=${deletePreset}
      onExport=${exportPresets} onImport=${importPresets}/>

    <section>
      <h3>Job</h3>
      ${testOpen?html`<div className="sayabox testbox">
        <div className="cardh">Material test</div>
        <div className="meta" style=${{margin:'0 0 6px'}}>A grid of squares, each with different settings, to find what works on a new material.</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['fill','Fill'],['line','Line'],['image','Image']].map(([v,t])=>html`<button key=${v} className=${testOpt.mode===v?'on':''} onClick=${()=>setTestOpt({mode:v})}>${t}</button>`)}</div>
        <label className="field"><span>Material</span><input type="text" className="wide2" placeholder="optional, e.g. Walnut" value=${testOpt.material} onChange=${e=>setTestOpt({material:e.target.value})}/></label>
        <${Num} label="Thickness" value=${+testOpt.thickness||0} step=${0.1} min=${0} unit="mm" onChange=${v=>setTestOpt({thickness:v?String(v):''})}/>
        ${testOpt.mode==='image'?html`
          <div className=${'meta'+(testImg?'':' warn')} style=${{margin:'0 0 6px'}}>${testImg?html`Copies of <b>${testImg.name}</b>, each at a different resolution. Its other settings (${testImg.speed} mm/min, ${testImg.power}% power) stay as they are.`
            :'Select the image to test on the bed first: the test is made of copies of it.'}</div>
          <div className="lbl">Resolution, across the columns</div>
          <${Num} label="Lines/mm from" value=${testOpt.lpmmFrom} step=${1} min=${1} max=${30} unit="/mm" onChange=${v=>setTestOpt({lpmmFrom:v})}/>
          <${Num} label="Lines/mm to" value=${testOpt.lpmmTo} step=${1} min=${1} max=${30} unit="/mm" onChange=${v=>setTestOpt({lpmmTo:v})}/>
          <${Num} label="Resolution steps" value=${testOpt.lpmmSteps} step=${1} min=${1} max=${TEST_MAX} unit="" onChange=${v=>setTestOpt({lpmmSteps:v})}/>
          <div className="lbl">Down the rows</div>
          <div className="seg mini" style=${{marginBottom:8}}>${[['none','One row'],['dither','Dithering'],['power','Power']].map(([v,t])=>html`<button key=${v} className=${testOpt.imgRows===v?'on':''} onClick=${()=>setTestOpt({imgRows:v})}>${t}</button>`)}</div>
          ${testOpt.imgRows==='power'?html`
            <${Num} label="Power from" value=${testOpt.powerFrom} step=${5} min=${0} max=${100} unit="%" onChange=${v=>setTestOpt({powerFrom:v})}/>
            <${Num} label="Power to" value=${testOpt.powerTo} step=${5} min=${0} max=${100} unit="%" onChange=${v=>setTestOpt({powerTo:v})}/>
            <${Num} label="Power steps" value=${testOpt.powerSteps} step=${1} min=${1} max=${TEST_MAX} unit="" onChange=${v=>setTestOpt({powerSteps:v})}/>`
          :testOpt.imgRows==='dither'?html`<div className="meta" style=${{margin:'-4px 0 6px'}}>Dither, Grayscale and Threshold, one row each.</div>`:null}
          <div className="lbl">Layout</div>
          <${Num} label="Copy width" value=${testOpt.imgWidth} step=${5} min=${5} unit="mm" onChange=${v=>setTestOpt({imgWidth:v})}/>`:html`
        <div className="lbl">Power, down the rows</div>
        <${Num} label="Power from" value=${testOpt.powerFrom} step=${5} min=${0} max=${100} unit="%" onChange=${v=>setTestOpt({powerFrom:v})}/>
        <${Num} label="Power to" value=${testOpt.powerTo} step=${5} min=${0} max=${100} unit="%" onChange=${v=>setTestOpt({powerTo:v})}/>
        <${Num} label="Power steps" value=${testOpt.powerSteps} step=${1} min=${1} max=${TEST_MAX} unit="" onChange=${v=>setTestOpt({powerSteps:v})}/>
        <div className="lbl">Speed, across the columns</div>
        ${testOpt.mode==='fill'?html`
          <${Num} label="Speed from" value=${testOpt.speedFrom} step=${100} min=${10} unit="mm/m" onChange=${v=>setTestOpt({speedFrom:v})}/>
          <${Num} label="Speed to" value=${testOpt.speedTo} step=${100} min=${10} unit="mm/m" onChange=${v=>setTestOpt({speedTo:v})}/>`:html`
          <${Num} label="Speed from" value=${testOpt.lineSpeedFrom} step=${50} min=${10} unit="mm/m" onChange=${v=>setTestOpt({lineSpeedFrom:v})}/>
          <${Num} label="Speed to" value=${testOpt.lineSpeedTo} step=${50} min=${10} unit="mm/m" onChange=${v=>setTestOpt({lineSpeedTo:v})}/>`}
        <${Num} label="Speed steps" value=${testOpt.speedSteps} step=${1} min=${1} max=${TEST_MAX} unit="" onChange=${v=>setTestOpt({speedSteps:v})}/>
        ${testOpt.mode==='fill'?html`<${Num} label="Line interval" value=${testOpt.interval} step=${0.01} min=${0.02} unit="mm" onChange=${v=>setTestOpt({interval:v})}/>`:null}
        <div className="lbl">Passes</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['fixed','Same for every square'],['grid','A grid per pass count']].map(([v,t])=>html`<button key=${v} className=${testOpt.passMode===v?'on':''} onClick=${()=>setTestOpt({passMode:v})}>${t}</button>`)}</div>
        ${testOpt.passMode==='grid'?html`
          <${Num} label="Passes from" value=${testOpt.passesFrom} step=${1} min=${1} max=${50} unit="" onChange=${v=>setTestOpt({passesFrom:v})}/>
          <${Num} label="Passes to" value=${testOpt.passesTo} step=${1} min=${1} max=${50} unit="" onChange=${v=>setTestOpt({passesTo:v})}/>
          <div className="meta" style=${{margin:'-4px 0 6px'}}>One grid for each pass count, side by side. Uses more material: ${Math.min(TEST_MAX,Math.abs((testOpt.passesTo|0)-(testOpt.passesFrom|0))+1)} grids.</div>`:html`
          <${Num} label="Passes" value=${testOpt.passes} step=${1} min=${1} max=${50} unit="" onChange=${v=>setTestOpt({passes:v})}/>`}
`}
        ${testOpt.mode!=='image'?html`<div className="lbl">Layout</div>
        <${Num} label="Square size" value=${testOpt.cell} step=${1} min=${2} unit="mm" onChange=${v=>setTestOpt({cell:v})}/>`:null}
        <${Num} label="Gap" value=${testOpt.gap} step=${0.5} min=${0} unit="mm" onChange=${v=>setTestOpt({gap:v})}/>
        <label className="check" style=${{margin:'2px 0 4px'}}><input type="checkbox" checked=${!!testOpt.labels} onChange=${e=>setTestOpt({labels:e.target.checked})}/> Engrave labels (the values along the edges)</label>
        ${testOpt.labels?html`
          <${Num} label="Label size" value=${testOpt.labelSize} step=${0.5} min=${1} unit="mm" onChange=${v=>setTestOpt({labelSize:v})}/>
          <${Num} label="Label power" value=${testOpt.labelPower} step=${5} min=${0} max=${100} unit="%" onChange=${v=>setTestOpt({labelPower:v})}/>
          <${Num} label="Label speed" value=${testOpt.labelSpeed} step=${100} min=${10} unit="mm/m" onChange=${v=>setTestOpt({labelSpeed:v})}/>`:null}
        <div className="meta" style=${{margin:'2px 0 8px'}}>${testOpt.mode==='image'?'The copies burn lightest first, then the labels.':'The squares burn lightest first, so you can stop early if the material scorches or flares.'}</div>
        <div className="row"><button className="primary grow" disabled=${testOpt.mode==='image'&&!testImg} onClick=${createTest}>Create test grid</button><button onClick=${()=>setTestOpen(false)}>Cancel</button></div>
      </div>`:boxOpen?null:html`<div className="row" style=${{marginBottom:8}}>
        <button className="grow" title="Burn a grid of power and speed settings to find what works on a material" onClick=${()=>setTestOpen(true)}>🧪 Material test…</button>
        <button className="grow" title="Make a finger-jointed wooden box, or a folding cardboard mailer, to your sizes" onClick=${()=>setBoxOpen(true)}>📦 Box maker…</button></div>`}
      ${boxOpen?html`<div className="sayabox boxbox">
        <div className="cardh">Box maker</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['wood','Wood'],['card','Cardboard / cardstock']].map(([v,t])=>html`<button key=${v} className=${boxOpt.material===v?'on':''} onClick=${()=>setBoxOpt({material:v})}>${t}</button>`)}</div>
        ${boxOpt.material==='wood'?html`
          <div className="seg mini" style=${{marginBottom:8}}>${BOX_STYLES.map(([v,t])=>html`<button key=${v} className=${boxOpt.style===v?'on':''} onClick=${()=>setBoxOpt({style:v})}>${t}</button>`)}</div>
          <div className="meta" style=${{margin:'0 0 6px'}}>${boxOpt.style==='lid'?'Finger-jointed box with a lid that sits on it, held by a lip that fits inside.'
            :boxOpt.style==='drawer'?'A case open at the front, and a drawer that slides into it, with a face and a finger notch.'
            :'The lid slides in from the front, in a channel made by liners and rails glued inside.'}</div>`
          :html`<div className="meta" style=${{margin:'0 0 6px'}}>One-piece mailer tray with a tuck-in lid: a cut layer and a fold-line layer.</div>`}
        <div className="lbl">Size</div>
        <div className="seg mini" style=${{marginBottom:8}}>${[['inside','Inside'],['outside','Outside']].map(([v,t])=>html`<button key=${v} className=${boxOpt.dims===v?'on':''} onClick=${()=>setBoxOpt({dims:v})}>${t}</button>`)}</div>
        <${Num} label="Width" value=${boxOpt.w} step=${1} min=${5} unit="mm" onChange=${v=>setBoxOpt({w:v})}/>
        <${Num} label="Depth" value=${boxOpt.d} step=${1} min=${5} unit="mm" onChange=${v=>setBoxOpt({d:v})}/>
        <${Num} label="Height" value=${boxOpt.h} step=${1} min=${5} unit="mm" onChange=${v=>setBoxOpt({h:v})}/>
        ${boxOpt.material==='wood'?html`
          <${Num} label="Thickness" value=${boxOpt.t} step=${0.1} min=${0.5} unit="mm" onChange=${v=>setBoxOpt({t:v})}/>
          ${boxOpt.style==='slide'||boxOpt.style==='drawer'?html`
            <div className="lbl">Opens on</div>
            <div className="seg mini" style=${{marginBottom:4}}>${[['front','Front'],['side','Side']].map(([v,t])=>html`<button key=${v} className=${boxOpt.opens===v?'on':''} onClick=${()=>setBoxOpt({opens:v})}>${t}</button>`)}</div>
            <div className="meta" style=${{margin:'0 0 6px'}}>${boxOpt.opens==='side'?`The ${boxOpt.style==='slide'?'lid slides':'drawer pulls'} out across the width (${boxOpt.w} mm).`:`The ${boxOpt.style==='slide'?'lid slides':'drawer pulls'} out across the depth (${boxOpt.d} mm).`} Pieces named "front" are the end that opens.</div>`:null}
          ${boxOpt.style==='slide'?html`
            <div className="lbl">Pull</div>
            <div className="seg mini" style=${{marginBottom:4}}>${[['lip','Lip'],['notch','Notch'],['none','None']].map(([v,t])=>html`<button key=${v} className=${boxOpt.pull===v?'on':''} onClick=${()=>setBoxOpt({pull:v})}>${t}</button>`)}</div>
            <div className="meta" style=${{margin:'0 0 6px'}}>${boxOpt.pull==='lip'?'A small strip glued on top of the lid along its front edge, to pull it open.':boxOpt.pull==='notch'?'A half-circle cut into the lid\'s front edge.':'A plain lid.'}</div>`:null}
          ${boxOpt.style==='lid'?html`
            <label className="check" style=${{margin:'2px 0 4px'}}><input type="checkbox" checked=${!!boxOpt.rounded} onChange=${e=>setBoxOpt({rounded:e.target.checked})}/> Rounded corners (living hinge)</label>
            ${boxOpt.rounded?html`<${Num} label="Corner radius" value=${boxOpt.radius} step=${1} min=${3} unit="mm" onChange=${v=>setBoxOpt({radius:v})}/>
              <div className="meta" style=${{margin:'-4px 0 6px'}}>The wall bends round the corners through rows of slits. Bigger corners bend more easily; 10 mm or more for 3 mm plywood.</div>`:null}`:null}
          <${Num} label="Clearance" value=${boxOpt.clearance} step=${0.05} min=${0} unit="mm" onChange=${v=>setBoxOpt({clearance:v})}/>
          <div className="meta" style=${{margin:'-4px 0 6px'}}>The gap for the ${boxOpt.style==='lid'?'lid lip':boxOpt.style==='drawer'?'drawer':'sliding lid'}: bigger is looser.</div>
          <${Num} label="Kerf" value=${boxOpt.kerf} step=${0.01} min=${0} unit="mm" onChange=${v=>setBoxOpt({kerf:v})}/>
          <div className="meta" style=${{margin:'-4px 0 6px'}}>The width the laser burns away. Higher makes the finger joints tighter.</div>
          <${Num} label="Finger width" value=${boxOpt.finger} step=${1} min=${0} unit="mm" onChange=${v=>setBoxOpt({finger:v})}/>
          <div className="meta" style=${{margin:'-4px 0 6px'}}>0 picks it from the thickness.</div>`:html`
          <${Num} label="Thickness" value=${boxOpt.cardT} step=${0.1} min=${0.1} unit="mm" onChange=${v=>setBoxOpt({cardT:v})}/>
          <div className="lbl">Fold lines</div>
          <div className="seg mini" style=${{marginBottom:8}}>${[['score','Score (low power)'],['perforate','Perforate (dashes)']].map(([v,t])=>html`<button key=${v} className=${boxOpt.folds===v?'on':''} onClick=${()=>setBoxOpt({folds:v})}>${t}</button>`)}</div>`}
        <button style=${{width:'100%',margin:'2px 0 8px'}} className=${box3d?'on':''} title="See the box assembled, in 3D" onClick=${()=>setBox3d(v=>!v)}>🧊 ${box3d?'Hide':'Show'} 3D preview</button>
        <div className="row"><button className="primary grow" onClick=${createBox}>Create box</button><button onClick=${()=>setBoxOpen(false)}>Cancel</button></div>
      </div>`:null}
      <div className="lbl">Burn order</div>
      <div className="seg mini" style=${{marginBottom:4}}>${[['auto','Engrave first'],['list','As listed']].map(([v,t])=>html`<button key=${v} className=${burnOrder===v?'on':''}
        title=${v==='auto'?'Images, then fills, then lines (cuts last), each in layer-list order':'Straight down the layer list, top first'} onClick=${()=>setBurnOrder(v)}>${t}</button>`)}</div>
      <div className="meta" style=${{margin:'0 0 8px'}}>${burnOrder==='auto'?'Images and fills burn before lines, so parts are engraved before they\'re cut free. The numbers in the layer list show the order.'
        :'Layers burn from the top of the layer list down: drag them, or Alt+↑/↓, to change the order.'}
        ${burnOrder==='list'&&(()=>{ const q=burnSequence(onPlate,'list'), firstCut=q.findIndex(o=>o.type==='vector'&&o.mode!=='fill'); return firstCut>=0&&q.slice(firstCut).some(o=>o.type==='image'||o.mode==='fill'); })()
          ?html`<b className="warn"> Some cutting comes before engraving: a part cut free first can shift or drop before it's engraved.</b>`:null}</div>
      <div className="row">
        <button className="grow" disabled=${!burnable.length} onClick=${build}>Estimate</button>
        <button className="grow" disabled=${!burnable.length} onClick=${saveGcode}>Save G-code</button>
      </div>
      <button style=${{width:'100%',marginTop:6}} className=${pv?'on':''} disabled=${!burnable.length} title="Show the toolpaths the G-code really makes, in order, before you burn"
        onClick=${()=>pv?setPv(null):openPreview()}>${pv?'Close preview':'▶ Preview toolpaths'}</button>
      ${estimate?html`<div className="meta est" style=${{marginTop:6}}>${estimate.lines.toLocaleString()} lines · about ${fmtTime(estimate.seconds)}</div>`:null}
      <div className="row" style=${{marginTop:10}}>
        <div className="framegrp">
          <button className="grow" disabled=${!connected||running||!burnable.length} onClick=${frame}>Frame</button>
          <div className="seg mini">${[['box','Box','Trace one rectangle around everything that burns'],['outline','Outline','Trace each clip shape, or a snug outline around each layer']].map(([v,t,tip])=>html`
            <button key=${v} title=${tip} className=${(settings.frameMode||'box')===v?'on':''} onClick=${()=>setSettings({frameMode:v})}>${t}</button>`)}</div>
        </div>
        <button className="primary grow" disabled=${!connected||running||!burnable.length||/^Alarm/.test(st)} onClick=${start}>Start</button>
      </div>
      <div className="row">
        ${job?.paused?html`<button className="grow" disabled=${!running} onClick=${()=>grbl.resume()}>Resume</button>`
          :html`<button className="grow" disabled=${!running} onClick=${()=>grbl.hold()}>Pause</button>`}
        <button className="grow" disabled=${!running||skipping||!job?.segCount} title="Stop burning the current shape and its remaining passes, then carry on with the next shape" onClick=${nextShape}>${skipping?'Skipping…':'Next shape ⏭'}</button>
        <button className="danger grow" disabled=${!connected} onClick=${()=>{grbl.stop();addLog('Stopped. Laser off. Unlock or Home before the next job.','er')}}>Stop</button>
      </div>
      ${running?html`<div className="row">
        <button className="grow" disabled=${machineInfo.parking||skipping} title="Stop at an exact point and save the job, so you can switch everything off and continue later" onClick=${saveForLater}>
          ${machineInfo.parking?'Saving…':'⏏ Save & stop for later'}</button></div>`:null}
      ${machineInfo.saved&&!running?html`<div className="savedcard">
        <div className="cardh">Saved job: ${machineInfo.saved.name||'untitled'}</div>
        <div className="progress"><div style=${{width:(100*machineInfo.saved.index/Math.max(1,machineInfo.saved.total))+'%'}}></div></div>
        <div className="meta">${Math.round(100*machineInfo.saved.index/Math.max(1,machineInfo.saved.total))}% done · saved ${new Date(machineInfo.saved.savedAt*1000).toLocaleString([], {weekday:'short',hour:'numeric',minute:'2-digit'})}
          ${machineInfo.saved.estTotal?` · about ${fmtLeft(Math.max(0,machineInfo.saved.estTotal-machineInfo.saved.estDone)).replace(/^about /,'')} of burning left (plain estimate)`:''}</div>
        ${!connected?html`<div className="meta" style=${{marginTop:6}}>Connect the laser, then Home, then Resume.</div>`
          :!machineInfo.homed?html`<div className="anote warn">Press <b>Home</b> first so the laser knows exactly where it is. Unlock alone would put the rest of the job in the wrong place.
              <div className="row" style=${{marginTop:6}}><button className="grow" onClick=${()=>send('$H')}>Home now</button>
              <button title="Only if your laser has no homing switches and the head is exactly where it was" onClick=${()=>{ if(confirm('Resume without homing? Only do this if the laser has not been switched off or moved since the job was saved.')) resumeSaved(true) }}>Resume anyway…</button></div></div>`:null}
        <div className="row" style=${{marginTop:8}}>
          <button className="primary grow" disabled=${!connected||!machineInfo.homed||/^Alarm/.test(st)} onClick=${()=>resumeSaved(false)}>Resume</button>
          <button onClick=${discardSaved}>Discard</button>
        </div>
      </div>`:null}
      ${job?html`<div>
        <div className="progress"><div style=${{width:(100*job.acked/Math.max(1,job.total))+'%'}}></div></div>
        <div className="meta">${job.resumedFrom!=null?`Resumed from ${Math.round(job.resumedFrom*100)}% · `:''}${job.parked?'Saved for later':job.aborted?'Stopped':job.done?'Finished':job.paused?'Paused':job.sent?'Finishing the last moves':'Running'} · ${job.acked.toLocaleString()} / ${job.total.toLocaleString()} lines${job.skipCount?` · ${job.skipCount} skipped`:''}${job.errors?` · ${job.errors} errors`:''}</div>
        ${timeLeft!=null?html`<div className="eta" data-sec=${Math.round(timeLeft)}><b>${fmtLeft(timeLeft)}</b> left${job.paused?' (paused)':''}${job.started?html`<span className="meta"> · ${fmtTime((Date.now()-job.started)/1000)} so far</span>`:null}</div>`
          :job.done&&job.started&&job.finished?html`<div className="eta">Took <b>${fmtTime((job.finished-job.started)/1000)}</b></div>`:null}
      </div>`:null}
    </section>
  </aside>
  </div>`;
}
ReactDOM.createRoot(document.getElementById('root')).render(html`<${App}/>`);
