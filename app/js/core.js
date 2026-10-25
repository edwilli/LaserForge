/* LaserForge: React shortcuts, machine settings (stored by the server) and small helpers.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
const {useState,useRef,useEffect,useMemo,useCallback}=React;
const html=htm.bind(React.createElement);

/* ---------------- Settings ---------------- */
const DEFAULTS={bedW:400,bedH:415,maxS:1000,origin:'bottom-left',baud:115200,overscan:3,frameSpeed:3000,framePower:0,jogStep:10,jogSpeed:3000,spotPower:2,spotFlashes:3,spotOn:200,spotOff:300,spotPause:1};
// Machine settings, spots and the alignment points are kept in SQLite by the server, so every browser
// (the laser PC, a laptop over --lan) sees the same ones.
const serverSettings={
  loading:null, timers:{},
  load(){ return this.loading||(this.loading=fetch('/api/settings',{cache:'no-store'}).then(r=>r.ok?r.json():{}).catch(()=>({}))); },
  save(key,value){ clearTimeout(this.timers[key]); // wait for typing to settle
    this.timers[key]=setTimeout(()=>fetch('/api/settings/'+key,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)})
      .then(r=>{ if(!r.ok) console.warn('LaserForge: could not save',key,r.status); }).catch(()=>{}),300); }
};
/* useState for a setting stored on the server. fromStored(stored, current) turns what was stored into state.
   The first time, settings this browser kept in localStorage (LaserForge 0.21 and older) are moved over. */
function useServerSetting(key,legacyKey,initial,fromStored){
  const [value,setValue]=useState(initial); const ready=useRef(false);
  useEffect(()=>{ serverSettings.load().then(all=>{
    let stored=all[key];
    if(stored===undefined){ try{ const old=localStorage.getItem(legacyKey); if(old) stored=JSON.parse(old); }catch(e){} }
    if(stored!=null) setValue(cur=>fromStored(stored,cur));
    ready.current=true; }); },[]);
  useEffect(()=>{ if(ready.current) serverSettings.save(key,value); },[value]); // also saves what was moved over from localStorage
  return [value,setValue];
}

const APP_VERSION=document.querySelector('meta[name="laserforge-version"]')?.content||'?'; // set by the server (VERSION in laserforge_server.py)
let nextId=1;
const f3=n=>{const r=Math.round(n*1000)/1000;return (Object.is(r,-0)?0:r).toString()};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

