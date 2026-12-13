import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCommunityRepository} from './communities.mjs';
import {createWalkInChat} from './walk-in-chat.mjs';
test('walk-in rooms require authentication, persist, isolate jobs, restrict deletion and validate text',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'walk-in-chat-'));
 try{
  const repository=createCommunityRepository({localPath:join(dir,'messages.json')});
  let clock=Date.now();
  const options={repository,now:()=>clock,readUser:async id=>({id,name:`Member${id} Private Surname`}),loadJobs:async()=>[{id:1,walkIn:true,status:'publish'},{id:2,walkIn:true,status:'publish'},{id:3,walkIn:false,status:'publish'},{id:4,walkIn:true,status:'draft'}]};
  let handler=createWalkInChat(options);
  const call=(method,id,body={},user=1,suffix='')=>handler({method},new URL(`http://localhost/api/walk-in-jobs/${id}/messages${suffix}`),user?{userId:user}:null,body);
  assert.equal((await call('GET',1,{},null))[0],401);
  for(const id of [3,4,999])assert.equal((await call('GET',id))[0],404);
  assert.equal((await call('POST',1,{text:'Visit https://spam.com'}))[0],400);
  assert.equal((await call('POST',1,{text:'Hello',userId:'spoof'}))[0],400);
  const [status,result]=await call('POST',1,{text:'Anyone attending tomorrow?'});
  assert.equal(status,201);assert.equal(result.message.name,'Member1');assert.equal(result.message.userId,undefined);assert.equal(result.message.mine,true);
  assert.equal((await call('POST',1,{text:'Too fast'}))[0],429);
  handler=createWalkInChat({...options,repository:createCommunityRepository({localPath:join(dir,'messages.json')})});
  const own=(await call('GET',1))[1].messages;assert.equal(own.length,1);
  assert.equal((await call('GET',2))[1].messages.length,0);
  assert.equal((await call('GET',1,{},2))[1].messages[0].mine,false);
  assert.equal((await call('DELETE',1,{},2,'/'+result.message.id))[0],404);
  assert.equal((await call('DELETE',1,{},1,'/'+result.message.id))[0],200);
  assert.equal((await call('GET',1))[1].messages.length,0);
 }finally{await rm(dir,{recursive:true,force:true})}
});
