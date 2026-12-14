import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
const token=process.env.PAYMENT7X_BOT_TOKEN;
const secret=process.env.PAYMENT7X_WEBHOOK_SECRET;
const pair=process.env.PAYMENT7X_PAIR_CODE;
const url=process.env.RENDER_EXTERNAL_URL;
if(!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token||'')||!/^[-_a-zA-Z0-9]{32,128}$/.test(secret||'')||!/^[-_a-zA-Z0-9]{24,64}$/.test(pair||'')||!/^https:\/\//.test(url||'')) throw Error('Missing pilot configuration');
function equal(a,b){const x=Buffer.from(typeof a==='string'?a:''),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
async function tg(method,body={}){const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});const j=await r.json();if(!r.ok||!j.ok)throw Error('Telegram '+method+' failed ('+r.status+')');return j.result;}
let owner=null,ready=false;
const done=new Map();
const menu={keyboard:[[{text:'🛍 Do‘kon'},{text:'📦 Buyurtmalar'}],[{text:'💳 Obuna'},{text:'📊 Monitoring'}],[{text:'⚙️ Sozlamalar'},{text:'ℹ️ Holat'}]],resize_keyboard:true};
const messages={
  '🛍 Do‘kon':'Do‘kon: sinov profili. Haqiqiy karta ulanmagan.',
  '📦 Buyurtmalar':'Buyurtmalar: sinov rejimi. Real buyurtmalar yo‘q.',
  '💳 Obuna':'Tariflar (oyiga): asosiy 20 000 so‘m, monitoring +5 000 so‘m, to‘liq paket 25 000 so‘m. Hozir to‘lov qabul qilinmaydi.',
  '📊 Monitoring':'Monitoring: to‘lov holati va xizmat uzilishlari uchun demo bo‘lim. Real tranzaksiyalar yoki bank ma’lumotlari ulanmagan.',
  '⚙️ Sozlamalar':'Yopiq sinov. Karta raqami, PIN, SMS kod yoki Telegram parolini yubormang.',
  'ℹ️ Holat':'Sinov rejimi. Real to‘lov provayderi ulanmagan.'
};
const aliases={'/dokon':'🛍 Do‘kon','/buyurtmalar':'📦 Buyurtmalar','/obuna':'💳 Obuna','/monitoring':'📊 Monitoring','/sozlamalar':'⚙️ Sozlamalar','/holat':'ℹ️ Holat'};
async function handle(u){const m=u?.message;if(!Number.isSafeInteger(u?.update_id)||m?.chat?.type!=='private'||!Number.isSafeInteger(m?.from?.id)||m.from.is_bot||m.forward_origin||m.chat.id!==m.from.id||typeof m.text!=='string')return;
const id=m.from.id, value=m.text.trim(), start=/^\/start(?:@payment7xbot)?(?:\s+([a-zA-Z0-9_-]+))?$/i.exec(value);
if(owner===null&&start&&equal(start[1],pair))owner=id;
if(owner!==id){if(start)await tg('sendMessage',{chat_id:id,text:'Payment7x — yopiq sinov. Tariflar: 20 000 so‘m + monitoring 5 000 so‘m. Haqiqiy to‘lov qabul qilinmaydi. Sinov uchun egasining maxsus kirish havolasi kerak.'});return;}
const text=start?'Payment7x — yopiq sinovga xush kelibsiz!\nQuyidagi menyudan foydalaning. Real to‘lovlar faollashtirilmagan.':messages[aliases[value]||value];if(text)await tg('sendMessage',{chat_id:id,text,reply_markup:menu});
}
const server=createServer(async(req,res)=>{const out=(n,obj={})=>{res.writeHead(n,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};if(req.method==='GET'&&(req.url==='/health'||req.url==='/'))return out(200,{ok:true,service:'payment7x',mode:'closed-pilot',telegram:ready?'ready':'pending'});if(req.method!=='POST'||req.url!=='/telegram/webhook')return out(404);if(!equal(req.headers['x-telegram-bot-api-secret-token'],secret))return out(403);if(req.headers['content-type']?.split(';')[0]!=='application/json')return out(415);
try{let size=0;const chunks=[];for await(const c of req){size+=c.length;if(size>65536)return out(413);chunks.push(c);}let u;try{u=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return out(400);}if(!Number.isSafeInteger(u?.update_id))return out(200,{ok:true});let p=done.get(u.update_id);if(!p){p=handle(u);done.set(u.update_id,p);}try{await p;}catch{if(done.get(u.update_id)===p)done.delete(u.update_id);return out(502);}if(done.size>512)done.delete(done.keys().next().value);return out(200,{ok:true});}catch{if(!res.headersSent)return out(400);}});
server.requestTimeout=15000;server.headersTimeout=10000;
async function register(){try{const bot=await tg('getMe');if(bot.username?.toLowerCase()!=='payment7xbot')throw Error('Unexpected bot username');const webhook=url.replace(/\/$/,'')+'/telegram/webhook';await tg('setWebhook',{url:webhook,secret_token:secret,allowed_updates:['message'],drop_pending_updates:false});await tg('setMyCommands',{commands:[{command:'start',description:'Boshlash'},{command:'obuna',description:'Obuna tariflari'},{command:'monitoring',description:'Monitoring'},{command:'dokon',description:'Do‘kon'},{command:'buyurtmalar',description:'Buyurtmalar'},{command:'sozlamalar',description:'Sozlamalar'},{command:'holat',description:'Sinov holati'}]});ready=true;console.log('Payment7x Telegram webhook ready');}catch(e){console.error('Payment7x registration pending');setTimeout(register,30000);}}
server.listen(Number(process.env.PORT||8788),'0.0.0.0',register);
