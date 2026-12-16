'use strict';
(() => {
const root = document.body, dialog=$('dialog'), zone=$('room'), xq=globalThis.XQ, practice=globalThis.LocalGame;
const $all=(sel,e=document)=>Array.from(e.querySelectorAll(sel));
const esc=s=>String(s??'').replace(/[<>"'&]/g,c=>'&#'+c.charCodeAt(0)+';');
const suit=c=>c==='r'?'红方':'黑方';
const modeTitle=m=>m==='hidden'?'揭棋':'中国象棋';
const get=(k,fb='')=>{try{return localStorage.getItem('sumu-'+k)??fb}catch{return fb}};
function set(k,v){try{if(v===null)localStorage.removeItem('sumu-'+k);else localStorage.setItem('sumu-'+k,v)}catch{}}
let session=null, match=null, localRoom=null, selected=-1, targets=[], preview, flip=false, busy=false;
let training=null;
const levels=[
  {label:'入门',piece:'P',detail:'熟悉走法，轻松练棋'},
  {label:'初级',piece:'N',detail:'主动寻找吃子机会'},
  {label:'中级',piece:'C',detail:'防范反击，兼顾攻守'},
  {label:'高级',piece:'R',detail:'多步推演，寻找杀招'}
];
let levelPref=Number(get('level','2'));
if(!Number.isInteger(levelPref)||levelPref<1||levelPref>4)levelPref=2;
let since=0,controller,pollTimer,failed=0,toastTimer,dialogKind='',sound=get('sound')!=='off',audio;
const opts={mode:'classic',side:'r',minutes:0};
const gameId=new URL(location.href).searchParams.get('room');
const names=['听松客','小舟','云中鹤','江上渔翁','清风徐来','弈秋','闲云','林间月','山海客','落子无声','青山客','棋逢春','竹影','观涛','墨池','疏影','小鹿','落霞','星河','飞鸿','青竹','一叶舟','南山客','望月','松子','清泉'];
const randomName=()=>names[Math.floor(Math.random()*names.length)];
$('nickname').value=get('name')||randomName();
$('rand-name').onclick=()=>{let n;do n=randomName();while(n===$('nickname').value);$('nickname').value=n;set('name',n)};
$('nickname').onchange=e=>set('name',e.target.value.trim());
const name=()=>$('nickname').value.trim()||'棋友';
function toast(msg){
  clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').className='on';
  toastTimer=setTimeout(()=>$('toast').className='',2600);
}
function clearToast(){
  clearTimeout(toastTimer);
  $('toast').className='';
  $('toast').textContent='';
}
function close(){dialog.close();dialogKind=''}
$('close').onclick=close;
dialog.oncancel=()=>{dialogKind=''};
dialog.addEventListener('click',e=>{if(e.target===dialog){const b=dialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close()}});
function show(kind,title,html){
  dialogKind=kind;
  $('dialog-body').innerHTML='<h2 id="dialog-title" class="heading">'+title+'</h2>'+html;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
}
function confirmAction(title,text,yes,fn){
  show('confirm',title,'<p>'+esc(text)+'</p><div class="pair"><button class="quiet" id="cancel">取消</button><button class="primary" id="yes">'+yes+'</button></div>');
  $('cancel').onclick=close;$('yes').onclick=()=>{close();fn()};
}
function unlock(){
  if(!sound)return;
  try{if(!audio)audio=new (window.AudioContext||window.webkitAudioContext)();if(audio.state==='suspended')audio.resume().catch(()=>{})}catch{}
}
document.addEventListener('pointerdown',unlock,{passive:true});
function tone(freq,duration,delay=0,vol=.14){
  if(!sound||!audio)return;
  const t=audio.currentTime+delay;
  const osc=audio.createOscillator(),gain=audio.createGain();
  osc.type='sine';osc.frequency.setValueAtTime(freq,t);osc.frequency.exponentialRampToValueAtTime(freq*.72,t+duration);
  gain.gain.setValueAtTime(vol,t);gain.gain.exponentialRampToValueAtTime(.0001,t+duration);
  osc.connect(gain);gain.connect(audio.destination);osc.start(t);osc.stop(t+duration);
}
function soundUI(){
  const b=$('sound');b.innerHTML=icon(sound?'sound':'mute');b.title=sound?'关闭音效':'开启音效';b.setAttribute('aria-label',b.title);
}
$('sound').onclick=()=>{sound=!sound;set('sound',sound?'on':'off');soundUI();unlock();tone(680,.13)};
soundUI();
if(!document.fullscreenEnabled)$('screen').hidden=true;
$('screen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{toast('浏览器暂不支持全屏')}};
document.onfullscreenchange=()=>{const b=$('screen'),on=!!document.fullscreenElement;b.innerHTML=icon(on?'collapse':'expand');b.title=on?'退出全屏':'全屏';b.setAttribute('aria-label',b.title)};
$('help').onclick=()=>show('rules','玩法说明','<div class="rules"><b>人机对战</b><p>先选象棋或揭棋、执子和局时，再点“人机对战”。四档难度从入门到高级，对局中可直接换难度。电脑只能看到已公开的棋子。人机象棋和揭棋都可连续悔棋。电脑思考时撤回你的上一步，已应答时也会撤回电脑的回着。已用时间不退。刷新或离开页面会结束练习。</p><b>相约一局</b><p>选好玩法和局时，创建房间。好友扫码、打开邀请链接或在同一网址输入六位房间号，加入后红方先走。断线后用原浏览器刷新即可恢复。</p><b>中国象棋</b><p>点棋子选中，再点落点。车走直线，炮隔一子吃，马走日且不能蹩腿，象走田、不塞眼、不过河。士斜走一步，将帅直走一步，都不出九宫。兵卒过河后可横走，不能后退。</p><b>揭棋</b><p>除将帅外，各自的棋子随机盖放。暗子第一步按原位置的棋种走，落子翻开，此后按真身走。明士可出九宫，明象可过河。被吃的暗子不公开。人机悔棋时暗子盖回，身份不变。好友联机和同屏揭棋不设悔棋。</p><b>胜负与和棋</b><p>将帅不能照面，不能送将。被将死、无子可动、用时耗尽、主动离开或认输均判负。双方同意、同一局面同一方走出现三次或连续 120 步未吃子判和。</p><b>局时与悔棋</b><p>局时为每方全局可用时间。好友联机时，经典象棋经对手同意可撤回到申请者上次走棋前，已用时间不退。继续走棋会取消待处理的请求。</p><b>同屏对弈</b><p>在一台设备轮流下棋。可翻转棋盘切换视角，刷新页面会结束同屏对局。</p></div><button id="got" class="secondary">知道了</button>');
dialog.addEventListener('click',e=>{if(e.target.id==='got')close()});

const cells=Array.from({length:90},(_,display)=>{
  const b=document.createElement('button');b.type='button';b.className='cell';
  b.onclick=()=>pick(Number(b.dataset.i));$('squares').appendChild(b);return b;
});
function resetChoice(){selected=-1;targets=[]}
function showPreview(){
  preview=xq.visible(xq.initial(opts.mode));flip=opts.side==='b';resetChoice();paint();
}
function paint(animate=false){
  const board=match?.board||preview,last=match?.history.at(-1),turn=match?.turn||'r';
  cells.forEach((b,d)=>{
    const i=flip?89-d:d,p=board[i],lastTo=last?.to===i;
    let classes='cell';
    if(p)classes+=' has';
    if(p&&p.c===turn&&(!match||match.status==='playing'&&(localRoom||match.me===turn)))classes+=' playable';
    if(last?.from===i)classes+=' origin';
    if(lastTo)classes+=' last';
    if(selected===i)classes+=' chosen';
    if(targets.includes(i))classes+=' target';
    if(match?.check&&turn===p?.c&&p?.t==='K')classes+=' alarm';
    if(animate&&lastTo){
      classes+=last.reveal?' reveal':' arrive';
      const k=(flip?-1:1)*100/.89;
      b.style.setProperty('--dx',(last.from%9-i%9)*k+'%');
      b.style.setProperty('--dy',(Math.floor(last.from/9)-Math.floor(i/9))*k+'%');
    }
    const label=(p?suit(p.c)+(p.down?'暗子，按'+xq.name({...p,down:false,t:p.mask})+'走':xq.name(p)):'空位')+'，第'+(i%9+1)+'列第'+(Math.floor(i/9)+1)+'行';
    b.setAttribute('aria-label',label);b.dataset.i=i;b.title=p?.down?label.split('，第')[0]:'';
    b.className=classes;
    const value=p?[p.c,p.t,p.down].join():'';
    if(value!==b.dataset.value){
      b.innerHTML=p?stone(p):'';b.dataset.value=value;
    }
  });
}
function pick(i){
  if(busy)return;
  if(!match){confirmAction('同屏对弈','在这台设备上与朋友轮流行棋，红方先走。','开始对弈',startLocal);return}
  if(match.status==='waiting')return toast('好友加入后即可开始');
  if(match.status==='ended')return toast('本局已结束');
  if(!localRoom&&match.me!==match.turn)return toast(training?'电脑正在思考，请稍候':'请等待对手行棋');
  if(i===selected){resetChoice();paint();return}
  if(targets.includes(i)){const from=selected;resetChoice();doAction('move',{from,to:i});return}
  const p=match.board[i];
  if(p&&p.c===match.turn){
    const moves=xq.legal(match.board,i,match.mode);
    selected=i;targets=moves;tone(880,.065,0,.065);
    if(!moves.length)toast(match.check?'请先解除将军':'这枚棋子暂无可走位置');
    else if(p.down)toast('暗子首步按「'+xq.name({...p,t:p.mask,down:false})+'」走');
  }else if(selected!==-1)resetChoice();
  else if(p)toast(suit(match.turn)+'行棋');
  paint();
}
for(const id of ['modes','times','sides']){
  $(id).onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    for(const sib of $(id).children)sib.setAttribute('aria-pressed',String(sib===b));
    Object.assign(opts,b.dataset);opts.minutes=+opts.minutes;
    if(id!=='times')showPreview();
  }
}
function clock(ms){
  const seconds=Math.max(0,Math.ceil(ms/1000));
  return Math.floor(seconds/60).toString().padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
}
function clockLabel(c){
  if(!match.minutes)return match.status==='playing'&&match.turn===c?'行棋中':'不限时';
  const elapsed=match.status==='playing'&&match.turn===c?Math.max(0,Date.now()-since):0;
  return clock(match.clocks[c]-elapsed);
}
function runClock(){
  if(!match?.minutes||match.status!=='playing')return;
  if(training&&practice.timeout(training.room,Date.now())){update(Training.snapshot(training));return}
  if(localRoom&&practice.timeout(localRoom,Date.now())){localUpdate();return}
  $all('[data-clock]').forEach(t=>t.textContent=clockLabel(t.dataset.clock));
}
setInterval(runClock,250);
function player(c){
  return '<i class="'+c+'">'+(c==='r'?'帅':'将')+'</i><span>'+esc(match.players[c]||'已离开')+(!localRoom&&match.me===c?'（我）':'')+'</span><b class="clock">'+icon('time')+'<span data-clock="'+c+'">'+clockLabel(c)+'</span></b>';
}
function record(){
  const h=match.history;let out='';
  function text(entry){return !entry?'':esc(entry.text)+((entry.reveal||entry.capture)?'<small>'+[entry.reveal?'翻出'+entry.reveal:'',entry.capture?'吃'+entry.capture:''].filter(Boolean).join(' ')+'</small>':'')}
  for(let i=0;i<h.length;i+=2)out+='<div class="turn"><small>'+(i/2+1)+'</small><span class="red">'+text(h[i])+'</span><span>'+text(h[i+1])+'</span></div>';
  return '<div class="record">'+out+'</div>';
}
const cmd=(act,label,img='',cls='')=>'<button data-cmd="'+act+'" class="'+cls+'">'+(img?icon(img):'')+label+'</button>';
function waitPanel(){
  const link=(session.base||location.origin)+'/?room='+match.code;
  const isLan=/^http:\/\/(?:192\.168\.|10\.|172\.|127\.|localhost)/.test(link);
  zone.innerHTML='<h1 class="heading">等待好友</h1><div>'+modeTitle(match.mode)+'　·　执'+suit(match.me)[0]+'　·　'+(match.minutes?'每方 '+match.minutes+' 分钟':'不限时')+'</div><canvas id="qr" aria-label="邀请二维码"></canvas><div class="sub" style="margin-bottom:0">房间号</div><button id="code" data-cmd="code" aria-label="复制房间号">'+match.code+icon('copy')+'</button><div class="note">'+(isLan?'请好友连接同一 Wi-Fi 后扫码加入':'请好友扫码或在大厅输入房间号')+'</div><input id="invite-link" aria-label="邀请链接" readonly value="'+esc(link)+'"><div class="pair">'+cmd('copy','复制邀请链接','copy','primary')+(navigator.share?cmd('share','分享','share','secondary'):'')+'</div><div id="connection"></div>'+cmd('leave','关闭房间','quit','textbtn');
  try{makeQR($('qr'),link)}catch{$('qr').hidden=true}
  $('invite-link').onclick=e=>e.target.select();
}
function renderRoom(){
  const m=match,ended=m.status==='ended',waiting=m.status==='waiting',local=!!localRoom;
  $('lobby').hidden=true;zone.hidden=false;
  root.className='playing'+(waiting?' waiting':'')+(training?' vsbot':'');zone.className='panel'+(waiting?'':' game');
  if(waiting){waitPanel();return}
  const order=flip?['r','b']:['b','r'],other=xq.other(m.me);
  let title=local?suit(m.turn)+'行棋':m.turn===m.me?'轮到你行棋':training?'<span class="thinking">电脑思考中</span>':'等待对手行棋';
  if(m.check)title='将军 · '+title;
  let sub='第 '+(Math.floor(m.history.length/2)+1)+' 回合';
  if(ended){title=m.winner?suit(m.winner)+'胜':'和棋';sub=m.reason+' · 共 '+m.history.length+' 步'}
  if(ended&&training&&m.winner)title=m.winner===m.me?'你赢了':'电脑获胜';
  let entries='';
  order.forEach((c,j)=>{
    const cls=m.turn===c&&!ended?' active':'',content=player(c);
    entries+='<div class="player'+cls+'">'+content+'</div>';
    const slot=$(j?'bottom-player':'top-player');slot.className='smallplayer'+cls;slot.innerHTML=content;
  });
  let actions='';
  if(ended){
    const again=local||m.players[other];
    actions='<div id="end-actions">'+(again?(m.rematch[m.me]?'<div class="sub">已邀请，等待对手同意</div>':cmd('rematch',!local&&m.rematch[other]?'接受再战':'再来一局','back','primary')):'<div class="sub">对手已离开房间</div>')+'</div>';
    if(training)actions='<div id="end-actions">'+cmd('rematch','再来一局','back','primary')+cmd('level','换难度','level','secondary')+'</div>';
  }else{
    if(m.offer){
      const what=m.offer.type==='undo'?'悔棋':'和棋';
      actions+='<div class="request">'+(m.offer.by===m.me?'已申请'+what+'，等待对方回应':'对手请求'+what+'<span>'+cmd('decline','拒绝','','link')+cmd('accept','同意','','link')+'</span>')+'</div>';
    }
    actions+='<div class="tools">'+((training||m.mode==='classic')?cmd('undo','悔棋','back'):'')+(training?cmd('level','换难度','level'):cmd('draw','和棋','draw'))+cmd('resign','认输','flag')+'</div>';
  }
  zone.innerHTML='<div class="roomhead"><strong>'+modeTitle(m.mode)+'</strong><span>'+matchLabel()+'</span></div>'+entries+'<div role="status" class="headline'+(m.check&&!ended?' warn':'')+'">'+title+'<small>'+esc(sub)+'</small></div><div class="tagline">棋谱<span>'+m.history.length+' 步</span></div>'+record()+actions+'<div id="connection"></div>'+cmd('record','棋谱','list','textbtn mobile')+cmd('flip','翻转','flip','textbtn')+cmd('leave',ended?'返回大厅':'离开','quit','textbtn');
  const log=zone.querySelector('.record');log.scrollTop=log.scrollHeight;
  if(!ended&&(training||m.mode==='classic'))zone.querySelector('[data-cmd="undo"]').disabled=training?!Training.canUndo(training):!!m.offer||m.history.length<(local?1:m.turn===m.me?2:1);
  if(!ended&&m.offer)zone.querySelector('[data-cmd="draw"]').disabled=true;
  if(failed)$('connection').textContent='连接中断，正在重连…';
}
function matchLabel(){
  if(training)return '人机对战 · '+levels[training.level-1].label;
  return localRoom?'同屏对弈':'房间 '+match.code;
}
function update(next,force=false){
  if(!next||(!force&&match&&next.version<=match.version))return;
  const old=match;
  const moved=old&&next.history.length>old.history.length;
  if(!old||old.me!==next.me||old.status==='ended'&&next.status==='playing')flip=localRoom?opts.side==='b':next.me==='b';
  if(!old||old.history.length!==next.history.length||old.status!==next.status)resetChoice();
  match=next;since=Date.now();
  if(old&&old.status!==next.status&&['confirm','level'].includes(dialogKind))close();
  paint(moved);renderRoom();
  if(moved){
    const last=next.history.at(-1);
    tone(last.capture?315:490,.16,0,.24);tone(950,.078,0,.08);
    if(next.check){tone(680,.3,.11);tone(860,.35,.21)}
    if(last.reveal)toast(suit(xq.other(next.turn))+'翻出「'+last.reveal+'」'+(last.capture?'，吃掉'+last.capture+'子':''));
  }
  if(old&&old.status!==next.status&&next.status==='playing'){toast(next.me==='r'?'对局开始，你执红先行':'对局开始，你执黑后行');tone(750,.34)}
  if(next.status==='ended'&&old?.status!=='ended'){tone(620,.35);tone(440,.48,.18)}
  if(dialogKind==='record')showRecord();
  if(training){
    if(next.status==='ended')Opponent.stop();
    else if(next.turn!==training.me)computerReply();
  }
}
function showLevels(){
  if(busy||session||localRoom)return;
  Opponent.prepare();
  let selectedLevel=training?.level||levelPref;
  const live=training&&match.status==='playing';
  const side=training?training.me:opts.side;
  const summary=[modeTitle(opts.mode),side==='random'?'随机执子':side==='r'?'执红先行':'执黑后行',opts.minutes?'每方 '+opts.minutes+' 分钟':'不限时'];
  const options=levels.map(({label,piece,detail},idx)=>{
    const meter=[0,1,2,3].map(n=>'<i class="'+(n<=idx?'on':'')+'"></i>').join('');
    return '<button data-level="'+(idx+1)+'" aria-pressed="'+(selectedLevel===idx+1)+'"><span class="mark">'+icon('check')+'</span>'+
      '<span class="sample" aria-hidden="true">'+stone({c:idx===3?'r':'b',t:piece})+'</span><b>'+label+
      '<span class="meter" aria-hidden="true">'+meter+'</span></b><small>'+detail+'</small></button>';
  }).join('');
  show('level',live?'更换难度':'人机对战','<div class="ai-summary">'+summary.map(s=>'<span>'+s+'</span>').join('')+
    '</div><div class="levels" role="group" aria-label="电脑难度">'+options+'</div>'+
    '<button class="primary" id="start-ai">'+(live?'继续对局':'开始对战')+'</button>');
  const buttons=$all('button[data-level]',dialog);
  buttons.forEach(b=>b.onclick=()=>{
    selectedLevel=+b.dataset.level;
    buttons.forEach(t=>t.setAttribute('aria-pressed',String(t===b)));
  });
  $('start-ai').onclick=()=>{
    close();
    set('level',String(selectedLevel));levelPref=selectedLevel;
    if(!live)return startTraining();
    if(training.level===selectedLevel)return;
    Opponent.stop();
    if(practice.timeout(training.room,Date.now()))return update(Training.snapshot(training));
    update(Training.setLevel(training,selectedLevel));
    toast('电脑难度已切换为'+levels[selectedLevel-1].label);
  };
}
function startTraining(){
  clearToast();
  Opponent.prepare();
  set('name',name());
  training=Training.start({...opts,side:training?.me||opts.side,level:levelPref,name:name()});
  resetChoice();
  update(Training.snapshot(training),true);
}
function computerReply(){
  const game=training,version=match.version;
  Opponent.think(match,game.level,move=>{
    if(game!==training||match.version!==version||match.status!=='playing'||match.turn===game.me)return;
    if(!move){toast('暂无可走着法');return}
    update(Training.act(game,'bot',{from:move.from,to:move.to,version}));
  });
}
function startLocal(){
  const now=Date.now(),g=practice.create('',{...opts,side:'r',name:'红方'},now);
  localRoom=g.room;practice.join(localRoom,{name:'黑方'},now);localUpdate();
}
function localUpdate(){update(practice.snapshot(localRoom,'r',Date.now()),true)}
function actLocal(action,args){
  const r=localRoom;if(practice.timeout(r,Date.now()))return localUpdate();
  if(action==='rematch'){startLocal();return}
  const me=action==='undo'?xq.other(r.turn):r.turn;
  practice.act(r,me,{action,version:r.version,...args},Date.now());
  if(action==='undo'||action==='draw')practice.act(r,xq.other(me),{action:'accept',version:r.version},Date.now());
  localUpdate();
}
function home(){
  clearToast();
  controller?.abort();clearTimeout(pollTimer);
  Opponent.stop();training=null;
  if(session)set('seat-'+session.code,null);
  session=null;match=null;localRoom=null;failed=0;busy=false;
  close();root.className='';zone.hidden=true;zone.replaceChildren();$('lobby').hidden=false;
  history.replaceState(null,'','/');showPreview();
}
async function request(path,data,abort=new AbortController()){
  const timeout=setTimeout(()=>abort.abort(),path==='state'?20000:14500);
  try{
    const res=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(data),signal:abort.signal});
    let v;try{v=await res.json()}catch{throw new Error('暂时无法访问联机服务，请稍后重试')}
    if(!res.ok)throw Object.assign(new Error(v.error||'请求失败'),{status:res.status});
    return v;
  }catch(e){if(!e.status)throw new Error('暂时无法连接，请检查网络后重试');throw e}
  finally{clearTimeout(timeout)}
}
function plan(ms,instant=false){
  clearTimeout(pollTimer);pollTimer=setTimeout(()=>sync(instant),ms);
}
async function sync(instant=false){
  if(!session||busy)return;
  const active=session,abort=new AbortController();
  controller?.abort();controller=abort;
  try{
    const v=await request('state',{code:active.code,token:active.token,since:instant?undefined:match?.version},abort);
    if(session!==active||controller!==abort)return;
    failed=0;if($('connection'))$('connection').textContent='';
    if(!v.state&&!match)throw new Error('请重新加入');
    update(v.state);
    plan(v.poll?(document.hidden?3800:v.poll):90);
  }catch(e){
    if(session!==active||controller!==abort)return;
    if(e.status===403||e.status===404){home();toast(e.message);return}
    failed++;if($('connection'))$('connection').textContent='连接中断，正在重连…';
    else if(failed===1)toast('暂时无法恢复对局，正在重连');
    plan(Math.min(8000,900*failed),true);
  }
}
async function doAction(action,args={}){
  if(busy||!match)return;
  if(training){
    if(action==='leave')return home();
    if(action==='rematch')return startTraining();
    try{
      const state=Training.act(training,action,args);
      if(action==='undo'){Opponent.stop();resetChoice();clearToast();if(state.status==='playing')toast('已悔棋，轮到你行棋')}
      update(state);
    }catch(e){toast(e.message)}
    return;
  }
  if(localRoom){if(action==='leave')return home();try{actLocal(action,args)}catch(e){toast(e.message)}return}
  const active=session;
  busy=true;clearTimeout(pollTimer);controller?.abort();controller=null;
  try{
    const v=await request('action',{code:session.code,token:session.token,version:match.version,action,...args});
    if(active!==session)return;
    if(action==='leave')return home();
    update(v.state);
  }catch(e){
    if(active!==session)return;
    if(e.status===403||e.status===404||action==='leave'&&!e.status)home();
    toast(e.message);if(match)paint();
  }finally{busy=false;if(session===active)plan(30,true)}
}
function showJoin(code=''){
  show('join','加入房间','<form id="enter-form"><label>房间号<input id="room-input" inputmode="numeric" maxlength="6" placeholder="输入六位房间号" autocomplete="off" required value="'+esc(code)+'"></label><label>你的昵称<input id="join-name" maxlength="10" autocomplete="off" value="'+esc(name())+'"></label><div class="error" id="join-error" role="alert"></div><button class="primary" type="submit">进入房间</button></form>');
  $('room-input').oninput=e=>{e.target.value=e.target.value.replace(/\D/g,'')};
  if(!code)$('room-input').focus();
  $('enter-form').onsubmit=e=>{
    e.preventDefault();const n=$('room-input').value;
    if(!/^[1-9]\d{5}$/.test(n)){$('join-error').textContent='请输入正确的六位房间号';return}
    $('nickname').value=$('join-name').value.trim()||'棋友';
    enter(n);
  };
}
async function enter(code){
  if(busy||match)return;
  busy=true;let btn=code?$('enter-form').querySelector('button'):$('create');
  const html=btn.innerHTML;btn.disabled=true;btn.textContent=code?'正在加入…':'正在创建…';
  try{
    set('name',name());
    const v=await request(code?'join':'create',code?{code,name:name()}:{...opts,name:name()});
    close();session={code:v.state.code,token:v.token,base:v.inviteBase};
    set('seat-'+session.code,JSON.stringify(session));
    history.replaceState(null,'','/?room='+session.code);
    update(v.state);plan(10);
  }catch(e){
    if($('join-error')&&dialog.open)$('join-error').textContent=e.message;else toast(e.message)
  }finally{btn.disabled=false;btn.innerHTML=html;busy=false}
}
function showRecord(){
  show('record','棋谱','<div class="note">'+modeTitle(match.mode)+' · '+matchLabel()+'</div>'+record());
  const log=dialog.querySelector('.record');log.scrollTop=log.scrollHeight;
}
async function copy(text){
  try{await navigator.clipboard.writeText(text);toast('已复制');return}catch{}
  const tmp=document.createElement('textarea');tmp.value=text;tmp.style.cssText='position:fixed;left:0;top:0;opacity:0';document.body.appendChild(tmp);tmp.select();
  const ok=document.execCommand('copy');tmp.remove();
  if(ok)toast('已复制');else{$('invite-link').select();toast('请长按链接复制')}
}
zone.onclick=e=>{
  const action=e.target.closest('[data-cmd]')?.dataset.cmd;if(!action||!match||busy)return;
  switch(action){
    case 'code':return copy(match.code);
    case 'copy':return copy($('invite-link').value);
    case 'share':return navigator.share({title:'苏木棋社',text:'一起来下'+modeTitle(match.mode)+'，房间号 '+match.code,url:$('invite-link').value}).catch(()=>{});
    case 'record':return showRecord();
    case 'level':return showLevels();
    case 'flip':flip=!flip;paint();renderRoom();return;
    case 'leave':
      if(match.status==='ended')return doAction('leave');
      return confirmAction(match.status==='waiting'?'关闭房间':'离开棋局',match.status==='waiting'?'关闭后，邀请链接将失效。':training?'离开后本局人机对战将结束。':localRoom?'离开将结束本次同屏对局。':'现在离开将判你负。','确认离开',()=>doAction('leave'));
    case 'resign':return confirmAction('认输',localRoom?suit(match.turn)+'确认认输吗？':'认输后本局将结束。','确认认输',()=>doAction('resign'));
    case 'draw':return confirmAction('和棋',localRoom?'双方是否同意以和棋结束本局？':'向对手发出和棋请求？',localRoom?'同意和棋':'提出和棋',()=>doAction('draw'));
    default:return doAction(action);
  }
};
$('local').onclick=()=>{if(!busy)startLocal()};
$('ai').onclick=showLevels;
$('join').onclick=()=>{if(!busy)showJoin()};
$('create').onclick=()=>enter();
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&session&&!busy)sync(true)});
window.addEventListener('online',()=>{if(session&&!busy)sync(true)});
showPreview();
if(gameId&&/^[1-9]\d{5}$/.test(gameId)){
  try{session=JSON.parse(get('seat-'+gameId,'null'))}catch{}
  if(session?.code===gameId&&session.token){sync(true)}else{session=null;showJoin(gameId)}
}
})();
