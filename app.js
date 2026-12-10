/* ================= DUHC · X-style mobile app ================= */
(function(){
'use strict';

/* ---------- 常量 / 状态 ---------- */
var STORAGE='duhc_state_v1', AUTH_KEY='duhc_auth_v1', CLIENT_KEY='duhc_client_id';
var MAX_LEN=280;
var COUNTRIES=[
  {flag:'🇨🇳',name:'中国',code:'+86'},{flag:'🇺🇸',name:'美国',code:'+1'},{flag:'🇯🇵',name:'日本',code:'+81'},
  {flag:'🇰🇷',name:'韩国',code:'+82'},{flag:'🇬🇧',name:'英国',code:'+44'},{flag:'🇫🇷',name:'法国',code:'+33'},
  {flag:'🇩🇪',name:'德国',code:'+49'},{flag:'🇸🇬',name:'新加坡',code:'+65'},{flag:'🇭🇰',name:'中国香港',code:'+852'},
  {flag:'🇹🇼',name:'中国台湾',code:'+886'},{flag:'🇦🇺',name:'澳大利亚',code:'+61'},{flag:'🇨🇦',name:'加拿大',code:'+1'}
];
// 内置用户（供“你可能认识”和会话演示；默认信息流仍为空）
var BUILTIN={
  lin:{name:'林晓科技',handle:'@lin_tech',grad:'linear-gradient(135deg,#1d9bf0,#7856ff)',ini:'林',verified:true},
  cat:{name:'哲学猫',handle:'@philosophy_cat',grad:'linear-gradient(135deg,#8e2de2,#c471ed)',ini:'猫',verified:false},
  fish:{name:'小鱼健身',handle:'@fish_fit',grad:'linear-gradient(135deg,#00c6ff,#0072ff)',ini:'鱼',verified:false},
  wxl:{name:'王小龙',handle:'@wangxiaolong',grad:'linear-gradient(135deg,#f7971e,#ffd200)',ini:'王',verified:false},
  gqing:{name:'Gqing',handle:'@gqing',grad:'linear-gradient(135deg,#11998e,#38ef7d)',ini:'G',verified:false},
  workbuddy:{name:'WorkBuddy',handle:'@workbuddy',grad:'linear-gradient(135deg,#0aa675,#076b4f)',ini:'W',verified:true}
};
var USERS={}; Object.keys(BUILTIN).forEach(function(k){USERS[k]=BUILTIN[k]});
var state={posts:[],liked:{},reposted:{},bookmarked:{},following:[],theme:'dark',search:'',activeTab:'foryou',
  notice:'',account:null,online:false,dms:[],subs:{},notifications:[],msgFilter:'all'};
var auth={loggedIn:false,name:'',handle:'',premium:false};
var clientId=null, socket=null, reconnectTimer=null;
var currentScreen='home', currentChat=null, selectedPlan='m5';
var dsHistory=[], dsBusy=false;

function $(id){return document.getElementById(id)}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function timeAgo(t){var s=Math.floor((Date.now()-t)/1000);if(s<60)return '刚刚';if(s<3600)return Math.floor(s/60)+'分钟';if(s<86400)return Math.floor(s/3600)+'小时';if(s<604800)return Math.floor(s/86400)+'天';var d=new Date(t);return (d.getMonth()+1)+'月'+d.getDate()+'日'}
function fmtNum(n){n=Number(n)||0;if(n>=10000)return (n/10000).toFixed(1).replace(/\.0$/,'')+'万';return String(n)}

/* ---------- 持久化 ---------- */
function saveAuth(){try{localStorage.setItem(AUTH_KEY,JSON.stringify(auth))}catch(e){}}
function loadAuth(){try{var r=localStorage.getItem(AUTH_KEY);if(r)auth=JSON.parse(r)}catch(e){}}
function saveState(){try{localStorage.setItem(STORAGE,JSON.stringify({posts:state.posts,liked:state.liked,reposted:state.reposted,bookmarked:state.bookmarked,following:state.following,theme:state.theme,account:state.account,dms:state.dms,subs:state.subs,notifications:state.notifications}))}catch(e){}}
function loadState(){try{var r=localStorage.getItem(STORAGE);if(!r)return;var s=JSON.parse(r);
  state.posts=s.posts||[];state.liked=s.liked||{};state.reposted=s.reposted||{};state.bookmarked=s.bookmarked||{};
  state.following=s.following||[];state.theme=s.theme||'dark';state.account=s.account||null;
  state.dms=s.dms||[];state.subs=s.subs||{};state.notifications=s.notifications||[];
}catch(e){}}

/* ---------- Toast ---------- */
var toastTimer=null;
function toast(msg){var el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(function(){el.classList.remove('show')},2200)}

/* ---------- 认证 ---------- */
window.showLoginForm=function(){$('loginView').classList.add('hidden');$('loginFormView').classList.remove('hidden');
  $('loginId').value='';$('loginPw').value='';$('loginIdField').classList.remove('hidden');$('loginPwField').classList.add('hidden');
  $('loginNext').textContent='下一步';loginStage=1;$('loginErr').textContent=''};
function backToLogin(){$('loginFormView').classList.add('hidden');$('signupView').classList.add('hidden');$('loginView').classList.remove('hidden')}
window.backToLogin=backToLogin;
var loginStage=1;
window.loginStep=function(){
  if(loginStage===1){var id=$('loginId').value.trim();if(!id){$('loginErr').textContent='请输入手机号或邮箱';return}
    $('loginErr').textContent='';$('loginIdField').classList.add('hidden');$('loginPwField').classList.remove('hidden');
    $('loginNext').textContent='登录';loginStage=2;$('loginPw').focus();return}
  var pw=$('loginPw').value;if(pw.length<6){$('loginErr').textContent='密码至少 6 位';return}
  var id=$('loginId').value.trim();
  var found=null;
  for(var k in USERS){if(USERS[k].handle==='@'+id.replace(/^@/,'')||USERS[k].name===id){found=USERS[k];break}}
  auth.loggedIn=true;auth.name=found?found.name:(state.account?state.account.name:id.split('@')[0]);
  auth.handle=found?found.handle.replace(/^@/,''):(state.account?state.account.handle:'user');
  saveAuth();enterApp();
};
window.authGoogle=function(){auth.loggedIn=true;auth.name=state.account?state.account.name:'DUHC 用户';auth.handle=state.account?state.account.handle:'google_user';saveAuth();enterApp();toast('已通过 Google 登录（演示）')};
window.authApple=function(){auth.loggedIn=true;auth.name=state.account?state.account.name:'DUHC 用户';auth.handle=state.account?state.account.handle:'apple_user';saveAuth();enterApp();toast('已通过 Apple 登录（演示）')};
window.logout=function(){auth.loggedIn=false;auth.premium=false;saveAuth();
  $('accountOverlay').classList.remove('show');$('appView').classList.add('hidden');$('authScreen').classList.remove('hidden');
  $('loginView').classList.remove('hidden');$('loginFormView').classList.add('hidden');$('signupView').classList.add('hidden')};

var su={step:1,name:'',country:COUNTRIES[0],phone:'',email:'',code:'',password:'',handle:''};
window.goSignup=function(){$('authScreen').classList.remove('hidden');$('loginView').classList.add('hidden');$('loginFormView').classList.add('hidden');$('signupView').classList.remove('hidden');
  su={step:1,name:'',country:COUNTRIES[0],phone:'',email:'',code:'',password:'',handle:''};renderSignup()};
window.signupBack=function(){if(su.step>1){su.step--;renderSignup()}else{window.backToLogin&&($('signupView').classList.add('hidden'),$('loginView').classList.remove('hidden'))}};
function renderSignup(){
  $('signupProgress').textContent='第 '+su.step+' 步，共 5 步';
  var b=$('signupBody'),html='';
  if(su.step===1){html='<h1 class="signup-title">创建你的账号</h1><div class="signup-field"><label>名字</label><input id="suName" maxlength="20" placeholder="名字" value="'+esc(su.name)+'"><div class="signup-hint">你的姓名将显示在你的个人资料上</div></div><button class="signup-next" onclick="suNext()">下一步</button>'}
  else if(su.step===2){html='<h1 class="signup-title">你的电话号码或邮箱地址是什么？</h1><div class="signup-hint" style="margin-top:14px">我们会用这个信息确认你的账号，并帮助你找回账号。</div>'+
    '<div class="signup-field"><label>国家 / 地区</label><div class="country-select" onclick="toggleCountries()"><span>'+su.country.flag+'</span><span>'+esc(su.country.name)+'</span><span style="margin-left:auto;color:var(--text2)">'+su.country.code+'</span></div>'+
    '<div class="country-list hidden" id="countryList">'+COUNTRIES.map(function(c,i){return '<div class="country-item" onclick="pickCountry('+i+')"><span>'+c.flag+'</span><span>'+esc(c.name)+'</span><span class="cd">'+c.code+'</span></div>'}).join('')+'</div></div>'+
    '<div class="phone-row"><span class="code">'+su.country.code+'</span><div class="signup-field" style="margin-top:0;flex:1"><input id="suContact" placeholder="手机号或邮箱地址" value="'+esc(su.phone||su.email)+'"></div></div><button class="signup-next" onclick="suNext()">下一步</button>'}
  else if(su.step===3){html='<h1 class="signup-title">我们发送了验证码</h1><div class="signup-hint" style="margin-top:14px">输入发送至 '+esc(su.country.code+' '+su.phone)+' 的 6 位验证码。演示环境可输入任意 6 位数字。</div><div class="signup-field"><input id="suCode" maxlength="6" placeholder="验证码" inputmode="numeric" value="'+esc(su.code)+'"></div><button class="signup-next" onclick="suNext()">下一步</button>'}
  else if(su.step===4){html='<h1 class="signup-title">创建密码</h1><div class="signup-hint" style="margin-top:14px">你稍后可以使用此密码登录。</div><div class="signup-field"><label>密码</label><input id="suPw" type="password" placeholder="至少 6 位" value="'+esc(su.password)+'"></div><button class="signup-next" onclick="suNext()">下一步</button>'}
  else{html='<h1 class="signup-title">设置用户名</h1><div class="signup-hint" style="margin-top:14px">用户名是你在 DUHC 的唯一标识，不能与他人重复。</div><div class="signup-field"><label>用户名</label><div style="display:flex;align-items:center;border-bottom:2px solid var(--border)"><span style="color:var(--text2);font-size:20px">@</span><input id="suHandle" maxlength="20" placeholder="用户名" value="'+esc(su.handle)+'" style="border:none"></div><div class="signup-hint" id="suHandleHint">3–20 位，仅限字母、数字、下划线</div></div><button class="signup-next" onclick="suNext()">注册</button>'}
  b.innerHTML=html;b.style.animation='none';void b.offsetWidth;b.style.animation='';
  if(su.step===1)$('suName').focus();
}
window.toggleCountries=function(){$('countryList').classList.toggle('hidden')};
window.pickCountry=function(i){su.country=COUNTRIES[i];renderSignup()};
window.suNext=function(){
  var v;
  if(su.step===1){v=$('suName').value.trim();if(!v){toast('请输入名字');return}su.name=v;su.step++}
  else if(su.step===2){v=$('suContact').value.trim();if(!v){toast('请输入手机号或邮箱');return}if(v.indexOf('@')>0)su.email=v;else su.phone=v;su.step++}
  else if(su.step===3){v=$('suCode').value.trim();if(!/^\d{6}$/.test(v)){toast('请输入 6 位验证码');return}su.code=v;su.step++}
  else if(su.step===4){v=$('suPw').value;if(v.length<6){toast('密码至少 6 位');return}su.password=v;su.step++}
  else{
    v=$('suHandle').value.trim().replace(/^@/,'');
    if(!/^[A-Za-z0-9_]{3,20}$/.test(v)){toast('用户名需 3–20 位字母、数字、下划线');return}
    su.handle=v;
    var used=Object.keys(USERS).some(function(k){return USERS[k].handle.toLowerCase()==='@'+v.toLowerCase()});
    if(used){$('suHandleHint').textContent='✗ 该用户名已被占用，换一个吧';$('suHandleHint').style.color='var(--red)';return}
    auth.loggedIn=true;auth.name=su.name;auth.handle=su.handle;saveAuth();
    state.account={name:su.name,handle:su.handle};
    if(!send({type:'register',name:su.name,handle:su.handle,who:clientId})){}
    saveState();enterApp();toast('注册成功，欢迎 '+su.name+' 🎉');return;
  }
  renderSignup();
};

function enterApp(){
  $('authScreen').classList.add('hidden');$('appView').classList.remove('hidden');
  applyAccount();renderAll();connectWS();goScreen('home');
  // 若有支付成功标记，恢复 premium 状态
  try{if(localStorage.getItem('duhc_pay_ok')==='1')auth.premium=true}catch(e){}
}

/* ---------- WebSocket ---------- */
function wsURL(){var proto=location.protocol==='https:'?'wss:':'ws:';return proto+'//'+location.host+'/ws'}
function connectWS(){if(!auth.loggedIn)return;
  try{socket=new WebSocket(wsURL())}catch(e){scheduleReconnect();return}
  socket.addEventListener('open',function(){state.online=true});
  socket.addEventListener('message',function(ev){var m;try{m=JSON.parse(ev.data)}catch(e){return}
    if(m.type==='snapshot'||m.type==='patch')applyRemoteState(m.data);
    else if(m.type==='ack')handleAck(m);
  });
  socket.addEventListener('close',function(){state.online=false;scheduleReconnect()});
  socket.addEventListener('error',function(){try{socket.close()}catch(e){}});
}
function scheduleReconnect(){clearTimeout(reconnectTimer);reconnectTimer=setTimeout(connectWS,3000)}
function send(action){if(socket&&socket.readyState===1){socket.send(JSON.stringify(action));return true}handleLocalAction(action);return false}
function applyRemoteState(data){
  if(!data)return;
  if(data.notice!==undefined){state.notice=data.notice;var b=$('noticeBanner');if(data.notice){$('noticeBannerText').textContent=data.notice;b.classList.add('show')}else b.classList.remove('show')}
  if(data.posts)state.posts=data.posts;
  if(data.users){Object.keys(data.users).forEach(function(k){USERS[k]=data.users[k]})}
  if(data.dms)state.dms=data.dms;
  if(data.subs)state.subs=data.subs;
  if(data.notifications&&data.notifications.length)state.notifications=data.notifications;
  // 订阅状态：服务端 confirmed 后点亮 premium
  if(data.subs&&data.subs[clientId]&&data.subs[clientId].active){auth.premium=true;saveAuth()}
  renderAll();
}
function handleAck(m){
  if(m.action==='post'&&m.message)toast(m.message);
  if(m.action==='reply'&&m.message)toast(m.message);
  if(m.action==='register'&&m.ok===false)toast(m.message||'保存失败');
  if(m.action==='dm_send'&&m.ok)toast('消息已发送');
  if(m.action==='subscribe'&&m.ok){auth.premium=true;saveAuth();toast('支付成功，Premium 已开通')}
}
function handleLocalAction(a){
  var changed=false;
  if(a.type==='post'){state.posts.unshift({id:'u'+Date.now()+Math.random().toString(36).slice(2,6),author:a.author||'me',time:Date.now(),content:String(a.content||'').slice(0,280),media:null,stats:{replies:0,reposts:0,likes:0,views:1},replies:[]});changed=true;toast('已发布（本地）')}
  else if(a.type==='reply'){var p=state.posts.find(function(x){return x.id===a.postId}),t=String(a.content||'').slice(0,280);if(p&&t.trim()){p.replies=p.replies||[];p.replies.push({author:a.author||'me',content:t,time:Date.now()});p.stats.replies++;changed=true}}
  else if(a.type==='react'){var p=state.posts.find(function(x){return x.id===a.postId}),buck=a.kind==='like'?state.liked:a.kind==='repost'?state.reposted:state.bookmarked;
    if(p){var on=!buck[a.postId];if(on)buck[a.postId]=true;else delete buck[a.postId];if(a.kind==='like')p.stats.likes=Math.max(0,p.stats.likes+(on?1:-1));if(a.kind==='repost')p.stats.reposts=Math.max(0,p.stats.reposts+(on?1:-1));changed=true}}
  else if(a.type==='dm_send'){var id='m'+Date.now();state.dms.push({id,from:a.from,to:a.to,text:a.text,time:Date.now(),read:false});changed=true;toast('消息已发送（本地）')}
  else if(a.type==='subscribe'){state.subs[clientId]={plan:a.plan,months:a.months,active:true,until:Date.now()+a.months*30*864e5};auth.premium=true;changed=true;toast('Premium 已开通（本地）')}
  if(changed){saveState();renderAll()}
}

/* ---------- 导航（5 个真实页面） ---------- */
window.goScreen=function(name){
  currentScreen=name;
  ['home','search','deepseek','notifications','messages'].forEach(function(s){
    var el=$('scr-'+s);if(el)el.classList.toggle('active',s===name);
  });
  document.querySelectorAll('#bottomNav .bn-item').forEach(function(b){b.classList.toggle('active',b.dataset.nav===name)});
  var fab=document.querySelector('.fab');if(fab)fab.style.display=(name==='home'||name==='search')?'flex':'none';
  if(name==='search')renderExplore();
  if(name==='notifications')renderNotifications();
  if(name==='messages')renderMessages();
  window.scrollTo(0,0);
};

/* ---------- 资料 ---------- */
function getUser(k){return USERS[k]||{name:'DUHC 用户',handle:'@user',grad:'linear-gradient(135deg,#667eea,#764ba2)',ini:'D',verified:false}}
function applyAccount(){
  var name=auth.name||'DUHC 用户',handle=auth.handle||'user';
  USERS[clientId]={name:name,handle:'@'+handle,grad:'linear-gradient(135deg,#667eea,#764ba2)',ini:name.charAt(0),verified:false,premium:!!auth.premium};
  ['homeAvatar','composerAvatar','searchAvatar','dsAvatar','notifAvatar','drawerAvatar','sheetAvatar'].forEach(function(id){var e=$(id);if(e)e.textContent=name.charAt(0)});
  if($('drawerName'))$('drawerName').innerHTML=esc(name)+(auth.premium?' <svg class="icon lock" style="color:var(--yellow)"><use href="#i-verified"/></svg>':' <svg class="icon lock"><use href="#i-lock"/></svg>');
  if($('drawerHandle'))$('drawerHandle').textContent='@'+handle;
  if($('dpFollowing'))$('dpFollowing').textContent=(state.following[clientId]||[]).length;
  if($('dpFollowers'))$('dpFollowers').textContent='0';
}

/* ---------- 信息流 ---------- */
function renderContent(text){return esc(text).replace(/(^|\s)(#[^\s#]+)/g,'$1<span class="tag">$2</span>')}
function visiblePosts(){var list=state.posts.slice();
  if(state.search){var kw=state.search.toLowerCase();list=list.filter(function(p){var u=getUser(p.author);return (p.content||'').toLowerCase().indexOf(kw)>=0||u.name.toLowerCase().indexOf(kw)>=0||u.handle.toLowerCase().indexOf(kw)>=0})}
  else if(state.activeTab==='following'){var f=state.following[clientId]||[];list=list.filter(function(p){return p.author===clientId||f.indexOf(p.author)>=0})}
  return list}
function renderFeed(){
  var feed=$('feed'),list=visiblePosts();
  if(!list.length){feed.innerHTML='<div class="empty-state"><h3>这里还没有帖子</h3><p>成为第一个发帖的人，分享此刻正在发生的事。</p></div>';return}
  feed.innerHTML=list.map(function(p){
    var u=getUser(p.author),liked=!!state.liked[p.id],reposted=!!state.reposted[p.id],bookmarked=!!state.bookmarked[p.id];
    var likes=p.stats.likes+(liked?1:0),reposts=p.stats.reposts+(reposted?1:0);
    var mediaHTML=p.media?'<div class="post-media '+p.media.cls+'">'+p.media.label+'<span class="m-caption">'+esc(p.media.caption)+'</span></div>':'';
    var repliesHTML=(p.replies&&p.replies.length)?'<div class="reply-list">'+p.replies.map(function(r){var ru=getUser(r.author);return '<div class="reply-item"><span class="avatar" style="background:'+ru.grad+'">'+ru.ini+'</span><div><div class="r-head"><b>'+esc(ru.name)+'</b> '+esc(ru.handle)+' · '+timeAgo(r.time)+'</div><div>'+renderContent(r.content)+'</div></div></div>'}).join('')+'</div>':'';
    var verified=u.verified?'<svg class="verified"><use href="#i-verified"/></svg>':'';
    return '<article class="post" data-id="'+p.id+'"><span class="avatar" style="background:'+u.grad+'">'+u.ini+'</span><div class="post-main">'+
      '<div class="post-head"><span class="p-name">'+esc(u.name)+'</span>'+verified+'<span class="p-handle">'+esc(u.handle)+'</span><span class="p-dot">·</span><span class="p-time">'+timeAgo(p.time)+'</span><button class="p-more" data-more="'+p.id+'"><svg class="icon"><use href="#i-dots"/></svg></button></div>'+
      '<div class="post-text">'+renderContent(p.content)+'</div>'+mediaHTML+
      '<div class="post-actions">'+
      '<button class="act act-reply" data-act="reply"><span class="act-circle"><svg class="icon"><use href="#i-reply"/></svg></span><span>'+fmtNum(p.stats.replies)+'</span></button>'+
      '<button class="act act-rt '+(reposted?'on':'')+'" data-act="rt"><span class="act-circle"><svg class="icon"><use href="#i-rt"/></svg></span><span>'+fmtNum(reposts)+'</span></button>'+
      '<button class="act act-like '+(liked?'on':'')+'" data-act="like"><span class="act-circle"><svg class="icon"><use href="#i-heart-f"/></svg></span><span>'+fmtNum(likes)+'</span></button>'+
      '<button class="act act-views" data-act="views"><span class="act-circle"><svg class="icon"><use href="#i-views"/></svg></span><span>'+fmtNum(p.stats.views)+'</span></button>'+
      '<button class="act act-bm '+(bookmarked?'on':'')+'" data-act="bm"><span class="act-circle"><svg class="icon"><use href="#i-bookmark"/></svg></span></button>'+
      '<button class="act act-share" data-act="share"><span class="act-circle"><svg class="icon"><use href="#i-share"/></svg></span></button>'+
      '</div>'+repliesHTML+'</div></article>'
  }).join('');
}
window.switchTab=function(tab){state.activeTab=tab;state.search='';
  document.querySelectorAll('#scr-home .tl-tab').forEach(function(b){b.classList.toggle('active',b.dataset.tab===tab)});
  renderFeed();window.scrollTo({top:0,behavior:'smooth'})};

// 信息流事件委托
$('feed').addEventListener('click',function(e){
  var article=e.target.closest('.post');if(!article)return;var id=article.dataset.id,post=state.posts.find(function(p){return p.id===id});if(!post)return;
  if(e.target.closest('[data-more]')){toast('帖子链接已复制');try{navigator.clipboard&&navigator.clipboard.writeText(location.href.split('#')[0]+'#'+id)}catch(err){}return}
  var actBtn=e.target.closest('[data-act]');if(!actBtn)return;var act=actBtn.dataset.act;
  if(act==='like'){send({type:'react',postId:id,kind:'like',who:clientId});var on=!state.liked[id];if(on)state.liked[id]=true;else delete state.liked[id];actBtn.classList.toggle('on',on);actBtn.classList.remove('pop');void actBtn.offsetWidth;actBtn.classList.add('pop');var sp=actBtn.querySelector('span:last-child');if(sp)sp.textContent=fmtNum(post.stats.likes+(on?1:0));saveState()}
  else if(act==='rt'){send({type:'react',postId:id,kind:'repost',who:clientId});var on=!state.reposted[id];if(on)state.reposted[id]=true;else delete state.reposted[id];actBtn.classList.toggle('on',on);toast(on?'已转发':'已取消转发');saveState()}
  else if(act==='bm'){send({type:'react',postId:id,kind:'bookmark',who:clientId});var on=!state.bookmarked[id];if(on)state.bookmarked[id]=true;else delete state.bookmarked[id];actBtn.classList.toggle('on',on);toast(on?'已添加到书签':'已移出书签');saveState()}
  else if(act==='share'){toast('链接已复制');try{navigator.clipboard&&navigator.clipboard.writeText(location.href+'#'+id)}catch(err){}}
  else if(act==='views'){toast('浏览量 '+fmtNum(post.stats.views))}
  else if(act==='reply'){var text=prompt('发布你的回复：','');if(text&&text.trim())send({type:'reply',postId:id,content:text.trim(),author:clientId})}
});

/* ---------- 发帖 ---------- */
window.openComposer=function(){$('composerOverlay').classList.add('show');setTimeout(function(){$('composerText').focus()},120)};
window.closeComposer=function(){$('composerOverlay').classList.remove('show')};
function composerInputChanged(){var v=$('composerText').value;var len=v.length;
  $('composerCounter').textContent=len>MAX_LEN?(MAX_LEN-len):(len?len+' / '+MAX_LEN:'');
  $('composerCounter').style.color=len>MAX_LEN?'var(--red)':'var(--text2)';
  $('composerPostBtn').disabled=!v.trim()||len>MAX_LEN}
window.publishPost=function(){var text=$('composerText').value.trim();if(!text)return;if(text.length>MAX_LEN){toast('内容超过 '+MAX_LEN+' 字');return}
  send({type:'post',content:text,author:state.account?clientId:'me'});
  $('composerText').value='';composerInputChanged();closeComposer();
};

/* ---------- 搜索 / 探索 ---------- */
var TRENDS=[{cat:'科技 · 热门',name:'#AI创造营',count:'12.4 万帖',kw:'AI'},{cat:'趋势',name:'#前端开发',count:'8.9 万帖',kw:'前端'},
  {cat:'体育 · 趋势',name:'世界杯',count:'5.2 万帖',kw:'世界杯'},{cat:'热门',name:'#效率工具',count:'3.1 万帖',kw:'效率'}];
function renderExplore(){
  $('trendList').innerHTML=TRENDS.map(function(t){return '<div class="trend-item" onclick="searchTrend(\''+t.kw+'\')"><div class="cat">'+t.cat+'</div><div class="name">'+t.name+'</div><div class="count">'+t.count+'</div></div>'}).join('');
  var keys=['lin','cat','fish'];
  $('whoList').innerHTML=keys.map(function(k){var u=getUser(k),f=(state.following[clientId]||[]).indexOf(k)>=0;
    return '<div class="who-item"><span class="avatar" style="background:'+u.grad+'">'+u.ini+'</span><div class="who-info"><div class="w-name">'+esc(u.name)+(u.verified?'<svg class="verified"><use href="#i-verified"/></svg>':'')+'</div><div class="w-handle">'+esc(u.handle)+'</div></div><button class="follow-btn '+(f?'following':'')+'" onclick="toggleFollow(\''+k+'\')">'+(f?'已关注':'关注')+'</button></div>'}).join('');
}
window.toggleFollow=function(k){send({type:'follow',who:clientId,target:k,on:(state.following[clientId]||[]).indexOf(k)<0});
  var arr=state.following[clientId]||(state.following[clientId]=[]),i=arr.indexOf(k);
  if(i>=0)arr.splice(i,1);else arr.push(k);saveState();renderExplore();toast(i>=0?'已取消关注':'已关注 '+getUser(k).name)};
window.onExploreInput=function(v){clearTimeout(window._expT);window._expT=setTimeout(function(){applyExplore(v)},200)};
window.onExploreKey=function(e){if(e.key==='Enter'){clearTimeout(window._expT);applyExplore(e.target.value);e.target.blur()}};
function applyExplore(v){v=v.trim();state.search=v;
  if(!v){$('exploreDefault').classList.remove('hidden');$('exploreResults').classList.add('hidden');return}
  $('exploreDefault').classList.add('hidden');$('exploreResults').classList.remove('hidden');
  var hits=[];Object.keys(USERS).forEach(function(k){var u=USERS[k];if(u.name.toLowerCase().indexOf(v.toLowerCase())>=0||u.handle.toLowerCase().indexOf(v.toLowerCase())>=0)hits.push({type:'user',k:k,u:u})});
  var posts=state.posts.filter(function(p){return (p.content||'').toLowerCase().indexOf(v.toLowerCase())>=0});
  var html='<h3 class="sec-title">用户</h3>';
  html+=hits.length?hits.map(function(h){return '<div class="search-hit" onclick="openUserChat(\''+h.k+'\')"><span class="avatar" style="background:'+h.u.grad+'">'+h.u.ini+'</span><div><b>'+esc(h.u.name)+'</b><span>'+esc(h.u.handle)+'</span></div></div>'}).join(''):'<div style="padding:14px 16px;color:var(--text2)">无匹配用户</div>';
  html+='<h3 class="sec-title">帖子</h3>';
  html+=posts.length?posts.map(function(p){var u=getUser(p.author);return '<div class="search-hit" onclick="goScreen(\'home\')"><span class="avatar" style="background:'+u.grad+'">'+u.ini+'</span><div style="min-width:0"><b>'+esc(u.name)+'</b><span style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+esc(p.content)+'</span></div></div>'}).join(''):'<div style="padding:14px 16px;color:var(--text2)">无匹配帖子</div>';
  $('exploreResults').innerHTML=html;
}
window.searchTrend=function(kw){goScreen('search');$('exploreInput').value=kw;applyExplore(kw)};

/* ---------- DeepSeek ---------- */
function dsKey(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();dsSend()}}
window.dsKey=dsKey;
window.dsCompose=function(){$('dsInput').focus()};
window.dsNewChat=function(){dsHistory=[];$('dsThread').innerHTML='';$('dsWelcome').classList.remove('hidden');toast('已开始新对话')};
window.dsSend=function(){
  var input=$('dsInput'),text=input.value.trim();if(!text||dsBusy)return;
  input.value='';input.style.height='auto';
  $('dsWelcome').classList.add('hidden');
  appendDs('user',text);
  dsHistory.push({role:'user',content:text});
  dsBusy=true;$('dsSend').disabled=true;
  var typing=document.createElement('div');typing.className='ds-msg ai';typing.id='dsTyping';
  typing.innerHTML='<span class="avatar" style="background:linear-gradient(135deg,#1d9bf0,#0d6efd)">✦</span><div class="ds-bubble"><span class="ds-typing"><i></i><i></i><i></i></span></div>';
  $('dsThread').appendChild(typing);typing.scrollIntoView({behavior:'smooth',block:'end'});
  fetch('/api/deepseek',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({messages:dsHistory})})
    .then(function(r){return r.json()})
    .then(function(j){
      if($('dsTyping'))$('dsTyping').remove();
      if(j.ok){appendDs('ai',j.reply);dsHistory.push({role:'assistant',content:j.reply})}
      else{appendDs('ai',(j.message||'请求失败')+'\n\n提示：请在「设置和隐私」里配置 DeepSeek Key。')}
    })
    .catch(function(e){if($('dsTyping'))$('dsTyping').remove();appendDs('ai','网络异常：'+e.message)})
    .finally(function(){dsBusy=false;$('dsSend').disabled=false});
};
function appendDs(role,text){var el=document.createElement('div');el.className='ds-msg '+(role==='user'?'user':'ai');
  var av=role==='user'?(auth.name||'D').charAt(0):'✦';
  var bg=role==='user'?'linear-gradient(135deg,#667eea,#764ba2)':'linear-gradient(135deg,#1d9bf0,#0d6efd)';
  el.innerHTML='<span class="avatar" style="background:'+bg+'">'+esc(av)+'</span><div class="ds-bubble">'+esc(text)+'</div>';
  $('dsThread').appendChild(el);el.scrollIntoView({behavior:'smooth',block:'end'})}

/* ---------- 通知 ---------- */
var notifTab='all';
window.switchNotifTab=function(t){notifTab=t;document.querySelectorAll('#scr-notifications .tl-tab').forEach(function(b){b.classList.toggle('active',b.dataset.ntab===t)});renderNotifications()};
function renderNotifications(){
  var list=state.notifications.slice().sort(function(a,b){return b.time-a.time});
  if(notifTab==='unread')list=list.filter(function(n){return !n.read});
  var unread=state.notifications.filter(function(n){return !n.read}).length;
  var dot=$('bnUnread');if(dot)dot.classList.toggle('hidden',unread===0);
  if(!list.length){$('notifList').innerHTML='<div class="empty-state"><h3>暂无通知</h3><p>'+(notifTab==='unread'?'所有通知都已读。':'有新动态时会显示在这里。')+'</p></div>';return}
  $('notifList').innerHTML=list.map(function(n){
    var isWB=n.icon==='workbuddy';
    var ico=isWB?'<svg><use href="#i-sparkle"/></svg>':esc((n.title||'通').charAt(0));
    return '<div class="notif-card '+(n.read?'':'unread')+'" data-id="'+n.id+'">'+
      '<div class="notif-ico '+(isWB?'wb':'')+'">'+ico+'</div><div class="notif-content">'+
      '<div class="notif-app"><b>'+(isWB?'WorkBuddy':'DUHC')+'</b> · '+timeAgo(n.time)+'</div>'+
      '<div class="notif-title">'+esc(n.title)+'</div>'+
      '<div class="notif-body">'+esc(n.body)+'</div>'+
      (n.href?'<div class="translate-note"><a href="#" onclick="event.stopPropagation();handleNotifHref(\''+n.id+'\')">查看详情 →</a></div>':'')+
      '</div></div>'
  }).join('');
}
$('notifList').addEventListener('click',function(e){var card=e.target.closest('.notif-card');if(!card)return;var id=card.dataset.id;
  send({type:'notify_read',id:id});var n=state.notifications.find(function(x){return x.id===id});if(n)n.read=true;saveState();renderNotifications();
  if(n&&n.href)handleNotifHref(id);
});
window.handleNotifHref=function(id){var n=state.notifications.find(function(x){return x.id===id});if(!n)return;
  toast(n.href==='#pomodoro'?'这是你的番茄钟任务通知':'已跳转')};

/* ---------- 消息 ---------- */
function conversations(){
  var map={};
  state.dms.forEach(function(m){
    var other=m.from===clientId?m.to:m.from;
    if(!map[other])map[other]={key:other,messages:[],unread:0,last:0};
    var c=map[other];c.messages.push(m);if(m.time>c.last)c.last=m.time;
    if(m.to===clientId&&!m.read)c.unread++;
  });
  return Object.keys(map).map(function(k){return map[k]}).sort(function(a,b){return b.last-a.last});
}
window.toggleMsgFilter=function(){state.msgFilter=state.msgFilter==='all'?'unread':'all';
  $('msgFilterLabel').textContent=state.msgFilter==='all'?'全部':'未读';renderMessages()};
function renderMessages(){
  var q=($('msgSearch').value||'').trim().toLowerCase();
  var convs=conversations().filter(function(c){var u=getUser(c.key);return !q||u.name.toLowerCase().indexOf(q)>=0||u.handle.toLowerCase().indexOf(q)>=0});
  if(state.msgFilter==='unread')convs=convs.filter(function(c){return c.unread>0});
  var totalUnread=conversations().reduce(function(s,c){return s+c.unread},0);
  var dot=$('bnMsgDot');if(dot)dot.classList.toggle('hidden',totalUnread===0);
  if(!convs.length){$('convList').innerHTML='<div class="empty-state"><h3>暂无聊天</h3><p>点击左上角图标开始新对话。</p></div>';return}
  $('convList').innerHTML=convs.map(function(c){var u=getUser(c.key);var last=c.messages[c.messages.length-1];
    return '<div class="conv" data-key="'+c.key+'"><span class="avatar" style="background:'+u.grad+'">'+u.ini+'</span>'+
      '<div class="conv-main"><div class="conv-top"><span class="conv-name">'+esc(u.name)+'</span><span class="conv-handle">'+esc(u.handle)+'</span><span class="conv-time">'+timeAgo(c.last)+'</span></div>'+
      '<div class="conv-msg '+(last.from===clientId?'mine':'')+'">'+esc(last.text)+'</div></div>'+
      (c.unread?'<span class="unread-badge">'+c.unread+'</span>':'')+'</div>'
  }).join('');
}
$('convList').addEventListener('click',function(e){var c=e.target.closest('.conv');if(c)openChat(c.dataset.key)});
window.openChat=function(key){
  currentChat=key;var u=getUser(key);
  $('chatName').textContent=u.name;$('chatHandle').textContent=u.handle;
  $('chatAvatar').textContent=u.ini;$('chatAvatar').style.background=u.grad;
  $('chatView').classList.remove('hidden');renderChatThread();
  send({type:'dm_read',me:clientId,other:key});
  setTimeout(function(){state.dms.forEach(function(m){if(m.to===clientId&&m.from===key)m.read=true});saveState();renderMessages();var dot=$('bnMsgDot');if(dot)dot.classList.add('hidden')},300);
};
window.closeChat=function(){$('chatView').classList.add('hidden');currentChat=null;renderMessages()};
function renderChatThread(){
  if(!currentChat)return;
  var msgs=state.dms.filter(function(m){return (m.from===clientId&&m.to===currentChat)||(m.from===currentChat&&m.to===clientId)}).sort(function(a,b){return a.time-b.time});
  $('chatThread').innerHTML=msgs.length?msgs.map(function(m){return '<div class="dm-msg '+(m.from===clientId?'me':'them')+'">'+esc(m.text)+'</div>'}).join(''):'<div class="empty-state"><p>还没有消息，打个招呼吧。</p></div>';
  setTimeout(function(){$('chatThread').scrollTop=$('chatThread').scrollHeight},50);
}
function chatKey(e){if(e.key==='Enter'){e.preventDefault();sendDM()}}
window.chatKey=chatKey;
window.sendDM=function(){var input=$('chatInput'),text=input.value.trim();if(!text||!currentChat)return;
  send({type:'dm_send',from:clientId,to:currentChat,text:text});
  state.dms.push({id:'m'+Date.now()+Math.random().toString(36).slice(2,5),from:clientId,to:currentChat,text:text,time:Date.now(),read:false});
  input.value='';saveState();renderChatThread();renderMessages();
};
window.openNewChat=function(){$('newChatOverlay').classList.add('show');renderNewChatList()};
window.closeNewChat=function(){$('newChatOverlay').classList.remove('show')};
function renderNewChatList(){var q=($('newChatSearch').value||'').trim().toLowerCase();
  var keys=Object.keys(USERS).filter(function(k){return k!==clientId&&(!q||USERS[k].name.toLowerCase().indexOf(q)>=0||USERS[k].handle.toLowerCase().indexOf(q)>=0)});
  $('newChatList').innerHTML=keys.map(function(k){var u=USERS[k];return '<div class="newchat-item" data-key="'+k+'"><span class="avatar" style="background:'+u.grad+'">'+u.ini+'</span><div><b style="font-size:14px">'+esc(u.name)+'</b><div style="color:var(--text2);font-size:13px">'+esc(u.handle)+'</div></div></div>'}).join('')||'<div style="padding:18px;color:var(--text2)">无匹配用户</div>';
}
$('newChatList').addEventListener('click',function(e){var it=e.target.closest('.newchat-item');if(!it)return;closeNewChat();goScreen('messages');openChat(it.dataset.key)});
window.openUserChat=function(k){goScreen('messages');openChat(k)};

/* ---------- 抽屉 / 二级页面 ---------- */
window.openDrawer=function(){$('drawerOverlay').classList.add('show')};
window.closeDrawer=function(e){if(!e||e.target===$('drawerOverlay'))$('drawerOverlay').classList.remove('show')};
window.drawerGo=function(id,fn){$('drawerOverlay').classList.remove('show');setTimeout(function(){if(typeof fn==='function')fn()},180)};
function showSubPage(title,html){$('subTitle').textContent=title;$('subBody').innerHTML=html;$('subPage').classList.remove('hidden')}
window.closeSubPage=function(){$('subPage').classList.add('hidden')};
window.profilePage=function(){var u=getUser(clientId);showSubPage('个人资料','<div style="text-align:center;padding:20px 0"><span class="avatar avatar-lg" style="width:72px;height:72px;font-size:26px;background:'+u.grad+'">'+u.ini+'</span><h2>'+esc(u.name)+'</h2><p>'+esc(u.handle)+'</p></div><p>已发帖 '+state.posts.filter(function(p){return p.author===clientId}).length+' 条 · 关注 '+((state.following[clientId]||[]).length)+' 人</p><button class="pay-btn" onclick="openAccountModal()">编辑资料</button>')};
window.communitiesPage=function(){showSubPage('社群','<h2>发现社群</h2><p>社群功能演示中。你可以关注用户、参与话题讨论。</p>')};
window.bookmarksPage=function(){var ids=Object.keys(state.bookmarked);var posts=state.posts.filter(function(p){return ids.indexOf(p.id)>=0});
  showSubPage('书签',posts.length?posts.map(function(p){return '<div style="padding:12px 0;border-bottom:1px solid var(--border)"><b>'+esc(getUser(p.author).name)+'</b><p>'+esc(p.content)+'</p></div>'}).join(''):'<div class="empty-state"><h3>暂无书签</h3><p>在帖子中点击书签图标即可收藏。</p></div>')};
window.listsPage=function(){showSubPage('列表','<h2>列表</h2><p>你还没有创建任何列表。</p>')};
window.spacesPage=function(){showSubPage('空间','<h2>Spaces</h2><p>语音空间功能演示中。</p>')};
window.requestsPage=function(){showSubPage('关注请求','<h2>关注请求</h2><p>暂时没有新的关注请求。</p>')};
window.studioPage=function(){showSubPage('创作者工作室','<h2>创作者工作室</h2><p>你的发帖数：'+state.posts.filter(function(p){return p.author===clientId}).length+'</p>')};
window.automationPage=function(){showSubPage('自动化工作','<h2>自动化工作</h2><p>这里可以看到你的定时任务，例如「更新我的番茄钟」。</p><div class="notif-card"><div class="notif-ico wb"><svg><use href="#i-sparkle"/></svg></div><div class="notif-content"><div class="notif-title">更新我的番茄钟</div><div class="notif-body">增加创意功能，每次改动不大。</div></div></div>')};
window.helpPage=function(){showSubPage('帮助中心','<h2>帮助中心</h2><p>如需帮助，请通过消息联系我们。</p>')};

/* ---------- 账号资料 ---------- */
var HANDLE_RE=/^[A-Za-z0-9_]{3,20}$/;
window.openAccountModal=function(){$('accountName').value=auth.name;$('accountHandle').value=auth.handle;checkAccountFields();$('accountOverlay').classList.add('show')};
window.closeAccountModal=function(){$('accountOverlay').classList.remove('show')};
function validateAccount(name,handle){var used=Object.keys(USERS).filter(function(k){return k!==clientId}).some(function(k){return USERS[k].name.toLowerCase()===name.toLowerCase()||USERS[k].handle.toLowerCase()==='@'+handle.toLowerCase()});
  var r={n:'',h:''};
  if(!name)r.n='请输入昵称';else if(name.length>20)r.n='昵称不超过 20 字';else if(used&&Object.keys(USERS).filter(function(k){return k!==clientId}).some(function(k){return USERS[k].name.toLowerCase()===name.toLowerCase()}))r.n='该昵称已被占用';else r.n='✓ 昵称可用';
  if(!handle)r.h='请输入用户名';else if(!HANDLE_RE.test(handle))r.h='需 3–20 位字母、数字、下划线';else if(used&&Object.keys(USERS).filter(function(k){return k!==clientId}).some(function(k){return USERS[k].handle.toLowerCase()==='@'+handle.toLowerCase()}))r.h='该用户名已被占用';else r.h='✓ 用户名可用';
  return r}
window.checkAccountFields=function(){var name=$('accountName').value.trim(),handle=$('accountHandle').value.trim().replace(/^@/,''),v=validateAccount(name,handle);
  var nh=$('nameHint'),hh=$('handleHint');nh.textContent=v.n;nh.className='hint'+(v.n.indexOf('✓')===0?' ok':(name?' err':''));hh.textContent=v.h;hh.className='hint'+(v.h.indexOf('✓')===0?' ok':(handle?' err':''));
  var ok=v.n.indexOf('✓')===0&&v.h.indexOf('✓')===0;$('accountSubmit').disabled=!ok};
window.submitAccount=function(){var name=$('accountName').value.trim(),handle=$('accountHandle').value.trim().replace(/^@/,''),v=validateAccount(name,handle);
  if(v.n.indexOf('✓')!==0||v.h.indexOf('✓')!==0){toast(v.n.indexOf('✓')!==0?v.n:v.h);return}
  auth.name=name;auth.handle=handle;saveAuth();state.account={name:name,handle:handle};saveState();
  send({type:'register',name:name,handle:handle,who:clientId});applyAccount();closeAccountModal();toast('资料已保存 ✓')};

/* ---------- 订阅 / 真实支付 ---------- */
var PLAN_PRICE={m1:1.5,m5:5,m12:12};
window.openSubModal=function(){
  if(auth.premium){toast('你已是 Premium 会员');return}
  $('subOverlay').classList.add('show');
  fetch('/api/pay/status').then(function(r){return r.json()}).then(function(j){
    $('payStatus')&&($('payStatus').textContent=j.configured?'已配置':'未配置');
    if(!j.configured)$('payNote').innerHTML='⚠️ 服务端尚未配置支付密钥。请在「设置和隐私 → 支付」填入 Stripe 密钥后即可真实收款。测试可用卡 4242 4242 4242 4242。';
    else $('payNote').textContent='由 Stripe 安全支付 · 测试卡 4242 4242 4242 4242';
  }).catch(function(){});
};
window.closeSubModal=function(){$('subOverlay').classList.remove('show')};
window.selectPlan=function(id){selectedPlan=id;document.querySelectorAll('.plan').forEach(function(p){p.classList.toggle('selected',p.dataset.plan===id)});$('subAmt').textContent='¥'+PLAN_PRICE[id]};
window.doCheckout=function(){
  var btn=$('payBtn');btn.disabled=true;btn.textContent='正在创建支付…';
  fetch('/api/checkout',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({plan:selectedPlan,who:clientId})})
    .then(function(r){return r.json()})
    .then(function(j){
      btn.disabled=false;btn.textContent='使用 Stripe 安全支付';
      if(j.ok&&j.url){location.href=j.url}
      else{toast(j.message||'创建支付失败');$('payNote').textContent=j.message||''}
    })
    .catch(function(e){btn.disabled=false;btn.textContent='使用 Stripe 安全支付';toast('连接支付网关失败')});
};

/* ---------- 设置 ---------- */
window.openSettings=function(){$('settingsOverlay').classList.add('show');
  fetch('/api/deepseek/status').then(function(r){return r.json()}).then(function(j){if($('dsStatus'))$('dsStatus').textContent=j.configured?'✓ 已配置':'未配置'}).catch(function(){});
  fetch('/api/pay/status').then(function(r){return r.json()}).then(function(j){if($('payStatus'))$('payStatus').textContent=j.configured?'✓ 已配置':'未配置'}).catch(function(){});
};
window.closeSettings=function(){$('settingsOverlay').classList.remove('show')};
window.saveDSKey=function(){var k=$('dsKeyInput').value.trim();if(!k){toast('请输入 Key');return}
  fetch('/api/set-deepseek-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:k})}).then(function(r){return r.json()}).then(function(j){toast(j.message||'已保存');if(j.ok){$('dsStatus').textContent='✓ 已配置';$('dsKeyInput').value=''}}).catch(function(){toast('保存失败')})};
window.saveStripeKey=function(){var k=$('stripeKeyInput').value.trim();if(!k){toast('请输入密钥');return}
  fetch('/api/set-stripe-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:k})}).then(function(r){return r.json()}).then(function(j){toast(j.message||'已保存');if(j.ok){$('payStatus').textContent='✓ 已配置';$('stripeKeyInput').value=''}}).catch(function(){toast('保存失败')})};

/* ---------- 统一渲染 ---------- */
function renderAll(){applyAccount();renderFeed();renderExplore();renderNotifications();renderMessages();if(currentChat)renderChatThread()}
document.addEventListener('keydown',function(e){if(e.key==='Escape'){
  ['composerOverlay','subOverlay','accountOverlay','settingsOverlay','newChatOverlay','drawerOverlay'].forEach(function(id){$(id).classList.remove('show')});
  $('subPage').classList.add('hidden');if(currentChat)closeChat();
}});
$('composerOverlay').addEventListener('click',function(e){if(e.target===$('composerOverlay'))closeComposer()});
$('subOverlay').addEventListener('click',function(e){if(e.target===$('subOverlay'))closeSubModal()});
$('accountOverlay').addEventListener('click',function(e){if(e.target===$('accountOverlay'))closeAccountModal()});
$('settingsOverlay').addEventListener('click',function(e){if(e.target===$('settingsOverlay'))closeSettings()});
$('newChatOverlay').addEventListener('click',function(e){if(e.target===$('newChatOverlay'))closeNewChat()});

/* ---------- 启动 ---------- */
try{clientId=localStorage.getItem(CLIENT_KEY);if(!clientId){clientId='c_'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);localStorage.setItem(CLIENT_KEY,clientId)}}catch(e){clientId='c_'+Math.random().toString(36).slice(2)}
loadAuth();loadState();
if(auth.loggedIn){enterApp()}else{$('authScreen').classList.remove('hidden');$('appView').classList.add('hidden')}
setInterval(function(){if(currentScreen==='home'&&!state.search)renderFeed()},60000);
})();
