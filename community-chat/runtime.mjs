import {readFile} from 'node:fs/promises';
import {chatRepository} from './repository.mjs';
import {createLimits} from './limits.mjs';
import {createChatService} from './service.mjs';
const clients=new WeakMap();
async function dependencies(pool){
 if(!clients.has(pool))clients.set(pool,(async()=>{
  const {createClient}=await import('@redis/client');
  if(!process.env.MEDBIOMATE_CHAT_REDIS_URL)throw Error('Dedicated chat Redis URL is required.');
  const redis=createClient({url:process.env.MEDBIOMATE_CHAT_REDIS_URL,socket:{connectTimeout:2000,reconnectStrategy:attempt=>Math.min(attempt*200,2000)}});
  redis.on('error',e=>console.error('Chat Redis unavailable:',e.code||e.name));await redis.connect();
  const repository=chatRepository(pool),limits=createLimits(redis);
  return {redis,repository,limits};
 })().catch(e=>{clients.delete(pool);throw e}));
 return clients.get(pool);
}
export function createChatAdRewards(pool){return {
 async available(group,user){if(!['nursing','pharmacy','medical-coding','community'].includes(group))return false;const {repository,limits}=await dependencies(pool);const config=await repository.config(group);if(!config.quotaEnabled||await repository.muted(user))return false;return (await limits.status(group,user,config,10)).adsLeftToday>0},
 async grant(group,user,token){const {repository,limits}=await dependencies(pool);return limits.verifiedAd(group,user,await repository.config(group),token)},
};}
// Explicit feature switch is set only on the isolated staging deployment.
export function createEnhancedHandler(pool,options) {
 let ready;
 const initialize=async()=>{
  const {redis,repository,limits}=await dependencies(pool);
  const words=JSON.parse(await readFile(new URL('./english-words.json',import.meta.url),'utf8'));
  const seed=await pool.connect();
  try{
   await seed.query('BEGIN');await seed.query("SELECT pg_advisory_xact_lock(hashtextextended('community-English-seed-v1',0))");
   const {rowCount}=await seed.query("SELECT 1 FROM medbiomate_api.community_config WHERE community_id='__english_seed_v1'");
   if(!rowCount){await seed.query("INSERT INTO medbiomate_api.blocked_words(word,lang,kind) SELECT word,'en','bad' FROM unnest($1::text[]) word ON CONFLICT DO NOTHING",[words]);await seed.query("INSERT INTO medbiomate_api.community_config VALUES('__english_seed_v1','{}')")}
   await seed.query('COMMIT');
  }catch(e){await seed.query('ROLLBACK');throw e}finally{seed.release()}

  const handler=createChatService({...options,repository,limits,cache:redis,verifyAdmin:(req,path,raw)=>options.verifyCommunityAdmin(req.headers,req.method,path,raw,options.secret())});
  const timer=setInterval(()=>void handler.sweep().catch(e=>console.error('Community job sync:',e.message)),60000);timer.unref();
  const nightly=setInterval(()=>void handler.nightly().catch(e=>console.error('Community maintenance:',e.message)),86400000);nightly.unref();
  return handler;
 };
 return async(...args)=>{ready??=initialize().catch(e=>{ready=null;throw e});return (await ready)(...args)};
}
