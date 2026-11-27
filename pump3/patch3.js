const fs=require('fs');let s=fs.readFileSync(__dirname+'/arena3.bak.js','utf8');
const R=(a,b)=>{if(!s.includes(a))throw new Error('anchor missing: '+a.slice(0,80));s=s.replace(a,b)};
// 1 no freezing + stats-based evolution
R("for(const B of list)if(!B.frozen&&hourRet(B)>luck&&hourRet(B)>0&&B.n>=5){B.frozen=true;frozenNew++}","");
R("const cand=list.filter(B=>!B.frozen&&now()-B.born>50*6e4).sort((a,b)=>hourRet(a)-hourRet(b)),losers=cand.slice(0,Math.ceil(cand.length/2)).filter(B=>hourRet(B)<=0||B.dead);",
  "const losers=list.filter(B=>B.dead||(coinStat(B).n>=20&&coinStat(B).t<-2));");
R("const elites=[...list].sort((a,b)=>hourRet(b)-hourRet(a)).slice(0,Math.max(2,Math.ceil(list.length/4)));",
  "const elites=[...list].filter(B=>coinStat(B).n>=10&&!losers.includes(B)).sort((a,b)=>coinStat(b).m-coinStat(a).m).slice(0,Math.max(2,Math.ceil(list.length/4)));if(!elites.length)elites.push(...list.filter(B=>!losers.includes(B)).slice(0,2));if(!elites.length)continue;");
R("const pct=(a,q)=>","function coinStat(B){const v=Object.values(B.cp||{}),n=v.length;if(!n)return{n:0,m:0,t:0};const m=v.reduce((a,b)=>a+b,0)/n,sd=Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/Math.max(1,n-1));return{n,m,t:sd?m/(sd/Math.sqrt(n)):0}}\nconst pct=(a,q)=>");
R("const restored=restore();","const restored=restore();for(const B of BOTS)B.frozen=false;(FAM.random||[]).forEach((B,i)=>{if(i%2)B.P.safe=1});");
// 2 per-coin results + richer trade log
R("const pnl=v-txc-p.cost;B.n++;","const pnl=v-txc-p.cost;(B.cp??={})[mint]=(B.cp[mint]||0)+pnl/p.cost;B.n++;");
R("fs.appendFileSync(path.join(D,'trades.csv'),[new Date().toISOString(),B.name,B.fam,B.frozen?1:0,",
  "fs.appendFileSync(path.join(D,'trades2.csv'),[new Date().toISOString(),new Date(p.t).toISOString(),mint,B.name,B.fam,B.P.safe?1:0,p.risk||'',");
R("if(!fs.existsSync(path.join(D,'trades.csv')))fs.writeFileSync(path.join(D,'trades.csv'),'time,bot,family,frozen,token,why,ret%,pnl$,holdSec\\n');",
  "if(!fs.existsSync(path.join(D,'trades2.csv')))fs.writeFileSync(path.join(D,'trades2.csv'),'time,entry,mint,bot,family,safe,risk,token,why,ret%,pnl$,holdSec\\n');");
// 3 avoid-losing filters
R("const p=w.pos[mint]??={tk:0,cost:0,real:0};","const p=w.pos[mint]??={tk:0,cost:0,real:0,ft:now()};");
R("if(p.tk<=1e-9*tk+1){w.closed++;if(p.real>0)w.wins++;delete w.pos[mint]}",
  "if(p.tk<=1e-9*tk+1){w.closed++;if(p.real>0)w.wins++;if(p.real>0&&p.early&&now()-p.ft<3e5)w.dumps=(w.dumps||0)+1;delete w.pos[mint]}");
R("else if(e.user==t.dev)t.devSold=true;",
  "else if(e.user==t.dev){t.devSold=true;if(t.devTok0&&(t.hold.get(t.dev)||0)<=0.1*t.devTok0&&now()-t.t0<6e5&&t.realSol/1e9<30&&!t.rugMarked){t.rugMarked=1;const d=DEV.get(t.dev);if(d)d.r=(d.r||0)+1}}\n    if(e.buy&&now()-t.t0<6e4){const wp=W.get(e.user)?.pos[e.mint];if(wp)wp.early=1}");
R("const holders=t=>",
  "function risky(t){const d=DEV.get(t.dev);if(d&&d.r>=1)return'rugdev';if(t.bundled>=3)return'bundle';if(t.devTok0&&(t.hold.get(t.dev)||0)/TOTAL_SUPPLY>0.15)return'devbag';let dn=0,ds=0;for(const [u,x] of t.hold)if(x>0){const w=W.get(u);if(w&&(w.dumps||0)>=3){dn++;ds+=x}}if(dn>=3||ds/TOTAL_SUPPLY>0.15)return'dumpers';if(top10supply(t)>0.6)return'top10';return null}\nconst holders=t=>");
R("const t=T.get(mint);if(!t||t.complete)return;const size=SIZE_USD/SOLUSD",
  "const t=T.get(mint);if(!t||t.complete)return;const rk=risky(t);if(rk&&(B.fam!=='random'||B.P.safe)){(stats.blocked??={})[rk]=(stats.blocked[rk]||0)+1;return}extra={...extra,risk:rk};const size=SIZE_USD/SOLUSD");
// 4 graduation log for post-grad arena
R("if(t){t.complete=true;stats.completes++;",
  "if(t){t.complete=true;stats.completes++;try{fs.appendFileSync(path.join(D,'grads.jsonl'),JSON.stringify({t:now(),mint:t.mint,sym:t.sym,name:t.name,dev:t.dev,devSold:!!t.devSold,bundled:t.bundled,top10:top10supply(t),holders:holders(t),risk:risky(t),ageMin:(now()-t.t0)/6e4})+'\\n')}catch(e){}");
R("exec: fills ${stats.fills} |","exec: blocked-by-safety ${JSON.stringify(stats.blocked||{})} | fills ${stats.fills} |");
R("log(`EVOLVE luck95=","log(`EVOLVE (stats-based, no freezing) luck95=");
fs.writeFileSync(__dirname+'/arena3.js',s);console.log('patched OK');
