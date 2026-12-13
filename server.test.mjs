import {once} from 'node:events';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPilot} from './server.mjs';

const secret='s'.repeat(40);
const update=(text='/start',id=7,type='private',n=1)=>({update_id:n,message:{text,from:{id,is_bot:false},chat:{id,type}}});
async function fixture(t,send) {
  const sent=[];
  const server=createPilot({secret,testers:['7'],send:send??((id,text)=>sent.push({id,text}))}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port;
  const post=(u,proof=secret)=>fetch(base+'/telegram/webhook',{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':proof},body:JSON.stringify(u)});
  return {sent,post,base};
}
test('rejects missing secure config',()=>{
  assert.throws(()=>createPilot({secret:'weak',testers:['7']}));
  assert.throws(()=>createPilot({secret,testers:[]}));
});
test('health and webhook secret', async t=>{
  const {base,post,sent}=await fixture(t);
  assert.equal((await fetch(base+'/health')).status,200);
  assert.equal((await post(update(),'wrong')).status,403);
  assert.equal(sent.length,0);
});
test('only an allowlisted user in direct chat; account and payment events ignored',async t=>{
  const {post,sent}=await fixture(t);
  for (const u of [update('/start',8),update('/start',7,'group'),{update_id:2,business_message:update().message},{update_id:3,pre_checkout_query:{}},update('/start@other_bot')]) assert.equal((await post(u)).status,200);
  assert.equal(sent.length,0);
});
test('five menu commands and duplicate delivery',async t=>{
  const {post,sent}=await fixture(t);
  for(const [i,cmd] of ['start','dokon','buyurtmalar','sozlamalar','holat'].entries()) {
    assert.equal((await post(update('/'+cmd+'@Payment7xBot',7,'private',i+10))).status,200);
  }
  await post(update('/start',7,'private',10));
  assert.equal(sent.length,5);
  assert.ok(sent.every(x=>x.id===7));
  assert.match(sent[0].text,/\/dokon/);
  assert.match(sent[4].text,/ulanmagan/);
});
test('temporary outbound failure allows retry without exposing details',async t=>{
  let attempts=0;const {post}=await fixture(t,()=>{if (++attempts===1) throw Error('private');});
  const bad=await post(update());
  assert.equal(bad.status,502);
  assert.equal(await bad.text(),'{}');
  assert.equal((await post(update())).status,200);
  assert.equal(attempts,2);
});

import {checkPilot} from './preflight.mjs';
const options={token:'1:'+'a'.repeat(35),hook:'https://pilot.example/telegram/webhook'};
const telegram=(username,url)=>{
  const calls=[];
  const request=async (uri,opt)=>{
    const method=uri.split('/').at(-1); calls.push(method);
    assert.equal(opt.redirect,'error');
    return Response.json({ok:true,result:method==='getMe'?{is_bot:true,username}:{url}});
  };
  return {calls,request};
};
test('new or expected webhook is checked without any mutation',async()=>{
  for(const url of ['',options.hook]) {
    const m=telegram('Payment7xBot',url);
    assert.match(await checkPilot({...options,request:m.request}),/Bot identity verified/);
    assert.deepEqual(m.calls,['getMe','getWebhookInfo']);
  }
});
test('wrong bot or unexpected existing webhook stops there',async()=>{
  const wrong=telegram('WrongBot','');
  await assert.rejects(checkPilot({...options,request:wrong.request}),/Wrong bot/);
  assert.deepEqual(wrong.calls,['getMe']);
  const m=telegram('Payment7xBot','https://different.example/telegram/webhook');
  await assert.rejects(checkPilot({...options,request:m.request}),/left untouched/);
  assert.deepEqual(m.calls,['getMe','getWebhookInfo']);
});
test('read-only preflight errors do not disclose token',async()=>{
  await assert.rejects(checkPilot({...options,request:async()=>{throw new Error(options.token);}}),{message:'Telegram check failed: getMe'});
});
test('concurrent retries of the same update send only once',async t=>{
  let sends=0;
  const {post}=await fixture(t,async()=>{sends++;await new Promise(r=>setTimeout(r,75));});
  const responses=await Promise.all(Array.from({length:20},()=>post(update())));
  assert.ok(responses.every(r=>r.status===200));
  assert.equal(sends,1);
});
test('forwarded or unrelated text never gets echoed to Telegram',async t=>{
  const {post,sent}=await fixture(t);
  const u=update('/start');u.message.forward_origin={type:'hidden_user'};
  await post(u);
  await post(update('not a command',7,'private',2));
  assert.equal(sent.length,0);
});
