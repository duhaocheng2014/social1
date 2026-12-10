// ============================================================
// DUHCSCORP —— 本地开发/测试后端（Node 纯标准库，无第三方依赖）
// 逻辑与 worker.js 完全一致：WebSocket + 全局状态 + 广播
// 启动：node server.js  然后访问 http://localhost:8787
// ============================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8787;
const DATA_FILE = path.join(__dirname, 'local-data.json');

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
// 默认通知：用户要求把「任务已完成」这条通知内容做进去，且可用
const SEED_NOTIFICATIONS = [
  { id:'n_wb_1', icon:'workbuddy', title:'任务已完成',
    body:'定时任务：更新我的番茄钟，增加创意功能，每次改动不大，用户不会用不习惯。',
    time:Date.now()-60*1000, read:false, href:'#pomodoro' }
];

function loadData() {
  let d;
  try {
    if (fs.existsSync(DATA_FILE)) d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {}
  if (!d) d = {
    posts: JSON.parse(JSON.stringify(SEED_POSTS)),
    users: JSON.parse(JSON.stringify(BUILTIN_USERS)),
    likes:{}, reposts:{}, bookmarks:{}, following:{}, banned:{}, notice:'',
    dms: [], subs: {}, notifications: JSON.parse(JSON.stringify(SEED_NOTIFICATIONS))
  };
  // 向后兼容：旧数据文件补齐新字段
  if (!Array.isArray(d.posts)) d.posts = [];
  if (!d.users) d.users = JSON.parse(JSON.stringify(BUILTIN_USERS));
  ['likes','reposts','bookmarks','following','banned','subs'].forEach(k=>{ if(!d[k]||typeof d[k]!=='object') d[k]={}; });
  if (!Array.isArray(d.dms)) d.dms = [];
  if (!Array.isArray(d.notifications) || !d.notifications.length) d.notifications = JSON.parse(JSON.stringify(SEED_NOTIFICATIONS));
  return d;
}
let data = loadData();
function persist() { try { fs.writeFileSync(DATA_FILE, JSON.stringify(data)); } catch (e) {} }
function publicState() {
  return { posts:data.posts, users:data.users, likes:data.likes, reposts:data.reposts,
    bookmarks:data.bookmarks, following:data.following, notice:data.notice||'',
    dms:data.dms, subs:data.subs, notifications:data.notifications };
}

// ---------- WebSocket 帧编解码（RFC6455，纯标准库）----------
function encodeFrame(str) {
  const payload = Buffer.from(str);
  const len = payload.length;
  let header;
  if (len < 126) { header = Buffer.alloc(2); header[1] = len; }
  else if (len < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  header[0] = 0x81; // FIN + text
  return Buffer.concat([header, payload]);
}
function decodeFrames(buf) {
  const frames = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const b1 = buf[off], b2 = buf[off + 1];
    const opcode = b1 & 0x0f, masked = (b2 & 0x80) !== 0;
    let len = b2 & 0x7f, p = off + 2;
    if (len === 126) { if (p + 2 > buf.length) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (p + 8 > buf.length) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    let mask;
    if (masked) { if (p + 4 > buf.length) break; mask = buf.slice(p, p + 4); p += 4; }
    if (p + len > buf.length) break;
    let payload = buf.slice(p, p + len);
    if (masked) { const out = Buffer.alloc(len); for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4]; payload = out; }
    frames.push({ opcode, payload });
    off = p + len;
  }
  return { frames, rest: buf.slice(off) };
}

const sessions = new Set();
function send(ws, obj) { try { ws.write(encodeFrame(JSON.stringify(obj))); } catch (e) {} }
function broadcast() { const s = encodeFrame(JSON.stringify({ type:'patch', data:publicState() })); for (const ws of sessions) { try { ws.write(s); } catch (e) { sessions.delete(ws); } } }

function handleMessage(ws, raw) {
  let msg; try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
  let changed = false;
  if (msg.type === 'post') {
    const author = msg.author && data.users[msg.author] ? msg.author : 'me';
    const text = String(msg.content || '').slice(0, 280);
    if (text.trim()) {
      data.posts.unshift({ id:'u'+Date.now()+Math.random().toString(36).slice(2,6), author, time:Date.now(), content:text, media:null, stats:{replies:0,reposts:0,likes:0,views:1}, replies:[] });
      if (data.posts.length > 500) data.posts.length = 500;
      changed = true; send(ws, { type:'ack', action:'post', message:'发帖成功 🎉' });
    }
  } else if (msg.type === 'reply') {
    const post = data.posts.find(p => p.id === msg.postId);
    const text = String(msg.content || '').slice(0, 280);
    if (post && text.trim()) { post.replies = post.replies || []; post.replies.push({ author:msg.author||'me', content:text, time:Date.now() }); post.stats.replies = (post.stats.replies||0)+1; changed = true; send(ws,{type:'ack',action:'reply',message:'回复已发布'}); }
  } else if (msg.type === 'react') {
    const post = data.posts.find(p => p.id === msg.postId);
    const who = msg.who || 'me', kind = msg.kind;
    const bucket = kind==='like'?data.likes:kind==='repost'?data.reposts:data.bookmarks;
    if (post && bucket) { const map = bucket[post.id] || (bucket[post.id]={}); const on = !map[who]; if(on)map[who]=true;else delete map[who]; if(kind==='like')post.stats.likes=Math.max(0,(post.stats.likes||0)+(on?1:-1)); if(kind==='repost')post.stats.reposts=Math.max(0,(post.stats.reposts||0)+(on?1:-1)); changed=true; }
  } else if (msg.type === 'follow') {
    const who = msg.who||'me', target = msg.target;
    if (target) { const arr = data.following[who]||(data.following[who]=[]); const i=arr.indexOf(target); if(msg.on&&i<0)arr.push(target); if(!msg.on&&i>=0)arr.splice(i,1); changed=true; }
  } else if (msg.type === 'register') {
    const name = String(msg.name||'').trim().slice(0,20);
    const handle = String(msg.handle||'').trim().replace(/^@/,'').slice(0,20);
    const who = msg.who||'me';
    const tn = new Set(), th = new Set();
    Object.keys(data.users).forEach(k=>{ if(k===who)return; tn.add(data.users[k].name.toLowerCase()); th.add(data.users[k].handle.replace(/^@/,'').toLowerCase()); });
    if (!name || !handle || !/^[A-Za-z0-9_]{3,20}$/.test(handle)) send(ws,{type:'ack',action:'register',ok:false,message:'昵称或用户名格式不正确'});
    else if (tn.has(name.toLowerCase())) send(ws,{type:'ack',action:'register',ok:false,message:'该昵称已被占用'});
    else if (th.has(handle.toLowerCase())) send(ws,{type:'ack',action:'register',ok:false,message:'该用户名已被占用'});
    else { const old=data.users[who]||{}; data.users[who]={name,handle:'@'+handle,grad:old.grad||'linear-gradient(135deg,#667eea,#764ba2)',ini:name.charAt(0),verified:!!old.verified}; changed=true; const isEdit=!!old.name&&old.name!=='星野'; send(ws,{type:'ack',action:'register',ok:true,name,handle,message:isEdit?'资料已同步 ✓':'注册成功 ✓'}); }
  } else if (msg.type === 'dm_send') {
    // 私信：写入全局会话并 ack，随后广播给所有在线客户端（世界同步）
    const from = msg.from||'me', to = msg.to, text = String(msg.text||'').slice(0,1000);
    if (to && text.trim()) {
      const id='m'+Date.now()+Math.random().toString(36).slice(2,6);
      data.dms.push({ id, from, to, text, time:Date.now(), read:false });
      if (data.dms.length>3000) data.dms.splice(0,data.dms.length-3000);
      changed = true;
      send(ws,{ type:'ack', action:'dm_send', id, ok:true });
    }
  } else if (msg.type === 'dm_read') {
    // 标记某个会话的私信为已读
    const me=msg.me, other=msg.other;
    let did=false;
    data.dms.forEach(m=>{ if(m.to===me && m.from===other && !m.read){ m.read=true; did=true; } });
    if (did) changed=true;
  } else if (msg.type === 'subscribe') {
    // 订阅：记录套餐与到期时间，并给用户加认证标识
    const who=msg.who||'me', plan=msg.plan||'m1', months=Number(msg.months)||1;
    const until=Date.now()+months*30*24*3600*1000;
    data.subs[who]={ plan, price:Number(msg.price)||1.5, months, until, active:true, time:Date.now() };
    if (data.users[who]) data.users[who].premium=true;
    changed=true;
    send(ws,{ type:'ack', action:'subscribe', ok:true, until });
  } else if (msg.type === 'unsubscribe') {
    const who=msg.who||'me';
    if (data.subs[who]) { data.subs[who].active=false; changed=true; }
    if (data.users[who]) data.users[who].premium=false;
  } else if (msg.type === 'notify_read') {
    const id=msg.id;
    const n=data.notifications.find(x=>x.id===id);
    if (n && !n.read) { n.read=true; changed=true; }
  } else if (msg.type === 'ping') { send(ws,{type:'pong'}); }
  if (changed) { persist(); broadcast(); }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + req.headers.host);
  if (url.pathname === '/api/health') { res.writeHead(200, {'content-type':'application/json'}); res.end(JSON.stringify({ok:true,service:'DUHCSCORP'})); return; }
  // ===== 超级管理 API（密钥鉴权）=====
  const ADMIN_KEY = process.env.ADMIN_KEY || 'duhc-admin-2026';
  if (url.pathname.startsWith('/admin/')) {
    const key = url.searchParams.get('key') || (req.headers['x-admin-key'] || '');
    if (key !== ADMIN_KEY) { res.writeHead(403, {'content-type':'application/json'}); res.end(JSON.stringify({ok:false,error:'unauthorized'})); return; }
    const action = url.pathname.split('/')[2];
    if (action === 'state' && req.method === 'GET') {
      res.writeHead(200, {'content-type':'application/json'});
      res.end(JSON.stringify({ ok:true, data: Object.assign({}, publicState(), { banned: data.banned || {}, notice: data.notice || '' }) }));
      return;
    }
    if (req.method === 'POST') {
      let body=''; req.on('data',c=>body+=c);
      req.on('end',()=>{
        let p={}; try{p=JSON.parse(body||'{}')}catch(e){}
        let changed=false;
        if (action === 'delete-post') {
          const i = data.posts.findIndex(x => x.id === p.id);
          if (i >= 0) { data.posts.splice(i,1); changed=true; }
        } else if (action === 'ban-user') {
          // 封禁用户：从用户表移除其资料，并删除其帖子
          if (p.key && data.users[p.key]) {
            const target = JSON.parse(JSON.stringify(data.users[p.key]));
            data.banned = data.banned || {};
            data.banned[p.key] = target;
            delete data.users[p.key];
            data.posts = data.posts.filter(x => x.author !== p.key);
            changed = true;
          }
        } else if (action === 'unban-user') {
          if (p.key && data.banned && data.banned[p.key]) {
            data.users[p.key] = data.banned[p.key]; delete data.banned[p.key]; changed=true;
          }
        } else if (action === 'set-admin') {
          if (p.key && data.users[p.key]) { data.users[p.key].admin = !!p.on; changed=true; }
        } else if (action === 'notice') {
          data.notice = String(p.text||'').slice(0,200); changed=true;
        } else if (action === 'clear-all') {
          data.posts = []; changed=true;
        }
        if (changed) { persist(); broadcast(); }
        res.writeHead(200, {'content-type':'application/json'});
        res.end(JSON.stringify({ok:changed,data:Object.assign({},publicState(),{banned:data.banned||{},notice:data.notice||''})}));
      });
      return;
    }
  }
  // ===== DeepSeek 公开 API 中转（密钥仅在服务端，不暴露给前端）=====
  if (url.pathname === '/api/deepseek/status') {
    const key = process.env.DEEPSEEK_API_KEY || (fs.existsSync(path.join(__dirname,'.deepseek_key')) ? fs.readFileSync(path.join(__dirname,'.deepseek_key'),'utf8').trim() : '');
    res.writeHead(200, {'content-type':'application/json'});
    res.end(JSON.stringify({ configured: !!key, model:'deepseek-chat' }));
    return;
  }
  if (url.pathname === '/api/deepseek' && req.method === 'POST') {
    let body=''; req.on('data',c=>body+=c);
    req.on('end', async ()=>{
      let p={}; try{p=JSON.parse(body||'{}')}catch(e){}
      const key = process.env.DEEPSEEK_API_KEY || (fs.existsSync(path.join(__dirname,'.deepseek_key')) ? fs.readFileSync(path.join(__dirname,'.deepseek_key'),'utf8').trim() : '');
      if (!key) { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,error:'NO_KEY',message:'服务端尚未配置 DeepSeek API Key。请在项目目录创建 .deepseek_key 文件或设置环境变量 DEEPSEEK_API_KEY。'})); return; }
      const messages = Array.isArray(p.messages) ? p.messages.slice(-20) : [{role:'user',content:String(p.message||'你好')}];
      try {
        const r = await fetch('https://api.deepseek.com/chat/completions', {
          method:'POST',
          headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+key },
          body: JSON.stringify({ model:'deepseek-chat', messages, stream:false, temperature:0.7, max_tokens:1024 })
        });
        const j = await r.json();
        if (j.choices && j.choices[0] && j.choices[0].message) {
          res.writeHead(200,{'content-type':'application/json'});
          res.end(JSON.stringify({ ok:true, reply:j.choices[0].message.content, usage:j.usage||null }));
        } else {
          res.writeHead(200,{'content-type':'application/json'});
          res.end(JSON.stringify({ ok:false, error:'API_ERROR', message:(j.error&&j.error.message)||'DeepSeek 返回异常' }));
        }
      } catch(e) {
        res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify({ ok:false, error:'NETWORK', message:'无法连接 DeepSeek：'+String(e.message||e) }));
      }
    });
    return;
  }
  // ===== 真实支付：Stripe Checkout（密钥仅在服务端）=====
  const STRIPE_KEY = () => process.env.STRIPE_SECRET_KEY || (fs.existsSync(path.join(__dirname,'.stripe_key')) ? fs.readFileSync(path.join(__dirname,'.stripe_key'),'utf8').trim() : '');
  const PLANS = { m1:{amt:150,months:1,label:'DUHC Premium 月付'}, m5:{amt:500,months:5,label:'DUHC Premium 5个月'}, m12:{amt:1200,months:12,label:'DUHC Premium 12个月'} };
  const origin = (req.headers['x-forwarded-proto']||'http').split(',')[0] + '://' + req.headers.host;
  if (url.pathname === '/api/pay/status') {
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({ configured:!!STRIPE_KEY(), provider:'stripe' }));
    return;
  }
  if (url.pathname === '/api/set-stripe-key' && req.method === 'POST') {
    let body=''; req.on('data',c=>body+=c);
    req.on('end',()=>{
      let p={}; try{p=JSON.parse(body||'{}')}catch(e){}
      const k=String(p.key||'').trim();
      if (!/^sk_(test|live)_[A-Za-z0-9]{8,}$/.test(k)) { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'Key 格式不正确（应为 sk_test_ 或 sk_live_ 开头）'})); return; }
      try { fs.writeFileSync(path.join(__dirname,'.stripe_key'), k); res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:true,message:'支付密钥已保存到服务端'})); }
      catch(e){ res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'保存失败'})); }
    });
    return;
  }
  if (url.pathname === '/api/checkout' && req.method === 'POST') {
    let body=''; req.on('data',c=>body+=c);
    req.on('end', async ()=>{
      const key=STRIPE_KEY();
      if (!key) { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,error:'NO_KEY',message:'服务端尚未配置支付密钥。请在设置里填入 Stripe 密钥（sk_test_ 测试 / sk_live_ 真实收款）。'})); return; }
      let p={}; try{p=JSON.parse(body||'{}')}catch(e){}
      const plan=PLANS[p.plan]?p.plan:'m1', who=String(p.who||'me'), cfg=PLANS[plan];
      const form=new URLSearchParams();
      form.set('mode','payment');
      form.set('client_reference_id',who);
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
        if (j.url) res.writeHead(200,{'content-type':'application/json'}), res.end(JSON.stringify({ok:true,url:j.url,session:j.id}));
        else res.writeHead(200,{'content-type':'application/json'}), res.end(JSON.stringify({ok:false,error:'STRIPE',message:(j.error&&j.error.message)||'创建支付会话失败'}));
      } catch(e){ res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,error:'NETWORK',message:'连接支付网关失败：'+String(e.message||e)})); }
    });
    return;
  }
  if (url.pathname === '/api/pay-verify' && req.method === 'POST') {
    let body=''; req.on('data',c=>body+=c);
    req.on('end', async ()=>{
      const key=STRIPE_KEY();
      let p={}; try{p=JSON.parse(body||'{}')}catch(e){}
      const sid=String(p.session_id||'');
      if (!key||!sid) { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'参数或密钥缺失'})); return; }
      try {
        const r=await fetch('https://api.stripe.com/v1/checkout/sessions/'+encodeURIComponent(sid),{ headers:{ 'Authorization':'Bearer '+key } });
        const j=await r.json();
        if (j.payment_status==='paid') {
          const who=j.client_reference_id||(j.metadata&&j.metadata.who)||'me';
          const plan=(j.metadata&&j.metadata.plan)||'m1', months=PLANS[plan]?PLANS[plan].months:1;
          const until=Date.now()+months*30*24*3600*1000;
          data.subs[who]={ plan, price:PLANS[plan].amt/100, months, until, active:true, time:Date.now(), session:sid };
          if (data.users[who]) data.users[who].premium=true;
          persist(); broadcast();
          res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:true,plan,until,message:'支付成功，Premium 已开通'}));
        } else { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'支付尚未完成'})); }
      } catch(e){ res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'核验失败：'+String(e.message||e)})); }
    });
    return;
  }
  if (url.pathname === '/api/set-deepseek-key' && req.method === 'POST') {
    let body=''; req.on('data',c=>body+=c);
    req.on('end',()=>{
      let p={}; try{p=JSON.parse(body||'{}')}catch(e){}
      const k=String(p.key||'').trim();
      if (!/^sk-[A-Za-z0-9._-]{8,}$/.test(k)) { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'Key 格式不正确（应为 sk- 开头）'})); return; }
      try { fs.writeFileSync(path.join(__dirname,'.deepseek_key'), k); res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:true,message:'Key 已保存到服务端'})); }
      catch(e){ res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:false,message:'保存失败'})); }
    });
    return;
  }
  if (url.pathname === '/__test_report' && req.method === 'POST') {
    let body=''; req.on('data',c=>body+=c); req.on('end',()=>{ try{ fs.writeFileSync(path.join(__dirname,'__test_result.json'),body); }catch(e){} res.writeHead(200); res.end('ok'); }); return;
  }
  // 静态文件
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  const fp = path.join(__dirname, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(fp, (err, buf) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(fp);
    const ct = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css', '.json':'application/json' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': ct }); res.end(buf);
  });
});
// WebSocket 升级：必须用 upgrade 事件接管 socket，否则 HTTP parser 会吞掉后续帧
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://' + req.headers.host);
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  const ws = socket;
  sessions.add(ws);
  send(ws, { type:'snapshot', data:publicState() });
  let buffer = head ? Buffer.from(head) : Buffer.alloc(0);
  ws.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    const { frames, rest } = decodeFrames(buffer);
    buffer = rest;
    frames.forEach(f => {
      if (f.opcode === 1) handleMessage(ws, f.payload);
      else if (f.opcode === 8) { sessions.delete(ws); ws.end(); }
    });
  });
  ws.on('close', () => sessions.delete(ws));
  ws.on('error', () => sessions.delete(ws));
});

server.listen(PORT, () => console.log('DUHCSCORP local server running at http://localhost:' + PORT));
