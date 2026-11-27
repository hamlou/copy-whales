// Solana DEX meme backtest on GeckoTerminal 5m candles. node memebt.js [fetch|sim]
const fs=require('fs'),path=require('path'),G='https://api.geckoterminal.com/api/v2/networks/solana',CF=path.join(__dirname,'gt_cache.json');
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),iso=t=>new Date(t*1e3).toISOString().slice(5,16).replace('T',' ');
const FEE=0.02,SIZE=10,START=100,MAXOPEN=6,COOL=24;
async function get(u){for(let k=0;k<5;k++){try{const r=await fetch(G+u);if(r.ok){await sleep(2200);return await r.json()}if(r.status==429)await sleep(30000)}catch(e){}await sleep(3000)}return null}
async function fetchAll(){const pools=new Map(),add=(j,src)=>{for(const p of j?.data||[]){const a=p.attributes;if(+a.fdv_usd>5e8)continue;pools.set(a.address,{name:a.name,src,created:a.pool_created_at})}};
  for(let pg=1;pg<=5;pg++){add(await get(`/trending_pools?duration=24h&page=${pg}`),'trending');add(await get(`/pools?sort=h24_tx_count_desc&page=${pg}`),'toptx');add(await get(`/new_pools?page=${pg}`),'new')}
  for(let pg=1;pg<=5;pg++)add(await get(`/trending_pools?duration=6h&page=${pg}`),'trending6h');
  console.log('pools',pools.size);const out={};let n=0;
  for(const [a,p] of pools){const j=await get(`/pools/${a}/ohlcv/minute?aggregate=5&limit=1000&currency=usd`);const l=j?.data?.attributes?.ohlcv_list;
    if(l&&l.length>=30)out[a]={...p,b:l.map(x=>({t:x[0],o:x[1],h:x[2],l:x[3],c:x[4],v:x[5]})).reverse()};if(++n%20==0)console.log(n);}
  fs.writeFileSync(CF,JSON.stringify(out));console.log('saved',Object.keys(out).length)}

const ret=(b,i,n)=>i>=n?b[i].c/b[i-n].c-1:0,avgv=(b,i,n)=>{let s=0;for(let j=Math.max(0,i-n);j<i;j++)s+=b[j].v;return s/Math.min(n,i||1)};
const sumv=(b,i,n)=>{let s=0;for(let j=Math.max(0,i-n+1);j<=i;j++)s+=b[j].v;return s};
const hi=(b,i,n)=>Math.max(...b.slice(Math.max(0,i-n),i+1).map(x=>x.h));
const green=(b,i)=>b[i].c>b[i].o;
const ST={
  momentum:{entry:(b,i)=>ret(b,i,1)>=0.05&&b[i].v>=5e3&&b[i].v>=3*avgv(b,i,12),tp:0.5,sl:-0.25,max:6},
  momentum_v2:{entry:(b,i)=>ret(b,i,1)>=0.05&&b[i].v>=5e3&&b[i].v>=3*avgv(b,i,12)&&green(b,i-1)&&ret(b,i,12)>0&&ret(b,i,12)<1&&ret(b,i,72)<3&&i>=72,tp1:0.3,trail:0.2,sl:-0.2,max:24},
  runner:{entry:(b,i)=>ret(b,i,12)>=0.1&&ret(b,i,12)<=0.8&&ret(b,i,72)>0&&sumv(b,i,12)>=5e4&&i>=72,tp1:0.4,trail:0.2,sl:-0.2,max:48},
  dip:{entry:(b,i)=>i>=72&&b[i].c<=hi(b,i,24)*0.75&&green(b,i)&&b[i].v>=2*avgv(b,i,12)&&sumv(b,i,288)>=2e5,tp:0.2,sl:-0.15,max:36},
  random:{entry:(b,i)=>b[i].v>=5e3&&Math.random()<0.004,tp:0.5,sl:-0.25,max:6},
};
function sim(){const D=JSON.parse(fs.readFileSync(CF)),ev=[];
  for(const [a,p] of Object.entries(D))p.b.forEach((x,i)=>ev.push([x.t,a,i]));ev.sort((x,y)=>x[0]-y[0]);
  const mid=ev[ev.length>>1][0],res={};
  for(const k in ST){const S=ST[k];let runs=[];
    for(let r=0;r<(k=='random'?20:1);r++){const P={cash:START,pos:{},cool:{},tr:[],peak:START,mdd:0,mideq:null},last={};
      const eq=()=>P.cash+Object.entries(P.pos).reduce((s,[a,x])=>s+x.q*(last[a]??x.e),0);
      for(const [t,a,i] of ev){const b=D[a].b,x=b[i],s=P.pos[a];last[a]=x.c;
        if(s){s.n++;let px=null,why;const lo=x.l/s.e-1,hh=x.h/s.e-1;
          if(lo<=S.sl){px=Math.min(x.o,s.e*(1+S.sl));why='sl'}
          else if(S.tp&&hh>=S.tp){px=s.e*(1+S.tp);why='tp'}
          else{if(S.tp1&&!s.half&&hh>=S.tp1){const q=s.q/2;P.cash+=q*s.e*(1+S.tp1)*(1-FEE);s.got+=q*s.e*(1+S.tp1)*(1-FEE);s.q-=q;s.half=1;s.pk=x.h}
            if(s.half){s.pk=Math.max(s.pk,x.h);if(x.l<=s.pk*(1-S.trail)){px=Math.min(x.o,s.pk*(1-S.trail));why='trail'}}
            if(!px&&s.n>=S.max){px=x.c;why='time'}}
          if(px){const got=s.q*px*(1-FEE);P.cash+=got;s.got+=got;P.tr.push({pnl:s.got-SIZE,why,name:D[a].name});delete P.pos[a];P.cool[a]=i}}
        else if(i>=13&&Object.keys(P.pos).length<MAXOPEN&&P.cash>=SIZE&&(P.cool[a]==null||i-P.cool[a]>COOL)&&S.entry(b,i)){P.cash-=SIZE;P.pos[a]={q:SIZE*(1-FEE)/x.c,e:x.c,n:0,got:0}}
        if(t>=mid&&P.mideq==null)P.mideq=eq();const e=eq();P.peak=Math.max(P.peak,e);P.mdd=Math.max(P.mdd,(P.peak-e)/P.peak)}
      const e=eq(),T=P.tr,w=T.filter(x=>x.pnl>0),gw=w.reduce((s,x)=>s+x.pnl,0),gl=-T.filter(x=>x.pnl<=0).reduce((s,x)=>s+x.pnl,0);
      runs.push({ret:(e/START-1)*100,h1:(P.mideq/START-1)*100,h2:(e/P.mideq-1)*100,mdd:P.mdd*100,trades:T.length,win:T.length?w.length/T.length*100:0,pf:gl?gw/gl:0,
        best:T.sort((x,y)=>y.pnl-x.pnl).slice(0,3).map(x=>x.name+' $'+x.pnl.toFixed(1))})}
    const avg=f=>+(runs.reduce((s,x)=>s+x[f],0)/runs.length).toFixed(1);
    res[k]={ret:avg('ret'),h1:avg('h1'),h2:avg('h2'),mdd:avg('mdd'),trades:avg('trades'),win:avg('win'),pf:+(runs.reduce((s,x)=>s+x.pf,0)/runs.length).toFixed(2),best:runs[0].best,...(k=='random'?{runs:20,worst:+Math.min(...runs.map(x=>x.ret)).toFixed(1),bestRun:+Math.max(...runs.map(x=>x.ret)).toFixed(1)}:{})}}
  const out={pools:Object.keys(D).length,period:iso(ev[0][0])+' -> '+iso(ev.at(-1)[0])+' UTC',cost:'2%/side',res};
  fs.writeFileSync(path.join(__dirname,'memebt.json'),JSON.stringify(out,null,1));console.log(JSON.stringify(out,null,1))}
(process.argv[2]=='sim'?Promise.resolve(sim()):fetchAll().then(sim)).catch(e=>{console.error(e);process.exit(1)});
