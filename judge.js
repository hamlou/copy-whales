// JUDGE: honest stats. Unit = coin (not trade, not bot). node judge.js <trades.csv> <windowHours> <out.txt> [loopMin]
// trades csv columns: time,entry,mint,bot,family,safe,risk,token,why,ret%,pnl$,holdSec
const fs=require('fs');const [,,FILE,WH='1',OUT='judge.txt',LOOP='10']=process.argv;
const CONTAM_CUTOFF=Date.parse('2026-11-27T14:27:00Z');
const OUTAGE_START=Date.parse('2026-11-27T23:42:00Z'),OUTAGE_END=Date.parse('2026-11-28T11:43:00Z');
const PARTIAL_DAYS=new Set(['2026-11-27','2026-11-28']);
const mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0,sd=a=>{const m=mean(a);return Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/Math.max(1,a.length-1))};
function boot(a,n=1000){if(a.length<2)return[NaN,NaN];const r=[];for(let i=0;i<n;i++){let s=0;for(let j=0;j<a.length;j++)s+=a[Math.floor(Math.random()*a.length)];r.push(s/a.length)}r.sort((x,y)=>x-y);return[r[Math.floor(n*0.025)],r[Math.floor(n*0.975)]]}
const welch=(a,b)=>a.length>1&&b.length>1?(mean(a)-mean(b))/Math.sqrt(sd(a)**2/a.length+sd(b)**2/b.length):0;
function perCoin(rows){const m=new Map();for(const r of rows){const k=r.mint;const x=m.get(k)||{s:0,pnl:0,n:0,t:r.t};x.s+=r.ret;x.pnl+=r.pnl;x.n++;x.t=Math.min(x.t,r.t);m.set(k,x)}return[...m.values()].map(x=>({ret:x.s/x.n,pnl:x.pnl,t:x.t}))}
function judge(rows,base,wh){const c=perCoin(rows),v=c.map(x=>x.ret);if(!v.length)return null;const [lo,hi]=boot(v);
  const W={};for(const x of c){const w=Math.floor(x.t/(wh*36e5));(W[w]??=[]).push(x.ret)}const wins=Object.values(W).filter(a=>a.length>=5),pos=wins.filter(a=>mean(a)>0).length;
  const vt=welch(v,base);const m=mean(v),se=sd(v)/Math.sqrt(v.length),z=se?m/se:0,p=0.5*erfc(z/Math.SQRT2);const pre=v.length>=30&&m>=MIN_EDGE&&lo>0&&vt>2&&wins.length>=3&&pos>=3&&pos/wins.length>=0.75;const trusted=pre;
  // ex1 / ex3 concentration & lottery noise
  const sRet=[...v].sort((a,b)=>a-b),ex3Arr=sRet.length>3?sRet.slice(0,-3):sRet,ex3Mean=mean(ex3Arr),[ex3Lo]=boot(ex3Arr,500),ex3T=welch(ex3Arr,base);
  const pnls=c.map(x=>x.pnl),sPnl=[...pnls].sort((a,b)=>a-b),netUsd=pnls.reduce((a,b)=>a+b,0);
  const ex1Usd=sPnl.length>1?sPnl.slice(0,-1).reduce((a,b)=>a+b,0):netUsd,ex3Usd=sPnl.length>3?sPnl.slice(0,-3).reduce((a,b)=>a+b,0):netUsd;
  const bestTrade=rows.reduce((mx,r)=>Math.max(mx,r.pnl),-Infinity),lottery=netUsd>0&&bestTrade>0.5*netUsd;
  // daily stats (exclude partial outage days if full days exist)
  const D={};for(const x of c){const d=new Date(x.t).toISOString().slice(0,10);(D[d]??=[]).push(x.ret)}
  const allDays=Object.keys(D),fullDays=allDays.filter(d=>!PARTIAL_DAYS.has(d)),evalDays=fullDays.length?fullDays:allDays;
  const daysPos=evalDays.filter(d=>mean(D[d])>0).length,daysAlive=allDays.length,daysPct=evalDays.length?daysPos/evalDays.length:0;
  const candidate=v.length>=100&&daysAlive>=5&&ex3Mean>=0.01&&ex3Lo>0&&ex3T>2&&daysPct>=0.60;
  return{p,coins:v.length,trades:rows.length,mean:m,lo,hi,win:v.filter(x=>x>0).length/v.length,vsRandomT:vt,windows:wins.length,posWindows:pos,trusted,
    ex3Mean,ex3Lo,ex3T,netUsd,ex1Usd,ex3Usd,lottery,daysAlive,daysPos,evalDays:evalDays.length,daysPct,candidate}}
const MIN_EDGE=+(process.env.MIN_EDGE||0.02);function erfc(x){const t=1/(1+0.5*Math.abs(x)),y=t*Math.exp(-x*x-1.26551223+t*(1.00002368+t*(0.37409196+t*(0.09678418+t*(-0.18628806+t*(0.27886807+t*(-1.13520398+t*(1.48851587+t*(-0.82215223+t*0.17087277)))))))));return x>=0?y:2-y}
function bh(list,q=0.05){const s=[...list].sort((a,b)=>a.p-b.p);let k=0;s.forEach((x,i)=>{if(x.p<=q*(i+1)/s.length)k=i+1});const cut=k?s[k-1].p:-1;for(const x of list)x.trusted=x.trusted&&x.p<=cut}
const f=(x,d=1)=>isFinite(x)?(x*100).toFixed(d):'  -';
const fd=x=>isFinite(x)?(x>=0?'+':'')+x.toFixed(0):'-';
function run(){if(!fs.existsSync(FILE))return;const rows=fs.readFileSync(FILE,'utf8').trim().split('\n').slice(1).map(l=>l.split(',')).filter(x=>x.length>=12)
  .map(x=>({t:Date.parse(x[1])||Date.parse(x[0]),mint:x[2],bot:x[3],fam:x[4],safe:x[5]=='1',risk:x[6],ret:+x[9]/100,pnl:+x[10]||0}))
  .filter(r=>isFinite(r.t)&&r.t>=CONTAM_CUTOFF&&!(r.t>=OUTAGE_START&&r.t<=OUTAGE_END));
  const rnd=rows.filter(r=>r.fam=='random'&&!r.safe),rndSafe=rows.filter(r=>r.fam=='random'&&r.safe),base=perCoin(rnd).map(x=>x.ret);
  const L=[`JUDGE ${new Date().toISOString().slice(0,16)} | ${FILE} | unit = COIN | windows ${WH}h | hygiene: >=2026-11-27T14:27Z, outage 27T23:42..28T11:43 excluded`,
    `TRUSTED = >=30 coins, mean >= +${MIN_EDGE*100}%, 95% CI low>0, BH 5%, t>2, >=3w & >=75% windows+ (ONLY TRUSTED may go to live test)`,
    `CANDIDATE = >=100 coins, >=5d, ex3 >= +1%, ex3 CI low>0, ex3 t>2, >=60% DAYS+`,
    `trades ${rows.length} | coins ${new Set(rows.map(r=>r.mint)).size} | random baseline per coin: mean ${f(mean(base||[0]))}% over ${base.length} coins`,'',
    'FAMILY (signal = family x coin)   coins trades  mean%/coin   95% CI        win%  vsRandom-t  win+/n   net$  ex1$  ex3$  STATUS'];
  const fams=[...new Set(rows.map(r=>r.fam))];const famRes=fams.map(k=>[k,judge(rows.filter(r=>r.fam==k&&!(k=='random'&&r.safe)),base,+WH)]).filter(x=>x[1]).sort((a,b)=>b[1].mean-a[1].mean);
  const botsAll=[...new Set(rows.map(r=>r.bot))].map(b=>[b,judge(rows.filter(r=>r.bot==b),base,+WH),rows.find(r=>r.bot==b).fam]).filter(x=>x[1]);bh([...famRes.map(x=>x[1]),...botsAll.map(x=>x[1])]);
  for(const [k,j] of famRes){const st=j.trusted?'TRUSTED':(j.candidate&&k!='random'?'CANDIDATE':'no');L.push(`${k.padEnd(32)} ${String(j.coins).padStart(5)} ${String(j.trades).padStart(6)}  ${f(j.mean).padStart(8)}   [${f(j.lo)}, ${f(j.hi)}]`.padEnd(78)+`${f(j.win,0).padStart(4)}  ${j.vsRandomT.toFixed(2).padStart(9)}  ${String(j.posWindows).padStart(4)}/${String(j.windows).padEnd(3)} ${fd(j.netUsd).padStart(6)} ${fd(j.ex1Usd).padStart(5)} ${fd(j.ex3Usd).padStart(5)} ${st}`)}
  const bots=botsAll.filter(x=>x[1].coins>=15);
  const trustedBots=bots.filter(x=>x[1].trusted),candBots=bots.filter(x=>!x[1].trusted&&x[1].candidate&&x[2]!='random').sort((a,b)=>b[1].ex3Mean-a[1].ex3Mean);
  L.push('',`TRUSTED BOTS (${trustedBots.length} of ${bots.length} judged — eligible for $20-50 live test):`);
  for(const [b,j,fam] of trustedBots)L.push(`  ${b.padEnd(32)} ${fam.padEnd(13)} coins ${j.coins} mean ${f(j.mean)}% ex3 ${f(j.ex3Mean)}% net $${fd(j.netUsd)} (ex1 $${fd(j.ex1Usd)}, ex3 $${fd(j.ex3Usd)})`);
  L.push('',`CANDIDATE BOTS (${candBots.length} of ${bots.length} judged — paper only, NOT eligible for live test):`);
  for(const [b,j,fam] of candBots.slice(0,15))L.push(`  ${b.padEnd(32)} ${fam.padEnd(13)} coins ${j.coins} d ${j.daysAlive} ex3 ${f(j.ex3Mean)}% CI [${f(j.ex3Lo)}..] t ${j.ex3T.toFixed(2)} d+ ${j.daysPos}/${j.evalDays} net $${fd(j.netUsd)} (ex1 $${fd(j.ex1Usd)}, ex3 $${fd(j.ex3Usd)})${j.lottery?' LOTTERY>50%':''}`);
  L.push('','TOP BOTS by ex3%/coin (min 15 coins)');const byEx3=[...bots].sort((a,b)=>b[1].ex3Mean-a[1].ex3Mean);
  for(const [b,j,fam] of byEx3.slice(0,15))L.push(`  ${b.padEnd(32)} ${fam.padEnd(13)} c ${String(j.coins).padStart(4)} d ${String(j.daysAlive).padStart(2)} ex3 ${f(j.ex3Mean).padStart(5)}% mean ${f(j.mean).padStart(5)}% net$${fd(j.netUsd).padStart(5)} ex1$${fd(j.ex1Usd).padStart(5)} ex3$${fd(j.ex3Usd).padStart(5)} d+${j.daysPos}/${j.evalDays} ${j.trusted?'TRUSTED':j.candidate&&fam!='random'?'CANDIDATE':''}${j.lottery?' LOTTERY>50%':''}`);
  const rs=perCoin(rndSafe).map(x=>x.ret),risky=perCoin(rnd.filter(r=>r.risk)).map(x=>x.ret),clean=perCoin(rnd.filter(r=>!r.risk)).map(x=>x.ret);
  L.push('','SAFETY FILTER TEST (random entries; does the filter avoid losers?)',
    `  random unfiltered: ${base.length} coins mean ${f(mean(base))}% | random WITH filter: ${rs.length} coins mean ${rs.length?f(mean(rs)):'-'}%  (t ${welch(rs,base).toFixed(2)})`,
    `  random entries flagged risky: ${risky.length} coins mean ${risky.length?f(mean(risky)):'-'}% | not flagged: ${clean.length} coins mean ${clean.length?f(mean(clean)):'-'}%  (t ${welch(clean,risky).toFixed(2)})`);
  const by={};for(const r of rnd.filter(r=>r.risk))(by[r.risk]??=[]).push(r);L.push('  by reason: '+Object.entries(by).map(([k,v])=>`${k} ${perCoin(v).length} coins ${f(mean(perCoin(v).map(x=>x.ret)))}%`).join(' | '));
  fs.writeFileSync(OUT,L.join('\n'))}
run();if(+LOOP>0)setInterval(run,+LOOP*6e4);
