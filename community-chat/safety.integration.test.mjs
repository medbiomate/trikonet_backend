import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createChatService} from './service.mjs';
import {chatRepository} from './repository.mjs';
import {createLimits} from './limits.mjs';
import {defaults} from './policy.mjs';
const enabled=process.env.MEDBIOMATE_SAFETY_LOCAL==='1';
test('Phase 2 safety on disposable local PostgreSQL and Redis',{skip:!enabled},async t=>{
 const db=new URL(process.env.MEDBIOMATE_SAFETY_DB),cache=new URL(process.env.MEDBIOMATE_SAFETY_REDIS);
 assert.equal(db.hostname,'127.0.0.1');assert.equal(db.pathname,'/medbiomate_community_safety_test');assert.equal(cache.hostname,'127.0.0.1');
 const {default:pg}=await import('pg');const {createClient}=await import('@redis/client');
 const pool=new pg.Pool({connectionString:db.href,options:'-c search_path=medbiomate_api,public'}),redis=createClient({url:cache.href});await redis.connect();
 const r=chatRepository(pool),limits=createLimits(redis),prefix='synthetic-'+randomUUID(),users=new Map();
 const add=(suffix,days=100)=>{const id=prefix+'-'+suffix;users.set(id,{id,name:'Synthetic '+suffix,createdAt:new Date(Date.now()-days*86400000).toISOString(),photoUrl:'https://private.invalid/photo.jpg',profile:{experienceYears:7,licenses:['DHA']}});return id};
 const author=add('author'),viewer=add('viewer');
 const groups=[{id:'nursing'},{id:'pharmacy'},{id:'community'}];
 const make=(extra={})=>createChatService({repository:r,limits,cache:redis,readUser:async id=>users.get(id),loadJobs:async()=>[],groups,verifyAdmin:()=>true,...extra});
 const service=make();
 const call=(uid,method,path,body={},handler=service)=>handler({method,headers:{}},new URL('http://local/api/communities/'+path),{userId:uid},body);
 const admin=(body)=>service({method:'POST',headers:{}},new URL('http://local/api/community-admin/nursing/manage'),null,body);
 const send=(uid,text,handler=service,extra={})=>call(uid,'POST','nursing/messages',{text,...extra},handler);
 const slowKey=id=>`chat:slow:nursing:${id}`;
 const clear=uid=>redis.del(slowKey(uid));
 try{
  await t.test('launch flag remains off; 50 sends accepted and 101st refused, independently per community',async()=>{
   const id=add('cap');for(let i=0;i<100;i++){await clear(id);assert.equal(await limits.consume('nursing',id,defaults,10),null)}
   await clear(id);assert.equal((await limits.consume('nursing',id,defaults,10)).error,'daily_cap');assert.equal(await limits.consume('pharmacy',id,defaults,10),null);assert.equal((await limits.status('nursing',id,defaults,10)).quotaEnabled,false);
  });
  await t.test('ten-second slow mode is atomic, cannot be weakened by stored config; staff bypass interval only',async()=>{
   const id=add('slow');const results=await Promise.all(Array.from({length:10},()=>limits.consume('nursing',id,{...defaults,slowModeSeconds:1},10)));assert.equal(results.filter(x=>x===null).length,1);assert(results.filter(Boolean).every(x=>x.status===429&&x.error==='slow_mode'&&x.retryAfter>0&&x.retryAfter<=10));
   const staff=add('staff');for(let i=0;i<100;i++)assert.equal(await limits.consume('nursing',staff,defaults,-1,true),null);assert.equal((await limits.consume('nursing',staff,defaults,-1,true)).error,'daily_cap');
  });
  await t.test('admin word/medical/scam lists affect every send without a release; original never leaks',async()=>{
   assert.equal((await admin({action:'word',word:'sex',kind:'bad'}))[0],200);await admin({action:'word',word:'ass',kind:'bad'});await admin({action:'allow',term:'sex hormone'});
   for(const [text,clean]of [['call 98765 43210','call [phone hidden]'],['abc at gmail dot com','[email hidden]'],['s.3.x','****'],['s e x','****'],['sexxx','****'],['breast cancer screening','breast cancer screening'],['lab assistant','lab assistant'],['class','class'],['sex hormone','sex hormone']]){
    const id=add('filter-'+randomUUID());const [status,data]=await send(id,text);assert.equal(status,201,text);assert.equal(data.message.text,clean,text);assert(!('bodyOriginal'in data.message));
    const stored=await r.message('nursing',data.message.id);assert.equal(stored.bodyOriginal,text);assert.equal(stored.bodyClean,clean);
    if(clean!==text){assert(data.warning);assert.equal((await r.query('SELECT * FROM medbiomate_api.community_strikes WHERE message_id=$1',[stored.id])).length,1);assert.equal((await r.query('SELECT status FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[stored.id]))[0].status,'pending')}
   }
   await admin({action:'word',word:'send fee now',kind:'scam'});const [status,data]=await send(add('scam'),'send fee now');assert.equal(status,201);assert(data.message.hidden);assert(!JSON.stringify(data.message).includes('send fee'));const stored=await r.message('nursing',data.message.id);assert.equal(stored.bodyOriginal,'send fee now');assert.equal(stored.hiddenReason,'Scam review');
  });
  await t.test('new accounts cannot send links or photos; server recruiter can send contacts',async()=>{
   const id=add('new',0);assert.equal((await send(id,'https://example.test'))[0],403);assert.equal((await call(id,'POST','nursing/photo',{image:'anything'}))[0],403);
   await r.query("INSERT INTO medbiomate_api.community_trust(user_id,community_id,assigned_role) VALUES($1,'nursing','recruiter')",[id]);assert.equal((await send(id,'https://example.test call 98765 43210'))[1].message.text,'https://example.test call 98765 43210');
  });
  await t.test('GET cannot create photo-sharing membership; explicit consent persists across sessions',async()=>{
   await r.join('nursing',author);const before=(await call(viewer,'GET','nursing/profile?user='+author))[1];assert(!JSON.stringify(before).includes('private.invalid'));
   await call(viewer,'GET','nursing/messages');assert.equal(await r.shared(author,viewer),false);assert.deepEqual((await call(viewer,'GET','membership'))[1].groups,[]);
   assert.equal((await call(viewer,'POST','nursing/join',{}))[0],400);assert.equal((await call(viewer,'POST','nursing/join',{consent:true}))[0],200);
   assert.equal(await r.shared(author,viewer),true);assert.deepEqual((await call(viewer,'GET','membership',{},make()))[1].groups,['nursing']);assert((await call(viewer,'GET','nursing/profile?user='+author))[1].author.photoUrl);
  });
  await t.test('Nobody and hidden fields are omitted server-side from feeds, profiles and cached data',async()=>{
   const [status,data]=await send(author,'Visible text');assert.equal(status,201);await call(viewer,'GET','nursing/messages');
   await call(author,'POST','privacy',{photo:'nobody',showExperience:false,showLicence:false,showStats:false});
   const profile=(await call(viewer,'GET','nursing/profile?user='+author))[1].author;for(const key of ['photoUrl','experienceYears','licences','helpfulCount','bestAnswers'])assert(!(key in profile),key);
   const feed=(await call(viewer,'GET','nursing/messages'))[1];const message=feed.messages.find(x=>x.id===data.message.id);assert(message);assert(!JSON.stringify(message).includes('private.invalid'));assert(!('bodyOriginal'in message));
  });
  await t.test('reported photos immediately disappear for every viewer',async()=>{
   await r.savePrivacy(author,{photo:'everyone'});await call(viewer,'POST','nursing/report-photo',{userId:author,reason:'Synthetic report'});
   assert(!('photoUrl'in (await call(viewer,'GET','nursing/profile?user='+author))[1].author));assert(!('photoUrl'in (await call(author,'GET','nursing/profile?user='+author))[1].author));
  });
  await t.test('three weighted reports hide everywhere except admin review',async()=>{
   const id=add('reported'),[status,data]=await send(id,'Review fixture');assert.equal(status,201);
   for(let n=0;n<3;n++)assert.equal((await call(add('reporter'+n),'POST',`nursing/${data.message.id}/report`,{reason:'Synthetic'}))[0],200);
   assert((await r.message('nursing',data.message.id)).hidden);const feed=(await call(viewer,'GET','nursing/messages'))[1];assert(feed.messages.find(x=>x.id===data.message.id).hidden);
   const review=await service({method:'GET',headers:{}},new URL('http://local/api/community-admin/nursing/manage'),null);assert(review[1].review.some(x=>x.id===data.message.id&&x.bodyOriginal==='Review fixture'));
  });
  await t.test('three daily strikes remove free/ad balance; five weekly strikes mute seven days',async()=>{
   const id=add('strikes');for(let n=0;n<5;n++){await clear(id);assert.equal((await send(id,'call 98765 43210'))[0],201);if(n===2){const status=await limits.status('nursing',id,{...defaults,quotaEnabled:true},10);assert.equal(status.freeLeft,0);assert.equal(status.extraLeft,0);assert.equal(status.adsLeftToday,0)}}
   const mute=await r.muted(id);assert(mute);assert(new Date(mute.until_at).getTime()>Date.now()+6*86400000);await clear(id);assert.equal((await send(id,'Plain text'))[0],403);
  });
  await t.test('bans are checked before Redis quota/slow-mode work',async()=>{
   const id=add('banned');await admin({action:'ban',userId:id,reason:'Synthetic'});const before=await redis.get(slowKey(id));assert.equal((await send(id,'Plain'))[1].error,'muted_or_banned');assert.equal(await redis.get(slowKey(id)),before);
  });
  await t.test('AI checks are async and durable even when provider is unavailable',async()=>{
   let release;const pending=new Promise(resolve=>release=resolve);const id=add('async');const asyncService=make({checkAbuse:async()=>pending});
   const response=await Promise.race([send(id,'call 98765 43210',asyncService),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('AI blocked send')),1000);timer.unref()})]);assert.equal(response[0],201);
   const mid=response[1].message.id;assert.equal((await r.query('SELECT status FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[mid]))[0].status,'pending');release(false);
   for(let i=0;i<100;i++){if((await r.query('SELECT status FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[mid]))[0].status==='done')break;await new Promise(resolve=>setTimeout(resolve,5))}
   assert.equal((await r.query('SELECT status FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[mid]))[0].status,'done');
   const failure=make({checkAbuse:async()=>{throw Error('Synthetic provider failure')}}),fail=await send(add('ai-failure'),'call 98765 43210',failure);assert.equal(fail[0],201);
   for(let i=0;i<100;i++){const [row]=await r.query('SELECT * FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[fail[1].message.id]);if(row.attempts){assert.equal(row.status,'pending');assert(row.next_attempt>Date.now());return}await new Promise(resolve=>setTimeout(resolve,5))}assert.fail('AI failure was not persisted');
  });
  await t.test('AI-confirmed abuse hides the saved message and adds a strike without auto-ban',async()=>{
   const id=add('ai-abuse'),handler=make({checkAbuse:async()=>true});const [status,data]=await send(id,'call 98765 43210',handler);assert.equal(status,201);
   for(let i=0;i<100;i++){if((await r.query('SELECT status FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[data.message.id]))[0]?.status==='done')break;await new Promise(resolve=>setTimeout(resolve,5))}
   assert.equal((await r.message('nursing',data.message.id)).hiddenReason,'AI abuse review');assert.equal((await r.query('SELECT * FROM medbiomate_api.community_strikes WHERE user_id=$1',[id])).length,2);assert.equal(await r.muted(id),undefined);
  });
  await t.test('AI candidates are limited to masked content, targeted replies/mentions and reports',async()=>{
   const id=add('ai-trigger');const [plainStatus,plain]=await send(id,'Ordinary clinical discussion');assert.equal(plainStatus,201);
   assert.equal((await r.query('SELECT * FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[plain.message.id])).length,0);
   const reply=await send(add('ai-reply'),'you can review this answer',service,{replyTo:plain.message.id});assert.equal(reply[0],201);
   assert.equal((await r.query('SELECT * FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[reply[1].message.id])).length,1);
   await call(viewer,'POST',`nursing/${plain.message.id}/report`,{reason:'Synthetic'});assert.equal((await r.query('SELECT * FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[plain.message.id])).length,1);
  });
  await t.test('a Trusted report contributes two and a member report closes the threshold',async()=>{
   const [status,data]=await send(add('weighted-author'),'Weighted report fixture');assert.equal(status,201);const trusted=add('trusted-reporter');
   // Trust is recomputed from server-held received votes, never accepted from the client.
   await r.query("INSERT INTO medbiomate_api.community_votes(message_id,voter_id,kind,author_id) SELECT $1||n::text,$2||n::text,'helpful',$3 FROM generate_series(1,20) n",[prefix+'-trust-msg',prefix+'-trust-voter',trusted]);
   await call(trusted,'POST',`nursing/${data.message.id}/report`);assert.equal((await r.message('nursing',data.message.id)).hidden,false);
   await call(viewer,'POST',`nursing/${data.message.id}/report`);assert.equal((await r.message('nursing',data.message.id)).hidden,true);
  });
  await t.test('job-feed failure cannot prevent persisted AI moderation retries',async()=>{
   const [status,data]=await send(add('retry-during-job-failure'),'call 98765 43210');assert.equal(status,201);
   const handler=make({loadJobs:async()=>{throw Error('Synthetic job outage')},checkAbuse:async()=>false});
   await handler.sweep();assert.equal((await r.query('SELECT status FROM medbiomate_api.community_ai_reviews WHERE message_id=$1',[data.message.id]))[0].status,'done');
  });
  await t.test('message and AI review persist atomically or both roll back',async()=>{
   const id=prefix+'-rollback';
   // Database trigger injects a review persistence failure after message INSERT.
   await r.query("CREATE FUNCTION medbiomate_api.fail_review_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic queue failure'; END $$");await r.query('CREATE TRIGGER safety_fail_review BEFORE INSERT ON medbiomate_api.community_ai_reviews FOR EACH ROW EXECUTE FUNCTION medbiomate_api.fail_review_fixture()');
   const message={id,group:'nursing',userId:author,kind:'msg',bodyOriginal:'fixture',bodyClean:'fixture',createdAt:Date.now()};await assert.rejects(r.save(message,{review:true}));assert.equal(await r.message('nursing',id),undefined);await r.query('DROP TRIGGER safety_fail_review ON medbiomate_api.community_ai_reviews');await r.query('DROP FUNCTION medbiomate_api.fail_review_fixture()');
  });
 }finally{await redis.quit();await pool.end()}
});
