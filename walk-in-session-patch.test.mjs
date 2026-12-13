import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {patchWalkInSessionRefresh,previousPrivateSessionRoutes,fixedPrivateSessionRoutes} from './walk-in-session-patch.mjs';
import {createWalkInChat} from './walk-in-chat.mjs';
import {createCommunityRepository} from './communities.mjs';
test('walk-in private routes refresh shared sessions; existing route coverage and source are preserved',()=>{
 const original=`if(req.method!=='OPTIONS' && ${previousPrivateSessionRoutes}.test(path)){ await sessions.refresh(token); }`;
 const patched=patchWalkInSessionRefresh(original);assert.equal(patched,original.replace(previousPrivateSessionRoutes,fixedPrivateSessionRoutes));assert.equal(patchWalkInSessionRefresh(patched),patched);assert.throws(()=>patchWalkInSessionRefresh('different code'));assert.throws(()=>patchWalkInSessionRefresh(original+original));
 const matches=new Function('path',`return ${fixedPrivateSessionRoutes}.test(path)`);
 for(const path of ['/api/walk-in-jobs/42/messages','/api/walk-in-jobs/42/messages/msg-1','/api/auth/me','/api/candidate/profile','/api/communities/nursing/messages'])assert.equal(matches(path),true,path);
 for(const path of ['/api/walk-in-jobs-public','/api/job-feed','/walk-in-jobs/42/messages'])assert.equal(matches(path),false,path);
});
test('a session created on another worker can open only the selected interview after a cold start',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'walkin-worker-'));
 try{
  const handler=createWalkInChat({repository:createCommunityRepository({localPath:join(dir,'messages.json')}),readUser:async id=>id==='synthetic-member'?{id,name:'Synthetic'}:null,loadJobs:async()=>[{id:42,walkIn:true,status:'publish'},{id:43,walkIn:true,status:'publish'}]});
  const shared=new Map([['synthetic-cookie',{userId:'synthetic-member'}]]),cold=new Map();
  const run=async(routes)=>{const path='/api/walk-in-jobs/42/messages';if(new Function('path',`return ${routes}.test(path)`)(path))cold.set('synthetic-cookie',shared.get('synthetic-cookie'));return handler({method:'GET'},new URL(path,'http://local'),cold.get('synthetic-cookie'));};
  assert.equal((await run(previousPrivateSessionRoutes))[0],401);assert.equal((await run(fixedPrivateSessionRoutes))[0],200);
  assert.equal((await handler({method:'GET'},new URL('http://local/api/walk-in-jobs/999/messages'),shared.get('synthetic-cookie')))[0],404);
 }finally{await rm(dir,{recursive:true,force:true})}
});
