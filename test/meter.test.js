import test from 'node:test';
import assert from 'node:assert/strict';
import {createMeter} from '../src/index.js';
import {capture,compare,checkBudget} from '../src/compare.js';

class Statement {
  constructor(value){this.value=value;}
  bind(v){return new Statement(v);}
  async all(){return {results:[{v:this.value}],meta:{rows_read:5,rows_written:0}};}
  async run(){return {success:true,meta:{rows_read:0,rows_written:2}};}
  async first(){return this.value;}
  async raw(){return [[this.value]];}
}
class Database {
  prepare(){return new Statement(0);}
  async batch(items){assert(items.every(s=>s instanceof Statement));return Promise.all(items.map(s=>s.run()));}
  withSession(){return this;}
  async exec(){return {count:2,duration:1};}
}
test('D1 preserves values and counts statement and batch metadata',async()=>{
  const m=createMeter(),db=m.binding(new Database(),'d1');
  assert.deepEqual((await db.prepare('select ?').bind(4).all()).results,[{v:4}]);
  await db.withSession().batch([db.prepare('a'),db.prepare('b').bind(2)]);
  assert.deepEqual(m.snapshot(),{metrics:{'d1.calls':2,'d1.statements':3,'d1.rows_read':5,'d1.rows_written':4},incomplete:{}});
});
test('D1 missing metadata and exceptions are visible, not zero',async()=>{
  const m=createMeter(),db=m.binding(new Database(),'d1');
  assert.equal(await db.prepare('x').bind(7).first(),7);
  await db.prepare('x').raw();
  await db.exec('x');
  const bad=m.binding({prepare(){return {async all(){throw new Error('query failed');}};}},'d1');
  await assert.rejects(bad.prepare('x').all(),/query failed/);
  assert.deepEqual(m.snapshot().incomplete,{'d1.rows_read':4,'d1.rows_written':4,'d1.statements':1});
});
test('KV, R2, queues, cache, service and outbound fetch retain return values',async()=>{
  const m=createMeter();
  const kv=m.binding({async get(k){return k;},async put(){},async list(){return {keys:[]};}},'kv');
  assert.deepEqual(await kv.get(['a','b']),['a','b']);await kv.put('a','x');await kv.list();
  const r2=m.binding({async get(){return null;},async delete(){}},'r2');
  await r2.get('x');await r2.delete(['a','b']);
  const q=m.binding({async send(){},async sendBatch(){}},'queue');
  await q.send('a');await q.sendBatch([{body:'b'},{body:'c'}]);
  const cache=m.binding({async match(){return 'cached';}},'cache');
  assert.equal(await cache.match('key'),'cached');
  const svc=m.binding({async fetch(){return new Response('ok');}},'service');
  assert.equal(await (await svc.fetch('https://example.test')).text(),'ok');
  await m.invoke(m.wrapFetch(async()=>new Response('ok')),'https://example.test');
  const c=m.snapshot().metrics;
  for(const [k,v] of Object.entries({'kv.reads':2,'kv.writes':1,'kv.lists':1,'r2.get':1,'r2.delete':2,'queue.messages':3,'cache.matches':1,'service.fetches':1,'fetch.calls':1,'worker.invocations':1}))assert.equal(c[k],v,k);
});
test('environment wrappers preserve other bindings and do not modify original',async()=>{
  const original={KV:{async get(){return 42;}},VALUE:'test'};
  const m=createMeter(),env=m.env(original,{KV:'kv'});
  assert.equal(env.VALUE,'test');assert.equal({...env}.VALUE,'test');assert.notEqual(env.KV,original.KV);
  assert.equal(await env.KV.get('x'),42);await original.KV.get('x');
  assert.equal(m.snapshot().metrics['kv.reads'],1);
});
const snap=async(n,iterations=1)=>capture({home:{iterations,run(m){m.record('kv.reads',n);}}});
test('comparison checks each scenario, zero baselines, coverage, tolerance and incomplete data',async()=>{
  const a=await snap(10),b=await snap(11);
  assert.equal(compare(a,b).pass,false);
  assert.equal(compare(a,b,{allowPercent:10}).pass,true);
  assert.equal(compare(b,a).pass,true);
  assert.equal(compare(await snap(0),await snap(1),{allowPercent:1000}).pass,false);
  assert.equal(compare(a,await snap(10,2)).pass,false);
  assert.equal(compare(a,await capture({other:m=>m.record('kv.reads',10)})).pass,false);
  assert.equal(compare(a,await capture({home:m=>m.record('kv.writes',10)})).pass,false);
  b.scenarios.home.incomplete['kv.reads']=1;
  assert.equal(compare(a,b,{allowPercent:100}).pass,false);
});
test('budgets reject missing, incomplete and excessive metrics',async()=>{
  const a=await snap(10);
  assert.equal(checkBudget(a,{home:{'kv.reads':10}}).pass,true);
  assert.equal(checkBudget(a,{home:{'kv.reads':9}}).pass,false);
  assert.equal(checkBudget(a,{home:{'kv.writes':10}}).pass,false);
  a.scenarios.home.incomplete['kv.reads']=1;
  assert.equal(checkBudget(a,{home:{'kv.reads':100}}).pass,false);
});
test('invalid data rejected and snapshots detached',async()=>{
  const m=createMeter();assert.throws(()=>m.record('constructor'));assert.throws(()=>m.record('x',-1));assert.throws(()=>m.record('x',Infinity));
  m.record('x');const before=m.snapshot();m.record('x');assert.equal(before.metrics.x,1);
  await assert.rejects(capture({bad:()=>{}}),/Invalid scenario/);
  assert.throws(()=>compare({schema:2},{}));
});
