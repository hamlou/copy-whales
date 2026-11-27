// Walk-forward research: strategies x context gating (trend/vol regime + session/weekday/month-turn), learned only from PAST trades.
const fs=require('fs'),path=require('path');
const SYMS=(process.argv[2]||'BTC,ETH,SOL,BNB,XRP,DOGE,SHIB,PEPE,FLOKI,BONK,WIF').split(',');
const COST=+(process.env.COST||0.0015),FUNDH=0.0001/8,H=36e5,D=path.join(__dirname,'data');fs.mkdirSync(D,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function load(s){const f=path.join(D,s+'.json');let b=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):[];let st=b.length?b.at(-1)[0]+H:1500000000000;
  while(true){let k;for(let a=0;a<6;a++){try{const r=await fetch(`https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=1h&limit=1000&startTime=${st}`);if(r.ok){k=await r.json();break}}catch(e){}await sleep(3000)}
    if(!k||!k.length)break;b.push(...k.filter(x=>x[6]<Date.now()).map(x=>[x[0],+x[1],+x[2],+x[3],+x[4],+x[5]]));if(k.length<1000)break;st=k.at(-1)[0]+H;await sleep(80)}
  fs.writeFileSync(f,JSON.stringify(b));return b.map(x=>({t:x[0],o:x[1],h:x[2],l:x[3],c:x[4],v:x[5]}))}
const ema=(a,n)=>{const k=2/(n+1),r=[a[0]];for(let i=1;i<a.length;i++)r[i]=a[i]*k+r[i-1]*(1-k);return r};
const sma=(a,n)=>{const r=[];let s=0;for(let i=0;i<a.length;i++){s+=a[i];if(i>=n)s-=a[i-n];r[i]=i<n-1?NaN:s/n}return r};
const rmax=(a,n)=>a.map((_,i)=>i<n?NaN:Math.max(...a.slice(i-n,i))),rmin=(a,n)=>a.map((_,i)=>i<n?NaN:Math.min(...a.slice(i-n,i)));
function rsi(c,n){const r=[NaN];let g=0,l=0;for(let i=1;i<c.length;i++){const d=c[i]-c[i-1],u=Math.max(d,0),w=Math.max(-d,0);if(i<=n){g+=u/n;l+=w/n}else{g=(g*(n-1)+u)/n;l=(l*(n-1)+w)/n}r[i]=i<n?NaN:l==0?100:100-100/(1+g/l)}return r}
function agg(b,h){const o=[];for(let i=0;i<b.length;i++){const x=b[i],k=Math.floor(x.t/(h*H));const L=o.at(-1);
  if(L&&L.k==k){L.h=Math.max(L.h,x.h);L.l=Math.min(L.l,x.l);L.c=x.c;L.v+=x.v;L.i=i}else o.push({k,t:x.t,o:x.o,h:x.h,l:x.l,c:x.c,v:x.v,i})}return o} // i = last 1h index

function context(b){const c=b.map(x=>x.c),e=ema(c,1200),r=c.map((x,i)=>i?Math.log(x/c[i-1])**2:0),v24=sma(r,24),v90=sma(r,2160);
  return b.map((x,i)=>{const d=new Date(x.t+H),hr=d.getUTCHours(),dow=d.getUTCDay(),dom=d.getUTCDate(),dim=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
    const vr=v90[i]?v24[i]/v90[i]:1;
    return{reg:(c[i]>e[i]?'up':'dn')+'-'+(vr<0.7?'calm':vr>1.4?'wild':'norm'),
      time:(hr<8?'asia':hr<14?'eu':hr<21?'us':'late')+'-'+(dow==0||dow==6?'wkend':'wkday'),
      tom:(dom<=3||dom>dim-2)?'tom':'mid'}})}

function mk(sym,b,iE,iX,side){const h=iX-iE;return{sym,iE,iX,tE:b[iE].t,tX:b[iX].t,side,ret:side*(b[iX].c/b[iE].c-1)-2*COST-(side<0?h*FUNDH:0)}}
function runs(sym,b,A,sig,exitF){const T=[];let pos=null;
  for(let j=1;j<A.length;j++){if(pos){if(exitF(j,pos)){T.push(mk(sym,b,A[pos.j].i,A[j].i,pos.side));pos=null}}
    if(!pos){const s=sig(j);if(s)pos={j,side:s}}}T.open=pos&&{iE:A[pos.j].i,side:pos.side};return T}
const STRATS={
  donch4h_L:(sym,b)=>{const A=agg(b,4),h=A.map(x=>x.h),l=A.map(x=>x.l),c=A.map(x=>x.c),hh=rmax(h,20),ll=rmin(l,10);return runs(sym,b,A,j=>c[j]>hh[j]?1:0,j=>c[j]<ll[j])},
  donch4h_S:(sym,b)=>{const A=agg(b,4),h=A.map(x=>x.h),l=A.map(x=>x.l),c=A.map(x=>x.c),ll=rmin(l,20),hh=rmax(h,10);return runs(sym,b,A,j=>c[j]<ll[j]?-1:0,j=>c[j]>hh[j])},
  donchD_L:(sym,b)=>{const A=agg(b,24),h=A.map(x=>x.h),l=A.map(x=>x.l),c=A.map(x=>x.c),hh=rmax(h,20),ll=rmin(l,10);return runs(sym,b,A,j=>c[j]>hh[j]?1:0,j=>c[j]<ll[j])},
  tsmomD_L:(sym,b)=>{const A=agg(b,24),c=A.map(x=>x.c);return runs(sym,b,A,j=>j>30&&c[j]>c[j-30]?1:0,j=>c[j]<=c[j-30])},
  tsmomD_S:(sym,b)=>{const A=agg(b,24),c=A.map(x=>x.c);return runs(sym,b,A,j=>j>30&&c[j]<c[j-30]?-1:0,j=>c[j]>=c[j-30])},
  ema4h_LS:(sym,b)=>{const A=agg(b,4),c=A.map(x=>x.c),f=ema(c,20),s=ema(c,50);return runs(sym,b,A,j=>j>60?(f[j]>s[j]?1:-1):0,(j,p)=>p.side>0?f[j]<s[j]:f[j]>s[j])},
  rsi2D_L:(sym,b)=>{const A=agg(b,24),c=A.map(x=>x.c),r=rsi(c,2),m200=sma(c,200),m5=sma(c,5);return runs(sym,b,A,j=>c[j]>m200[j]&&r[j]<10?1:0,j=>c[j]>m5[j])},
  rsi4h_L:(sym,b)=>{const A=agg(b,4),c=A.map(x=>x.c),r=rsi(c,2),m=sma(c,300),m5=sma(c,5);return runs(sym,b,A,j=>c[j]>m[j]&&r[j]<5?1:0,(j,p)=>c[j]>m5[j]||j-p.j>=12)},
  hold4h_L:(sym,b)=>{const A=agg(b,4);return runs(sym,b,A,j=>j>1?1:0,()=>true)}, // pure "be long this 4h block" -> lets gating test time/regime seasonality
  break1h_L:(sym,b)=>{const c=b.map(x=>x.c),v=b.map(x=>x.v),h=b.map(x=>x.h),hh=rmax(h,20),va=sma(v,20),A=b.map((x,i)=>({...x,i}));return runs(sym,b,A,j=>c[j]>hh[j]&&v[j]>1.5*va[j-1]?1:0,(j,p)=>j-p.j>=12||c[j]<c[A[p.j].i]*0.97)},
};
const GATES={none:()=>['all'],regime:x=>[x.reg],time:x=>[x.time],regime_time:x=>[x.reg,x.time],full:x=>[x.reg,x.time,x.tom]};
const MINN=30;
function walk(T,ctx,gate,t0,tEnd){const out=[],q=91*864e5;
  for(let a=t0;a<tEnd;a+=q){const tr=T.filter(x=>x.tX<a),st={};
    for(const x of tr)for(const k of GATES[gate](ctx[x.sym][x.iE])){(st[k]??={n:0,s:0});st[k].n++;st[k].s+=x.ret}
    for(const x of T)if(x.tE>=a&&x.tE<a+q&&x.tE<tEnd){if(GATES[gate](ctx[x.sym][x.iE]).every(k=>st[k]&&st[k].n>=MINN&&st[k].s/st[k].n>0))out.push(x)}}
  return out}
function perf(T,N,t0,tEnd){T=[...T].sort((a,b)=>a.tX-b.tX);let e=1,pk=1,dd=0;const yr={},daily=new Map();
  for(const x of T){const r=x.ret/N;e*=1+r;pk=Math.max(pk,e);dd=Math.max(dd,1-e/pk);const y=new Date(x.tX).getUTCFullYear();yr[y]=(yr[y]??1)*(1+r);daily.set(Math.floor(x.tX/864e5),e)}
  const days=(tEnd-t0)/864e5,dr=[];let prev=1;for(let d=Math.floor(t0/864e5);d<Math.floor(tEnd/864e5);d++){const v=daily.get(d)??prev;dr.push(v/prev-1);prev=v}
  const m=dr.reduce((a,b)=>a+b,0)/dr.length,sd=Math.sqrt(dr.reduce((a,b)=>a+(b-m)**2,0)/dr.length);
  const w=T.filter(x=>x.ret>0),gw=w.reduce((a,x)=>a+x.ret,0),gl=-T.filter(x=>x.ret<=0).reduce((a,x)=>a+x.ret,0);
  return{cagr:+((e**(365/days)-1)*100).toFixed(1),total:+((e-1)*100).toFixed(0),mdd:+(dd*100).toFixed(1),sharpe:+(sd?m/sd*Math.sqrt(365):0).toFixed(2),trades:T.length,win:T.length?+(w.length/T.length*100).toFixed(0):0,pf:gl?+(gw/gl).toFixed(2):0,
    years:Object.fromEntries(Object.entries(yr).map(([k,v])=>[k,+((v-1)*100).toFixed(0)]))}}

module.exports={load,context,STRATS,GATES,agg,ema,rmax,rmin,COST};
if(require.main===module)(async()=>{const B={},ctx={};for(const s of SYMS){B[s]=await load(s);ctx[s]=context(B[s]);console.error(s,B[s].length,'bars from',new Date(B[s][0].t).toISOString().slice(0,10))}
  const tStart=Math.min(...SYMS.map(s=>B[s][0].t)),t0=tStart+365*864e5,tEnd=Math.max(...SYMS.map(s=>B[s].at(-1).t)),N=SYMS.length;
  // buy & hold equal weight benchmark over the same OOS window
  const bh={};{let pk=1,dd=0,last=1;const p=Object.fromEntries(SYMS.map(s=>[s,0])),base={};
    for(let d=t0;d<tEnd;d+=864e5){let v=0;for(const s of SYMS){const b=B[s];while(p[s]<b.length-1&&b[p[s]+1].t<=d)p[s]++;if(b[0].t>d){v+=1;continue}base[s]??=b[p[s]].c;v+=b[p[s]].c/base[s]}
      v/=N;pk=Math.max(pk,v);dd=Math.max(dd,1-v/pk);last=v}
    bh.total=+((last-1)*100).toFixed(0);bh.cagr=+((last**(365/((tEnd-t0)/864e5))-1)*100).toFixed(1);bh.mdd=+(dd*100).toFixed(1)}
  const res={symbols:SYMS,oos:`${new Date(t0).toISOString().slice(0,10)} -> ${new Date(tEnd).toISOString().slice(0,10)}`,cost:'0.15%/side + short funding',buyhold:bh,rows:[]};
  for(const k in STRATS){const T=SYMS.flatMap(s=>STRATS[k](s,B[s]));
    for(const g in GATES){const P=perf(walk(T,ctx,g,t0,tEnd),N,t0,tEnd);res.rows.push({strat:k,gate:g,...P});console.error(k.padEnd(10),g.padEnd(12),JSON.stringify(P))}}
  // context table: which buckets are good historically (all trades, info only)
  const all=Object.keys(STRATS).flatMap(k=>SYMS.flatMap(s=>STRATS[k](s,B[s]).map(x=>({...x,k}))));
  const tab={};for(const x of all){const c=ctx[x.sym][x.iE];for(const key of [x.k+'|'+c.reg,x.k+'|'+c.time,x.k+'|'+c.tom]){(tab[key]??={n:0,s:0});tab[key].n++;tab[key].s+=x.ret}}
  res.buckets=Object.fromEntries(Object.entries(tab).map(([k,v])=>[k,{n:v.n,avg:+(v.s/v.n*100).toFixed(2)}]));
  fs.writeFileSync(path.join(__dirname,`research_${process.argv[3]||'all'}${process.env.COST?'_c'+process.env.COST:''}.json`),JSON.stringify(res,null,1));console.log('done')})();
