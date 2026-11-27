// ICT / SMC / SK mechanical backtest + live paper. 15m execution, 4h bias. Limit entries, SL/TP, 1% risk per trade, long+short (futures).
// node smc.js backtest [days]   |  node smc.js live
const fs=require('fs'),path=require('path'),DD=path.join(__dirname,'data15');fs.mkdirSync(DD,{recursive:true});
const SYMS=process.env.SYMS?process.env.SYMS.split(','):['BTC','ETH','SOL','BNB','XRP','DOGE','PEPE','WIF','BONK','SHIB','PAXG','EUR'],M15=9e5,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const FEES={futures:{mk:0.0002,tk:0.0007},normal:{mk:0.001,tk:0.0012},fx_broker:{mk:0.0001,tk:0.0002}},RISK=0.01,CAP=3;
async function load(s,days){const f=path.join(DD,s+'.json');let b=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):[];let st=b.length?b.at(-1)[0]+M15:Date.now()-days*864e5;
  while(true){let k;for(let a=0;a<6;a++){try{const r=await fetch(`https://api.binance.com/api/v3/klines?symbol=${s}USDT&interval=15m&limit=1000&startTime=${st}`);if(r.ok){k=await r.json();break}}catch(e){}await sleep(3000)}
    if(!k||!k.length)break;b.push(...k.filter(x=>x[6]<Date.now()).map(x=>[x[0],+x[1],+x[2],+x[3],+x[4]]));if(k.length<1000)break;st=k.at(-1)[0]+M15;await sleep(60)}
  fs.writeFileSync(f,JSON.stringify(b));return b.map(x=>({t:x[0],o:x[1],h:x[2],l:x[3],c:x[4]}))}
const ema=(a,n)=>{const k=2/(n+1),r=[a[0]];for(let i=1;i<a.length;i++)r[i]=a[i]*k+r[i-1]*(1-k);return r};
function prep(b){const n=b.length,tr=b.map((x,i)=>i?Math.max(x.h-x.l,Math.abs(x.h-b[i-1].c),Math.abs(x.l-b[i-1].c)):x.h-x.l),atr=[];
  for(let i=0;i<n;i++)atr[i]=i<14?tr.slice(0,i+1).reduce((a,y)=>a+y)/(i+1):(atr[i-1]*13+tr[i])/14;
  // 4h bias from completed 4h candles only
  const c4=[],bias=new Array(n).fill(0);let cur=null,e=null,k=2/51;
  for(let i=0;i<n;i++){const blk=Math.floor(b[i].t/144e5);if(cur!==null&&blk!==cur){e=e==null?b[i-1].c:b[i-1].c*k+e*(1-k);c4.push(b[i-1].c)}cur=blk;bias[i]=e==null||c4.length<50?0:(c4.at(-1)>e?1:-1)}
  // pivots confirmed with lag (no lookahead): swing at j confirmed at j+P
  const piv=P=>{const H=new Array(n).fill(null),L=new Array(n).fill(null);let lh=null,ll=null;
    for(let i=2*P;i<n;i++){const j=i-P;let isH=true,isL=true;for(let q=j-P;q<=j+P;q++){if(q==j)continue;if(b[q].h>=b[j].h)isH=false;if(b[q].l<=b[j].l)isL=false}
      if(isH)lh={p:b[j].h,j};if(isL)ll={p:b[j].l,j};H[i]=lh;L[i]=ll}return{H,L}};
  const day=b.map(x=>Math.floor(x.t/864e5)),hr=b.map(x=>new Date(x.t).getUTCHours()+new Date(x.t).getUTCMinutes()/60);
  // Asian range (00-06 UTC) and previous day high/low, known only after they complete
  const asia={},dhl={};for(let i=0;i<n;i++){const d=day[i];if(hr[i]<6){const a=asia[d]??={h:-1e99,l:1e99};a.h=Math.max(a.h,b[i].h);a.l=Math.min(a.l,b[i].l)}const x=dhl[d]??={h:-1e99,l:1e99};x.h=Math.max(x.h,b[i].h);x.l=Math.min(x.l,b[i].l)}
  return{b,atr,bias,p2:piv(2),p3:piv(3),p5:piv(5),day,hr,asia,dhl}}

// each strategy: (X,i,st) -> order {side,entry,sl,tp,exp} or null ; st = per-symbol scratch state
const kz=h=>(h>=7&&h<10)||(h>=13.5&&h<16);
const STRATS={
  ict_silverbullet:(X,i,st,biasOn)=>{const {b,hr,day,asia,p2}=X,d=day[i];if(!kz(hr[i])||hr[i]<6)return null;const A=asia[d];if(!A)return null;
    st.d!==d&&(st.d=d,st.sweptL=null,st.sweptH=null,st.done=false);if(st.done)return null;
    if(b[i].l<A.l)st.sweptL=Math.min(st.sweptL??1e99,b[i].l);if(b[i].h>A.h)st.sweptH=Math.max(st.sweptH??-1e99,b[i].h);
    const sh=p2.H[i],sl=p2.L[i];
    if(st.sweptL&&sh&&b[i].c>sh.p&&b[i].l>b[i-2].h&&(!biasOn||X.bias[i]>=0)){st.done=true;const en=(b[i].l+b[i-2].h)/2,s=st.sweptL*0.9995;return{side:1,entry:en,sl:s,tp:en+2*(en-s),exp:8}}
    if(st.sweptH&&sl&&b[i].c<sl.p&&b[i].h<b[i-2].l&&(!biasOn||X.bias[i]<=0)){st.done=true;const en=(b[i].h+b[i-2].l)/2,s=st.sweptH*1.0005;return{side:-1,entry:en,sl:s,tp:en-2*(s-en),exp:8}}
    return null},
  smc_ob_bos:(X,i,st)=>{const {b,bias,p3,atr}=X,sh=p3.H[i],sl=p3.L[i];if(!bias[i])return null;
    if(bias[i]>0&&sh&&b[i].c>sh.p&&b[i-1].c<=sh.p&&st.last!==sh.j){st.last=sh.j;for(let q=i-1;q>Math.max(sh.j-20,0);q--)if(b[q].c<b[q].o){const en=b[q].h,s=b[q].l-0.1*atr[i];if(en>=b[i].c||en-s<=0)return null;return{side:1,entry:en,sl:s,tp:en+2*(en-s),exp:24}}}
    if(bias[i]<0&&sl&&b[i].c<sl.p&&b[i-1].c>=sl.p&&st.last!==sl.j){st.last=sl.j;for(let q=i-1;q>Math.max(sl.j-20,0);q--)if(b[q].c>b[q].o){const en=b[q].l,s=b[q].h+0.1*atr[i];if(en<=b[i].c||s-en<=0)return null;return{side:-1,entry:en,sl:s,tp:en-2*(s-en),exp:24}}}
    return null},
  fvg_trend:(X,i)=>{const {b,bias,atr}=X,body=Math.abs(b[i-1].c-b[i-1].o);if(body<1.5*atr[i-1])return null;
    if(bias[i]>0&&b[i].l>b[i-2].h&&b[i-1].c>b[i-1].o){const en=(b[i].l+b[i-2].h)/2,s=b[i-2].l;return{side:1,entry:en,sl:s,tp:en+2*(en-s),exp:12}}
    if(bias[i]<0&&b[i].h<b[i-2].l&&b[i-1].c<b[i-1].o){const en=(b[i].h+b[i-2].l)/2,s=b[i-2].h;return{side:-1,entry:en,sl:s,tp:en-2*(s-en),exp:12}}return null},
  sk_fib618:(X,i,st,ext)=>{const {b,bias,p5,atr}=X,H=p5.H[i],L=p5.L[i];if(!H||!L||!bias[i])return null;
    if(bias[i]>0&&H.j>L.j&&st.leg!=='u'+H.j){const Lg=H.p-L.p;if(Lg<4*atr[i])return null;st.leg='u'+H.j;const en=H.p-0.618*Lg,s=L.p-0.05*Lg;return{side:1,entry:en,sl:s,tp:ext?L.p+1.618*Lg:H.p,exp:48,cancelAbove:H.p}}
    if(bias[i]<0&&L.j>H.j&&st.leg!=='d'+L.j){const Lg=H.p-L.p;if(Lg<4*atr[i])return null;st.leg='d'+L.j;const en=L.p+0.618*Lg,s=H.p+0.05*Lg;return{side:-1,entry:en,sl:s,tp:ext?H.p-1.618*Lg:L.p,exp:48,cancelBelow:L.p}}return null},
  turtle_soup_pdh:(X,i,st)=>{const {b,day,dhl}=X,P=dhl[day[i]-1];if(!P||st.d===day[i])return null;
    if(b[i].h>P.h&&b[i].c<P.h){st.d=day[i];const en=b[i].c,s=b[i].h*1.0005;return{side:-1,entry:en,sl:s,tp:en-2*(s-en),exp:1,mkt:1}}
    if(b[i].l<P.l&&b[i].c>P.l){st.d=day[i];const en=b[i].c,s=b[i].l*0.9995;return{side:1,entry:en,sl:s,tp:en+2*(en-s),exp:1,mkt:1}}return null},
};
const VARIANTS={ict_silverbullet:[STRATS.ict_silverbullet,false],ict_silverbullet_bias:[STRATS.ict_silverbullet,true],smc_ob_bos:[STRATS.smc_ob_bos],fvg_trend:[STRATS.fvg_trend],sk_fib_tp0:[STRATS.sk_fib618,false],sk_fib_tp1618:[STRATS.sk_fib618,true],turtle_soup_pdh:[STRATS.turtle_soup_pdh]};

function trades(X,fn,arg,fromT=0){const {b}=X,T=[],st={};let pend=null,pos=null;
  for(let i=60;i<b.length;i++){const x=b[i];
    if(pos){const L=pos.side>0;let ex=null,why;
      if(L?x.l<=pos.sl:x.h>=pos.sl){ex=L?Math.min(x.o,pos.sl):Math.max(x.o,pos.sl);why='sl'}else if(L?x.h>=pos.tp:x.l<=pos.tp){ex=pos.tp;why='tp'}
      if(ex!=null){T.push({...pos,exit:ex,why,tX:x.t});pos=null}}
    if(pend&&!pos){const L=pend.side>0;
      if((pend.cancelAbove&&x.h>pend.cancelAbove)||(pend.cancelBelow&&x.l<pend.cancelBelow)||i>pend.until)pend=null;
      else if(L?x.l<=pend.entry:x.h>=pend.entry){pos={...pend,tE:x.t};pend=null;
        if(L?x.l<=pos.sl:x.h>=pos.sl){T.push({...pos,exit:pos.sl,why:'sl',tX:x.t});pos=null}}}
    if(!pos&&!pend){const o=fn(X,i,st,arg);if(o&&b[i].t>=fromT&&Math.abs(o.entry-o.sl)>0){if(o.mkt){pos={...o,tE:x.t}}else pend={...o,until:i+o.exp}}}}
  return{T,open:pos,pend}}
function pnl(t,fee){const rf=Math.abs(t.entry-t.sl)/t.entry,risk=Math.min(RISK,CAP*rf),notional=risk/rf,R=t.side*(t.exit-t.entry)/Math.abs(t.entry-t.sl);
  const cost=notional*((t.mkt?fee.tk:fee.mk)+(t.why=='sl'?fee.tk:fee.mk));return{R,f:risk*R-cost}}
function perf(T,fee){T=[...T].sort((a,b)=>a.tX-b.tX);let e=1,pk=1,dd=0,w=0,gw=0,gl=0,sR=0;const yr={};
  for(const t of T){const {R,f}=pnl(t,fee);e*=1+f;pk=Math.max(pk,e);dd=Math.max(dd,1-e/pk);if(f>0){w++;gw+=f}else gl-=f;sR+=R;const y=new Date(t.tX).getUTCFullYear();yr[y]=(yr[y]??1)*(1+f)}
  const days=T.length?(T.at(-1).tX-T[0].tE)/864e5:1;
  return{trades:T.length,perDay:+(T.length/days).toFixed(2),win:T.length?+(w/T.length*100).toFixed(0):0,avgR_gross:T.length?+(sR/T.length).toFixed(2):0,pf:gl?+(gw/gl).toFixed(2):0,
    cagr:+((e**(365/days)-1)*100).toFixed(1),mdd:+(dd*100).toFixed(1),usd1000:Math.round(1000*e),years:Object.fromEntries(Object.entries(yr).map(([k,v])=>[k,+((v-1)*100).toFixed(0)]))}}

async function backtest(days){const X={};for(const s of SYMS){X[s]=prep(await load(s,days));console.error(s,X[s].b.length)}
  const out={period:days+'d 15m',risk:'1%/trade, max 3x notional',rows:[]};
  for(const [k,[fn,arg]] of Object.entries(VARIANTS)){const T=SYMS.flatMap(s=>trades(X[s],fn,arg).T.map(t=>({...t,s})));
    for(const fk in FEES){const p=perf(T,FEES[fk]);out.rows.push({strat:k,fees:fk,...p});console.error(k.padEnd(22),fk.padEnd(8),JSON.stringify(p))}
    out.rows.push({strat:k,fees:'futures_by_coin',by:Object.fromEntries(SYMS.map(s=>[s,perf(T.filter(t=>t.s==s),FEES.futures).cagr]))})}
  fs.writeFileSync(path.join(__dirname,'smc_bt'+(process.env.TAG||'')+'.json'),JSON.stringify(out,null,1));console.log('done')}

async function live(){const F=path.join(__dirname,'smc_live.json');const S=fs.existsSync(F)?JSON.parse(fs.readFileSync(F)):{start:Date.now()};fs.writeFileSync(F,JSON.stringify(S));
  const iso=t=>new Date(t).toISOString().slice(5,16).replace('T',' ');
  while(true){try{const X={};for(const s of SYMS)X[s]=prep(await load(s,1100));
    const L=[`ICT/SMC/SK TRADER (paper) | start ${iso(S.start)} | now ${iso(Date.now())} UTC | $1000 per strategy, 1% risk/trade, futures fees`];const all=[];
    for(const [k,[fn,arg]] of Object.entries(VARIANTS)){const R=SYMS.map(s=>({s,...trades(X[s],fn,arg,S.start)}));const T=R.flatMap(r=>r.T.map(t=>({...t,s:r.s,k})));all.push(...T);const p=perf(T,FEES.futures);
      L.push(`${k.padEnd(22)} $${String(p.usd1000).padStart(5)}  trades ${p.trades} win ${p.win}%  open: ${R.filter(r=>r.open).map(r=>(r.open.side>0?'L:':'S:')+r.s).join(' ')||'-'}  pending: ${R.filter(r=>r.pend).map(r=>(r.pend.side>0?'L:':'S:')+r.s+'@'+(+r.pend.entry.toPrecision(5))).join(' ')||'-'}`)}
    L.push('','Recent trades:');for(const t of all.sort((a,b)=>b.tX-a.tX).slice(0,20)){const {R}=pnl(t,FEES.futures);L.push(`${iso(t.tX)} ${t.k.padEnd(22)} ${(t.side>0?'LONG ':'SHORT')} ${t.s.padEnd(5)} ${t.why} ${R.toFixed(2)}R`)}
    fs.writeFileSync(path.join(__dirname,'smc_summary.txt'),L.join('\n'))}catch(e){fs.appendFileSync(path.join(__dirname,'smc_err.log'),new Date().toISOString()+' '+e.stack+'\n')}
    const n=Date.now();await sleep(Math.ceil(n/M15)*M15+20e3-n)}}
(process.argv[2]=='live'?live():backtest(+process.argv[3]||1095)).catch(e=>{console.error(e);process.exit(1)});
