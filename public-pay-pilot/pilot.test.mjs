import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { telegramIdentity } from './identity.mjs';
import { openPilot, signSimulatedEvent } from './store.mjs';
import { makeDemo } from './demo.mjs';

const sk='simulator-fixture-'.repeat(4);
function fixture(path=':memory:'){
  const s=openPilot(path,sk);
  return {s,a:s.registerSandboxStore({name:'Alfa',seller:'shop_a'}),b:s.registerSandboxStore({name:'Beta',seller:'shop_b'})};
}
const event=(oid,changes)=>JSON.stringify({event:'e1',transfer:'t1',order:oid,seller:'shop_a',amount:5000,currency:'UZS',state:'settled',...changes});
const deliver=(s,raw)=>s.accept(raw,signSimulatedEvent(raw,sk));

test('orders are tenant-scoped; a client retry keeps the same checkout',()=>{
  const {s,a,b}=fixture();
  try{
    const one=s.createOrder(a.token,'same',5000);
    assert.deepEqual(s.createOrder(a.token,'same',5000),one);
    assert.throws(()=>s.createOrder(a.token,'same',5001),{code:409});
    const two=s.createOrder(b.token,'same',5000);
    assert.notEqual(one.order,two.order);
    assert.deepEqual(s.sellerOrders(a.token).map(x=>x.id),[one.order]);
    assert.deepEqual(s.sellerOrders(b.token).map(x=>x.id),[two.order]);
    assert.deepEqual(s.publicStatus(one.order),{name:'Alfa',amount:5000,status:'pending',currency:'UZS',demo:true});
  }finally{s.close();}
});
test('reject wrong merchant, amount, currency or signature without marking paid',()=>{
  const {s,a}=fixture();
  try{
    const {order}=s.createOrder(a.token,'check',5000);
    assert.throws(()=>s.accept(event(order),'0'.repeat(64)),{code:401});
    assert.throws(()=>deliver(s,event(order,{seller:'shop_b'})),{code:409});
    assert.throws(()=>deliver(s,event(order,{amount:6000})),{code:409});
    assert.throws(()=>deliver(s,event(order,{currency:'USD'})),{code:400});
    assert.equal(s.publicStatus(order).status,'pending');
  }finally{s.close();}
});
test('valid receipt applies once; copied transfer cannot settle another order',()=>{
  const {s,a,b}=fixture();
  try{
    const one=s.createOrder(a.token,'a',5000).order,two=s.createOrder(b.token,'b',5000).order;
    const e=event(one);
    assert.deepEqual(deliver(s,e),{changed:true});
    assert.deepEqual(deliver(s,e),{changed:false});
    assert.throws(()=>deliver(s,event(one,{amount:6000})),{code:409});
    assert.throws(()=>deliver(s,event(two,{event:'e2',seller:'shop_b'})),{code:409});
    assert.equal(s.adminStats().paid,1);
  }finally{s.close();}
});
test('payment and idempotency survive a database reopen',()=>{
  const dir=mkdtempSync(join(tmpdir(),'hallaympay-pilot-')); const path=join(dir,'data.sqlite');
  try{
    const f=fixture(path);const {order}=f.s.createOrder(f.a.token,'persist',5000);
    const e=event(order);deliver(f.s,e);f.s.close();
    const after=openPilot(path,sk);try{assert.equal(after.publicStatus(order).status,'paid');assert.deepEqual(deliver(after,e),{changed:false});}finally{after.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
});

const now=1800000000, tgToken='test-bot-token-for-unit-tests';
function launch(user,at=now){
  const values={auth_date:String(at),query_id:'sandbox',user:JSON.stringify({id:user})};
  const key=createHmac('sha256','WebAppData').update(tgToken).digest();
  const hash=createHmac('sha256',key).update(Object.keys(values).sort().map(k=>k+'='+values[k]).join('\n')).digest('hex');
  return new URLSearchParams({...values,hash}).toString();
}
test('Telegram admin uses verified identity and explicit server allowlist',()=>{
  assert.deepEqual(telegramIdentity(launch(2001),tgToken,'2001, 2003',now),{telegramId:'2001',canOpenAdmin:true});
  assert.equal(telegramIdentity(launch(2002),tgToken,'2001',now).canOpenAdmin,false);
  assert.equal(telegramIdentity(launch(2001),tgToken,'',now).canOpenAdmin,false);
});
test('tampered, expired or duplicate Telegram data does not log in',()=>{
  assert.throws(()=>telegramIdentity(launch(2001).replace('2001','2002'),tgToken,'2002',now));
  assert.throws(()=>telegramIdentity(launch(2001,now-301),tgToken,'2001',now));
  assert.throws(()=>telegramIdentity(launch(2001)+'&auth_date='+now,tgToken,'2001',now));
});
test('local HTTP flow includes two shops, checkout, merchant isolation, and separate web admin',async()=>{
  const server=makeDemo();server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const call=(path,token,data)=>fetch(origin+path,{method:data?'POST':'GET',headers:{...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  try{
    const f=await (await call('/demo/fixtures')).json();const [a,b]=f.sellers;
    assert.equal((await call('/')).status,200);
    assert.equal((await call('/admin')).status,200);
    assert.equal((await call('/api/admin',a.token)).status,403);
    const q=await (await call('/api/orders',a.token,{ref:'one',amount:5000})).json();
    assert.equal((await call(q.checkout)).status,200);
    assert.equal((await call('/demo/simulate',b.token,{order:q.order})).status,404);
    assert.deepEqual(await (await call('/api/orders',b.token)).json(),[]);
    assert.deepEqual(await (await call('/demo/simulate',a.token,{order:q.order})).json(),{changed:true});
    assert.deepEqual(await (await call('/demo/simulate',a.token,{order:q.order})).json(),{changed:false});
    assert.equal((await (await call('/api/status/'+q.order)).json()).status,'paid');
    assert.equal((await (await call('/api/admin',f.admin)).json()).paid,1);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
