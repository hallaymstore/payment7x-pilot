import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {createPilot} from './server.mjs';

export function makeFactoryApp(env,request=fetch) {
  const token=env.PAYMENT7X_BOT_TOKEN;
  const secret=env.PAYMENT7X_WEBHOOK_SECRET;
  const testers=(env.PAYMENT7X_TESTER_IDS??'').split(',').map(x=>x.trim());
  const configured=typeof token==='string'&&/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)&&
    typeof secret==='string'&&/^[A-Za-z0-9_-]{32,128}$/.test(secret)&&
    testers.every(x=>/^[1-9]\d{0,15}$/.test(x));
  if(!configured) return createServer((req,res)=>{
    const ready=req.method==='GET'&&req.url==='/health';
    const webhook=req.method==='POST'&&req.url==='/telegram/webhook';
    res.writeHead(ready?200:webhook?503:404,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(ready?'{"ok":true,"service":"payment7x","mode":"unconfigured"}':'{}');
  });
  return createPilot({secret,testers,send:async(chat_id,text)=>{
    const res=await request('https://api.telegram.org/bot'+token+'/sendMessage',{
      method:'POST',redirect:'error',headers:{'content-type':'application/json'},
      body:JSON.stringify({chat_id,text}),signal:AbortSignal.timeout(7000)
    });
    if(!res.ok||!(await res.json()).ok)throw Error('Telegram send failed');
  }});
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const server=makeFactoryApp(process.env);
  server.requestTimeout=15000;
  server.headersTimeout=10000;
  server.listen(Number(process.env.PORT??8788),'127.0.0.1');
}
