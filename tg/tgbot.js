// Telegram control panel for memebot (no deps). Token in tg/.env (TG_TOKEN=...). First user to /start becomes the only owner.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const D=__dirname,ROOT=path.join(D,'..'),ENV=fs.readFileSync(path.join(D,'.env'),'utf8'),TOKEN=ENV.match(/TG_TOKEN=(\S+)/)[1],API=`https://api.telegram.org/bot${TOKEN}/`;
const OF=path.join(D,'owner.json');let OWNER=fs.existsSync(OF)?JSON.parse(fs.readFileSync(OF)).id:null,ALERTS=fs.existsSync(OF)?JSON.parse(fs.readFileSync(OF)).alerts!==false:true;
const saveOwner=()=>fs.writeFileSync(OF,JSON.stringify({id:OWNER,alerts:ALERTS}));
const rd=(p,n)=>{try{const t=fs.readFileSync(path.join(ROOT,p),'utf8');return n?t.split('\n').slice(0,n).join('\n'):t}catch(e){return `(missing ${p})`}};
const tail=(p,n)=>{try{return fs.readFileSync(path.join(ROOT,p),'utf8').trim().split('\n').slice(-n).join('\n')}catch(e){return `(missing ${p})`}};
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
async function call(m,b){try{const r=await fetch(API+m,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});return await r.json()}catch(e){return{}}}
async function sendPre(chat,text,kb){const chunks=[];let s=text;while(s.length){chunks.push(s.slice(0,3800));s=s.slice(3800)}for(let i=0;i<chunks.length;i++)await call('sendMessage',{chat_id:chat,text:'<pre>'+esc(chunks[i])+'</pre>',parse_mode:'HTML',...(i==chunks.length-1&&kb?{reply_markup:kb}:{})})}
const MENU={inline_keyboard:[
  [{text:'📊 Scoreboard',callback_data:'scoreboard'},{text:'⚖️ Judge (pump v3)',callback_data:'judge3'}],
  [{text:'🎰 Pump arena v3',callback_data:'arena3'},{text:'⚖️ Judge (post-grad)',callback_data:'judgepg'}],
  [{text:'🎓 Post-grad arena',callback_data:'pg'},{text:'🏆 Champion 4h trend',callback_data:'champ'}],
  [{text:'📈 Binance bots',callback_data:'binance'},{text:'🧠 ICT/SMC/SK',callback_data:'smc'}],
  [{text:'🔀 Arbitrage',callback_data:'arb'},{text:'💹 Last trades',callback_data:'trades'}],
  [{text:'🛡 Safety filters',callback_data:'safety'},{text:'🖥 Server status',callback_data:'status'}],
  [{text:'🔄 Restart a bot',callback_data:'restartmenu'},{text:(ALERTS?'🔔 Alerts ON':'🔕 Alerts OFF'),callback_data:'alerts'}],
  [{text:'📄 Handoff notes',callback_data:'handoff'},{text:'🤖 ML graduation',callback_data:'ml'}]]};
const back={inline_keyboard:[[{text:'⬅️ Menu',callback_data:'menu'}]]};
function pm2(){try{return JSON.parse(cp.execSync('pm2 jlist',{maxBuffer:5e7}).toString())}catch(e){return[]}}
function status(){const p=pm2().filter(x=>x.name.startsWith('mb'));const mem=cp.execSync("free -m | awk 'NR==2{print $3\"/\"$2\" MB\"}'").toString().trim(),disk=cp.execSync("df -h / | awk 'NR==2{print $3\"/\"$2}'").toString().trim();
  return `SERVER  RAM ${mem}  disk ${disk}  load ${require('os').loadavg().map(x=>x.toFixed(2)).join(' ')}\n\n`+p.map(x=>`${x.pm2_env.status=='online'?'🟢':'🔴'} ${x.name.padEnd(13)} up ${((Date.now()-x.pm2_env.pm_uptime)/36e5).toFixed(1)}h  restarts ${x.pm2_env.restart_time}  ${(x.monit.memory/1e6).toFixed(0)}MB`).join('\n')}
function view(k){switch(k){
  case'scoreboard':return rd('scoreboard/report.txt');
  case'judge3':return rd('pump3/judge.txt');case'arena3':return rd('pump3/arena.txt',40);case'judgepg':return rd('postgrad/judge.txt');case'pg':return rd('postgrad/pg_arena.txt');
  case'champ':return rd('champion_summary.txt')+'\n\n'+rd('miner/minerlive.txt');case'binance':return ['live-5m/summary.txt','live-1h/summary.txt','live2-btc-4h/summary.txt','live2-meme-4h/summary.txt'].map(p=>rd(p,9)).join('\n\n');
  case'smc':return rd('smc_summary.txt',14);case'v2':return rd('pump2/arena.txt',22);case'arb':return rd('arb/fundlive.txt',22)+'\n\n'+rd('arb/cexdex.txt',30)+'\n\n'+rd('arb/gapscan.txt',26)+'\n\n'+rd('arb/fundgap.txt',16);
  case'trades':return 'PUMP v3 (ret%, pnl$)\n'+tail('pump3/trades2.csv',12).split('\n').map(l=>{const x=l.split(',');return `${x[0]?.slice(11,19)} ${x[4]?.padEnd(12)} ${x[7]?.slice(0,8).padEnd(8)} ${x[8]?.padEnd(6)} ${x[9]}% $${x[10]}`}).join('\n')+'\n\nPOST-GRAD\n'+tail('postgrad/trades2.csv',8).split('\n').map(l=>{const x=l.split(',');return `${x[0]?.slice(5,16)} ${x[4]?.padEnd(11)} ${x[7]?.slice(0,8).padEnd(8)} ${x[8]?.padEnd(6)} ${x[9]}% $${x[10]}`}).join('\n');
  case'safety':{const a=rd('pump3/arena.txt',4).split('\n').find(l=>l.includes('blocked'))||'';const j=rd('pump3/judge.txt');return a.split('|')[0]+'\n\n'+(j.split('SAFETY FILTER TEST')[1]?'SAFETY FILTER TEST'+j.split('SAFETY FILTER TEST')[1]:'judge not ready')}
  case'ml':return rd('miner/pumpevo.txt',30)+'\n\n'+rd('miner/pumpminer.txt',3)+'\n\n'+rd('ml/gradml_15.txt',20)+'\n\n'+rd('ml/gradml_30.txt',18);case'status':return status();case'handoff':return rd('HANDOFF.md').slice(0,3700)+'\n...(full file: /root/memebot/HANDOFF.md)';default:return'?'}}
async function onUpdate(u){const msg=u.message,cb=u.callback_query,chat=(msg||cb?.message)?.chat?.id,from=(msg||cb)?.from?.id;if(!chat)return;
  if(!OWNER&&msg?.text?.startsWith('/start')){OWNER=from;saveOwner();await call('sendMessage',{chat_id:chat,text:'✅ You are now the owner of this bot. Nobody else can use it.'})}
  if(from!==OWNER){await call('sendMessage',{chat_id:chat,text:'⛔ private bot'});return}
  if(msg){await call('sendMessage',{chat_id:chat,text:'🤖 MEMEBOT panel — paper trading only. Pick:',reply_markup:MENU});return}
  await call('answerCallbackQuery',{callback_query_id:cb.id});const k=cb.data;
  if(k=='menu')return call('sendMessage',{chat_id:chat,text:'🤖 MEMEBOT panel:',reply_markup:MENU});
  if(k=='alerts'){ALERTS=!ALERTS;saveOwner();MENU.inline_keyboard[6][1].text=ALERTS?'🔔 Alerts ON':'🔕 Alerts OFF';return call('sendMessage',{chat_id:chat,text:ALERTS?'🔔 Hourly summary + problem alerts ON':'🔕 Alerts OFF',reply_markup:MENU})}
  if(k=='restartmenu'){const rows=pm2().filter(x=>x.name.startsWith('mb')).map(x=>[{text:`🔄 ${x.name}`,callback_data:'rs:'+x.name}]);rows.push([{text:'⬅️ Menu',callback_data:'menu'}]);return call('sendMessage',{chat_id:chat,text:'Restart which? (state is saved for arena3/postgrad)',reply_markup:{inline_keyboard:rows}})}
  if(k.startsWith('rs:')){const n=k.slice(3);if(!/^mb[\w-]+$/.test(n))return;return call('sendMessage',{chat_id:chat,text:`Really restart ${n}?`,reply_markup:{inline_keyboard:[[{text:'✅ Yes',callback_data:'rsy:'+n},{text:'❌ No',callback_data:'menu'}]]}})}
  if(k.startsWith('rsy:')){const n=k.slice(4);if(!/^mb[\w-]+$/.test(n))return;try{cp.execSync('pm2 restart '+n)}catch(e){}return call('sendMessage',{chat_id:chat,text:`🔄 restarted ${n}`,reply_markup:back})}
  await sendPre(chat,view(k),back)}
// alerts: hourly summary + process down + feed blind + trades2 stale + daily scoreboard + trusted strategies
let feedAlerted=false,tradesStaleAlerted=false,lastHour=-1,lastTrusted='',lastScoreboardMtime=0,downSeen={};
async function alerts(){if(!OWNER||!ALERTS)return;const h=new Date().getUTCHours();
  for(const x of pm2().filter(x=>x.name.startsWith('mb')&&x.name!=='mb-pump100')){const down=x.pm2_env.status!=='online';if(down&&!downSeen[x.name])await call('sendMessage',{chat_id:OWNER,text:`🔴 ${x.name} is DOWN`});downSeen[x.name]=down}
  const j=rd('pump3/judge.txt')+'\n'+rd('postgrad/judge.txt'),tr=j.split('\n').filter(l=>/YES|TRUSTED$/.test(l.trim())).join('\n');if(tr&&tr!==lastTrusted){lastTrusted=tr;await sendPre(OWNER,'⭐ TRUSTED strategy appeared (paper):\n'+tr)}
  {const fl=rd('pump3/arena.txt',1);const dead=fl.includes('feeds live 0/')||(Date.now()-(fs.statSync(path.join(ROOT,'pump3/arena.txt')).mtimeMs||0))>3e5;if(dead&&!feedAlerted){feedAlerted=true;await call('sendMessage',{chat_id:OWNER,text:'⚠️ pump.fun feed is DOWN (no live data). Watchdog should restart it within 2 min.'})}if(!dead)feedAlerted=false}
  {const tp=path.join(ROOT,'pump3/trades2.csv');if(fs.existsSync(tp)){const stale=(Date.now()-fs.statSync(tp).mtimeMs)>6e5;if(stale&&!tradesStaleAlerted){tradesStaleAlerted=true;await call('sendMessage',{chat_id:OWNER,text:'⚠️ pump3/trades2.csv is stale (>10 min with no new trades).'})}if(!stale)tradesStaleAlerted=false}}
  {const sp=path.join(ROOT,'scoreboard/report.txt');if(fs.existsSync(sp)){const mt=fs.statSync(sp).mtimeMs;if(lastScoreboardMtime&&mt>lastScoreboardMtime)await sendPre(OWNER,'📊 Daily Scoreboard\n'+rd('scoreboard/report.txt'));lastScoreboardMtime=mt}}
  if(h!==lastHour&&new Date().getUTCMinutes()>=2){lastHour=h;const a=rd('pump3/arena.txt',5).split('\n'),pg=rd('postgrad/pg_arena.txt',2).split('\n');
    await sendPre(OWNER,`⏰ hourly\n${a[0]}\n${a[4]||''}\n${pg[1]||''}\n\n`+(rd('pump3/judge.txt').split('\n').slice(3,10).join('\n')))}}
(async()=>{let off=0;setInterval(alerts,6e4);while(true){const r=await call('getUpdates',{offset:off,timeout:50});for(const u of r.result||[]){off=u.update_id+1;try{await onUpdate(u)}catch(e){fs.appendFileSync(path.join(D,'err.log'),e.stack+'\n')}}if(!r.ok)await new Promise(z=>setTimeout(z,5000))}})();
