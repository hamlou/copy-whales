// Adds enhanced families to arena3: narrative2 (fresh trend, first copy, buyer confirmation) and grad15 (health-checked mid-curve buys).
const fs=require('fs'),F=__dirname+'/arena3.js';let s=fs.readFileSync(F,'utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('anchor missing: '+a.slice(0,70));s=s.replace(a,b)};
// param spaces
R("smart_exit:{need:[2,3],win:[120,600],K:[10,30]}};","smart_exit:{need:[2,3],win:[120,600],K:[10,30]},narrative2:{hotMin:[30,60,120],confirm:[3,5,10],age:[30,60],first:[0,1]},grad15:{th:[10,15,20],holders:[15,25,40],top10:[0.25,0.3,0.35]}};");
// exit by raised SOL
R("if(X.grad&&t.complete)return exit(B,mint,'grad');","if(X.grad&&t.complete)return exit(B,mint,'grad');if(X.sellSol&&t.realSol/1e9>=X.sellSol)return exit(B,mint,'sellSol');");
// tag tokens at creation: fresh hot-word match + first copy of that word
R("    for(const B of FAM.narrative||[])","    {const fresh=[];for(const h of HOT)if(now()-h.t<2*36e5&&h.w.some(w=>tw.includes(w)))fresh.push(now()-h.t);t.narrAge=fresh.length?Math.min(...fresh)/6e4:null;\n      t.firstCopy=true;for(const w of tw){const lc=LASTCOPY.get(w);if(lc&&now()-lc<6e5)t.firstCopy=false;LASTCOPY.set(w,now())}}\n    for(const B of FAM.narrative||[])");
R("const T=new Map(),W=new Map(),HOT=[];","const T=new Map(),W=new Map(),HOT=[],LASTCOPY=new Map();");
// signals on trades
R("  else if(e.user!=t.dev&&age<120){for(const B of F('dumpbounce'))","  if(e.buy&&t.narrAge!=null&&!t.devSold){const ageS=age*60;for(const B of F('narrative2')){const P=B.P;if(t.narrAge<=P.hotMin&&ageS<=P.age&&(!P.first||t.firstCopy)&&t.buyers.size>=P.confirm)want(B,t.mint,'narr2')}}\n  if(e.buy&&!t.complete){const rs=t.realSol/1e9;for(const B of F('grad15')){const P=B.P;if(rs>=P.th&&rs<P.th+5&&!B.cool[t.mint]&&holders(t)>=P.holders&&top10supply(t)<=P.top10)want(B,t.mint,'grad15')}}\n  else if(e.user!=t.dev&&age<120){for(const B of F('dumpbounce'))");
// make sure new families exist even after a restore
R("  log(`boot: ${BOTS.length} bots,","  /*placeholder*/log(`boot: ${BOTS.length} bots,");
R("  RPCS.forEach((_,i)=>setTimeout(()=>connect(i),i*1500));","  {const NX=[{tp:5,sl:0.5,hold:1800},{tp:10,sl:0.5,hold:1800},{tp:1.3,sl:0.2,hold:30},{tp:3,sl:0.3,hold:120},{tp:2,sl:0.25,hold:300,trail:0.25}],GX=[{sellSol:60,sl:0.3,hold:3600},{sellSol:85,grad:1,sl:0.3,hold:3600},{tp:1.5,sl:0.3,hold:600},{trail:0.25,sl:0.3,hold:1800},{sellSol:40,sl:0.25,hold:1800}];\n   for(const [fam,XS] of [['narrative2',NX],['grad15',GX]])if(!(FAM[fam]||[]).length){for(let i=0;i<30;i++){const P={};for(const [k,v] of Object.entries(SPACE[fam]))P[k]=pick(v);addBot({fam,P,X:{...XS[i%XS.length]}},{gen:0})}log(`added enhanced family ${fam}: 30 bots`)}}\n  RPCS.forEach((_,i)=>setTimeout(()=>connect(i),i*1500));");
fs.writeFileSync(F,s);console.log('patched enhanced families');
