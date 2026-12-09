import test from 'node:test';
import assert from 'node:assert/strict';
import {createFakePluginHost} from '@get-bb/plugin-sdk/testing';
import plugin from '../server';
import {switchKey} from '../lib/journal';
import type {DownshiftState} from '../lib/state';
import type {Configuration} from '../lib/configuration';

const selected:Configuration={version:1,providerId:'review-provider',primaryModel:'main-model',profile:{model:'small-model',reasoningLevel:'default',serviceTier:'default'},autoEnabled:true};
const model=(id:string)=>({id,model:id,displayName:id,description:'',reasoningDiscovery:'known' as const,supportedReasoningEfforts:[],defaultReasoningEffort:'default',isDefault:false});
const usage=(usedPercent=97)=>({status:'ok',accountKey:'issuer:review-fixture',windows:[{label:'Window',kind:'weekly',usedPercent,resetsAt:null}]});
async function until(condition:()=>boolean){for(let i=0;i<1000&&!condition();i++)await new Promise<void>(r=>setImmediate(r));assert(condition(),'expected asynchronous milestone');}
async function fixture(){
 let quota:unknown=usage(),fail:'none'|'suppression'|'checkpoint'='none';
 // Every switch write appends one result to the journal; record them as the switch calls.
 const calls:{enabled:boolean;generation:number}[]=[];
 let host=createFakePluginHost({pluginId:'downshift',sdk:{providers:{list:async()=>[{id:selected.providerId,displayName:'Review Provider',available:true,maintenance:{usage:true}}],models:async()=>({models:[model('main-model'),model('small-model')],modelLoadError:null})},system:{config:async()=>({primaryHostId:'review-host'}),usageLimits:async()=>({[selected.providerId]:quota})}}});
 const install=async(bb:typeof host.bb)=>{
  const set=bb.storage.kv.set;
  Object.assign(bb,{storage:{...bb.storage,kv:{...bb.storage.kv,set:async(key:string,value:unknown)=>{
   if(fail==='suppression'&&key==='automatic-v2:review-provider'||fail==='checkpoint'&&key.startsWith('automatic-manual-v1:'))throw Error('test storage failure');
   await set(key,value);
   if(key===switchKey){const {enabled,generation}=value as {enabled:boolean;generation:number};calls.push({enabled,generation});}
  }}}});
  await plugin(bb);
 };
 await host.bb.storage.kv.set('configuration-v1',selected);await install(host.bb);
 return {get host(){return host;},generation:async()=>(await host.bb.storage.kv.get<{generation:number}>(switchKey))?.generation??0,calls,setFailure:(value:typeof fail)=>{fail=value;},setUsage:(value:unknown)=>{quota=value;},reload:async()=>{host=await host.harness.lifecycle.reload(install);},manual:async(enabled:boolean)=>{const current=await host.harness.behavior.callRpc('economy_state',null) as DownshiftState;return host.harness.behavior.callRpc('economy_set',{enabled,expectedGeneration:current.generation,configurationId:current.configurationId!,requestId:crypto.randomUUID()}) as Promise<DownshiftState>;},read:()=>host.harness.behavior.callRpc('economy_state',null) as Promise<DownshiftState>,offKey:'automatic-manual-v1:journal-v1'};
}
const cycle=async(f:Awaited<ReturnType<typeof fixture>>)=>{const before=f.host.harness.realtimeSignals.length,service=f.host.harness.behavior.runService('quota');try{await until(()=>f.host.harness.realtimeSignals.length>before);}finally{service.controller.abort();await service.done;}};

test('manual OFF after a suppression write failure remains off through reload and passive storage recovery',async()=>{
 const f=await fixture();
 try{
  await f.manual(true);await cycle(f);f.setFailure('suppression');
  const off=await f.manual(false);assert.equal(off.enabled,false);assert.equal(off.automatic?.status,'error');assert.match(off.automatic!.message,/will not resume itself after reload/);
  f.setFailure('none');await f.reload();await cycle(f);assert.equal((await f.read()).enabled,false);assert.equal((await f.read()).automatic?.status,'error');
  await f.reload();f.setUsage({status:'error',message:'unknown'});await cycle(f);assert.equal(f.calls.length,2);
  f.setUsage(usage());await f.reload();await cycle(f);assert.equal((await f.read()).enabled,false);assert.equal(f.calls.length,2);
  await f.manual(true);await f.manual(false);await f.reload();await cycle(f);assert.equal(f.calls.length,4);assert.equal((await f.read()).automatic?.status,'suppressed');
  f.setUsage(usage(90));await f.reload();await cycle(f);f.setUsage(usage());await f.reload();await cycle(f);
  assert.deepEqual(f.calls.map(x=>x.enabled),[true,false,true,false,true]);
 }finally{await f.host.harness.lifecycle.dispose();}
});

test('failed manual checkpoint save leaves a durable generation mismatch that cannot auto-resume',async()=>{
 const f=await fixture();
 try{await f.manual(true);await cycle(f);f.setFailure('checkpoint');const off=await f.manual(false);assert.equal(off.enabled,false);f.setFailure('none');await f.reload();await cycle(f);assert.equal((await f.read()).enabled,false);assert.equal((await f.read()).automatic?.status,'error');assert.equal(f.calls.length,2);}
 finally{await f.host.harness.lifecycle.dispose();}
});

// Unlike a native policy, the journal records every OFF as a new generation, so a no-op OFF
// leaves a generation the checkpoint does not match: that mismatch is itself the durable pause.
test('a no-op OFF after a suppression write failure still keeps auto paused through reload; a confirmed retry suppresses',async()=>{
 const f=await fixture();
 try{
  f.setFailure('suppression');const off=await f.manual(false);assert.equal(off.enabled,false);assert.equal(await f.generation(),1);
  f.setFailure('none');await f.reload();await cycle(f);
  assert.equal((await f.read()).enabled,false);assert.equal((await f.read()).automatic?.status,'error');
  await f.manual(false);await f.reload();await cycle(f);
  assert.equal((await f.read()).enabled,false);assert.equal((await f.read()).automatic?.status,'suppressed');
  assert.deepEqual(f.calls.map(x=>x.enabled),[false,false]);
 }finally{await f.host.harness.lifecycle.dispose();}
});

for(const bad of ['missing','invalid','different-generation','different-policy'] as const)test(`unreconciled manual OFF blocks auto when checkpoint is ${bad}`,async()=>{
 const f=await fixture();
 try{
  await f.manual(true);await cycle(f);await f.manual(false);
  if(bad==='missing')await f.host.bb.storage.kv.delete(f.offKey);
  else await f.host.bb.storage.kv.set(f.offKey,bad==='invalid'?{version:99}:{version:1,policyId:bad==='different-policy'?'different':'journal-v1',generation:bad==='different-generation'?1:2});
  await f.reload();await cycle(f);assert.equal((await f.read()).enabled,false);assert.equal((await f.read()).automatic?.status,'error');assert.equal(f.calls.length,2);
 }finally{await f.host.harness.lifecycle.dispose();}
});

test('fresh journal generation zero remains eligible for automatic activation',async()=>{
 const f=await fixture();try{await cycle(f);assert.equal((await f.read()).enabled,true);assert.deepEqual(f.calls.map(x=>x.enabled),[true]);}finally{await f.host.harness.lifecycle.dispose();}
});
