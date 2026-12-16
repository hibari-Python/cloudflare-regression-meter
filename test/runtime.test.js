import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {createMeter} from '../src/index.js';

test('Cloudflare local runtime: real D1 metadata, KV and R2 operations',async()=>{
  const mf=new Miniflare({
    workers:[{config:{name:'meter-test',compatibilityDate:'2025-01-01',
      manifest:{mainModule:'index.js',modulesRoot:process.cwd(),modules:{'index.js':{type:'esm',contents:"export default {fetch(){return new Response('ok')}}"}}},
      env:{DB:{type:'d1',id:'meter-db'},KV:{type:'kv',id:'meter-kv'},R2:{type:'r2',name:'meter-r2'}}
    }}]
  });
  try{
    const env=await mf.getBindings();
    await env.DB.prepare('CREATE TABLE items (id INTEGER PRIMARY KEY, value TEXT)').run();
    const meter=createMeter();
    const wrapped=meter.env(env,{DB:'d1',KV:'kv',R2:'r2'});
    const insert=await wrapped.DB.prepare('INSERT INTO items VALUES (?, ?)').bind(1,'sample').run();
    const batch=await wrapped.DB.batch([
      wrapped.DB.prepare('SELECT * FROM items WHERE id = ?').bind(1),
      wrapped.DB.prepare('SELECT * FROM items')
    ]);
    assert.deepEqual(batch[0].results,[{id:1,value:'sample'}]);
    await wrapped.KV.put('key','value');
    assert.equal(await wrapped.KV.get('key'),'value');
    await wrapped.R2.put('file','content');
    const file=await wrapped.R2.get('file');
    assert.equal(await file.text(),'content');
    const result=meter.snapshot();
    assert.deepEqual(result.incomplete,{});
    assert.equal(result.metrics['d1.calls'],2);
    assert.equal(result.metrics['d1.statements'],3);
    for(const key of ['rows_read','rows_written']){
      assert.equal(result.metrics['d1.'+key], [insert,...batch].reduce((n,x)=>n+x.meta[key],0));
    }
    assert.equal(result.metrics['kv.reads'],1);
    assert.equal(result.metrics['kv.writes'],1);
    assert.equal(result.metrics['r2.get'],1);
    assert.equal(result.metrics['r2.put'],1);
  }finally{await mf.dispose();}
});

test('meter runs inside a Worker and preserves native binding behavior',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('../src/index.js',import.meta.url),'utf8');
  const worker=`import {createMeter} from './meter.js';
    export default {async fetch(request,env){
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY)').run();
      const meter=createMeter(), measured=meter.env(env,{DB:'d1',KV:'kv'});
      await measured.KV.put('test','value');
      const rows=await measured.DB.batch([measured.DB.prepare('INSERT OR IGNORE INTO notes VALUES (1)'),measured.DB.prepare('SELECT id FROM notes')]);
      return Response.json({result:rows[1].results,value:await measured.KV.get('test'),snapshot:meter.snapshot()});
    }}`;
  const mf=new Miniflare({workers:[{config:{
    name:'native-meter-test',compatibilityDate:'2025-01-01',
    manifest:{mainModule:'index.js',modulesRoot:process.cwd(),modules:{
      'index.js':{type:'esm',contents:worker},'meter.js':{type:'esm',contents:source}
    }},
    env:{DB:{type:'d1',id:'native-db'},KV:{type:'kv',id:'native-kv'}}
  }}]});
  try{
    const res=await mf.dispatchFetch('http://localhost/');
    assert.equal(res.status,200);
    const result=await res.json();
    assert.deepEqual(result.result,[{id:1}]);
    assert.equal(result.value,'value');
    assert.equal(result.snapshot.metrics['d1.calls'],1);
    assert.equal(result.snapshot.metrics['d1.statements'],2);
    assert.equal(result.snapshot.metrics['kv.reads'],1);
    assert.equal(result.snapshot.metrics['kv.writes'],1);
    assert.deepEqual(result.snapshot.incomplete,{});
  }finally{await mf.dispose();}
});
