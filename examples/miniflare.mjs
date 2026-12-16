import {Miniflare} from 'miniflare';

export const scenarios = {
  example: async (meter) => {
    const mf = new Miniflare({
      workers: [{config: {
        name: 'usage-example',
        compatibilityDate: '2025-01-01',
        manifest: {
          mainModule: 'index.js',
          modulesRoot: process.cwd(),
          modules: {'index.js': {type:'esm',contents:"export default {fetch(){return new Response('ok')}}"}},
        },
        env: {DB:{type:'d1',id:'sample-db'}, KV:{type:'kv',id:'sample-kv'}, FILES:{type:'r2',name:'sample-files'}},
      }}],
    });
    try {
      const env = await mf.getBindings();
      await env.DB.prepare('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)').run();
      await env.DB.prepare('INSERT INTO items VALUES (1, ?)').bind('Notebook').run();
      await env.FILES.put('items.json','[{"name":"Notebook"}]');
      const measured = meter.env(env,{DB:'d1',KV:'kv',FILES:'r2'});
      const response = await meter.invoke(async () => {
        const cached = await measured.KV.get('items');
        if (cached !== null) return new Response(cached);
        const data = await measured.DB.prepare('SELECT name FROM items').all();
        const file = await measured.FILES.get('items.json');
        if (!file) throw Error('File missing');
        const result = JSON.stringify({items:data.results,file:JSON.parse(await file.text())});
        await measured.KV.put('items',result);
        return new Response(result);
      });
      if ((await response.json()).items[0].name !== 'Notebook') throw Error('Unexpected response');
    } finally { await mf.dispose(); }
  },
};
