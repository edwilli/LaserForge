/* LaserForge: Talking to the laser through the LaserForge server.
   Loaded as a plain script by index.html (in order); top-level names are shared between the files. */
/* ---------------- Laser via the LaserForge server ----------------
   The Python server owns the USB port and streams the G-code, so a job keeps running if this
   browser closes or crashes. This class polls the server for state and sends commands in order. */
class ServerGrbl{
  constructor(h){this.h=h;this.connected=false;this.job=null;this.paused=false;this.skipping=false;this.logSeq=null;this.chain=Promise.resolve();this.timer=null;this.fail=0;this.port=null}
  async api(method,path,body){
    const r=await fetch('/api/machine'+path,{method,cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.error||`Server error ${r.status}`); return j; }
  startPolling(){ if(this.timer) return;
    const tick=async()=>{ if(this.busy) return; this.busy=true;
      try{ await this.refresh(); if(this.fail>=3) this.h.log('Back in contact with the LaserForge server.','sy'); this.fail=0; }
      catch(e){ if(++this.fail===3){ this.h.log('Lost contact with the LaserForge server. Is it still running? If it is, the laser keeps going.','er'); if(this.connected){this.connected=false;this.h.closed()} } }
      finally{ this.busy=false } };
    tick(); this.timer=setInterval(tick,250); }
  stopPolling(){ clearInterval(this.timer); this.timer=null; }
  apply(m){ const was=this.connected; this.connected=!!m.connected; this.port=m.port; this.paused=!!m.paused; this.skipping=!!m.skipping;
    this.h.machine&&this.h.machine({saved:m.saved||null,homed:!!m.homed,parking:!!m.parking,version:m.version||null});
    this.job=m.job?{...m.job,paused:!!m.paused,started:m.job.started*1000,finished:m.job.finished?m.job.finished*1000:null}:null;
    if(this.connected&&!was) this.h.opened(m); if(!this.connected&&was) this.h.closed();
    if(this.connected&&m.status) this.h.status(m.status); }
  async refresh(){ const m=await this.api('GET',''); this.apply(m);
    if(this.logSeq===null) this.logSeq=Math.max(0,(m.logSeq||0)-150); // first contact: show the recent history
    if(m.logSeq>this.logSeq){ const l=await this.api('GET','/log?since='+this.logSeq); for(const e of l.entries) this.h.log(e.text,e.cls); this.logSeq=l.seq; } }
  queue(fn){ const p=this.chain.then(fn); this.chain=p.catch(()=>{}); return p; }
  post(path,body={}){ return this.queue(()=>this.api('POST',path,body)); }
  async connect(port,baud){ this.apply(await this.post('/connect',{port,baud})); }
  disconnect(){ return this.post('/disconnect').then(m=>this.apply(m)).catch(e=>this.h.log(e.message,'er')); }
  send(line){ this.post('/send',{line}).catch(e=>this.h.log(e.message,'er')); }
  rt(ch){ this.post('/realtime',{ch}).catch(e=>this.h.log(e.message,'er')); }
  startJob(lines,segs=[],name=''){ const ls=lines.map(l=>typeof l==='string'?{text:l,seg:-1}:l);
    this.job={total:ls.length,acked:0,errors:0,sent:false,done:false,aborted:false,skipCount:0,segCount:segs.length,paused:false,estDone:0,estTotal:ls.reduce((a,l)=>a+(l.t||0),0)};
    this.post('/job',{lines:ls,segs,name}).then(m=>this.apply(m)).catch(e=>{ this.h.log('Could not start the job: '+e.message,'er'); if(this.job) this.job={...this.job,aborted:true}; }); }
  hold(){ this.paused=true; this.post('/hold').catch(e=>this.h.log(e.message,'er')); }
  resume(){ this.paused=false; this.post('/resume').catch(e=>this.h.log(e.message,'er')); }
  stop(){ if(this.job) this.job={...this.job,aborted:true}; this.post('/stop').catch(e=>this.h.log(e.message,'er')); }
  async skipShape(){ return (await this.post('/skip')).result; }
  async park(){ return (await this.post('/park')).saved; }
  async resumeSaved(force=false){ this.apply(await this.post('/resume-saved',{force})); }
  async discardSaved(){ this.apply(await this.post('/discard-saved')); }
}

