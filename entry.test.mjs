import {once} from 'node:events';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeFactoryApp} from './entry.mjs';
const token='1:'+'x'.repeat(40), secret='y'.repeat(40);
async function fixture(t,env,request){
  const s=makeFactoryApp(env,request).listen(0,'127.0.0.1');await once(s,'listening');
  t.after(()=>new Promise(r=>s.close(r)));return 'http://127.0.0.1:'+s.address().port;
}
const send=(base,id)=>fetch(base+'/telegram/webhook',{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret},body:JSON.stringify({update_id:1,message:{text:'/start',from:{id},chat:{id,type:'private'}}})});
test('incomplete setup is visible and cannot call Telegram',async t=>{
  const base=await fixture(t,{PAYMENT7X_BOT_TOKEN:token},()=>assert.fail());
  assert.equal((await (await fetch(base+'/health')).json()).mode,'unconfigured');
  assert.equal((await send(base,7)).status,503);
});
test('Factory env enables the isolated allowlisted webhook',async t=>{
  const calls=[];
  const base=await fixture(t,{PAYMENT7X_BOT_TOKEN:token,PAYMENT7X_WEBHOOK_SECRET:secret,PAYMENT7X_TESTER_IDS:'7'},async (url,req)=>{
    calls.push(JSON.parse(req.body));
    assert.match(url,/^https:\/\/api\.telegram\.org\/bot[^/]+\/sendMessage$/);
    return Response.json({ok:true});
  });
  assert.equal((await send(base,8)).status,200);
  assert.equal((await send(base,7)).status,200);
  assert.equal(calls.length,1);
  assert.equal(calls[0].chat_id,7);
});
