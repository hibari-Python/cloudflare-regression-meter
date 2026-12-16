import {createMeter} from './index.js';
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const validName=k=>typeof k==='string'&&/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(k)&&!['constructor','prototype','__proto__'].includes(k);
function checkName(k){if(!validName(k))throw Error('Invalid name: '+k);}
function validCount(v){return typeof v==='number'&&Number.isFinite(v)&&v>=0;}
export function validate(snapshot){
  if(!obj(snapshot)||snapshot.schema!==1||!obj(snapshot.scenarios)||!Object.keys(snapshot.scenarios).length)throw Error('Invalid snapshot schema');
  for(const [name,s] of Object.entries(snapshot.scenarios)){
    checkName(name);
    if(!obj(s)||!Number.isSafeInteger(s.iterations)||s.iterations<1||!obj(s.metrics)||!Object.keys(s.metrics).length||!obj(s.incomplete))throw Error('Invalid scenario: '+name);
    for(const [key,v] of Object.entries(s.metrics)){checkName(key);if(!validCount(v))throw Error('Invalid metric: '+key);}
    for(const [key,v] of Object.entries(s.incomplete)){checkName(key);if(!Object.hasOwn(s.metrics,key)||!validCount(v))throw Error('Invalid incomplete metric: '+key);}
  }
  return snapshot;
}
export async function capture(scenarios){
  if(!obj(scenarios)||!Object.keys(scenarios).length)throw Error('Export a non-empty scenarios object');
  const result={schema:1,scenarios:Object.create(null)};
  for(const [name,scenario] of Object.entries(scenarios)){
    checkName(name);
    const run=typeof scenario==='function'?scenario:scenario?.run;
    const iterations=scenario?.iterations??1;
    if(typeof run!=='function'||!Number.isSafeInteger(iterations)||iterations<1||iterations>100000)throw Error('Invalid scenario: '+name);
    const meter=createMeter();
    for(let i=0;i<iterations;i++)await run(meter,i);
    result.scenarios[name]={iterations,...meter.snapshot()};
  }
  return validate(result);
}
export function compare(before,after,{allowPercent=0}={}){
  validate(before);validate(after);
  if(!validCount(allowPercent))throw Error('Invalid allowed increase');
  const rows=[],issues=[];
  for(const name of new Set([...Object.keys(before.scenarios),...Object.keys(after.scenarios)])){
    const a=before.scenarios[name],b=after.scenarios[name];
    if(!Object.hasOwn(before.scenarios,name)||!Object.hasOwn(after.scenarios,name)){issues.push(name+': scenario coverage changed');continue;}
    if(a.iterations!==b.iterations){issues.push(name+': iteration count changed');continue;}
    for(const key of new Set([...Object.keys(a.metrics),...Object.keys(b.metrics)])){
      if(!Object.hasOwn(a.metrics,key)||!Object.hasOwn(b.metrics,key)){issues.push(name+'/'+key+': metric coverage changed');continue;}
      if((a.incomplete[key]??0)>0||(b.incomplete[key]??0)>0){issues.push(name+'/'+key+': incomplete measurement');continue;}
      const old=a.metrics[key],next=b.metrics[key],limit=old*(1+allowPercent/100);
      rows.push({scenario:name,metric:key,before:old,after:next,delta:next-old,percent:old===0?(next===0?0:null):(next-old)/old*100,pass:next<=limit});
    }
  }
  return {pass:issues.length===0&&rows.every(r=>r.pass),rows,issues};
}
export function checkBudget(snapshot,budget){
  validate(snapshot);
  if(!obj(budget)||!Object.keys(budget).length)throw Error('Expected a scenario-to-metrics budget object');
  const rows=[],issues=[];
  for(const [name,limits] of Object.entries(budget)){
    checkName(name);
    if(!obj(limits)||!Object.keys(limits).length)throw Error('Invalid budget scenario: '+name);
    const s=Object.hasOwn(snapshot.scenarios,name)?snapshot.scenarios[name]:null;
    for(const [metric,max] of Object.entries(limits)){
      checkName(metric);
      if(!validCount(max))throw Error('Invalid budget limit: '+metric);
      if(!s||!Object.hasOwn(s.metrics,metric)||(s.incomplete[metric]??0)>0){issues.push(name+'/'+metric+': measurement missing or incomplete');continue;}
      rows.push({scenario:name,metric,actual:s.metrics[metric],max,pass:s.metrics[metric]<=max});
    }
  }
  return {pass:issues.length===0&&rows.every(r=>r.pass),rows,issues};
}
