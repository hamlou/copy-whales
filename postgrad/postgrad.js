// POST-GRADUATION ARENA: coins that graduated pump.fun -> PumpSwap. Holds of hours..days. Unbiased universe = every graduation our feed saw.
// Prices: DexScreener every 60s. Fill at NEXT poll (≈60s delay), PumpSwap tiered fee by mcap, price impact from pool liquidity, Solana tx costs.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const D=__dirname,GF=path.join(D,'..','pump3','grads.jsonl'),SER=path.join(D,'series');fs.mkdirSync(SER,{recursive:true});
const BANK=100,SIZE=10,MAXOPEN=5,TX_SOL=0.000005+0.0001+0.0001,ATA=0.00203928,TRACK_H=72;
const now=()=>Date.now(),log=m=>fs.appendFileSync(path.join(D,'events.log'),new Date().toISOString().slice(5,19)+' '+m+'\n');
const A58='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';const b58=h=>{let x=BigInt('0x'+h),s='';while(x>0n){s=A58[Number(x%58n)]+s;x/=58n}for(let i=0;i<h.length&&h.slice(i,i+2)=='00';i+=2)s='1'+s;return s};
let SOL=0;async function solpx(){try{SOL=+(await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT')).json()).price}catch(e){}}
function feePct(mcapUsd){const m=mcapUsd/Math.max(1,SOL);if(m<420)return 0.0125;const c=0.0095-(Math.log(Math.min(m,98240)/420)/Math.log(98240/420))*(0.0095-0.0005);return 0.0025+Math.max(0.0005,c)}
const impact=(usd,liq)=>usd/Math.max(1,liq/2);

// ---------- strategies ----------
const BOTS=[];let id=0;const mk=(fam,P,X)=>BOTS.push({id:id++,name:`${fam}_${Object.values(P).join('_')}_${Object.values(X).join('_')}`.replace(/\./g,''),fam,P,X,cash:BANK,pos:{},n:0,wins:0,fees:0,cool:{}});
for(const d of [1,10,30])for(const h of [60,240,1440])for(const sl of [0.4,0.6])mk('grad_buy',{delay:d},{hold:h,sl});
for(const a of [60,180])for(const g of [0.2,0.5])for(const h of [720,2880])mk('grad_momo',{after:a,gain:g},{hold:h,sl:0.3,trail:0.3});
for(const a of [6,24])for(const v of [20e3,50e3])for(const h of [1440,4320])mk('survivor',{afterH:a,vol:v},{hold:h,sl:0.35,trail:0.35});
for(const dd of [0.5,0.7])for(const tp of [1.5,2])mk('dip',{dd},{hold:1440,sl:0.3,tp});
for(const a of [2,12])for(const tr of [0.25,0.4])mk('ath_break',{minAgeH:a},{hold:2880,sl:0.3,trail:tr});
for(const h of [720,1440])mk('liq_growth',{},{hold:h,sl:0.3,trail:0.3});
for(let r=0;r<20;r++)mk('random',{r,safe:r%2},{hold:[60,240,1440,2880][r%4],sl:0.5});

// ---------- tokens ----------
const TK=new Map();// mint58 -> {mint58,hex,sym,gT,meta,series[],high,miss}
function loadGrads(){const add=(hex,t,meta)=>{const m=b58(hex);if(!TK.has(m)&&now()-t<TRACK_H*36e5)TK.set(m,{mint58:m,hex,sym:meta?.sym||'?',gT:t,meta:meta||{},series:[],high:0,miss:0,checked:false})};
  try{for(const l of fs.readFileSync(GF,'utf8').trim().split('\n')){if(!l)continue;const g=JSON.parse(l);add(g.mint,g.t,g)}}catch(e){}
  if(!loaded){loaded=1;for(const dir of ['rec']){const p=path.join(D,'..','pump3',dir);if(!fs.existsSync(p))continue;
    for(const f of fs.readdirSync(p).filter(f=>f.endsWith('.gz'))){try{const out=cp.execSync(`zcat ${path.join(p,f)} 2>/dev/null || true`,{maxBuffer:1e9}).toString();
      for(const l of out.split('\n')){if(!l.includes('"done"'))continue;try{const [t,,ev]=JSON.parse(l);for(const e of ev)if(e.k=='done')add(e.mint,t,{seeded:1})}catch(e){}}}catch(e){}}}}}
let loaded=0;
const SF=path.join(D,'state.json');
function save(){try{fs.writeFileSync(SF+'.tmp',JSON.stringify({saved:now(),bots:BOTS,tokens:[...TK.values()].map(t=>({...t,series:t.series.slice(-300)}))}));fs.renameSync(SF+'.tmp',SF)}catch(e){log('save err '+e.message)}}
function restore(){if(!fs.existsSync(SF))return;try{const s=JSON.parse(fs.readFileSync(SF));const byName=new Map(s.bots.map(b=>[b.name,b]));for(const B of BOTS){const o=byName.get(B.name);if(o)Object.assign(B,{cash:o.cash,pos:o.pos,n:o.n,wins:o.wins,fees:o.fees,cool:o.cool||{}})}
  for(const t of s.tokens)TK.set(t.mint58,t);loaded=1;log(`RESTORED ${BOTS.length} bots ${TK.size} tokens down ${((now()-s.saved)/1e3).toFixed(0)}s`)}catch(e){log('restore failed '+e.message)}}

// ---------- execution: decide now, fill at next poll ----------
const Q=[];
function want(B,t,why){if(B.pos[t.mint58]||Q.some(q=>q.B===B&&q.m===t.mint58)||Object.keys(B.pos).length>=MAXOPEN||B.cash<SIZE+(TX_SOL+ATA)*SOL||(B.cool[t.mint58]&&now()-B.cool[t.mint58]<6*36e5))return;
  const safeReq=B.fam!=='random'||B.P.safe;if(safeReq&&risky(t))return;Q.push({type:'buy',B,m:t.mint58,why,risk:risky(t)})}
function exit(B,m,why){if(Q.some(q=>q.B===B&&q.m===m&&q.type=='sell'))return;Q.push({type:'sell',B,m,why})}
function risky(t){const s=t.series.at(-1);if(!s)return'nodata';const r=t.meta?.risk;if(r)return r;if(s[2]<10e3)return'lowliq';if(s[3]/Math.max(1,s[2])>20)return'thinliq';return null}
function fill(){for(const q of Q.splice(0)){const t=TK.get(q.m),s=t?.series.at(-1);const B=q.B;
  if(q.type=='buy'){if(!s||now()-s[0]>120e3)continue;const fee=feePct(s[3]),px=s[1]*(1+impact(SIZE,s[2])),tx=(TX_SOL)*SOL;
    B.cash-=SIZE+tx+ATA*SOL;B.fees+=SIZE*fee+tx;B.pos[q.m]={tk:SIZE*(1-fee)/px,cost:SIZE+tx,t:now(),entry:px,peak:s[1],why:q.why,risk:q.risk||''}}
  else{const p=B.pos[q.m];if(!p)continue;let px,stale=!s||now()-s[0]>30*6e4;px=stale?(t?.series.at(-1)?.[1]||0)*0.5:s[1];const liq=s?.[2]||1,val=p.tk*px*(1-impact(p.tk*px,liq)),fee=feePct(s?.[3]||0),tx=TX_SOL*SOL;
    const got=val*(1-fee)-tx;B.cash+=got+ATA*SOL;B.fees+=val*fee+tx;const pnl=got-p.cost;B.n++;if(pnl>0)B.wins++;B.cool[q.m]=now();delete B.pos[q.m];
    fs.appendFileSync(path.join(D,'trades2.csv'),[new Date().toISOString(),new Date(p.t).toISOString(),t?.hex||q.m,B.name,B.fam,B.P.safe?1:0,p.risk,(t?.sym||'?').replace(/[,\n]/g,' '),q.why+(stale?'_stale':''),(pnl/p.cost*100).toFixed(2),pnl.toFixed(3),Math.round((now()-p.t)/1e3)].join(',')+'\n')}}}

// ---------- signals ----------
function signals(){const nowT=now();for(const t of TK.values()){const S=t.series;if(!S.length||!t.valid)continue;const s=S.at(-1);if(nowT-s[0]>120e3)continue;const ageM=(nowT-(t.validT||t.gT))/6e4,gp=S[0][1];
  const ago=min=>{for(let i=S.length-1;i>=0;i--)if(S[i][0]<=nowT-min*6e4)return S[i];return null};
  for(const B of BOTS){const P=B.P,p=B.pos[t.mint58];
    if(p){const r=s[1]/p.entry;p.peak=Math.max(p.peak,s[1]);const X=B.X;if(r<=1-X.sl)exit(B,t.mint58,'sl');else if(X.tp&&r>=X.tp)exit(B,t.mint58,'tp');else if(X.trail&&r>1.1&&s[1]<=p.peak*(1-X.trail))exit(B,t.mint58,'trail');else if((nowT-p.t)/6e4>=X.hold)exit(B,t.mint58,'time');continue}
    switch(B.fam){
      case'grad_buy':if(ageM>=P.delay&&ageM<P.delay+3)want(B,t,'grad');break;
      case'grad_momo':if(ageM>=P.after&&ageM<P.after+5&&s[1]>=gp*(1+P.gain)&&s[6]>=s[7])want(B,t,'momo');break;
      case'survivor':if(ageM>=P.afterH*60&&ageM<P.afterH*60+10&&s[3]>=(S[0][3]||0)&&s[4]>=P.vol)want(B,t,'survivor');break;
      case'dip':if(ageM>60&&s[1]<=t.high*(1-P.dd)){const a=ago(2),b=ago(4);if(a&&b&&s[1]>a[1]&&a[1]>b[1]&&s[6]>s[7])want(B,t,'dip')}break;
      case'ath_break':if(ageM>=P.minAgeH*60&&s[1]>=t.high*0.999){const low=Math.min(...S.slice(-120).map(x=>x[1]));if(low<=t.high*0.7&&s[4]>=10e3)want(B,t,'ath')}break;
      case'liq_growth':{const a=ago(60);if(a&&s[2]>=a[2]*1.5&&s[1]>a[1]&&ageM>60)want(B,t,'liq')}break;
      case'random':if(Math.random()<0.002)want(B,t,'rnd');break}}}}

// ---------- polling ----------
async function poll(){await solpx();loadGrads();const list=[...TK.values()].filter(t=>now()-t.gT<TRACK_H*36e5||Object.values(BOTS).some(B=>B.pos[t.mint58]));
  for(let i=0;i<list.length;i+=30){const chunk=list.slice(i,i+30);let r=null;for(let a=0;a<3&&!r;a++){try{const x=await fetch('https://api.dexscreener.com/tokens/v1/solana/'+chunk.map(t=>t.mint58).join(','));if(x.ok)r=await x.json()}catch(e){}if(!r)await new Promise(z=>setTimeout(z,2000))}
    const by={};for(const p of r||[]){if(p.chainId!='solana')continue;const a=p.baseToken?.address;if(!a)continue;const cur=by[a];if(!cur||(p.dexId=='pumpswap'&&cur.dexId!='pumpswap')||((p.dexId==cur.dexId)&&(p.liquidity?.usd||0)>(cur.liquidity?.usd||0)))by[a]=p}
    for(const t of chunk){const p=by[t.mint58];if(!p||!p.priceUsd){t.miss++;continue}if(!t.valid){const ok=p.dexId=='pumpswap'&&(p.liquidity?.usd||0)>=5000;if(ok){t.valid=true;t.validT=now();log(`verified real PumpSwap pool ${Math.round(p.liquidity.usd)}: ${t.mint58}`)}else if(!t.rejected&&now()-t.gT>60*6e4){t.rejected=true;log(`not a real graduation after 60 min (dex ${p.dexId}, liq ${Math.round(p.liquidity?.usd||0)}): ${t.mint58}`)}}t.miss=0;
      const s=[now(),+p.priceUsd,p.liquidity?.usd||0,p.marketCap||p.fdv||0,p.volume?.h1||0,p.priceChange?.h1||0,p.txns?.h1?.buys||0,p.txns?.h1?.sells||0];
      t.series.push(s);if(t.series.length>4400)t.series.shift();t.high=Math.max(t.high,s[1]);t.sym=p.baseToken.symbol||t.sym;
      fs.appendFileSync(path.join(SER,t.mint58+'.jsonl'),JSON.stringify(s)+'\n')}
    await new Promise(z=>setTimeout(z,400))}
  fill();signals();report()}
function report(){const fam={};let tot=0;const rows=BOTS.map(B=>{const e=B.cash+Object.entries(B.pos).reduce((a,[m,p])=>{const s=TK.get(m)?.series.at(-1);return a+(s?p.tk*s[1]*(1-feePct(s[3])):0)+ATA*SOL},0);tot+=e;const f=fam[B.fam]??={n:0,e:0,tr:0,w:0,fees:0,open:0};f.n++;f.e+=e;f.tr+=B.n;f.w+=B.wins;f.fees+=B.fees;f.open+=Object.keys(B.pos).length;return{name:B.name,fam:B.fam,e,n:B.n}});
  const tracked=[...TK.values()].filter(t=>now()-t.gT<TRACK_H*36e5),live=tracked.filter(t=>t.series.length&&now()-t.series.at(-1)[0]<180e3);
  const L=[`POST-GRAD ARENA (PumpSwap, hours-days) | ${new Date().toISOString().slice(0,16)} UTC | SOL $${SOL} | tracked ${tracked.length} graduated coins (${tracked.filter(t=>t.valid).length} verified real PumpSwap pools) (${live.length} with live price) | fills at next 60s poll, tiered fee, pool impact, tx+ATA`,
    `$${BANK} per bot, $${SIZE}/trade, max ${MAXOPEN} open | $1000 split across all ${BOTS.length} bots -> $${(1000*tot/(BOTS.length*BANK)).toFixed(0)}`,'','FAMILY       bots  $1000->   trades win%  open  fees$'];
  for(const [k,f] of Object.entries(fam).sort((a,b)=>b[1].e/b[1].n-a[1].e/a[1].n))L.push(`${k.padEnd(12)} ${String(f.n).padStart(4)}  $${(1000*f.e/(f.n*BANK)).toFixed(0).padStart(5)}   ${String(f.tr).padStart(6)} ${(f.tr?f.w/f.tr*100:0).toFixed(0).padStart(4)}  ${String(f.open).padStart(4)}  ${f.fees.toFixed(2)}`);
  L.push('','Judge (per coin stats): see postgrad/judge.txt');fs.writeFileSync(path.join(D,'pg_arena.txt'),L.join('\n'))}
(async()=>{await solpx();if(!fs.existsSync(path.join(D,'trades2.csv')))fs.writeFileSync(path.join(D,'trades2.csv'),'time,entry,mint,bot,family,safe,risk,token,why,ret%,pnl$,holdSec\n');
  restore();loadGrads();log(`start: ${BOTS.length} bots, ${TK.size} graduated coins loaded`);const loop=async()=>{const t0=now();try{await poll()}catch(e){log("poll err "+e.message)}setTimeout(loop,Math.max(5e3,60e3-(now()-t0)))};loop();setInterval(save,60e3);
  for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{save();process.exit(0)})})();
