/* Run from project root: node tools/checks/check_offline_parity.mjs. Local generated HTTP fixtures only. */
import { checkAction } from '../../agent_runtime.mjs';
import { createRequire } from 'node:module';
import { mkdtempSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { isDeepStrictEqual } from 'node:util';
process.env.FAIRY_IGNORE_DOTENV = "1";
for (const key of ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "DOUBAO_API_KEY", "DOUBAO_ACCESS_KEY"]) process.env[key] = "";
const root = path.resolve(process.argv[2] || '.');
const dir = mkdtempSync(path.join(os.tmpdir(),'fairy-offline-'));
for (const name of ['server.py', 'debate_config.json', 'agent_tools.json']) copyFileSync(path.join(root,name),path.join(dir,name));
writeFileSync(path.join(dir,'mime.wasm'),Buffer.from([0,97,115,109,1,0,0,0]));
for (const k of ['OPENAI_API_KEY','DEEPSEEK_API_KEY','DOUBAO_ACCESS_KEY','DOUBAO_API_KEY','DOUBAO_APP_ID','LLM_BASE_URL','DEEPSEEK_BASE_URL']) process.env[k]='';
const {startLocalServer} = createRequire(import.meta.url)(path.join(root,'electron','local_server.js'));
const {server,port} = await startLocalServer({rootDir:dir});
const py = spawn(process.env.PYTHON || (process.platform==='win32'?'python':'python3'), ['-B','-c',[
    'import server, sys, os',
    'sys.stderr=open(os.devnull,"w")',
    'srv=server.ReusableThreadingHTTPServer(("127.0.0.1",0),server.FairyServerHandler)',
    'print(srv.server_port,flush=True)',
    'srv.serve_forever()',
].join('\n')],{cwd:dir,stdio:['ignore','pipe','inherit']});
const pyDone = once(py,'exit');
const ports=[port];let cases=0, failed=0;const counts=new Map(), mismatches = new Map();
try {
  const reader = createInterface({input:py.stdout});
  const ready=await Promise.race([once(reader,'line'),pyDone.then(()=>{throw Error('Python startup failed')})]);
  const pyPort=Number(ready[0]); if(!Number.isInteger(pyPort) || pyPort<=0) throw Error('No Python port');
  ports.push(pyPort);
  async function check(route,data,expected=200){
    cases++;
    const answers=await Promise.all(ports.map(async num=>{
      const res=await fetch('http://127.0.0.1:'+num+route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','Origin':'http://127.0.0.1:'+num},body:JSON.stringify(data)});
      const mime=res.headers.get('content-type')?.split(';')[0];
      const json=mime==='application/json'?await res.json():null;
      if(!json) await res.arrayBuffer();
      return {status:res.status,mime,json};
    }));
    const [a,b]=answers;
    const label=route.split('/').at(-1);
    counts.set(label,1+(counts.get(label)||0));
    if(!isDeepStrictEqual(a,b)||a.status!==expected|| (route.startsWith('/api/')&&!a.json) || (route.endsWith('.wasm')&&a.mime!=='application/wasm')){
      failed++;
      const fields = route.includes('debate') ? ['response'] : [...new Set([...Object.keys(a.json||{}),...Object.keys(b.json||{})])].filter(k=>!isDeepStrictEqual(a.json?.[k],b.json?.[k]));
      const key=label+' '+a.status+'/'+b.status+' '+fields.join(',');
      mismatches.set(key,1+(mismatches.get(key)||0));
    }
    return a.json;
  }
  const st=await check('/api/agent/status');
  if (st?.llm_ready || st?.fairy_tts_ready || st?.key_source!=='local') throw Error('Refusing configured run');
  await check('/api/agent/test_connection',{});
  await check('/mime.wasm');
  await check('/api/tts/speak',{text:'  '},400);
  for(const role of ['fairy','youkai']) await check('/api/tts/speak',{text:'离线音效测试',role});
  for(const text of ["不要给我护盾","停止施放雷暴","取消大招","你好","hello world","能否补蓝？"]) {
    const d=await check("/api/agent/decide",{local_only:true,trigger:"command",text,state:{hp:40,shield:0,sp:100}});
    if(!d?.no_action || d.tool_calls.length) throw Error("Unexpected action for cancelled or unknown command");
  }
  for(const state of [{},{hp:0,mp:0,sp:30,enemy_count:3},{enemy_count:3,sp:59},{enemy_count:3,sp:60,mp:5,boss_alive:true},{enemy_count:2,mp:10,boss_alive:true},{enemy_count:5,mp:100,sp:100,enemy_kinds:['insulator']},{hp:96,shield:45,enemy_count:3,enemy_kinds:['phase','disruptor']},{hp:95,shield:28,enemy_count:1,enemy_kinds:['phase']}]){
    for(const strategy of ['balanced','defend','overdrive','snipe']){
      for(const text of ['','补蓝并加速大招','引力','聚怪配合充能补蓝','开大','冻结','陨星','雷电','盾','补蓝','锁定','浮游炮','浮游','集火打boss','W','Z']){
        const d = await check('/api/agent/decide',{trigger:text?'voice':'auto',text,strategy,state});
        if (d?.source !== 'local' || !d.tool_calls?.length || d.tool_calls.some(call =>
          checkAction(call,{...state, costs:{}, enemy_kinds:state.enemy_kinds || []})?.reason === 'INVALID_CALL')) {
          throw new Error('Offline decision violates the shared tool contract');
        }
      }
    }
  }
  for(const spell_counts of [{},{W:3},{V:2,Z:1},{Z:1,V:1,W:1}]){
    for(const stage of [2,3]){
      const allowed_kinds = stage===2?['glitch','tank','insulator','splitter']:['glitch','tank','insulator','phase','disruptor','splitter'];
      for(const next_wave of [2,3,4]) for(const fast_clear_streak of [0,1,2,4]) for(const loss_streak of [0,2]) for(const control_mode of ['gesture','mouse']){
        await check('/api/agent/enemy_director',{spell_counts,stage,allowed_kinds,stage_waves:stage+1,next_wave,fast_clear_streak,loss_streak,control_mode});
      }
    }
  }
  await check('/api/agent/enemy_director',{rifts_used:3});
  for(const upgrades_used of [0,1,2,3]) for(let n=0;n<32;++n){
    const forged_skills=['V','Z','W','O','ULT'].filter((v,i)=>n&(1<<i));
    const r=await check('/api/agent/forge_options',{forged_skills,upgrades_used});
    if(!r.ok || (upgrades_used===3&&r.allowed) || r.options.some(o=>forged_skills.includes(o.skill))) throw Error('Invalid forge result');
  }
  for(const spell_counts of [{},{W:3},{V:1,Z:4},{O:3}]) for(const hp of [0,49,50,100]) await check('/api/agent/reflect',{wave:3,score:123,hp,spell_counts,rifts_used:1,agent_tools:2});
  for (const text of ['','测试','你好']) await check('/api/youkai/debate',{text});
  console.log(JSON.stringify({cases,failed,counts:Object.fromEntries(counts),mismatches:Object.fromEntries(mismatches)},null,2));
  if(failed) process.exitCode=1;
} finally {
  py.kill(); await pyDone;
  server.close();server.closeAllConnections?.();
  rmSync(dir,{force:true,recursive:true});
}
