import test from 'node:test';
import assert from 'node:assert/strict';
import {createWordPressLock} from './wordpress-config.mjs';
import {createWordPressBridge} from './wordpress-bridge.mjs';
import {createWordPressEmployers} from './wordpress-employers.mjs';
import {Readable} from 'node:stream';
import {createHmac} from 'node:crypto';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
 const state={gets:0,releases:0,destroys:0,acquired:1,releaseFails:false};
 const pool={getConnection:async()=>{state.gets++;return {query:async sql=>{if(sql.includes('RELEASE_LOCK')&&state.releaseFails)throw Error('disconnected');return [[{acquired:state.acquired}]];},release:()=>state.releases++,destroy:()=>state.destroys++};}};
 return {state,pool};
}
test('waiting publishers do not exhaust the pool needed by the active publisher',async()=>{
 const {state,pool}=fixture(),acquire=createWordPressLock(pool);const first=await acquire();
 const second=acquire(),third=acquire();await tick();assert.equal(state.gets,1);
 await first();const releaseSecond=await second;assert.equal(state.gets,2);await releaseSecond();const releaseThird=await third;await releaseThird();assert.equal(state.releases,3);
});
test('bounded queue rejects overflow and expires without taking a connection',async()=>{
 const {state,pool}=fixture(),acquire=createWordPressLock(pool,{maxQueued:1,queueTimeoutMs:15});const first=await acquire();
 const queued=acquire();const timeout=assert.rejects(queued,{code:'WP_PUBLISHER_BUSY'});
 await assert.rejects(acquire(),{code:'WP_PUBLISHER_BUSY'});await timeout;assert.equal(state.gets,1);
 await first();const later=await acquire();await later();assert.equal(state.gets,2);
});
test('cross-process lock contention releases its connection and local admission',async()=>{
 const {state,pool}=fixture(),acquire=createWordPressLock(pool);state.acquired=0;
 await assert.rejects(acquire(),{code:'WP_PUBLISHER_BUSY'});assert.equal(state.releases,1);
 state.acquired=1;const release=await acquire();await release();assert.equal(state.releases,2);
});
test('dropped lock-release connection cannot crash the process or strand the next publisher',async()=>{
 const {state,pool}=fixture(),acquire=createWordPressLock(pool);const first=await acquire(),next=acquire();state.releaseFails=true;
 await first();await first();assert.equal(state.destroys,1);
 state.releaseFails=false;const second=await next;await second();assert.equal(state.releases,1);
});
for(const entity of ['jobs','employers'])test(`${entity} report lock contention as retryable 503 before reading or writing state`,async()=>{
 const config={siteId:'fixture',secret:'test-only-publisher-secret',origin:'https://fixture.example'};
 const body={siteId:config.siteId,postId:1,version:1,status:'publish',job:{title:'Nurse',slug:'nurse',categories:['Nursing']},employer:{title:'Clinic',slug:'clinic',categories:[],locations:[]}};
 const raw=JSON.stringify(body),timestamp=String(Date.now()),req=Readable.from([Buffer.from(raw)]);
 req.method='POST';req.headers={'x-trikonet-timestamp':timestamp,'x-trikonet-signature':'sha256='+createHmac('sha256',config.secret).update(timestamp+'.'+raw).digest('hex')};
 const res={headers:{},setHeader(name,value){this.headers[name]=value;}};
 const ctx={sendJson:(_req,res,status,body)=>Object.assign(res,{status,body}),acquireJobSave:async()=>{throw Object.assign(Error('Publisher is busy. Please retry.'),{code:'WP_PUBLISHER_BUSY'});},readLocalDb:()=>assert.fail('busy publisher must not read state')};
 const handler=entity==='jobs'?createWordPressBridge({getConfig:async()=>config}):createWordPressEmployers({getConfig:async()=>config});
 await handler(req,res,new URL('https://api.example/api/integrations/wordpress/'+entity),ctx);
 assert.equal(res.status,503);assert.equal(res.headers['Retry-After'],'5');
});
