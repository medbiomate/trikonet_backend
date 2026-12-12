import {blockedLanguage} from './community-language.mjs';
import {createHmac, createHash, timingSafeEqual, randomUUID} from 'node:crypto';
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';

export const communities = [
 {id:'pharmacy',name:'Pharmacy community',description:'Pharmacists, pharmacy technicians and pharmacy careers.',match:/\bpharmac(?:y|ist|ists|eutical)\b/i},
 {id:'nursing',name:'Nursing community',description:'Nurses, nursing assistants and nursing careers.',match:/\b(nurs(?:e|es|ing)|midwi(?:fe|ves|fery))\b/i},
 {id:'medical-coding',name:'Medical Coding community',description:'Medical coders, billing specialists and coding careers.',match:/\b(medical cod(?:er|ers|ing)|clinical cod(?:er|ers|ing)|medical billing)\b/i},
 {id:'community',name:'Community',description:'Healthcare community for everyone.',match:/.*/i},
];
const hasLink = text => /(?:https?:|www\s*\.|\b[a-z][a-z0-9+.-]*:\/\/|\b(?:mailto|tel|javascript|data):|\b[\p{L}\p{N}-]+(?:\s*[.\u3002\uff0e]\s*[\p{L}\p{N}-]+)+\b|\b\d{1,3}(?:\.\d{1,3}){3}\b)/iu.test(text.normalize('NFKC'));
export function validateMemberText(text) {
 if(typeof text!=='string'||!text.trim()||text.length>2000)throw Error('Write a message of 1–2,000 characters.');
 if(blockedLanguage(text))throw Error('Please use respectful language.');
 if(hasLink(text)||/[<>\u200b-\u200f\u2060\ufeff]/u.test(text))throw Error('Only plain text is allowed. Links and markup are not allowed.');
 return text.trim();
}
export function verifyCommunityAdmin(headers,method,path,raw,secret,now=Date.now()) {
 const timestamp=String(headers['x-community-timestamp']||'');
 const signature=String(headers['x-community-signature']||'');
 if(!secret||secret.length<32||!/^\d{10}$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>300||!/^[a-f0-9]{64}$/.test(signature))return false;
 const expected=createHmac('sha256',secret).update(`${timestamp}\n${method}\n${path}\n${raw}`).digest();
 return timingSafeEqual(expected,Buffer.from(signature,'hex'));
}
export function createCommunityRepository({pool,localPath}) {
 let ready;
 const init=()=>ready??=pool.query(`CREATE TABLE IF NOT EXISTS medbiomate_community_messages (id VARCHAR(64) PRIMARY KEY, group_id VARCHAR(32) NOT NULL, user_id VARCHAR(128) NOT NULL, payload LONGTEXT NOT NULL, created_at BIGINT NOT NULL, INDEX community_time (group_id,created_at)) DEFAULT CHARSET=utf8mb4`).catch(e=>{ready=null;throw e});
 let tail=Promise.resolve();
 const serialized=action=>{const task=tail.then(action);tail=task.catch(()=>{});return task};
 const read=async()=>{try{return JSON.parse(await readFile(localPath,'utf8'))}catch(e){if(e.code==='ENOENT')return [];throw e}};
 return {
  async list(group){if(localPath)return (await read()).filter(m=>m.group===group).sort((a,b)=>b.createdAt-a.createdAt).slice(0,100);await init();const [rows]=await pool.query('SELECT payload FROM medbiomate_community_messages WHERE group_id=? ORDER BY created_at DESC LIMIT 100',[group]);return rows.map(r=>JSON.parse(r.payload))},
  async save(message){if(localPath)return serialized(async()=>{const all=await read();const old=all.find(m=>m.id===message.id);if(old)return old;if(all.some(m=>m.userId===message.userId&&!m.admin&&m.createdAt>message.createdAt-5000))throw Error('Please wait a few seconds before sending again.');all.push(message);await mkdir(dirname(localPath),{recursive:true});await writeFile(localPath+'.tmp',JSON.stringify(all),{mode:0o600});await rename(localPath+'.tmp',localPath);return message});await init();const connection=await pool.getConnection();const lock='mb-community:'+createHash('sha256').update(message.userId).digest('hex').slice(0,48);let locked=false;try{const [locks]=await connection.query('SELECT GET_LOCK(?,10) acquired',[lock]);locked=Number(locks[0]?.acquired)===1;if(!locked)throw Error('Please wait a few seconds before sending again.');const [existing]=await connection.query('SELECT payload FROM medbiomate_community_messages WHERE id=?',[message.id]);if(existing[0])return JSON.parse(existing[0].payload);const [recent]=await connection.query('SELECT id FROM medbiomate_community_messages WHERE user_id=? AND created_at>? LIMIT 1',[message.userId,message.createdAt-5000]);if(!message.admin&&recent.length)throw Error('Please wait a few seconds before sending again.');await connection.query('INSERT INTO medbiomate_community_messages (id,group_id,user_id,payload,created_at) VALUES (?,?,?,?,?)',[message.id,message.group,message.userId,JSON.stringify(message),message.createdAt]);return message}finally{try{if(locked)await connection.query('SELECT RELEASE_LOCK(?)',[lock])}finally{connection.release()}}},
  async remove(group,id){if(localPath)return serialized(async()=>{const all=(await read()).filter(m=>!(m.id===id&&m.group===group));await writeFile(localPath+'.tmp',JSON.stringify(all),{mode:0o600});await rename(localPath+'.tmp',localPath)});await init();await pool.query('DELETE FROM medbiomate_community_messages WHERE id=? AND group_id=?',[id,group])},
 };
}
export function createCommunities({repository,readUser,loadJobs,notify,avatarAccess,secret=()=>process.env.MEDBIOMATE_COMMUNITY_ADMIN_SECRET}) {
 if(repository.createHandler)return repository.createHandler({readUser,loadJobs,notify,avatarAccess,secret,groups:communities,verifyCommunityAdmin});
 return async(req,url,session,body,raw='')=>{
  const path=url.pathname;
  const admin=path.startsWith('/api/community-admin/');
  if(admin&&!verifyCommunityAdmin(req.headers,req.method,path,raw,secret()))return[403,{error:'Community administrator authentication failed.'}];
  if(!admin&&!session)return[401,{error:'Sign in to access communities.'}];
  const user=admin?null:await readUser(session.userId);
  if(!admin&&!user)return[401,{error:'Sign in again to access communities.'}];
  if(path==='/api/communities'&&req.method==='GET')return[200,{groups:communities.map(({match,...g})=>g)}];
  const match=path.match(/^\/api\/(?:communities|community-admin)\/([a-z-]+)(?:\/([a-zA-Z0-9-]+))?$/);
  const group=communities.find(g=>g.id===match?.[1]);
  if(!group)return[404,{error:'Community not found.'}];
  const expose=m=>({...m,userId:undefined,mine:!admin&&String(m.userId)===String(user.id)});
  if(req.method==='GET'){
   const stored=await repository.list(group.id);
   const jobs=admin?[]:await loadJobs();
   const posts=jobs.filter(j=>['publish','published','active',''].includes(String(j.status||''))&&!j.autosaved&&group.match.test([j.title?.rendered||j.title,j.company,Object.values(j.metas?._job_category||{}).join(' '),...(j.categories||[])].join(' '))).map(j=>({id:`job-${j.id}`,kind:'job',name:'Medbiomate jobs',admin:true,group:group.id,text:String(j.title?.rendered||j.title||''),createdAt:Date.parse(j.date||j.postedDate||j.createdAt)||0,jobId:j.id,slug:j.slug,job:j})).filter(j=>j.createdAt>0);
   return[200,{messages:[...stored.map(expose),...posts].sort((a,b)=>b.createdAt-a.createdAt).slice(0,100).reverse()}];
  }
  if(req.method==='DELETE'&&admin&&match[2]){await repository.remove(group.id,match[2]);return[200,{deleted:true}]}
  if(req.method!=='POST'||match[2])return[405,{error:'Method not allowed.'}];
  let text;try{text=admin?String(body.text||'').trim():validateMemberText(body.text)}catch(e){return[400,{error:e.message}]}
  if(!text||text.length>5000)return[400,{error:'Write a message up to 5,000 characters.'}];
  if(!admin&&Object.keys(body).some(k=>k!=='text'))return[400,{error:'Members can send plain text only.'}];
  let image='';
  if(admin&&body.image){let u;try{u=new URL(body.image)}catch{return[400,{error:'Invalid image URL.'}]}if(u.protocol!=='https:'||!['www.medbiomate.com','medbiomate.com'].includes(u.hostname)||!u.pathname.startsWith('/wp-content/uploads/'))return[400,{error:'Choose an image from the Medbiomate WordPress media library.'}];image=u.href}
  const id=admin?String(body.id||''):randomUUID();if(!/^[a-zA-Z0-9-]{1,64}$/.test(id))return[400,{error:'Invalid message ID.'}];
  let message;try{message=await repository.save({id,group:group.id,userId:admin?'wordpress-admin':String(user.id),name:admin?'Medbiomate admin':String(user.name||'Member').trim().split(/\s+/)[0].slice(0,60),kind:'message',admin,text,image,createdAt:Date.now()});}catch(e){if(e.message.startsWith('Please wait'))return[429,{error:e.message}];throw e}
  return[201,{message:expose(message)}];
 };
}
