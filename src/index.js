const families = {
  kv: {get:'reads',getWithMetadata:'reads',put:'writes',delete:'deletes',list:'lists'},
  r2: {get:'get',head:'head',put:'put',delete:'delete',list:'list',createMultipartUpload:'multipart_create'},
  queue: {send:'messages',sendBatch:'messages'},
  service: {fetch:'fetches'},
  cache: {match:'matches',put:'puts',delete:'deletes'}
};
const own=(obj,key)=>Object.hasOwn(obj,key);
const safeKey=k=>typeof k==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(k)&&!['constructor','prototype','__proto__'].includes(k);
function assertKey(k){if(!safeKey(k))throw new TypeError('Invalid metric or binding name: '+k);}
function number(n){if(typeof n!=='number'||!Number.isFinite(n)||n<0)throw new TypeError('Expected a finite non-negative number');return n;}
function proxy(target,intercept){
  return new Proxy(target,{get(t,k){const v=Reflect.get(t,k,t);return typeof v==='function'?intercept(k,v.bind(t))??v.bind(t):v;}});
}
export function createMeter(){
  const counts=Object.create(null), incomplete=Object.create(null);
  const statements=new WeakMap();
  function record(key,value=1){
    assertKey(key); counts[key]=number((counts[key]??0)+number(value));
  }
  function missing(key,n=1){record(key,0);incomplete[key]=number((incomplete[key]??0)+number(n));}
  function track(...keys){for(const key of keys)record(key,0);}
  const d1Keys=['d1.calls','d1.statements','d1.rows_read','d1.rows_written'];
  function metadata(result){
    for(const field of ['rows_read','rows_written']){
      const key='d1.'+field, v=result?.meta?.[field];
      if(typeof v==='number'&&Number.isFinite(v)&&v>=0)record(key,v);
      else missing(key);
    }
  }
  function d1(target){
    track(...d1Keys);
    function stmt(raw){
      const wrapped=proxy(raw,(key,method)=>{
        if(key==='bind')return (...args)=>stmt(method(...args));
        if(['all','run','first','raw'].includes(key))return async(...args)=>{
          record('d1.calls');record('d1.statements');
          try{const result=await method(...args);metadata(['all','run'].includes(key)?result:undefined);return result;}
          catch(e){metadata(undefined);throw e;}
        };
      });
      statements.set(wrapped,raw);return wrapped;
    }
    return proxy(target,(key,method)=>{
      if(key==='prepare')return (...args)=>stmt(method(...args));
      if(key==='withSession')return (...args)=>d1(method(...args));
      if(key==='batch')return async(list)=>{
        record('d1.calls');record('d1.statements',list.length);
        let results;
        try{results=await method(list.map(s=>statements.get(s)??s));}
        catch(e){for(const k of d1Keys.slice(2))missing(k,list.length);throw e;}
        for(let i=0;i<list.length;i++)metadata(results?.[i]);
        return results;
      };
      if(key==='exec')return async(...args)=>{
        record('d1.calls');
        for(const k of d1Keys.slice(1))missing(k);
        return method(...args);
      };
    });
  }
  function binding(target,type){
    if(!target||typeof target!=='object')throw new TypeError('Binding must be an object');
    if(type==='d1')return d1(target);
    if(!own(families,type))throw new TypeError('Unsupported binding type: '+type);
    const methods=families[type];
    track(...Object.values(methods).map(v=>type+'.'+v));
    return proxy(target,(key,method)=>{
      if(!own(methods,key))return;
      return (...args)=>{
        const multi=(type==='kv'&&['get','getWithMetadata'].includes(key))||
          (type==='queue'&&key==='sendBatch')||(type==='r2'&&key==='delete');
        record(type+'.'+methods[key],multi&&Array.isArray(args[0])?args[0].length:1);
        return method(...args);
      };
    });
  }
  return {
    record,track,missing,binding,
    env(env,bindings){
      const descriptors=Object.getOwnPropertyDescriptors(env);
      for(const [name,type] of Object.entries(bindings)){
        assertKey(name);
        descriptors[name]={value:binding(env[name],type),enumerable:true,configurable:true,writable:true};
      }
      return Object.create(Object.getPrototypeOf(env),descriptors);
    },
    wrapFetch(fetcher=globalThis.fetch){
      track('fetch.calls');return (...args)=>{record('fetch.calls');return fetcher(...args);};
    },
    async invoke(handler,...args){record('worker.invocations');return handler(...args);},
    snapshot(){return {metrics:{...counts},incomplete:{...incomplete}};}
  };
}
