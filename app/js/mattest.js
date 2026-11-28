/* Material test: a grid of small squares, each burned with different settings, labelled along the edges.
   Fill: rows are power, columns are speed. Line: rows are power, columns are passes (one speed).
   Look at the burned squares, click the best one on the bed and save it as a preset. */
const TEST_DEFAULTS={mode:'fill',material:'',thickness:'',
  powerFrom:20,powerTo:100,powerSteps:5,
  speedFrom:1000,speedTo:5000,speedSteps:5,interval:0.1,
  lineSpeed:300,passesFrom:1,passesTo:5,
  cell:8,gap:3,labels:true,labelSize:2.5,labelPower:20,labelSpeed:3000};
const TEST_MAX=10;   // steps per axis

// n values from a to b, evenly spaced, rounded to `round`; duplicates (from rounding) dropped.
function testSteps(a,b,n,round){ n=Math.max(1,Math.min(TEST_MAX,Math.round(n)||1));
  const v=[...Array(n)].map((_,i)=>n===1?a:a+(b-a)*i/(n-1)).map(x=>Math.round(x/round)*round);
  return v.filter((x,i)=>v.indexOf(x)===i); }

/* The grid's layout, top-left at 0,0 (mm, y down as on the bed). measure(text) gives a label's
   {w,h} so labels can be centred. Returns {cells, labels, w, h}; cells are sorted lightest first. */
function testGrid(opt,measure){
  const o={...TEST_DEFAULTS,...opt}, fill=o.mode==='fill';
  const powers=testSteps(Math.max(0,Math.min(100,o.powerFrom)),Math.max(0,Math.min(100,o.powerTo)),o.powerSteps,1);
  const cols=fill?testSteps(Math.max(10,o.speedFrom),Math.max(10,o.speedTo),o.speedSteps,10)
    :testSteps(Math.max(1,o.passesFrom),Math.max(1,o.passesTo),Math.abs(o.passesTo-o.passesFrom)+1,1);
  const cell=Math.max(2,o.cell), gap=Math.max(0,o.gap), ls=o.labels?Math.max(1,o.labelSize):0;
  const rowLbl=powers.map(p=>`${p}%`), colLbl=cols.map(c=>fill?String(c):`×${c}`);
  const mat=o.material?`${o.material}${+o.thickness?` ${o.thickness} mm`:''} · `:'';
  const title=fill?`${mat}Speed mm/min / Power %`:`${mat}${o.lineSpeed} mm/min · Passes / Power %`;
  const m=t=>o.labels?measure(t):{w:0,h:0};
  const left=o.labels?Math.max(...rowLbl.map(t=>m(t).w))+1.5:0;
  const titleH=o.labels?m(title).h:0, colH=o.labels?Math.max(...colLbl.map(t=>m(t).h)):0;
  const top=o.labels?titleH+1.5+colH+1.2:0;
  const labels=[];
  if(o.labels){
    labels.push({text:title,x:0,y:0});
    colLbl.forEach((t,j)=>{ const s=m(t); labels.push({text:t,x:left+j*(cell+gap)+(cell-s.w)/2,y:top-1.2-s.h}); });
    rowLbl.forEach((t,i)=>{ const s=m(t); labels.push({text:t,x:left-1.5-s.w,y:top+i*(cell+gap)+(cell-s.h)/2}); });
  }
  const cells=[];
  powers.forEach((power,i)=>cols.forEach((c,j)=>{
    const speed=fill?c:o.lineSpeed, passes=fill?1:c;
    cells.push({row:i,col:j,power,speed,passes,x:left+j*(cell+gap),y:top+i*(cell+gap),w:cell,h:cell,
      energy:power*passes/speed,
      name:`Test ${power}% · ${speed}${passes>1?` · ×${passes}`:''}`});
  }));
  cells.sort((a,b)=>a.energy-b.energy||a.row-b.row||a.col-b.col);
  const w=Math.max(left+cols.length*(cell+gap)-gap,o.labels?m(title).w:0), h=top+powers.length*(cell+gap)-gap;
  return {cells,labels,w,h,powers,cols};
}
