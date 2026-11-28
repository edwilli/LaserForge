/* Material test: grids of small squares, each burned with different settings, labelled along the edges.
   Power down the rows, speed across the columns. Passes are either the same for every square, or there is
   one grid per pass count, side by side. Look at the burned squares, click the best one, save it as a preset. */
const TEST_DEFAULTS={mode:'fill',material:'',thickness:'',
  powerFrom:20,powerTo:100,powerSteps:5,
  speedFrom:1000,speedTo:5000,speedSteps:5,interval:0.1,
  lineSpeedFrom:100,lineSpeedTo:500,
  passMode:'fixed',passes:1,passesFrom:1,passesTo:3,
  cell:8,gap:3,labels:true,labelSize:2.5,labelPower:20,labelSpeed:3000};
const TEST_MAX=10;   // steps per axis, and grids

// n values from a to b, evenly spaced, rounded to `round`; duplicates (from rounding) dropped.
function testSteps(a,b,n,round){ n=Math.max(1,Math.min(TEST_MAX,Math.round(n)||1));
  const v=[...Array(n)].map((_,i)=>n===1?a:a+(b-a)*i/(n-1)).map(x=>Math.round(x/round)*round);
  return v.filter((x,i)=>v.indexOf(x)===i); }
const passWord=n=>n===1?'1 pass':`${n} passes`;

/* The layout, top-left at 0,0 (mm, y down as on the bed). measure(text) gives a label's {w,h} so labels
   can be centred. Returns {cells, labels, w, h, powers, speeds, passes}; cells are sorted lightest first. */
function testGrid(opt,measure){
  const o={...TEST_DEFAULTS,...opt}, fill=o.mode==='fill', clampP=v=>Math.max(0,Math.min(100,v));
  const powers=testSteps(clampP(o.powerFrom),clampP(o.powerTo),o.powerSteps,1);
  const speeds=fill?testSteps(Math.max(10,o.speedFrom),Math.max(10,o.speedTo),o.speedSteps,10)
    :testSteps(Math.max(10,o.lineSpeedFrom),Math.max(10,o.lineSpeedTo),o.speedSteps,10);
  const pc=v=>Math.max(1,Math.min(50,Math.round(v)||1)), perGrid=o.passMode==='grid';
  const passes=perGrid?testSteps(pc(o.passesFrom),pc(o.passesTo),Math.abs(pc(o.passesTo)-pc(o.passesFrom))+1,1):[pc(o.passes)];
  const cell=Math.max(2,o.cell), gap=Math.max(0,o.gap), L=!!o.labels;
  const m=t=>L?measure(t):{w:0,h:0};
  const rowLbl=powers.map(p=>`${p}%`), colLbl=speeds.map(String);
  const mat=o.material?`${o.material}${+o.thickness?` ${o.thickness} mm`:''} · `:'';
  const title=`${mat}${fill?'Fill':'Line'} · Speed mm/min / Power %${!perGrid&&passes[0]>1?` · ${passWord(passes[0])}`:''}`;
  const left=L?Math.max(...rowLbl.map(t=>m(t).w))+1.5:0;
  const gridW=speeds.length*(cell+gap)-gap, between=cell+gap;   // space between grids
  const titleH=m(title).h, headH=L&&perGrid?Math.max(...passes.map(n=>m(passWord(n)).h)):0, colH=L?Math.max(...colLbl.map(t=>m(t).h)):0;
  const top=L?titleH+1.5+(headH?headH+1.5:0)+colH+1.2:0;
  const labels=[], cells=[];
  if(L){
    labels.push({text:title,x:0,y:0});
    rowLbl.forEach((t,i)=>{ const s=m(t); labels.push({text:t,x:left-1.5-s.w,y:top+i*(cell+gap)+(cell-s.h)/2}); });
  }
  passes.forEach((n,k)=>{ const gx=left+k*(gridW+between);
    if(L){
      if(perGrid){ const s=m(passWord(n)); labels.push({text:passWord(n),x:gx+(gridW-s.w)/2,y:titleH+1.5}); }
      colLbl.forEach((t,j)=>{ const s=m(t); labels.push({text:t,x:gx+j*(cell+gap)+(cell-s.w)/2,y:top-1.2-s.h}); });
    }
    powers.forEach((power,i)=>speeds.forEach((speed,j)=>cells.push({grid:k,row:i,col:j,power,speed,passes:n,
      x:gx+j*(cell+gap),y:top+i*(cell+gap),w:cell,h:cell,energy:power*n/speed,
      name:`Test ${power}% · ${speed}${n>1?` · ×${n}`:''}`})));
  });
  cells.sort((a,b)=>a.energy-b.energy||a.grid-b.grid||a.row-b.row||a.col-b.col);
  const w=Math.max(left+passes.length*(gridW+between)-between,m(title).w), h=top+powers.length*(cell+gap)-gap;
  return {cells,labels,w,h,powers,speeds,passes};
}
