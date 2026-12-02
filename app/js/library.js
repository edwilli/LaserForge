/* LaserForge: The material library: presets, the preset picker and the library panel.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- Material library ---------------- */
const PRESET_FIELDS={line:['speed','power','passes'],fill:['speed','power','passes','interval'],image:['speed','power','passes','lpmm','dither','minPower']};
const OP_LABEL={line:'Cut / score',fill:'Fill',image:'Image'};
const OP_SHORT={line:'Line',fill:'Fill',image:'Image'};
const opOf=o=>o.type==='image'?'image':o.mode;
const pick=(o,ks)=>Object.fromEntries(ks.map(k=>[k,o[k]]));
const fmtT=t=>String(+(+t).toFixed(3));
const keyOf=p=>`${p.material.toLowerCase()}|${+p.thickness||0}|${p.title.toLowerCase()}`;
const presetLabel=p=>`${p.material}${p.thickness>0?` ${fmtT(p.thickness)}mm`:''} › ${p.title}`;
const fitsLayer=(p,o)=>!!o&&(p.op==='image')===(o.type==='image');
const presetMatches=(p,o)=>p.op===opOf(o)&&PRESET_FIELDS[p.op].every(k=>p[k]===o[k]);
function splitLegacy(name,op){ // v0.4 kept everything in one name: "Bamboo 5mm · Cutting"
  const m=/^(.*?)(?:\s+(\d+(?:\.\d+)?)\s*mm)?\s+·\s+(.+)$/.exec(name.trim());
  return m?{material:m[1].trim(),thickness:m[2]?+m[2]:0,title:m[3].trim()}:{material:name.trim(),thickness:0,title:OP_LABEL[op]};
}
function cleanPreset(r){
  if(!r||typeof r.material!=='string'||!r.material.trim()||!PRESET_FIELDS[r.op]) return null;
  let {material,thickness,title}=r;
  if(typeof title!=='string'||!title.trim()) ({material,thickness,title}=splitLegacy(material,r.op));
  const t=Number(thickness);
  const p={material:material.trim().slice(0,100),thickness:t>0?Math.round(t*1000)/1000:0,title:title.trim().slice(0,100),
    op:r.op,notes:typeof r.notes==='string'?r.notes.slice(0,500):''};
  for(const k of PRESET_FIELDS[r.op]){
    if(k==='dither'){p.dither=['floyd','threshold','grayscale'].includes(r.dither)?r.dither:'floyd'}
    else{const v=Number(r[k]); if(!isFinite(v)) return null; p[k]=k==='passes'?Math.max(1,Math.round(v)):v}
  }
  return p;
}
function groupPresets(list){
  const cmp=(a,b)=>a.localeCompare(b,undefined,{sensitivity:'base',numeric:true});
  const mats=new Map();
  for(const p of [...list].sort((a,b)=>cmp(a.material,b.material)||a.thickness-b.thickness||cmp(a.title,b.title))){
    const mk=p.material.toLowerCase();
    if(!mats.has(mk)) mats.set(mk,{key:mk,material:p.material,count:0,thick:new Map()});
    const g=mats.get(mk); g.count++;
    if(!g.thick.has(p.thickness)) g.thick.set(p.thickness,{t:p.thickness,items:[]});
    g.thick.get(p.thickness).items.push(p);
  }
  return [...mats.values()].map(g=>({...g,thick:[...g.thick.values()]}));
}
const describePreset=p=>{
  let t=`${p.speed} mm/m · ${p.power}%`;
  if(p.passes>1) t+=` · ×${p.passes}`;
  if(p.op==='fill') t+=` · ${p.interval} mm`;
  if(p.op==='image') t+=` · ${p.lpmm} l/mm · ${{floyd:'dither',threshold:'threshold',grayscale:'grayscale'}[p.dither]}${p.dither==='grayscale'&&p.minPower?` min ${p.minPower}%`:''}`;
  return t;
};
const loadJSON=(k,d)=>{try{const v=JSON.parse(localStorage.getItem(k));return v??d}catch(e){return d}};
const saveJSON=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};

const store={ // the material library lives in SQLite on the LaserForge server
  async init(){ const r=await fetch('/api/presets',{cache:'no-store'}); if(!r.ok) throw new Error(`Server error ${r.status}`); return r.json(); },
  async api(method,url,body){
    const r=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||`Server error ${r.status}`);
    return j;
  },
  upsert(p){ return this.api('POST','/api/presets',p); }, // create, or replace the preset with the same material + thickness + name
  update(id,p){ return this.api('PUT','/api/presets/'+id,p); },
  async remove(id){ try{await this.api('DELETE','/api/presets/'+id)}catch(e){if(!/no longer|404/.test(e.message)) throw e} }
};

/* Layer panel: pick a preset, grouped by material and thickness */
function PresetPicker({sel,presets,onAssign,onSaveNew}){
  const fits=presets.filter(p=>fitsLayer(p,sel));
  const linked=presets.find(p=>p.id===sel.presetId);
  const cur=linked&&presetMatches(linked,sel)?linked:null;
  const placeholder=!fits.length?(sel.type==='image'?'No image presets yet':'No vector presets yet')
    :linked?`Edited from ${presetLabel(linked)}`:'None';
  return html`<div style=${{marginBottom:10}}>
    <label className="field"><span>Material</span>
      <select className="picker" value=${cur?String(cur.id):''} onChange=${e=>{const p=fits.find(x=>String(x.id)===e.target.value); if(p) onAssign(p)}}>
        <option value="">${placeholder}</option>
        ${groupPresets(fits).flatMap(g=>g.thick.map(th=>html`<optgroup key=${g.key+'|'+th.t} label=${g.material+(th.t?` · ${fmtT(th.t)} mm`:'')}>
          ${th.items.map(p=>html`<option key=${p.id} value=${String(p.id)}>${p.title}${sel.type!=='image'?`  (${OP_SHORT[p.op]})`:''}</option>`)}
        </optgroup>`))}
      </select></label>
    ${cur?.notes?html`<div className="meta" style=${{margin:'0 0 6px'}}>${cur.notes}</div>`:null}
    <button style=${{width:'100%'}} onClick=${onSaveNew}>Save layer as new preset…</button>
  </div>`;
}

/* Laser settings for several layers at once: shapes in one card, images in another. A field whose layers
   differ shows "mixed"; typing a value (or picking a preset or mode) sets it on all of them. */
function MultiSettings({layers,presets,onPatch,onAssign}){
  const burn=layers.filter(o=>!o.reference&&!o.maskOnly);
  const vec=burn.filter(o=>o.type==='vector'), img=burn.filter(o=>o.type==='image');
  const same=(ls,k,d)=>{ if(!ls.length) return null; const v=ls[0][k]??d; return ls.every(o=>(o[k]??d)===v)?v:null; };
  const card=(ls,kind)=>{
    const ids=ls.map(o=>o.id), fits=presets.filter(p=>fitsLayer(p,ls[0])), set=(k,sub=ls,f=v=>v)=>v=>onPatch(sub.map(o=>o.id),{[k]:f(v)},k);
    const pid=same(ls,'presetId'), linked=presets.find(p=>p.id===pid), cur=linked&&ls.every(o=>presetMatches(linked,o))?linked:null;
    const fills=ls.filter(o=>o.mode==='fill'), mode=same(ls,'mode'), opens=fills.filter(o=>o.paths.some(p=>!fillable(p,o.scale)));
    return html`<div className=${'multicard '+kind}>
      <div className="cardh">${kind==='vector'?`Laser settings · ${ls.length} ${ls.length===1?'shape':'shapes'}`:`Image settings · ${ls.length} ${ls.length===1?'image':'images'}`}</div>
      <label className="field"><span>Material</span>
        <select className="picker" value=${cur?String(cur.id):''} onChange=${e=>{const p=fits.find(x=>String(x.id)===e.target.value); if(p) onAssign(ls,p)}}>
          <option value="">${!fits.length?(kind==='image'?'No image presets yet':'No vector presets yet'):cur?'':'Pick a preset for all of them'}</option>
          ${groupPresets(fits).flatMap(g=>g.thick.map(th=>html`<optgroup key=${g.key+'|'+th.t} label=${g.material+(th.t?` · ${fmtT(th.t)} mm`:'')}>
            ${th.items.map(p=>html`<option key=${p.id} value=${String(p.id)}>${p.title}${kind!=='image'?`  (${OP_SHORT[p.op]})`:''}</option>`)}
          </optgroup>`))}
        </select></label>
      ${kind==='vector'?html`<div className="seg" style=${{marginBottom:8}}>
        <button className=${mode==='line'?'on':''} onClick=${()=>onPatch(ids,{mode:'line',speed:300,power:100,passes:1},'mode')}>Line (cut / score)</button>
        <button className=${mode==='fill'?'on':''} onClick=${()=>onPatch(ids,{mode:'fill',speed:3000,power:40,passes:1},'mode')}>Fill (engrave)</button></div>`:null}
      <${MNum} label="Speed" value=${same(ls,'speed')} step=${50} min=${1} unit="mm/m" onChange=${set('speed')}/>
      <${MNum} label="Power" value=${same(ls,'power')} step=${1} min=${0} max=${100} unit="%" onChange=${set('power')}/>
      <${MNum} label="Passes" value=${same(ls,'passes')} step=${1} min=${1} max=${50} unit="" onChange=${set('passes',ls,Math.round)}/>
      ${fills.length?html`<${MNum} label="Line interval" value=${same(fills,'interval')} step=${0.01} min=${0.02} unit="mm" onChange=${set('interval',fills)}/>`:null}
      ${opens.length?html`<${MNum} label="Line width" value=${same(opens,'lineWidth',0)} step=${0.1} min=${0} unit="mm" onChange=${set('lineWidth',opens)}/>`:null}
      ${kind==='image'?html`
        <label className="field"><span>Mode</span><select value=${same(ls,'dither')??''} onChange=${e=>e.target.value&&onPatch(ids,{dither:e.target.value},'dither')}>
          ${same(ls,'dither')==null?html`<option value="">Mixed</option>`:null}
          ${[['floyd','Dither (Floyd–Steinberg)'],['threshold','Threshold'],['grayscale','Grayscale (varies power)']].map(([v,t])=>html`<option key=${v} value=${v}>${t}</option>`)}</select></label>
        <${MNum} label="Min power" value=${same(ls,'minPower')} step=${1} min=${0} max=${100} unit="%" onChange=${set('minPower')}/>
        <${MNum} label="Resolution" value=${same(ls,'lpmm')} step=${1} min=${1} max=${30} unit="lines/mm" onChange=${set('lpmm')}/>`:null}
      ${mode==null&&kind==='vector'?html`<div className="meta">Some are Line and some Fill; Line interval applies to the Fill ones.</div>`:null}
    </div>`; };
  return html`${vec.length?card(vec,'vector'):null}${img.length?card(img,'image'):null}`;
}

function PresetForm({form,setForm,materials,onSave}){
  const set=p=>setForm({...form,...p});
  const key=e=>{if(e.key==='Enter')onSave();if(e.key==='Escape')setForm(null)};
  return html`<div className="card">
    <div className="cardh">${form.mode==='new'?`New preset from layer · ${OP_LABEL[form.op]}`:'Edit preset'}</div>
    <label className="field"><span>Material</span>
      <input type="text" className="wide2" list="lf-materials" placeholder="e.g. Basswood / Plywood" value=${form.material} autoFocus
        onChange=${e=>set({material:e.target.value})} onKeyDown=${key}/></label>
    <datalist id="lf-materials">${materials.map(m=>html`<option key=${m} value=${m}/>`)}</datalist>
    <label className="field"><span>Thickness</span><div className="inp">
      <input type="number" step="0.1" min="0" placeholder="none" value=${form.thickness} onChange=${e=>set({thickness:e.target.value})} onKeyDown=${key}/><em>mm</em></div></label>
    <label className="field"><span>Name</span>
      <input type="text" className="wide2" placeholder="e.g. Cutting" value=${form.title} onChange=${e=>set({title:e.target.value})} onKeyDown=${key}/></label>
    <label className="field"><span>Notes</span>
      <input type="text" className="wide2" placeholder="optional" value=${form.notes} onChange=${e=>set({notes:e.target.value})} onKeyDown=${key}/></label>
    <div className="row" style=${{marginTop:8}}>
      <button className="primary grow" disabled=${!form.material.trim()} onClick=${onSave}>${form.mode==='new'?'Save preset':'Save changes'}</button>
      <button onClick=${()=>setForm(null)}>Cancel</button>
    </div>
  </div>`;
}

/* Right panel: Material › Thickness › Preset tree */
function Library({presets,open,setOpen,sel,picked,setPicked,expanded,toggleExpanded,form,setForm,
                  onAssign,onSaveForm,onUpdateFromLayer,onDelete,onExport,onImport}){
  const importRef=useRef(); const [q,setQ]=useState('');
  const needle=q.trim().toLowerCase();
  const shown=needle?presets.filter(p=>`${presetLabel(p)} ${OP_LABEL[p.op]} ${p.notes}`.toLowerCase().includes(needle)):presets;
  const groups=groupPresets(shown);
  const p=presets.find(x=>x.id===picked);
  const materials=groupPresets(presets).map(g=>g.material);
  const why=p&&!fitsLayer(p,sel)?(!sel?'Select a layer to assign this preset.':p.op==='image'?'This is an image preset; select an image layer.':'This is a vector preset; select an SVG layer.'):null;
  return html`<section className="lib">
    <div className="libhead" onClick=${()=>setOpen(!open)}>
      <span className="caret">${open?'▾':'▸'}</span><h3 style=${{margin:0}}>Material library</h3><span className="count">${presets.length}</span>
    </div>
    ${open?html`<div>
      <div className="store">Saved to <b>SQLite</b> (laserforge.db)</div>
      ${presets.length?html`<input type="text" className="wide" placeholder="Search materials…" value=${q} onChange=${e=>setQ(e.target.value)}/>`:null}
      <div className="tree">
        ${groups.map(g=>{const isOpen=!!needle||expanded.has(g.key); return html`<div key=${g.key}>
          <div className="node mat" onClick=${()=>toggleExpanded(g.key)}>
            <span className="caret">${isOpen?'▾':'▸'}</span><span className="grow">${g.material}</span><span className="count">${g.count}</span></div>
          ${isOpen?g.thick.map(th=>html`<div key=${th.t}>
            <div className="node thick">${th.t?`${fmtT(th.t)} mm`:'No thickness'}</div>
            ${th.items.map(x=>html`<div key=${x.id} className=${'node leaf'+(x.id===picked?' on':'')+(sel&&x.id===sel.presetId?' linked':'')}
                title=${x.notes||''} onClick=${()=>setPicked(x.id)} onDoubleClick=${()=>fitsLayer(x,sel)&&onAssign(x)}>
              <span className=${'dot '+x.op}></span>
              <div className="grow"><div>${x.title}</div><div className="vals mono">${describePreset(x)}</div></div>
            </div>`)}
          </div>`):null}
        </div>`})}
        ${!presets.length?html`<div className="empty">No presets yet. Dial in a layer that burns well, then click "New from layer", or import a library.</div>`
          :!groups.length?html`<div className="empty">Nothing matches "${q}".</div>`:null}
      </div>
      ${form?html`<${PresetForm} form=${form} setForm=${setForm} materials=${materials} onSave=${onSaveForm}/>`
        :p?html`<div className="card">
          <div className="cardh">${presetLabel(p)}</div>
          <div className="meta">${OP_LABEL[p.op]} · ${describePreset(p)}</div>
          ${p.notes?html`<div className="meta" style=${{marginTop:4}}>${p.notes}</div>`:null}
          <div className="row" style=${{marginTop:8}}>
            <button className="primary grow" disabled=${!fitsLayer(p,sel)} onClick=${()=>onAssign(p)}>Assign to layer</button>
            <button className="grow" disabled=${!fitsLayer(p,sel)} title="Replace this preset's settings with the selected layer's" onClick=${()=>onUpdateFromLayer(p)}>Update from layer</button>
          </div>
          <div className="row">
            <button className="grow" onClick=${()=>setForm({mode:'edit',id:p.id,op:p.op,material:p.material,thickness:p.thickness?String(p.thickness):'',title:p.title,notes:p.notes||''})}>Edit name / notes</button>
            <button className="danger" onClick=${()=>onDelete(p)}>Delete</button>
          </div>
          ${why?html`<div className="meta" style=${{marginTop:6}}>${why}</div>`:null}
        </div>`:null}
      <div className="row" style=${{marginTop:10}}>
        <button className="grow" disabled=${!sel} title=${sel?'':'Select a layer first'} onClick=${()=>setForm(newForm(sel,presets.find(x=>x.id===sel.presetId)))}>New from layer</button>
        <button disabled=${!presets.length} onClick=${onExport}>Export</button>
        <button onClick=${()=>importRef.current.click()}>Import</button>
        <input ref=${importRef} type="file" accept=".json,application/json" hidden onChange=${e=>{if(e.target.files[0]) onImport(e.target.files[0]); e.target.value=''}}/>
      </div>
    </div>`:null}
  </section>`;
}
const newForm=(sel,linked)=>({mode:'new',op:opOf(sel),material:linked?.material||'',thickness:linked?.thickness?String(linked.thickness):'',title:'',notes:''});

