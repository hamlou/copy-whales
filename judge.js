// JUDGE: honest stats. Unit = coin (not trade, not bot). node judge.js <trades.csv> <windowHours> <out.txt> [loopMin]
// trades csv columns: time,entry,mint,bot,family,safe,risk,token,why,ret%,pnl$,holdSec
const fs=require('fs');const [,,FILE,WH='1',OUT='judge.txt',LOOP='10']=process.argv;
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length,sd=a=>{const m=mean(a);return Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/Math.max(1,a.length-1))};
function boot(a,n=1000){if(a.length<2)return[NaN,NaN];const r=[];for(let i=0;i<n;i++){let s=0;for(let j=0;j<a.length;j++)s+=a[Math.floor(Math.random()*a.length)];r.push(s/a.length)}r.sort((x,y)=>x-y);return[r[Math.floor(n*0.025)],r[Math.floor(n*0.975)]]}
const welch=(a,b)=>a.length>1&&b.length>1?(mean(a)-mean(b))/Math.sqrt(sd(a)**2/a.length+sd(b)**2/b.length):0;
function perCoin(rows){const m=new Map();for(const r of rows){const k=r.mint;const x=m.get(k)||{s:0,n:0,t:r.t};x.s+=r.ret;x.n++;x.t=Math.min(x.t,r.t);m.set(k,x)}return[...m.values()].map(x=>({ret:x.s/x.n,t:x.t}))}
function judge(rows,base,wh){const c=perCoin(rows),v=c.map(x=>x.ret);if(!v.length)return null;const [lo,hi]=boot(v);
  const W={};for(const x of c){const w=Math.floor(x.t/(wh*36e5));(W[w]??=[]).push(x.ret)}const wins=Object.values(W).filter(a=>a.length>=5),pos=wins.filter(a=>mean(a)>0).length;
  const vt=welch(v,base);const m=mean(v),se=sd(v)/Math.sqrt(v.length),z=se?m/se:0,p=0.5*erfc(z/Math.SQRT2);const pre=v.length>=30&&m>=MIN_EDGE&&lo>0&&vt>2&&wins.length>=3&&pos>=3&&pos/wins.length>=0.75;const trusted=pre;
  return{p,coins:v.length,trades:rows.length,mean:mean(v),lo,hi,win:v.filter(x=>x>0).length/v.length,vsRandomT:vt,windows:wins.length,posWindows:pos,trusted}}
const MIN_EDGE=+(process.env.MIN_EDGE||0.02);function erfc(x){const t=1/(1+0.5*Math.abs(x)),y=t*Math.exp(-x*x-1.26551223+t*(1.00002368+t*(0.37409196+t*(0.09678418+t*(-0.18628806+t*(0.27886807+t*(-1.13520398+t*(1.48851587+t*(-0.82215223+t*0.17087277)))))))));return x>=0?y:2-y}
function bh(list,q=0.05){const s=[...list].sort((a,b)=>a.p-b.p);let k=0;s.forEach((x,i)=>{if(x.p<=q*(i+1)/s.length)k=i+1});const cut=k?s[k-1].p:-1;for(const x of list)x.trusted=x.trusted&&x.p<=cut}
const f=(x,d=1)=>isFinite(x)?(x*100).toFixed(d):'  -';
function run(){if(!fs.existsSync(FILE))return;const rows=fs.readFileSync(FILE,'utf8').trim().split('\n').slice(1).map(l=>l.split(',')).filter(x=>x.length>=12)
  .map(x=>({t:Date.parse(x[1]),mint:x[2],bot:x[3],fam:x[4],safe:x[5]=='1',risk:x[6],ret:+x[9]/100}));
  const rnd=rows.filter(r=>r.fam=='random'&&!r.safe),rndSafe=rows.filter(r=>r.fam=='random'&&r.safe),base=perCoin(rnd).map(x=>x.ret);
  const L=[`JUDGE ${new Date().toISOString().slice(0,16)} | ${FILE} | unit = COIN (avg return of a strategy on one coin) | windows ${WH}h | trusted = >=30 coins, mean >= +${MIN_EDGE*100}% per coin (worth it), 95% CI low>0, survives many-bots correction (Benjamini-Hochberg 5%), beats random (t>2), positive in >=3 windows and >=75% of windows`,
    `trades ${rows.length} | coins ${new Set(rows.map(r=>r.mint)).size} | random baseline per coin: mean ${f(mean(base||[0]))}% over ${base.length} coins`,'',
    'FAMILY (signal = family x coin)   coins trades  mean%/coin   95% CI        win%  vsRandom-t  windows+/n  TRUSTED'];
  const fams=[...new Set(rows.map(r=>r.fam))];const famRes=fams.map(k=>[k,judge(rows.filter(r=>r.fam==k&&!(k=='random'&&r.safe)),base,+WH)]).filter(x=>x[1]).sort((a,b)=>b[1].mean-a[1].mean);
  const botsAll=[...new Set(rows.map(r=>r.bot))].map(b=>[b,judge(rows.filter(r=>r.bot==b),base,+WH),rows.find(r=>r.bot==b).fam]).filter(x=>x[1]);bh([...famRes.map(x=>x[1]),...botsAll.map(x=>x[1])]);
  for(const [k,j] of famRes)L.push(`${k.padEnd(32)} ${String(j.coins).padStart(5)} ${String(j.trades).padStart(6)}  ${f(j.mean).padStart(8)}   [${f(j.lo)}, ${f(j.hi)}]`.padEnd(78)+`${f(j.win,0).padStart(4)}  ${j.vsRandomT.toFixed(2).padStart(9)}  ${String(j.posWindows).padStart(4)}/${j.windows}     ${j.trusted?'YES':'no'}`);
  L.push('','TOP BOTS by 95% CI low (min 15 coins)');const bots=botsAll.filter(x=>x[1].coins>=15).sort((a,b)=>b[1].lo-a[1].lo);
  for(const [b,j,fam] of bots.slice(0,15))L.push(`  ${b.padEnd(34)} ${fam.padEnd(14)} coins ${String(j.coins).padStart(4)} mean ${f(j.mean).padStart(6)}% CI [${f(j.lo)}, ${f(j.hi)}] vsRnd t ${j.vsRandomT.toFixed(2)} windows ${j.posWindows}/${j.windows} ${j.trusted?'TRUSTED':''}`);
  L.push(`  trusted bots: ${bots.filter(x=>x[1].trusted).length} of ${bots.length} judged (after min-edge + many-bots correction, luck should give ~0)`);
  const rs=perCoin(rndSafe).map(x=>x.ret),risky=perCoin(rnd.filter(r=>r.risk)).map(x=>x.ret),clean=perCoin(rnd.filter(r=>!r.risk)).map(x=>x.ret);
  L.push('','SAFETY FILTER TEST (random entries; does the filter avoid losers?)',
    `  random unfiltered: ${base.length} coins mean ${f(mean(base))}% | random WITH filter: ${rs.length} coins mean ${rs.length?f(mean(rs)):'-'}%  (t ${welch(rs,base).toFixed(2)})`,
    `  random entries flagged risky: ${risky.length} coins mean ${risky.length?f(mean(risky)):'-'}% | not flagged: ${clean.length} coins mean ${clean.length?f(mean(clean)):'-'}%  (t ${welch(clean,risky).toFixed(2)})`);
  const by={};for(const r of rnd.filter(r=>r.risk))(by[r.risk]??=[]).push(r);L.push('  by reason: '+Object.entries(by).map(([k,v])=>`${k} ${perCoin(v).length} coins ${f(mean(perCoin(v).map(x=>x.ret)))}%`).join(' | '));
  fs.writeFileSync(OUT,L.join('\n'))}
run();if(+LOOP>0)setInterval(run,+LOOP*6e4);
