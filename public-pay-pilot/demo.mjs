import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { openPilot, signSimulatedEvent } from './store.mjs';

const shell = readFileSync(new URL('./ui.html',import.meta.url),'utf8');
export function makeDemo() {
  const secret=randomBytes(32).toString('hex'), pay=openPilot(':memory:',secret);
  const demos = [['alpha','Alfa do‘koni'],['beta','Beta do‘koni']].map(([seller,name])=>({seller,name,...pay.registerSandboxStore({seller,name})}));
  const byStore=new Map(demos.map(d=>[d.store,d]));
  const admin=randomBytes(32).toString('hex');
  const server=createServer(async (req,res)=>{
    const out=(status,data,type='application/json; charset=utf-8')=>{
      res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      res.end(type.startsWith('application/json')?JSON.stringify(data):data);
    };
    const token=String(req.headers.authorization??'').replace(/^Bearer /,'');
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if (!['localhost','127.0.0.1'].includes(String(req.headers.host??'').split(':')[0]) ||
        (req.headers.origin && req.headers.origin !== 'http://'+req.headers.host)) return out(403,{error:'Mahalliy demo'});
    try {
      if (req.method==='GET' && ['/', '/admin'].includes(path)) return out(200,shell,'text/html; charset=utf-8');
      if (req.method==='GET' && /^\/checkout\/[\w-]{32}$/.test(path)) return out(200,shell,'text/html; charset=utf-8');
      if (req.method==='GET' && path==='/demo/fixtures') return out(200,{sellers:demos.map(({name,token,store})=>({name,token,store})),admin,demo:true});
      if (req.method==='GET' && path==='/api/connection') return out(200,pay.connection(token));
      if (req.method==='GET' && path==='/api/orders') return out(200,pay.sellerOrders(token));
      if (req.method==='GET' && path==='/api/admin') {
        if (token!==admin) return out(403,{error:'Faqat demo admin'});
        return out(200,pay.adminStats());
      }
      if (req.method==='GET' && /^\/api\/status\/[\w-]{32}$/.test(path)) return out(200,pay.publicStatus(path.split('/').at(-1)));
      if (req.method==='POST' && ['/api/orders','/demo/simulate','/demo/connection'].includes(path)) {
        if (req.headers['content-type']?.split(';')[0]!=='application/json') return out(415,{error:'JSON kerak'});
        let raw='';
        for await (const chunk of req) { raw+=chunk; if (raw.length>4096) return out(413,{error:'So‘rov juda katta'}); }
        let payload;
        try { payload=JSON.parse(raw); } catch { return out(400,{error:'So‘rov noto‘g‘ri'}); }
        if (!payload || typeof payload!=='object') return out(400,{error:'So‘rov noto‘g‘ri'});
        if (path==='/api/orders') return out(201,pay.createOrder(token,payload.ref,payload.amount));
        if (path==='/demo/connection') {
          if (payload.action==='disconnect') return out(200,pay.disconnect(token));
          if (payload.action==='reconnect') return out(200,await pay.reconnect(token,async()=>({status:'pending'})));
          return out(400,{error:'Amal noto‘g‘ri'});
        }
        const d=demos.find(x=>x.token===token);
        if (!d || !byStore.has(d.store)) return out(403,{error:'Begona do‘kon'});
        if(pay.connection(token).state!=='connected') return out(503,{error:'Avval sinov ulanishini tiklang'});
        const order=pay.sellerOrders(token).find(o=>o.id===payload.order);
        if (!order) return out(404,{error:'Buyurtma topilmadi'});
        const simulated=JSON.stringify({
          event:'demo-'+order.id,transfer:'demo-transfer-'+order.id,order:order.id,seller:d.seller,amount:order.amount,currency:'UZS',state:'settled',
        });
        return out(200,pay.accept(simulated,signSimulatedEvent(simulated,secret)));
      }
      return out(404,{error:'Sahifa topilmadi'});
    } catch(e) {
      const known=Number.isInteger(e.code)&&e.code>=400&&(e.code<=499 || e.code===503);
      return out(known?e.code:500,{error:known?e.message:'Demo xatosi'});
    }
  });
  server.on('close',() => pay.close());
  return server;
}
if (process.argv[1] && new URL(import.meta.url).pathname===process.argv[1]) {
  makeDemo().listen(8787,'127.0.0.1',()=>console.log('Local demo: http://127.0.0.1:8787/'));
}
