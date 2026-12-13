import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const TEXT = {
  start: 'Payment7x • yopiq sinov\n\n/dokon — Do‘kon\n/buyurtmalar — Buyurtmalar\n/sozlamalar — Sozlamalar\n/holat — Sinov holati',
  dokon: 'Do‘kon: sinov profili. Haqiqiy karta ulanmagan.',
  buyurtmalar: 'Buyurtmalar: real buyurtmalar yo‘q. Bu bot pul qabul qilmaydi.',
  sozlamalar: 'Sozlamalar: bot yopiq sinov rejimida. Bu yerga karta raqami, PIN yoki Telegram kodini yubormang.',
  holat: 'Sinov rejimi yoqilgan. Bank yoki to‘lov provayderi ulanmagan.',
};

export function createPilot({secret, testers, send}) {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(secret)) throw new Error('Webhook secret required');
  if (!Array.isArray(testers) || !testers.length || testers.some(x=>typeof x!=='string'||!/^[1-9]\d{0,15}$/.test(x))) throw new Error('Tester allowlist required');
  const expected=Buffer.from(secret), allowed=new Set(testers), done=new Map();
  return createServer(async (req,res)=>{
    const out=(code)=>{res.writeHead(code,{'Cache-Control':'no-store','Content-Type':'application/json'});res.end(code===200?'{"ok":true}':'{}');};
    if (req.method==='GET'&&req.url==='/health') return out(200);
    if (req.method!=='POST'||req.url!=='/telegram/webhook') return out(404);
    const proof=Buffer.from(req.headers['x-telegram-bot-api-secret-token']??'');
    if (proof.length!==expected.length||!timingSafeEqual(proof,expected)) return out(403);
    if (req.headers['content-type']?.split(';')[0]!=='application/json') return out(415);
    try {
      let bytes=0; const body=[];
      for await (const chunk of req) {if ((bytes+=chunk.length)>65536) return out(413);body.push(chunk);}
      let u; try {u=JSON.parse(Buffer.concat(body).toString('utf8'));} catch {return out(400);}
      const m=u?.message;
      if (!Number.isSafeInteger(u?.update_id) || m?.chat?.type!=='private' || !Number.isSafeInteger(m?.from?.id) ||
          m.from.is_bot || m.forward_origin || m.chat.id!==m.from.id || !allowed.has(String(m.from.id)) || typeof m.text!=='string') return out(200);
      const cmd=/^\/(start|dokon|buyurtmalar|sozlamalar|holat)(?:@payment7xbot)?(?:\s|$)/i.exec(m.text)?.[1]?.toLowerCase();
      if (!cmd) return out(200);
      const key=u.update_id;
      let task=done.get(key);
      if (!task) {
        task=Promise.resolve().then(()=>send(m.chat.id,TEXT[cmd]));
        done.set(key,task);
      }
      try {await task;} catch {if (done.get(key)===task) done.delete(key);return out(502);}
      if (done.size>512) done.delete(done.keys().next().value);
      return out(200);
    } catch {if (!res.headersSent) return out(400);}
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const token=process.env.PAYMENT7X_BOT_TOKEN;
  if (!token || !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error('Payment7x bot token required');
  function send(chat_id,text) {
    return fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id,text}),
      signal:AbortSignal.timeout(7000),
    }).then(async r=>{if (!r.ok || !(await r.json()).ok) throw new Error('Telegram send failed');});
  }
  const server=createPilot({secret:process.env.PAYMENT7X_WEBHOOK_SECRET,testers:(process.env.PAYMENT7X_TESTER_IDS??'').split(',').map(x=>x.trim()),send});
  server.listen(Number(process.env.PORT??8788),'0.0.0.0');
}
