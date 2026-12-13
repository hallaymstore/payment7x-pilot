import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const digest = v => createHash('sha256').update(v).digest('hex');
const id = () => randomBytes(24).toString('base64url');
const ref = /^[A-Za-z0-9_-]{1,96}$/;
const validUzs = n => Number.isSafeInteger(n) && n >= 1 && n <= 1000000000;
const bad = (code, message) => { throw Object.assign(new Error(message), { code }); };
export const signSimulatedEvent = (raw, secret) => createHmac('sha256', secret).update(raw).digest('hex');

export function openPilot(path, simulatorSecret) {
  if (process.env.NODE_ENV === 'production') bad(503, 'Sandbox only');
  if (typeof simulatorSecret !== 'string' || simulatorSecret.length < 32) bad(500, 'Sandbox key missing');
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS stores (id TEXT PRIMARY KEY, name TEXT NOT NULL, seller TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, store TEXT NOT NULL REFERENCES stores(id), order_ref TEXT NOT NULL, amount INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','paid')), UNIQUE(store,order_ref));
    CREATE TABLE IF NOT EXISTS connection_state (store TEXT PRIMARY KEY REFERENCES stores(id), state TEXT NOT NULL, revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS connection_alerts (id INTEGER PRIMARY KEY, store TEXT NOT NULL REFERENCES stores(id), revision INTEGER NOT NULL,
      kind TEXT NOT NULL, checked INTEGER, UNIQUE(store,revision,kind));
    CREATE TABLE IF NOT EXISTS receipts (event_id TEXT PRIMARY KEY, body_hash TEXT NOT NULL, transfer TEXT NOT NULL UNIQUE, purchase TEXT NOT NULL UNIQUE REFERENCES orders(id));`);
  const stmt = sql => db.prepare(sql);
  const get = (sql, ...args) => stmt(sql).get(...args);
  function txn(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const x=fn(); db.exec('COMMIT'); return x; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function registerSandboxStore({ name, seller }, token = id()) {
    if (typeof name !== 'string' || !name.trim() || name.length > 72 || !ref.test(seller ?? '') || !ref.test(token)) bad(400, 'Invalid sandbox store');
    const store = id();
    stmt('INSERT INTO stores VALUES(?,?,?,?)').run(store,name.trim(),seller,digest(token));
    return { store, token };
  }
  function storeFromToken(token) {
    if (typeof token !== 'string' || !ref.test(token)) bad(401, 'Seller authorization required');
    const seller=get('SELECT id,name,seller FROM stores WHERE token_hash=?',digest(token));
    if (!seller) bad(401, 'Seller authorization required');
    return seller;
  }
  const stateFor = store => get('SELECT state,revision FROM connection_state WHERE store=?',store) ?? {state:'connected',revision:0};
  const pendingFor = store => stmt("SELECT id,amount FROM orders WHERE store=? AND status='pending' ORDER BY rowid LIMIT 501").all(store);
  function setState(store,state,revision) {
    stmt('INSERT INTO connection_state VALUES(?,?,?) ON CONFLICT(store) DO UPDATE SET state=excluded.state,revision=excluded.revision').run(store,state,revision);
  }
  function alert(store,revision,kind,checked=null) {
    stmt('INSERT OR IGNORE INTO connection_alerts(store,revision,kind,checked) VALUES(?,?,?,?)').run(store,revision,kind,checked);
  }
  function connection(token) {
    const {id:store}=storeFromToken(token);
    return {...stateFor(store),alerts:stmt('SELECT kind,checked FROM connection_alerts WHERE store=? ORDER BY id DESC LIMIT 5').all(store)};
  }
  function disconnect(token) {
    const {id:store}=storeFromToken(token);
    return txn(()=>{
      const prior=stateFor(store);
      if (prior.state==='disconnected') return {changed:false};
      const revision=prior.revision+1;
      setState(store,'disconnected',revision);
      if (prior.state==='connected') alert(store,revision,'disconnected');
      return {changed:true};
    });
  }
  async function reconnect(token, lookup) {
    const {id:store,seller}=storeFromToken(token);
    if (typeof lookup!=='function') bad(503,'Sinov provayderi mavjud emas');
    const revision=txn(()=>{
      const prior=stateFor(store);
      if (prior.state==='connected') return null;
      const next=prior.revision+1;
      setState(store,'recovering',next);
      return next;
    });
    if (revision===null) return {changed:false,checked:0};
    const requireCurrent=()=>{
      const current=stateFor(store);
      if (current.state!=='recovering'||current.revision!==revision) bad(409,'Ulanish holati o‘zgardi');
    };
    try {
      const pending=pendingFor(store);
      if(pending.length>500) bad(503,'Buyurtmalarni bo‘lib tekshirish kerak');
      for (const order of pending) {
        const proof=await lookup({store,seller,order:order.id,amount:order.amount});
        requireCurrent();
        if (proof?.status==='pending') continue;
        if (proof?.status!=='settled'||typeof proof.raw!=='string'||proof.raw.length>8192) bad(503,'Sinov provayderidan aniq holat kelmadi');
        let body;try{body=JSON.parse(proof.raw);}catch{bad(503,'Sinov tasdig‘i noto‘g‘ri');}
        if(body?.order!==order.id||body.seller!==seller||body.amount!==order.amount) bad(409,'Sinov tasdig‘i buyurtmaga mos emas');
        accept(proof.raw,proof.signature);
      }
      return txn(()=>{
        requireCurrent();
        setState(store,'connected',revision);
        alert(store,revision,'recovered',pending.length);
        return {changed:true,checked:pending.length};
      });
    } catch(error) {
      txn(()=>{
        const current=stateFor(store);
        if (current.state==='recovering'&&current.revision===revision) setState(store,'disconnected',revision);
      });
      throw error;
    }
  }
  function createOrder(token, orderRef, amount) {
    const seller=storeFromToken(token);
    if (typeof orderRef !== 'string' || !ref.test(orderRef) || !validUzs(amount)) bad(400, 'Invalid amount or order ID');
    return txn(() => {
      const existing=get('SELECT id,amount FROM orders WHERE store=? AND order_ref=?',seller.id,orderRef);
      if (existing && existing.amount !== amount) bad(409, 'Order amount changed');
      const order=existing?.id ?? id();
      if (!existing) {
        if (stateFor(seller.id).state!=='connected') bad(503,'Ulanish tiklanmaguncha yangi buyurtma ochilmaydi');
        stmt('INSERT INTO orders VALUES(?,?,?,?,?)').run(order,seller.id,orderRef,amount,'pending');
      }
      return { order, checkout: '/checkout/' + order };
    });
  }
  function sellerOrders(token) {
    const seller=storeFromToken(token);
    return stmt('SELECT id, order_ref, amount, status FROM orders WHERE store=? ORDER BY rowid DESC LIMIT 100').all(seller.id);
  }
  function publicStatus(order) {
    const result=get('SELECT s.name,o.amount,o.status FROM orders o JOIN stores s ON s.id=o.store WHERE o.id=?',order);
    if (!result) bad(404, 'Order not found');
    return { ...result, currency:'UZS', demo:true };
  }
  function accept(raw, signature) {
    if (typeof raw !== 'string' || raw.length > 8192 || !/^[a-f0-9]{64}$/i.test(signature ?? '') ||
      !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(signSimulatedEvent(raw,simulatorSecret),'hex'))) bad(401, 'Sandbox signature invalid');
    let e;
    try { e=JSON.parse(raw); } catch { bad(400, 'Invalid event'); }
    if (!e || typeof e !== 'object' || !['event','transfer','order','seller'].every(k=>typeof e[k]==='string'&&ref.test(e[k])) ||
      e.currency !== 'UZS' || e.state !== 'settled' || !validUzs(e.amount)) bad(400, 'Invalid settlement event');
    return txn(() => {
      const receipt=get('SELECT body_hash FROM receipts WHERE event_id=?',e.event);
      if (receipt) {
        if (receipt.body_hash !== digest(raw)) bad(409,'Event ID reused');
        return { changed:false };
      }
      const target=get('SELECT s.seller,o.amount,o.status FROM orders o JOIN stores s ON s.id=o.store WHERE o.id=?',e.order);
      if (!target || target.seller!==e.seller || target.amount!==e.amount) bad(409,'Order, merchant, or amount mismatch');
      if (target.status!=='pending' || get('SELECT event_id FROM receipts WHERE transfer=?',e.transfer)) bad(409,'Already settled');
      stmt('INSERT INTO receipts VALUES(?,?,?,?)').run(e.event,digest(raw),e.transfer,e.order);
      stmt("UPDATE orders SET status='paid' WHERE id=?").run(e.order);
      return { changed:true };
    });
  }
  const adminStats = () => ({
    stores: get('SELECT COUNT(*) AS n FROM stores').n,
    orders: get('SELECT COUNT(*) AS n FROM orders').n,
    paid: get("SELECT COUNT(*) AS n FROM orders WHERE status='paid'").n, demo:true,
  });
  return { registerSandboxStore, createOrder, sellerOrders, publicStatus, accept, connection, disconnect, reconnect, adminStats, close:()=>db.close() };
}
