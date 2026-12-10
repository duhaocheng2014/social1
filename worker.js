// ============================================================
// DUHCSCORP —— Cloudflare Worker + Durable Object 后端
// 部署即上线；单一 DO 实例 + WebSocket 广播 = 全球实时同步
// 前端两个 HTML 以文本方式内嵌，无需额外目录
// ============================================================
import userPage from './index.html';
import adminPage from './admin.html';
import appCss from './app.css';
import appJs from './app.js';
import paySuccess from './pay-success.html';

const BUILTIN_USERS = {
  me:   { name: '星野', handle: '@xingye_dev', grad: 'linear-gradient(135deg,#667eea,#764ba2)', ini: '星', verified: false },
  lin:  { name: '林晓科技', handle: '@lin_tech', grad: 'linear-gradient(135deg,#1d9bf0,#7856ff)', ini: '林', verified: true },
  mu:   { name: '木木设计', handle: '@mumu_design', grad: 'linear-gradient(135deg,#ff6b6b,#ffa94d)', ini: '木', verified: true },
  zhe:  { name: '阿哲同学', handle: '@zhe_codes', grad: 'linear-gradient(135deg,#11998e,#38ef7d)', ini: '哲', verified: false },
  sea:  { name: '阿远在路上', handle: '@yuan_travel', grad: 'linear-gradient(135deg,#f7971e,#ffd200)', ini: '远', verified: false },
  cat:  { name: '哲学猫', handle: '@philosophy_cat', grad: 'linear-gradient(135deg,#8e2de2,#c471ed)', ini: '猫', verified: false },
  fish: { name: '小鱼健身', handle: '@fish_fit', grad: 'linear-gradient(135deg,#00c6ff,#0072ff)', ini: '鱼', verified: false },
  note: { name: '云端笔记', handle: '@cloud_notes', grad: 'linear-gradient(135deg,#f953c6,#b91d73)', ini: '云', verified: true },
  food: { name: '深夜食堂', handle: '@midnight_kitchen', grad: 'linear-gradient(135deg,#b78628,#8e4b10)', ini: '夜', verified: false }
};
// 默认信息流为空——不预置任何假帖子
const SEED_POSTS = [];
const PAY_PLANS = { m1:{amt:150,months:1,label:'DUHC Premium 月付'}, m5:{amt:500,months:5,label:'DUHC Premium 5个月'}, m12:{amt:1200,months:12,label:'DUHC Premium 12个月'} };
// 默认通知：用户要求把「任务已完成」这条通知内容做进去，且可用
const SEED_NOTIFICATIONS = [
  { id:'n_wb_1', icon:'workbuddy', title:'任务已完成',
    body:'定时任务：更新我的番茄钟，增加创意功能，每次改动不大，用户不会用不习惯。',
    time:Date.now()-60*1000, read:false, href:'#pomodoro' }
];

function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'content-type': 'application/json' } });
}

// ---------- Durable Object：全局状态中心 ----------
export class SocialRoom {
  constructor(state, env) { this.state = state; this.env = env; this.sessions = new Set(); this.data = null; }

  async initialize() {
    if (this.data) return;
    this.data = await this.state.storage.get('data');
    if (!this.data) {
      this.data = { posts: JSON.parse(JSON.stringify(SEED_POSTS)), users: JSON.parse(JSON.stringify(BUILTIN_USERS)),
        likes:{}, reposts:{}, bookmarks:{}, following:{}, banned:{}, notice:'',
        dms:[], subs:{}, notifications:JSON.parse(JSON.stringify(SEED_NOTIFICATIONS)) };
      await this.state.storage.put('data', this.data);
    }
    if (!this.data.users) this.data.users = JSON.parse(JSON.stringify(BUILTIN_USERS));
    ['likes','reposts','bookmarks','following','banned','subs'].forEach(k => { if (!this.data[k]) this.data[k] = {}; });
    if (!Array.isArray(this.data.dms)) this.data.dms = [];
    if (!Array.isArray(this.data.notifications) || !this.data.notifications.length) this.data.notifications = JSON.parse(JSON.stringify(SEED_NOTIFICATIONS));
  }
  fullState() {
    const d = this.data;
    return { posts:d.posts, users:d.users, likes:d.likes, reposts:d.reposts, bookmarks:d.bookmarks,
      following:d.following, banned:d.banned, notice:d.notice || '', dms:d.dms, subs:d.subs, notifications:d.notifications };
  }
  publicState() {
    const d = this.data;
    return { posts:d.posts, users:d.users, likes:d.likes, reposts:d.reposts, bookmarks:d.bookmarks,
      following:d.following, notice:d.notice || '', dms:d.dms, subs:d.subs, notifications:d.notifications };
  }
  send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch (e) {} }
  broadcast() {
    const msg = JSON.stringify({ type:'patch', data:this.publicState() });
    for (const ws of this.sessions) { try { ws.send(msg); } catch (e) { this.sessions.delete(e); } }
  }
  async persist() { await this.state.storage.put('data', this.data); }

  async fetch(request) {
    await this.initialize();
    const url = new URL(request.url);
    if (url.pathname.startsWith('/admin/')) return this.handleAdmin(request, url);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status:400 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.sessions.add(server);
    server.addEventListener('message', e => this.onMessage(server, e.data));
    server.addEventListener('close', () => this.sessions.delete(server));
    server.addEventListener('error', () => this.sessions.delete(server));
    this.send(server, { type:'snapshot', data:this.publicState() });
    return new Response(null, { status:101, webSocket:client });
  }

  async handleAdmin(request, url) {
    const action = url.pathname.split('/')[2];
    const d = this.data;
    if (action === 'state' && request.method === 'GET') return json({ ok:true, data:this.fullState() });
    if (request.method !== 'POST') return json({ ok:false, error:'method' }, 405);
    let p = {}; try { p = await request.json(); } catch (e) {}
    let changed = false;
    if (action === 'delete-post') { const i = d.posts.findIndex(x => x.id === p.id); if (i >= 0) { d.posts.splice(i,1); changed = true; } }
    else if (action === 'ban-user') { if (p.key && d.users[p.key]) { d.banned[p.key] = d.users[p.key]; delete d.users[p.key]; d.posts = d.posts.filter(x => x.author !== p.key); changed = true; } }
    else if (action === 'unban-user') { if (p.key && d.banned[p.key]) { d.users[p.key] = d.banned[p.key]; delete d.banned[p.key]; changed = true; } }
    else if (action === 'set-admin') { if (p.key && d.users[p.key]) { d.users[p.key].admin = !!p.on; changed = true; } }
    else if (action === 'notice') { d.notice = String(p.text||'').slice(0,200); changed = true; }
    else if (action === 'clear-all') { d.posts = []; changed = true; }
    else if (action === 'confirm-pay') {
      const who=p.who||'me', plan=PAY_PLANS[p.plan]?p.plan:'m1', months=PAY_PLANS[plan].months;
      const until=Date.now()+months*30*24*3600*1000;
      d.subs[who]={ plan, price:PAY_PLANS[plan].amt/100, months, until, active:true, time:Date.now(), session:p.session||'' };
      if (d.users[who]) d.users[who].premium=true;
      changed=true;
    }
    if (changed) { await this.persist(); this.broadcast(); }
    return json({ ok:changed, data:this.fullState() });
  }

  async onMessage(ws, raw) {
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    const d = this.data; let changed = false;
    if (msg.type === 'post') {
      const author = msg.author && d.users[msg.author] ? msg.author : 'me';
      const text = String(msg.content||'').slice(0,280);
      if (text.trim()) {
        d.posts.unshift({ id:'u'+Date.now()+Math.random().toString(36).slice(2,6), author, time:Date.now(), content:text,
          media:null, stats:{replies:0,reposts:0,likes:0,views:1}, replies:[] });
        if (d.posts.length > 500) d.posts.length = 500;
        changed = true; this.send(ws, { type:'ack', action:'post', message:'发帖成功 🎉' });
      }
    } else if (msg.type === 'reply') {
      const post = d.posts.find(p => p.id === msg.postId), text = String(msg.content||'').slice(0,280);
      if (post && text.trim()) { post.replies = post.replies||[]; post.replies.push({author:msg.author||'me',content:text,time:Date.now()}); post.stats.replies=(post.stats.replies||0)+1; changed = true; this.send(ws,{type:'ack',action:'reply',message:'回复已发布'}); }
    } else if (msg.type === 'react') {
      const post = d.posts.find(p=>p.id===msg.postId), who=msg.who||'me', kind=msg.kind;
      const bucket = kind==='like'?d.likes:kind==='repost'?d.reposts:d.bookmarks;
      if (post && bucket) { const map=bucket[post.id]||(bucket[post.id]={}); const on=!map[who]; if(on)map[who]=true;else delete map[who];
        if(kind==='like')post.stats.likes=Math.max(0,(post.stats.likes||0)+(on?1:-1));
        if(kind==='repost')post.stats.reposts=Math.max(0,(post.stats.reposts||0)+(on?1:-1)); changed=true; }
    } else if (msg.type === 'follow') {
      const who=msg.who||'me', target=msg.target;
      if (target) { const arr=d.following[who]||(d.following[who]=[]); const i=arr.indexOf(target);
        if(msg.on&&i<0)arr.push(target); if(!msg.on&&i>=0)arr.splice(i,1); changed=true; }
    } else if (msg.type === 'register') {
      const name=String(msg.name||'').trim().slice(0,20), handle=String(msg.handle||'').trim().replace(/^@/,'').slice(0,20), who=msg.who||'me';
      const tn=new Set(), th=new Set();
      Object.keys(d.users).forEach(k=>{ if(k===who)return; tn.add(d.users[k].name.toLowerCase()); th.add(d.users[k].handle.replace(/^@/,'').toLowerCase()); });
      if (!name||!handle||!/^[A-Za-z0-9_]{3,20}$/.test(handle)) this.send(ws,{type:'ack',action:'register',ok:false,message:'昵称或用户名格式不正确'});
      else if (tn.has(name.toLowerCase())) this.send(ws,{type:'ack',action:'register',ok:false,message:'该昵称已被占用'});
      else if (th.has(handle.toLowerCase())) this.send(ws,{type:'ack',action:'register',ok:false,message:'该用户名已被占用'});
      else { const old=d.users[who]||{}; d.users[who]={name,handle:'@'+handle,grad:old.grad||'linear-gradient(135deg,#667eea,#764ba2)',ini:name.charAt(0),verified:!!old.verified,premium:!!old.premium};
        changed=true; this.send(ws,{type:'ack',action:'register',ok:true,name,handle,message:old.name&&old.name!=='星野'?'资料已同步 ✓':'注册成功 ✓'}); }
    } else if (msg.type === 'dm_send') {
      const from=msg.from||'me', to=msg.to, text=String(msg.text||'').slice(0,1000);
      if (to && text.trim()) {
        const id='m'+Date.now()+Math.random().toString(36).slice(2,6);
        d.dms.push({ id, from, to, text, time:Date.now(), read:false });
        if (d.dms.length>3000) d.dms.splice(0,d.dms.length-3000);
        changed=true; this.send(ws,{type:'ack',action:'dm_send',id,ok:true});
      }
    } else if (msg.type === 'dm_read') {
      const me=msg.me, other=msg.other; let did=false;
      d.dms.forEach(m=>{ if(m.to===me&&m.from===other&&!m.read){m.read=true;did=true;} });
      if (did) changed=true;
    } else if (msg.type === 'subscribe') {
      const who=msg.who||'me', plan=msg.plan||'m1', months=Number(msg.months)||1;
      const until=Date.now()+months*30*24*3600*1000;
      d.subs[who]={ plan, price:Number(msg.price)||1.5, months, until, active:true, time:Date.now() };
      if (d.users[who]) d.users[who].premium=true;
      changed=true; this.send(ws,{type:'ack',action:'subscribe',ok:true,until});
    } else if (msg.type === 'unsubscribe') {
      const who=msg.who||'me';
      if (d.subs[who]) { d.subs[who].active=false; changed=true; }
      if (d.users[who]) d.users[who].premium=false;
    } else if (msg.type === 'notify_read') {
      const n=d.notifications.find(x=>x.id===msg.id);
      if (n && !n.read) { n.read=true; changed=true; }
    }
    if (changed) { await this.persist(); this.broadcast(); }
  }
}

// ---------- Worker 入口 ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      const room = env.SOCIAL_ROOM.get(env.SOCIAL_ROOM.idFromName('global'));
      return room.fetch(request);
    }
    if (url.pathname === '/api/health') return json({ ok:true, service:'DUHCSCORP', realtime:'durable-object' });
    // ===== DeepSeek 公开 API 中转（密钥仅在服务端 secret）=====
    if (url.pathname === '/api/deepseek/status') {
      const key = env.DEEPSEEK_API_KEY || '';
      return json({ configured: !!key, model:'deepseek-chat' });
    }
    if (url.pathname === '/api/deepseek' && request.method === 'POST') {
      const key = env.DEEPSEEK_API_KEY || '';
      if (!key) return json({ ok:false, error:'NO_KEY', message:'服务端尚未配置 DeepSeek API Key。请在 Cloudflare Worker 设置 secret：npx wrangler secret put DEEPSEEK_API_KEY' });
      let p={}; try { p = await request.json(); } catch(e) {}
      const messages = Array.isArray(p.messages) ? p.messages.slice(-20) : [{role:'user',content:String(p.message||'你好')}];
      try {
        const r = await fetch('https://api.deepseek.com/chat/completions', {
          method:'POST',
          headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+key },
          body: JSON.stringify({ model:'deepseek-chat', messages, stream:false, temperature:0.7, max_tokens:1024 })
        });
        const j = await r.json();
        if (j.choices && j.choices[0] && j.choices[0].message) return json({ ok:true, reply:j.choices[0].message.content, usage:j.usage||null });
        return json({ ok:false, error:'API_ERROR', message:(j.error&&j.error.message)||'DeepSeek 返回异常' });
      } catch(e) { return json({ ok:false, error:'NETWORK', message:'无法连接 DeepSeek：'+String(e.message||e) }); }
    }
    // ===== 真实支付：Stripe Checkout =====
    if (url.pathname === '/api/pay/status') return json({ configured:!!env.STRIPE_SECRET_KEY, provider:'stripe' });
    if (url.pathname === '/api/checkout' && request.method === 'POST') {
      const key=env.STRIPE_SECRET_KEY||'';
      if (!key) return json({ ok:false, error:'NO_KEY', message:'服务端尚未配置支付密钥 STRIPE_SECRET_KEY。' });
      let p={}; try{p=await request.json()}catch(e){}
      const plan=PAY_PLANS[p.plan]?p.plan:'m1', who=String(p.who||'me'), cfg=PAY_PLANS[plan];
      const origin=url.origin;
      const form=new URLSearchParams();
      form.set('mode','payment'); form.set('client_reference_id',who);
      form.set('metadata[who]',who); form.set('metadata[plan]',plan);
      form.set('line_items[0][price_data][currency]','cny');
      form.set('line_items[0][price_data][unit_amount]',String(cfg.amt));
      form.set('line_items[0][price_data][product_data][name]',cfg.label);
      form.set('line_items[0][quantity]','1');
      form.set('success_url',origin+'/pay-success.html?session_id={CHECKOUT_SESSION_ID}');
      form.set('cancel_url',origin+'/');
      try {
        const r=await fetch('https://api.stripe.com/v1/checkout/sessions',{ method:'POST', headers:{ 'Authorization':'Bearer '+key, 'Content-Type':'application/x-www-form-urlencoded' }, body:form.toString() });
        const j=await r.json();
        if (j.url) return json({ ok:true, url:j.url, session:j.id });
        return json({ ok:false, error:'STRIPE', message:(j.error&&j.error.message)||'创建支付会话失败' });
      } catch(e){ return json({ ok:false, error:'NETWORK', message:'连接支付网关失败：'+String(e.message||e) }); }
    }
    if (url.pathname === '/api/pay-verify' && request.method === 'POST') {
      const key=env.STRIPE_SECRET_KEY||'';
      let p={}; try{p=await request.json()}catch(e){}
      const sid=String(p.session_id||'');
      if (!key||!sid) return json({ ok:false, message:'参数或密钥缺失' });
      try {
        const r=await fetch('https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(sid),{ headers:{ 'Authorization':'Bearer '+key } });
        const j=await r.json();
        if (j.payment_status==='paid') {
          const room=env.SOCIAL_ROOM.get(env.SOCIAL_ROOM.idFromName('global'));
          const resp=await room.fetch(new Request('https://x/admin/confirm-pay',{ method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ who:j.client_reference_id||(j.metadata&&j.metadata.who)||'me', plan:(j.metadata&&j.metadata.plan)||'m1', session:sid }) }));
          const confirmed=await resp.json();
          return json({ ok:true, plan:confirmed.plan, until:confirmed.until, message:'支付成功，Premium 已开通' });
        }
        return json({ ok:false, message:'支付尚未完成' });
      } catch(e){ return json({ ok:false, message:'核验失败：'+String(e.message||e) }); }
    }
    if (url.pathname.startsWith('/admin/')) {
      const key = url.searchParams.get('key') || request.headers.get('x-admin-key') || '';
      if (key !== (env.ADMIN_KEY || 'duhc-admin-2026')) return json({ ok:false, error:'unauthorized' }, 403);
      const room = env.SOCIAL_ROOM.get(env.SOCIAL_ROOM.idFromName('global'));
      return room.fetch(request);
    }
    if (url.pathname === '/' || url.pathname === '/index.html')
      return new Response(userPage, { headers:{ 'content-type':'text/html; charset=utf-8' } });
    if (url.pathname === '/admin.html')
      return new Response(adminPage, { headers:{ 'content-type':'text/html; charset=utf-8' } });
    if (url.pathname === '/app.css')
      return new Response(appCss, { headers:{ 'content-type':'text/css; charset=utf-8' } });
    if (url.pathname === '/app.js')
      return new Response(appJs, { headers:{ 'content-type':'text/javascript; charset=utf-8' } });
    if (url.pathname === '/pay-success.html')
      return new Response(paySuccess, { headers:{ 'content-type':'text/html; charset=utf-8' } });
    return new Response('Not found', { status:404 });
  }
};
