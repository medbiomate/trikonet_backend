import {randomUUID} from 'node:crypto';
import {validateMemberText} from './communities.mjs';

// Separate rooms reuse the existing durable message repository and send limits.
export function createWalkInChat({repository, readUser, loadJobs, now=Date.now}) {
 return async(req,url,session,body={})=>{
  if(!session)return [401,{error:'Sign in to join the interview chat.'}];
  const user=await readUser(session.userId);
  if(!user)return [401,{error:'Sign in again to join the interview chat.'}];
  const match=url.pathname.match(/^\/api\/walk-in-jobs\/([1-9]\d{0,15})\/messages(?:\/([a-zA-Z0-9-]{1,64}))?$/);
  if(!match)return [404,{error:'Interview chat not found.'}];
  const job=(await loadJobs()).find(j=>String(j.id)===match[1]&&j.walkIn===true&&['publish','published','active'].includes(String(j.status)));
  if(!job)return [404,{error:'This walk-in interview is unavailable.'}];
  const group=`walkin-${match[1]}`, messageId=match[2];
  const expose=m=>({id:m.id,name:m.name,text:m.text,createdAt:m.createdAt,mine:String(m.userId)===String(user.id)});
  if(req.method==='GET'&&!messageId)return [200,{messages:(await repository.list(group)).map(expose).reverse()}];
  if(req.method==='DELETE'&&messageId){
   const own=(await repository.list(group)).find(m=>m.id===messageId&&String(m.userId)===String(user.id));
   if(!own)return [404,{error:'Message not found.'}];
   await repository.remove(group,messageId);return [200,{deleted:true}];
  }
  if(req.method!=='POST'||messageId)return [405,{error:'Method not allowed.'}];
  let text;try{text=validateMemberText(body.text)}catch(e){return [400,{error:e.message}]}
  if(Object.keys(body).some(k=>k!=='text'))return [400,{error:'Send plain text only.'}];
  try{
   const message=await repository.save({id:randomUUID(),group,userId:String(user.id),name:String(user.name||'Member').trim().split(/\s+/)[0].slice(0,60),text,kind:'message',admin:false,createdAt:now()});
   return [201,{message:expose(message)}];
  }catch(e){if(e.message.startsWith('Please wait'))return [429,{error:e.message}];throw e}
 };
}

export function createWalkInFeedLoader({fetcher=fetch}={}) {
 let cached, at=0, pending;
 return async()=>{
  if(cached&&Date.now()-at<30000)return cached;
  return pending??= (async()=>{
   const jobs=[];
   for(let page=1;page<=100;page++){
    const response=await fetcher(`https://www.medbiomate.com/wp-json/medbiomate/v1/walk-in-jobs?page=${page}`,{signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('Interview feed unavailable');
    const body=await response.json();
    if(!Array.isArray(body.jobs))throw Error('Invalid interview feed');
    jobs.push(...body.jobs);
    if(body.hasMore!==true){cached=jobs;at=Date.now();return jobs}
   }
   throw Error('Interview feed pagination limit');
  })().finally(()=>{pending=null});
 };
}

// Uses the existing community message table without enabling community V2.
export function createWalkInPostgresRepository(pool) {
 return {
  async list(group){const {rows}=await pool.query('SELECT payload FROM medbiomate_api.community_messages WHERE group_id=$1 ORDER BY created_at DESC LIMIT 100',[group]);return rows.map(r=>r.payload)},
  async save(message){
   const c=await pool.connect();
   try{
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`walkin:${message.userId}`]);
    const {rowCount}=await c.query('SELECT id FROM medbiomate_api.community_messages WHERE user_id=$1 AND created_at>$2 LIMIT 1',[message.userId,message.createdAt-5000]);
    if(rowCount)throw Error('Please wait a few seconds before sending again.');
    await c.query('INSERT INTO medbiomate_api.community_messages(id,group_id,user_id,payload,created_at) VALUES ($1,$2,$3,$4::jsonb,$5)',[message.id,message.group,message.userId,JSON.stringify(message),message.createdAt]);
    await c.query('COMMIT');return message;
   }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
  },
  async remove(group,id){await pool.query('DELETE FROM medbiomate_api.community_messages WHERE group_id=$1 AND id=$2',[group,id])},
 };
}
