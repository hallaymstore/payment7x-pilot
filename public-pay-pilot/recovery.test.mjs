import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {openPilot,signSimulatedEvent} from './store.mjs';
import {makeDemo} from './demo.mjs';

const key='fake-test-signing-key-of-32-characters';
function fixtures(path=':memory:'){
  const p=openPilot(path,key);
  const a=p.registerSandboxStore({name:'Demo A',seller:'alpha'});
  const b=p.registerSandboxStore({name:'Demo B',seller:'beta'});
  return {p,a,b};
}
function proof(o,patch={}){
  const raw=JSON.stringify({event:'event-'+o.order,transfer:'transfer-'+o.order,order:o.order,seller:o.seller,amount:o.amount,currency:'UZS',state:'settled',...patch});
  return {status:'settled',raw,signature:signSimulatedEvent(raw,key)};
}
test('one outage alert, only the affected shop pauses, and existing orders are preserved',t=>{
  const {p,a,b}=fixtures();t.after(()=>p.close());
  const old=p.createOrder(a.token,'old',3000);
  assert.deepEqual(p.disconnect(a.token),{changed:true});
  assert.deepEqual(p.disconnect(a.token),{changed:false});
  assert.throws(()=>p.createOrder(a.token,'new',5000),{code:503});
  assert.deepEqual(p.createOrder(a.token,'old',3000),old);
  assert.equal(p.publicStatus(old.order).status,'pending');
  assert.equal(p.connection(a.token).alerts.length,1);
  assert.equal(p.connection(b.token).state,'connected');
  assert.ok(p.createOrder(b.token,'new',5000).order);
});
test('recovery checks every pending order; only a valid provider proof settles',async t=>{
  const {p,a}=fixtures();t.after(()=>p.close());
  const first=p.createOrder(a.token,'first',3000).order, second=p.createOrder(a.token,'second',3000).order;
  p.disconnect(a.token);
  const r=await p.reconnect(a.token,async o=>o.order===first?proof(o):{status:'pending'});
  assert.deepEqual(r,{changed:true,checked:2});
  assert.deepEqual(p.connection(a.token).alerts.map(x=>x.kind),['recovered','disconnected']);
  assert.equal(p.publicStatus(first).status,'paid');
  assert.equal(p.publicStatus(second).status,'pending');
  assert.ok(p.createOrder(a.token,'new',5000).order);
});
test('provider errors, wrong merchant and invalid signatures leave shop paused',async t=>{
  const {p,a}=fixtures();t.after(()=>p.close());
  const {order}=p.createOrder(a.token,'first',3000);p.disconnect(a.token);
  await assert.rejects(p.reconnect(a.token,async()=>{throw Error('offline');}),/offline/);
  await assert.rejects(p.reconnect(a.token,async o=>proof(o,{seller:'beta'})),{code:409});
  await assert.rejects(p.reconnect(a.token,async o=>({...proof(o),signature:'a'.repeat(64)})),{code:401});
  assert.equal(p.connection(a.token).state,'disconnected');
  assert.equal(p.connection(a.token).alerts.length,1);
  assert.equal(p.publicStatus(order).status,'pending');
});
test('a new disconnect during lookup invalidates the stale response',async t=>{
  const {p,a}=fixtures();t.after(()=>p.close());
  const {order}=p.createOrder(a.token,'first',3000);p.disconnect(a.token);
  let resolve;
  const recovery=p.reconnect(a.token,o=>new Promise(r=>{resolve=()=>r(proof(o));}));
  assert.equal(p.connection(a.token).state,'recovering');
  p.disconnect(a.token);resolve();
  await assert.rejects(recovery,{code:409});
  assert.equal(p.publicStatus(order).status,'pending');
  assert.equal(p.connection(a.token).alerts.length,1);
});
test('state and deduplicated alerts persist after a restart',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'pay-recover-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'test.sqlite');const {p,a}=fixtures(file);
  p.disconnect(a.token);p.close();
  const again=openPilot(file,key);
  try {
    again.disconnect(a.token);
    assert.equal(again.connection(a.token).alerts.length,1);
    await again.reconnect(a.token,async()=>({status:'pending'}));
    assert.deepEqual(again.connection(a.token).alerts.map(x=>x.kind),['recovered','disconnected']);
  } finally {again.close();}
});
test('full HTTP demo: unauthorized mutation denied, checkout persists, other store unaffected',async t=>{
  const server=makeDemo().listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port;
  const run=(url,token,data)=>fetch(base+url,{method:data?'POST':'GET',headers:{...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});
  const {sellers:[a,b]}=await (await run('/demo/fixtures')).json();
  const {order}=await (await run('/api/orders',a.token,{ref:'old',amount:5000})).json();
  assert.equal((await run('/demo/connection',null,{action:'disconnect'})).status,401);
  assert.equal((await run('/demo/connection',a.token,{action:'disconnect'})).status,200);
  assert.equal((await run('/api/orders',a.token,{ref:'new',amount:5000})).status,503);
  assert.equal((await run('/api/orders',b.token,{ref:'new',amount:5000})).status,201);
  assert.equal((await run('/demo/simulate',a.token,{order})).status,503);
  assert.equal((await (await run('/demo/connection',a.token,{action:'reconnect'})).json()).checked,1);
  assert.equal((await (await run('/api/status/'+order)).json()).status,'pending');
  assert.equal((await run('/demo/simulate',a.token,{order})).status,200);
  assert.equal((await (await run('/api/status/'+order)).json()).status,'paid');
});
