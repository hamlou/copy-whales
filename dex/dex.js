const fs=require('fs'),path=require('path');
const D=__dirname,ST=path.join(D,'state.json'),API='https://api.dexscreener.com';
const START=100,SIZE=10,MAXOPEN=6,FEE=0.01,COOLDOWN=2*3600e3;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const iso=t=>new Date(t).toISOString().slice(5,16).replace('T',' ');
const log=m=>fs.appendFileSync(path.join(D,'trades.log'),iso(Date.now())+' '+m+'\n');
async function get(u){for(let k=0;k<4;k++){try{const r=await fetch(API+u);if(r.ok)return await r.json();if(r.status==429)await sleep(15000)}catch(e){}await sleep(2000)}return null}

const ageMin=p=>(Date.now()-(p.pairCreatedAt||Date.now()))/6e4;
const bs=(p,w)=>{const t=p.txns?.[w]||{};return(t.buys||0)/Math.max(1,t.sells||0)};
const pc=(p,w)=>p.priceChange?.[w]??0, vol=(p,w)=>p.volume?.[w]??0, liq=p=>p.liquidity?.usd??0;

const STRATS={
  momentum:{desc:'new pair 10m-24h, buy pressure m5>=1.6x, vol m5>=5k, rising',
    entry:p=>{const a=ageMin(p);return a>10&&a<1440&&liq(p)>=20e3&&p.marketCap>=50e3&&p.marketCap<=5e6&&bs(p,'m5')>=1.6&&(p.txns?.m5?.buys||0)>=20&&vol(p,'m5')>=5e3&&pc(p,'m5')>=2&&pc(p,'m5')<=30&&pc(p,'h1')>0},
    tp:0.5,sl:-0.25,maxMin:30},
  runner:{desc:'trending h1>+10%, h6>0, liq>=50k, vol h1>=50k; half off +40%, trail 20%',
    entry:p=>liq(p)>=50e3&&pc(p,'h1')>=10&&pc(p,'h1')<=80&&pc(p,'h6')>0&&vol(p,'h1')>=50e3&&bs(p,'h1')>=1.1&&ageMin(p)>60,
    tp1:0.4,trail:0.2,sl:-0.2,maxMin:240},
  dip:{desc:'established (>24h, liq>=100k, vol24>=500k) dumped h1<-10% now bouncing m5>0',
    entry:p=>ageMin(p)>1440&&liq(p)>=100e3&&vol(p,'h24')>=500e3&&pc(p,'h1')<=-10&&pc(p,'m5')>0&&bs(p,'m5')>=1.2,
    tp:0.2,sl:-0.15,maxMin:180},
  momentum_v2:{desc:'v2: momentum + RugCheck safe + not already >100% h1/ >300% h6; half off +30%, trail 20%, sl -20%',safe:1,
    entry:p=>{const a=ageMin(p);return a>30&&a<2880&&liq(p)>=30e3&&p.marketCap>=80e3&&p.marketCap<=10e6&&bs(p,'m5')>=1.5&&(p.txns?.m5?.buys||0)>=25&&vol(p,'m5')>=8e3&&pc(p,'m5')>=2&&pc(p,'m5')<=25&&pc(p,'h1')>0&&pc(p,'h1')<100&&pc(p,'h6')<300&&liq(p)/p.marketCap>=0.08},
    tp1:0.3,trail:0.2,sl:-0.2,maxMin:120},
  random:{desc:'CONTROL: random coin w/ liq>=20k, same exits as momentum (luck baseline)',
    entry:p=>liq(p)>=20e3&&p.marketCap>=50e3&&Math.random()<0.03,tp:0.5,sl:-0.25,maxMin:30},
};

const slip=(amt,p)=>0.003+amt/Math.max(1,liq(p)/2);
const port=()=>({cash:START,pos:{},closed:[],cool:{},peak:START,mdd:0});
const eqOf=P=>P.cash+Object.values(P.pos).reduce((a,s)=>a+s.qty*s.last*(liq({liquidity:{usd:s.liq}})<1e3?0.05:1),0);

function buy(P,k,p){const amt=Math.min(SIZE,P.cash);if(amt<5)return;const px=+p.priceUsd*(1+slip(amt,p));
  P.cash-=amt;P.pos[p.baseToken.address]={sym:p.baseToken.symbol,qty:amt*(1-FEE)/px,entry:px,cost:amt,t:Date.now(),last:+p.priceUsd,hi:+p.priceUsd,liq:liq(p),half:false,url:p.url,got:0};
  log(`BUY  ${k.padEnd(8)} ${p.baseToken.symbol} @${p.priceUsd} liq $${Math.round(liq(p))} mc $${Math.round(p.marketCap)}`)}
function sell(P,k,a,frac,why,p){const s=P.pos[a],q=s.qty*frac,dead=s.liq<1e3;
  const px=dead?s.last*0.05:s.last*(1-slip(q*s.last,p||{liquidity:{usd:s.liq}}));const got=q*px*(1-FEE);
  P.cash+=got;s.qty-=q;s.got+=got;
  if(frac>=1||s.qty<=0){const pnl=s.got-s.cost;P.closed.push({sym:s.sym,pnl,ret:pnl/s.cost,why,min:Math.round((Date.now()-s.t)/6e4)});P.cool[a]=Date.now();delete P.pos[a];
    log(`SELL ${k.padEnd(8)} ${s.sym} ${why} ${(pnl/s.cost*100).toFixed(1)}% $${pnl.toFixed(2)}`)}
  else log(`HALF ${k.padEnd(8)} ${s.sym} ${why}`)}

function manage(P,k,a,p){const S=STRATS[k],s=P.pos[a];
  if(p){s.last=+p.priceUsd;s.liq=liq(p)}else s.miss=(s.miss||0)+1;
  s.hi=Math.max(s.hi,s.last);const r=s.last/s.entry-1,m=(Date.now()-s.t)/6e4;
  if(s.liq<1e3||s.miss>=10)return sell(P,k,a,1,'RUG',p);
  if(r<=S.sl)return sell(P,k,a,1,'sl',p);
  if(S.tp&&r>=S.tp)return sell(P,k,a,1,'tp',p);
  if(S.tp1&&!s.half&&r>=S.tp1){s.half=true;sell(P,k,a,0.5,'tp1',p);s.hi=s.last}
  if(S.trail&&s.half&&s.last<=s.hi*(1-S.trail))return sell(P,k,a,1,'trail',p);
  if(m>=S.maxMin)return sell(P,k,a,1,'time',p)}

function stats(P){const T=P.closed,w=T.filter(x=>x.pnl>0),gw=w.reduce((a,x)=>a+x.pnl,0),gl=-T.filter(x=>x.pnl<=0).reduce((a,x)=>a+x.pnl,0),e=eqOf(P);
  return{e,ret:(e/START-1)*100,n:T.length,win:T.length?w.length/T.length*100:0,pf:gl?gw/gl:(gw?99:0),rugs:T.filter(x=>x.why=='RUG').length,best:T.reduce((a,x)=>Math.max(a,x.ret),0)*100}}
function report(S){
  const L=[`DEX MEMEBOT (Solana, DexScreener) PAPER | start ${iso(S.start)} UTC | now ${iso(Date.now())} | scanned ${S.seen} pairs`,
    `Each strategy own $${START}, $${SIZE}/trade, max ${MAXOPEN} open, cost ${FEE*100}% bot fee/side + 0.3% + price impact`,''];
  for(const k in STRATS){const P=S.ports[k],t=stats(P);
    L.push(`${k.padEnd(9)} $${t.e.toFixed(2).padStart(7)} ${(t.ret>=0?'+':'')+t.ret.toFixed(2)}%  maxDD ${(P.mdd*100).toFixed(1)}%  trades ${t.n}  win ${t.win.toFixed(0)}%  PF ${t.pf.toFixed(2)}  rugs ${t.rugs}  best +${t.best.toFixed(0)}%  open ${Object.keys(P.pos).length}`);
    L.push(`          ${STRATS[k].desc}`)}
  L.push('','Open positions:');for(const k in STRATS)for(const s of Object.values(S.ports[k].pos))L.push(`  ${k.padEnd(8)} ${s.sym.padEnd(10)} ${((s.last/s.entry-1)*100).toFixed(1)}%  ${s.url}`);
  fs.writeFileSync(path.join(D,'summary.txt'),L.join('\n'))}

const RC={};
async function safe(mint){if(RC[mint]!=null)return RC[mint];try{const r=await fetch(`https://api.rugcheck.xyz/v1/tokens/${mint}/report/summary`);if(!r.ok)return false;const j=await r.json();
  const bad=(j.risks||[]).some(x=>x.level=='danger'||/mint authority|freeze authority|top 10 holders|single holder|creator history/i.test(x.name));
  RC[mint]=!bad&&(j.score_normalised??99)<=30;log(`RUGCHECK ${mint.slice(0,6)} score ${j.score_normalised} ${RC[mint]?'OK':'REJECT '+(j.risks||[]).map(x=>x.name).join('|')}`);await sleep(1100);return RC[mint]}catch(e){return false}}
async function pairs(addrs){const out={};for(let i=0;i<addrs.length;i+=30){const r=await get('/tokens/v1/solana/'+addrs.slice(i,i+30).join(','));
  for(const p of r||[]){if(p.chainId!='solana'||!p.priceUsd)continue;const a=p.baseToken.address;if(!out[a]||liq(p)>liq(out[a]))out[a]=p}await sleep(250)}return out}

async function main(){
  let S=fs.existsSync(ST)?JSON.parse(fs.readFileSync(ST)):{start:Date.now(),seen:0,ports:{}};
  for(const k in STRATS)S.ports[k]??=port();
  const seen=new Set();let tick=0;
  while(true){try{
    let cand=[];
    if(Date.now()-(S.lastTick||Date.now())>120e3)log(`GAP ${Math.round((Date.now()-S.lastTick)/6e4)} min offline (PC asleep?) - positions unmanaged`);S.lastTick=Date.now();
    if(tick%3==0){for(const u of['/token-profiles/latest/v1','/token-boosts/latest/v1','/token-boosts/top/v1']){const r=await get(u);for(const x of r||[])if(x.chainId=='solana')cand.push(x.tokenAddress)}
      const r=await get('/latest/dex/search?q=pump');for(const p of r?.pairs||[])if(p.chainId=='solana')cand.push(p.baseToken.address)}
    const open=[...new Set(Object.values(S.ports).flatMap(P=>Object.keys(P.pos)))];
    cand=[...new Set(cand)];const data=await pairs([...new Set([...open,...cand])]);
    for(const a of cand)if(!seen.has(a)){seen.add(a);S.seen++}
    for(const k in STRATS){const P=S.ports[k];
      for(const a of Object.keys(P.pos))manage(P,k,a,data[a]);
      if(eqOf(P)<START*0.6)continue;
      for(const a of cand){const p=data[a];if(!p||P.pos[a]||Object.keys(P.pos).length>=MAXOPEN)continue;if(Date.now()-(P.cool[a]||0)<COOLDOWN)continue;if(STRATS[k].entry(p)&&(!STRATS[k].safe||await safe(a)))buy(P,k,p)}
      const e=eqOf(P);P.peak=Math.max(P.peak,e);P.mdd=Math.max(P.mdd,(P.peak-e)/P.peak)}
    fs.writeFileSync(ST,JSON.stringify(S));report(S);
    if(tick%15==0)fs.appendFileSync(path.join(D,'equity.csv'),iso(Date.now())+','+Object.keys(STRATS).map(k=>eqOf(S.ports[k]).toFixed(2)).join(',')+'\n');
  }catch(e){fs.appendFileSync(path.join(D,'errors.log'),iso(Date.now())+' '+e.stack+'\n')}
  tick++;await sleep(10000)}
}
main();
