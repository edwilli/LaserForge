/* LaserForge: Small inputs and the Spots and Alignment panels.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- UI bits ---------------- */
function Num({label,value,onChange,step=1,min,max,unit,disabled}){
  const [txt,setTxt]=useState(String(value)); const foc=useRef(false);
  const show=v=>String(+(+v).toFixed(3));
  useEffect(()=>{if(!foc.current) setTxt(show(value))},[value]);
  return html`<label className="field"><span>${label}</span><div className="inp">
    <input type="number" step=${step} min=${min} max=${max} disabled=${disabled} value=${txt}
      onFocus=${()=>{foc.current=true}} onBlur=${()=>{foc.current=false;setTxt(show(value))}}
      onChange=${e=>{setTxt(e.target.value);const v=parseFloat(e.target.value);
        if(!isNaN(v)){let c=v;if(min!=null)c=Math.max(min,c);if(max!=null)c=Math.min(max,c);onChange(c)}}}/>
    ${unit!=null?html`<em>${unit}</em>`:null}</div></label>`;
}
// A number field for several layers at once: value null means they differ ("mixed") until a value is typed.
function MNum({label,value,onChange,step=1,min,max,unit}){
  const show=v=>v==null?'':String(+(+v).toFixed(3));
  const [txt,setTxt]=useState(show(value)); const foc=useRef(false);
  useEffect(()=>{if(!foc.current) setTxt(show(value))},[value]);
  return html`<label className="field"><span>${label}</span><div className="inp">
    <input type="number" step=${step} min=${min} max=${max} value=${txt} placeholder=${value==null?'mixed':''}
      onFocus=${()=>{foc.current=true}} onBlur=${()=>{foc.current=false;setTxt(show(value))}}
      onChange=${e=>{setTxt(e.target.value);const v=parseFloat(e.target.value);
        if(!isNaN(v)){let c=v;if(min!=null)c=Math.max(min,c);if(max!=null)c=Math.min(max,c);onChange(c)}}}/>
    ${unit!=null?html`<em>${unit}</em>`:null}</div></label>`;
}
// The layer list with groups: [['layer',o,inGroup] | ['group',first,members]]; a group's layers follow its row
// unless it is folded. A "group" of one layer is shown as a plain layer.
function layerRows(objects,closed){
  const out=[], done=new Set();
  for(const o of objects){
    if(o.group==null){ out.push(['layer',o,false]); continue; }
    if(done.has(o.group)) continue; done.add(o.group);
    const mem=objects.filter(x=>x.group===o.group);
    if(mem.length<2){ out.push(['layer',o,false]); continue; }
    out.push(['group',o,mem]); if(!closed.includes(o.group)) mem.forEach(m=>out.push(['layer',m,true]));
  }
  return out;
}
function Sel({label,value,onChange,options}){
  return html`<label className="field"><span>${label}</span>
    <select value=${value} onChange=${e=>onChange(e.target.value)}>${options.map(([v,t])=>html`<option key=${v} value=${v}>${t}</option>`)}</select></label>`;
}
const EYE='<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M1.5 10S5 4 10 4s8.5 6 8.5 6-3.5 6-8.5 6-8.5-6-8.5-6z"/><circle cx="10" cy="10" r="2.6"/></svg>';
const EYE_OFF='<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M1.5 10S5 4 10 4s8.5 6 8.5 6-3.5 6-8.5 6-8.5-6-8.5-6z"/><path d="M3 17L17 3"/></svg>';
const colorFor=o=>o.type==='image'?'#e0c08a':o.mode==='fill'?'var(--fill)':'var(--cut)';

/* Align buttons: [how, tooltip, svg body] */
const ALIGN_BTNS=[
  ['left','Align left edges','<rect x="2" y="2" width="1.6" height="16"/><rect x="5" y="4.5" width="11" height="4" rx="1"/><rect x="5" y="11.5" width="7" height="4" rx="1"/>'],
  ['hcenter','Align centres (left to right)','<rect x="9.2" y="2" width="1.6" height="16"/><rect x="3.5" y="4.5" width="13" height="4" rx="1"/><rect x="6" y="11.5" width="8" height="4" rx="1"/>'],
  ['right','Align right edges','<rect x="16.4" y="2" width="1.6" height="16"/><rect x="4" y="4.5" width="11" height="4" rx="1"/><rect x="8" y="11.5" width="7" height="4" rx="1"/>'],
  ['top','Align top edges','<rect x="2" y="2" width="16" height="1.6"/><rect x="4.5" y="5" width="4" height="11" rx="1"/><rect x="11.5" y="5" width="4" height="7" rx="1"/>'],
  ['vcenter','Align middles (top to bottom)','<rect x="2" y="9.2" width="16" height="1.6"/><rect x="4.5" y="3.5" width="4" height="13" rx="1"/><rect x="11.5" y="6" width="4" height="8" rx="1"/>'],
  ['bottom','Align bottom edges','<rect x="2" y="16.4" width="16" height="1.6"/><rect x="4.5" y="4" width="4" height="11" rx="1"/><rect x="11.5" y="8" width="4" height="7" rx="1"/>'],
];
/* ---------------- Spots panel ---------------- */
function SpotsPanel({spots,setSpots,settings,setSettings,canAddHead,canRun,canJob,canLayer,onAddHead,onJobCorners,onLayerCorners,onGo,onRun}){
  const set=(i,p)=>setSpots(spots.map((q,j)=>j===i?{...q,...p}:q));
  return html`<section>
    <div className="libhead" style=${{cursor:'default'}}><h3 style=${{margin:0}}>Spots</h3>${spots.length?html`<span className="count">${spots.length}</span>`:null}</div>
    <div className="meta" style=${{margin:'4px 0 8px'}}>Mark points on your material, then flash a dot on each to check alignment.</div>
    <div className="row">
      <button className="grow" disabled=${!canJob} title="Replace spots with the 4 corners of the whole job" onClick=${onJobCorners}>Job corners</button>
      <button className="grow" disabled=${!canLayer} title="Replace spots with the selected layer's 4 corners and center" onClick=${onLayerCorners}>Layer corners + center</button>
    </div>
    <div className="row">
      <button className="grow" disabled=${!canAddHead} title="Jog the head over a mark first" onClick=${onAddHead}>+ Head position</button>
      <button className="grow" disabled=${!spots.length} onClick=${()=>setSpots([])}>Clear</button>
    </div>
    ${spots.length?html`<div className="spots">${spots.map((p,i)=>html`<div className="spot" key=${i}>
        <span className="sn">${i+1}</span>
        <span className="sl">X</span><${SpotNum} value=${p.x} onChange=${v=>set(i,{x:v})} max=${settings.bedW}/>
        <span className="sl">Y</span><${SpotNum} value=${p.y} onChange=${v=>set(i,{y:v})} max=${settings.bedH}/>
        <button disabled=${!canRun} title="Go here and flash" onClick=${()=>onGo(i)}>Go</button>
        <button title="Remove" onClick=${()=>setSpots(spots.filter((_,j)=>j!==i))}>×</button>
      </div>`)}</div>`:html`<div className="empty">No spots yet. Shift+click the bed to add one.</div>`}
    <details style=${{marginTop:8}}>
      <summary>Flash settings</summary>
      <${Num} label="Flash power" value=${settings.spotPower} step=${0.5} min=${0.1} max=${10} unit="%" onChange=${v=>setSettings({spotPower:v})}/>
      <${Num} label="Flashes per spot" value=${settings.spotFlashes} step=${1} min=${1} max=${10} unit="" onChange=${v=>setSettings({spotFlashes:Math.round(v)})}/>
      <${Num} label="Flash on" value=${settings.spotOn} step=${50} min=${20} max=${2000} unit="ms" onChange=${v=>setSettings({spotOn:v})}/>
      <${Num} label="Flash off" value=${settings.spotOff} step=${50} min=${20} max=${2000} unit="ms" onChange=${v=>setSettings({spotOff:v})}/>
      <${Num} label="Pause between" value=${settings.spotPause} step=${0.5} min=${0} max=${10} unit="s" onChange=${v=>setSettings({spotPause:v})}/>
      <div className="meta">Use the lowest power that gives a visible dot. Higher power or longer flashes will mark the material.</div>
    </details>
    <div className="row" style=${{marginTop:8}}>
      <button className="primary grow" disabled=${!canRun||!spots.length} onClick=${onRun}>Run spot check</button>
    </div>
  </section>`;
}
function RotNum({value,onChange}){
  const [txt,setTxt]=useState(String(value)); const foc=useRef(false);
  useEffect(()=>{if(!foc.current) setTxt(String(+(+value).toFixed(2)))},[value]);
  return html`<input type="number" step="0.5" value=${txt} style=${{width:64}}
    onFocus=${()=>{foc.current=true}} onBlur=${()=>{foc.current=false;setTxt(String(+(+value).toFixed(2)))}}
    onChange=${e=>{setTxt(e.target.value);const v=parseFloat(e.target.value);if(!isNaN(v))onChange(v)}}/>`;
}
function SpotNum({value,onChange,max}){
  const [txt,setTxt]=useState(String(value)); const foc=useRef(false);
  useEffect(()=>{if(!foc.current) setTxt(String(+(+value).toFixed(2)))},[value]);
  return html`<input type="number" className="spotin" step="0.1" min="0" max=${max} value=${txt}
    onFocus=${()=>{foc.current=true}} onBlur=${()=>{foc.current=false;setTxt(String(+(+value).toFixed(2)))}}
    onChange=${e=>{setTxt(e.target.value);const v=parseFloat(e.target.value);if(!isNaN(v))onChange(clamp(v,0,max))}}/>`;
}

/* ---------------- Two-point alignment ---------------- */
// Design points A,B are in bed mm (design space, y down). Material points are machine coordinates recorded from the head.
function alignCalc(al,s){
  if(!al.a||!al.ma) return null;
  const toD=([x,y])=>[x,s.origin==='bottom-left'?s.bedH-y:y];
  const A=al.a,A2=toD(al.ma);
  if(!(al.b&&al.mb)) return {full:false,A,A2,theta:0,move:Math.hypot(A2[0]-A[0],A2[1]-A[1])};
  const B=al.b,B2=toD(al.mb),d1=Math.hypot(B[0]-A[0],B[1]-A[1]),d2=Math.hypot(B2[0]-A2[0],B2[1]-A2[1]);
  if(d1<1) return {error:'Points A and B on the design are too close together. Pick them far apart, e.g. tip and heel.'};
  if(d2<1) return {error:'The two material points are too close together. Record A and B at two different spots.'};
  let th=Math.atan2(B2[1]-A2[1],B2[0]-A2[0])-Math.atan2(B[1]-A[1],B[0]-A[0]);
  th=Math.atan2(Math.sin(th),Math.cos(th));
  return {full:true,A,A2,B,B2,theta:th,d1,d2,ratio:d2/d1,move:Math.hypot(A2[0]-A[0],A2[1]-A[1])};
}
function AlignPanel({align,setAlign,calc,settings,connected,head,canMove,hasRef,scaleRef,setScaleRef,canUndo,tool,setTool,onGo,onApply,onUndo,onFlash}){
  const toM=([x,y])=>({x:+x.toFixed(2),y:+(settings.origin==='bottom-left'?settings.bedH-y:y).toFixed(2)});
  const row=(k)=>{ const d=align[k], m=align['m'+k], pick='pick'+k.toUpperCase();
    return html`<div className="arow" key=${k}>
      <span className=${'al al'+k}>${k.toUpperCase()}</span>
      <div className="acol">
        <div className="aline">
          <span className="meta">Design</span>
          <span className="mono av">${d?`${toM(d).x}, ${toM(d).y}`:'—'}</span>
          <button className=${tool===pick?'primary':''} onClick=${()=>setTool(tool===pick?'select':pick)} title="Click this point on the bed">${tool===pick?'Click bed…':'Pick'}</button>
          <button disabled=${!d||!canMove} title="Move the head here (laser off)" onClick=${()=>onGo(d)}>Go</button>
        </div>
        <div className="aline">
          <span className="meta">Material</span>
          <span className="mono av">${m?`${m[0]}, ${m[1]}`:'—'}</span>
          <button disabled=${!connected||!head} title="Jog the head over this point on your material first" onClick=${()=>setAlign({...align,['m'+k]:[+head[0].toFixed(2),+head[1].toFixed(2)]})}>Use head</button>
          <button disabled=${!m} title="Clear" onClick=${()=>setAlign({...align,['m'+k]:null})}>×</button>
        </div>
      </div>
    </div>`; };
  const c=calc;
  const diff=c?.full?c.d2-c.d1:0;
  return html`<section>
    <div className="libhead" style=${{cursor:'default'}}><h3 style=${{margin:0}}>Align to material</h3></div>
    <div className="meta" style=${{margin:'4px 0 8px'}}>Pick two points on the design (e.g. blade tip and heel), jog to the same spots on your material, then apply.</div>
    ${row('a')}${row('b')}
    ${c?.error?html`<div className="anote warn">${c.error}</div>`
      :c?html`<div className="anote">
        ${c.full?html`Rotate <b>${Math.abs(c.theta*180/Math.PI).toFixed(2)}° ${Math.abs(c.theta)<1e-6?'':c.theta<0?'counter-clockwise':'clockwise'}</b>, move <b>${c.move.toFixed(2)} mm</b><br/>
          Distance A–B: design ${c.d1.toFixed(2)} mm, material ${c.d2.toFixed(2)} mm
          <span className=${Math.abs(diff)>0.5?'bad':'good'}> (${diff>=0?'+':''}${diff.toFixed(2)})</span>`
        :html`Move <b>${c.move.toFixed(2)} mm</b> (record B too to fix rotation)`}
      </div>`:null}
    ${c?.full&&Math.abs(diff)>0.5&&!(hasRef&&scaleRef)?html`<div className="anote warn">The distances differ by ${Math.abs(diff).toFixed(2)} mm. Check that the head was exactly on each point${hasRef?', or tick "Scale reference" if the photo size is off':''}.</div>`:null}
    ${hasRef&&c?.full?html`<label className="check"><input type="checkbox" checked=${scaleRef} onChange=${e=>setScaleRef(e.target.checked)}/> Scale reference photos to the measured distance</label>`:null}
    <div className="row" style=${{marginTop:6}}>
      <button className="primary grow" disabled=${!c||c.error} onClick=${onApply}>Apply alignment</button>
      <button disabled=${!canUndo} onClick=${onUndo}>Undo</button>
    </div>
    <div className="row">
      <button className="grow" disabled=${!canMove||!(align.ma||align.mb)} title="Flash a dot on the recorded material points" onClick=${onFlash}>Flash material points</button>
      <button disabled=${!(align.a||align.b||align.ma||align.mb)} onClick=${()=>setAlign({a:null,b:null,ma:null,mb:null})}>Clear</button>
    </div>
  </section>`;
}

