import {randomUUID} from 'node:crypto';
import {filterMessage} from './filter.mjs';
import {defaults,trust,staff,ageDays,dailyAllowance,publicAuthor,homeCommunity} from './policy.mjs';
// Extends the deployed community repository; no parallel message storage.
export function createChatService({repository:r,limits,readUser,loadJobs,verifyAdmin,groups,now=Date.now,checkAbuse,awardPoints,notify,cache,avatarAccess}) {
 const englishMasks=text=>String(text).replaceAll('[നമ്പർ മറച്ചു]','[phone hidden]').replaceAll('[email മറച്ചു]','[email hidden]').replaceAll('[link മറച്ചു]','[link hidden]');
 const invalidate=group=>cache?.del(`chat:latest:${group}`);
 const strike=async(user,group,id,reason)=>{const counts=await r.strike(user,group,id,reason);if(counts.today>=3)await limits.blockQuota(group,user);await cache?.del(`badge:${user}`);await r.touchAuthor(user)};
 const needsAI=(message,reported=false)=>reported||message.masked||!!((message.replyTo||message.mentions?.length)&&/(?:\byou\b|\byour\b|നീ|നിന്റെ)/iu.test(message.bodyOriginal));
 const queueAI=async(message,reported=false)=>{
  if(!needsAI(message,reported))return false;
  await r.query("INSERT INTO medbiomate_api.community_ai_reviews(message_id) VALUES($1) ON CONFLICT DO NOTHING",[message.id]);
  return true;
 };
 const ai=async(message)=>{
  if(!checkAbuse)return;
  try{if(await checkAbuse(message.bodyOriginal??message.text??'')){await r.hide(message.group,message.id,'AI abuse review');await strike(message.userId,message.group,message.id,'AI abuse');await invalidate(message.group)}await r.query("UPDATE medbiomate_api.community_ai_reviews SET status='done',failure=null WHERE message_id=$1",[message.id])}catch(e){await r.query("UPDATE medbiomate_api.community_ai_reviews SET attempts=attempts+1,next_attempt=now()+interval '5 minutes',failure=$2 WHERE message_id=$1",[message.id,String(e.message).slice(0,200)]);console.error('Community abuse review deferred:',e.message)}
 };
 const author=async(id,group,viewer)=>{
  const user=await readUser(id)||{id,name:id==='wordpress-admin'?'Medbiomate':'Member'};
  const [privacy,stats,shared]=await Promise.all([r.privacy(id),r.stats(id,group),r.shared(id,viewer)]);
  if(id==='wordpress-admin')stats.assignedRole='admin';
  const result=publicAuthor(user,privacy,stats,viewer,shared,now());
  if(id==='wordpress-admin')result.jobTitle='';
  if(avatarAccess){delete result.photoUrl;const url=await avatarAccess.urlFor(id,viewer);if(url)result.photoUrl=url}
  await r.query('INSERT INTO medbiomate_api.community_trust(user_id,community_id,trust_level) VALUES($1,$2,$3) ON CONFLICT(user_id,community_id) DO UPDATE SET trust_level=excluded.trust_level',[String(id),group,result.trust]);
  await cache?.set(`badge:${id}`,JSON.stringify({communityId:group,trust:result.trust}),{EX:86400});
  return result;
 };
 const expose=async(m,viewer,admin,authors=new Map())=>{
  if(!admin&&['job_card','job'].includes(m.kind)&&m.createdAt<await newJobsSince())return {id:m.id,group:m.group,createdAt:m.createdAt,hidden:true};
  if(m.hidden&&!admin)return {id:m.id,group:m.group,createdAt:m.createdAt,hidden:true};
  // Explicit allowlist prevents originals, raw profiles and document URLs leaking.
  const key=m.group+':'+m.userId+':'+viewer;if(!authors.has(key))authors.set(key,author(m.userId,m.group,viewer));
  const value={id:m.id,group:m.group,kind:m.kind==='message'?'msg':m.kind,text:englishMasks(m.bodyClean??m.text??''),createdAt:m.createdAt,mine:String(m.userId)===String(viewer),author:await authors.get(key),replyTo:m.replyTo||null,threadRoot:m.threadRoot||null,helpfulCount:m.helpfulCount||0,isBestAnswer:!!m.isBestAnswer,bestAnswer:m.bestAnswer||null,jobId:m.jobId||null};
  value.name=value.author.name;value.admin=m.userId==='wordpress-admin';
  if(m.bodyClean==null&&!admin)value.text=filterMessage(String(m.text||''),await r.rules(),value.admin?'admin':'member').clean;
  if(m.kind==='job_card'&&m.job)value.job={id:m.jobId,title:m.job.title,company:m.job.company,location:m.job.location,salary:m.job.salary,slug:m.job.slug};
  if(admin){value.bodyOriginal=m.bodyOriginal??m.text;value.hidden=!!m.hidden;value.hiddenReason=m.hiddenReason}
  return value;
 };
 let jobFeedStart;
 const newJobsSince=async()=>{
  if(jobFeedStart===undefined){const [row]=await r.query("SELECT payload FROM medbiomate_api.community_config WHERE community_id='__job_feed_start_v1'");if(!row)throw Error('New-job feed watermark is not configured.');jobFeedStart=Number(row.payload.startAt);if(!Number.isSafeInteger(jobFeedStart))throw Error('Invalid job feed watermark.')}
  return jobFeedStart;
 };
 let jobsSyncedAt=0,jobSync;
 const syncJobs=async()=>{
  if(now()-jobsSyncedAt<30000)return;
  if(jobSync)return jobSync;
  jobSync=(async()=>{
   const startAt=await newJobsSince();
   const jobs=await loadJobs(),activeIds=[],cards=[];
   for(const job of jobs){
    if(!['publish','published','active',''].includes(String(job.status||''))||job.autosaved||Date.parse(job.expiresAt||job.expiryDate||'9999-01-01')<=now())continue;
    const description=[job.title?.rendered||job.title,job.company,...(job.categories||[]).map(x=>typeof x==='string'?x:x.name||''),JSON.stringify(job.metas?._job_category||'')].join(' ');
    const target=groups.find(g=>g.id!=='community'&&g.match?.test(description))?.id||'community';
    const createdAt=Date.parse(job.date||job.postedDate||job.createdAt)||0;if(createdAt<startAt||createdAt<now()-90*86400000)continue;
    const id=`job-${job.id}`;activeIds.push(id);
    const jobData={id:job.id,title:job.title?.rendered||job.title||'',company:job.companyName||job.company||'',location:job.location||'',salary:job.salary||job.salaryText||'',slug:job.slug};
    const card={id,group:target,userId:'wordpress-admin',kind:'job_card',jobId:job.id,job:jobData,bodyClean:[jobData.title,jobData.company,jobData.location,jobData.salary].filter(Boolean).join('\n'),createdAt};
    cards.push(card);
   }
   for(let start=0;start<cards.length;start+=500){
    const rows=await r.query(`INSERT INTO medbiomate_api.community_messages(id,group_id,user_id,payload,created_at)
     SELECT x->>'id',x->>'group',x->>'userId',x,(x->>'createdAt')::bigint FROM jsonb_array_elements($1::jsonb) x
     ON CONFLICT(id) DO UPDATE SET group_id=excluded.group_id,payload=medbiomate_api.community_messages.payload||jsonb_build_object('group',excluded.group_id,'job',excluded.payload->'job','bodyClean',excluded.payload->>'bodyClean','updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint)||CASE WHEN medbiomate_api.community_messages.payload->>'hiddenReason'='Job unavailable' THEN '{"hidden":false,"hiddenReason":null}'::jsonb ELSE '{}'::jsonb END
     WHERE medbiomate_api.community_messages.payload->'job' IS DISTINCT FROM excluded.payload->'job' OR medbiomate_api.community_messages.group_id<>excluded.group_id OR medbiomate_api.community_messages.payload->>'hiddenReason'='Job unavailable'
     RETURNING id,group_id,created_at,(xmax=0) inserted`,[JSON.stringify(cards.slice(start,start+500))]);
    for(const group of new Set(rows.map(row=>row.group_id)))await invalidate(group);
    if(notify)for(const row of rows.filter(row=>row.inserted&&Number(row.created_at)>now()-300000)){
     const members=await r.query('SELECT user_id FROM medbiomate_api.community_members WHERE community_id=$1',[row.group_id]);
     for(const m of members){const user=await readUser(m.user_id);if(user&&homeCommunity(user)===row.group_id)await notify({userId:m.user_id,kind:'community_job',communityId:row.group_id,messageId:row.id})}
    }
   }
   const removed=await r.query("UPDATE medbiomate_api.community_messages SET payload=payload||'{\"hidden\":true,\"hiddenReason\":\"Job unavailable\"}'::jsonb||jsonb_build_object('updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint) WHERE payload->>'kind'='job_card' AND NOT(id=ANY($1::text[])) AND coalesce(payload->>'hidden','false')<>'true' RETURNING group_id",[activeIds]);
   for(const group of new Set(removed.map(row=>row.group_id)))await invalidate(group);
   jobsSyncedAt=now();
  })().finally(()=>{jobSync=null});return jobSync;
 };
 const handler=async(req,url,session,body={},raw='')=>{
  const path=url.pathname,admin=path.startsWith('/api/community-admin/');
  if(admin&&!verifyAdmin(req,path,raw))return[403,{error:'Administrator authentication failed.'}];
  if(!admin&&!session)return[401,{error:'Sign in to access communities.'}];
  const user=admin?{id:'wordpress-admin',name:'Medbiomate admin',createdAt:'2000-01-01'}:await readUser(session.userId);
  if(!user)return[401,{error:'Sign in again.'}];
  const uid=String(user.id);
  if(path==='/api/communities'&&req.method==='GET')return[200,{groups:groups.map(({match,...g})=>g)}];
  if(path==='/api/communities/membership'&&req.method==='GET'){
   const rows=await r.query('SELECT community_id FROM medbiomate_api.community_members WHERE user_id=$1',[uid]);
   return[200,{groups:rows.map(row=>row.community_id)}];
  }
  if(path==='/api/communities/privacy'){
   if(req.method==='GET')return[200,{privacy:await r.privacy(uid)}];
   if(req.method!=='POST')return[405,{error:'Method not allowed.'}];
   if(!['everyone','communities','nobody'].includes(body.photo)||['showExperience','showLicence','showStats'].some(k=>typeof body[k]!=='boolean'))return[400,{error:'Invalid privacy settings.'}];
   const value={photo:body.photo,showExperience:body.showExperience,showLicence:body.showLicence,showStats:body.showStats};await r.savePrivacy(uid,value);return[200,{privacy:value}];
  }
  const match=path.match(/^\/api\/(?:communities|community-admin)\/([a-z-]+)(?:\/([a-zA-Z0-9-]+))?(?:\/([a-z-]+))?$/);
  const groupId=match?.[1]==='lab-tech'?'community':match?.[1];
  if(!groups.some(g=>g.id===groupId))return[404,{error:'Community not found.'}];
  const id=match?.[2],action=match?.[3];
  const config=await r.config(groupId),stats=admin?{assignedRole:'admin'}:await r.stats(uid,groupId),level=trust(user,stats,now());
  const quota=()=>limits.status(groupId,uid,config,dailyAllowance(user,level,groupId,config));
  if(admin&&id==='manage'){
   if(req.method==='GET'){
    const [review,words,licences,photos]=await Promise.all([r.review(groupId),r.rules(),r.query("SELECT id,user_id,licence,file_url,status FROM medbiomate_api.licence_verifications WHERE status='pending' ORDER BY id LIMIT 100"),r.query('SELECT * FROM medbiomate_api.community_photo_reports ORDER BY created_at LIMIT 100')]);
    return[200,{config,review:review.map(row=>row.payload),words,licences,photos}];
   }
   if(req.method!=='POST')return[405,{error:'Method not allowed.'}];
   switch(body.action){
    case 'config':{
     const next={};for(const k of Object.keys(defaults)){const v=body.config?.[k];if(k==='quotaEnabled'){if(typeof v!=='boolean')return[400,{error:'Invalid quota flag.'}]}else if(!Number.isInteger(v)||v<0||v>1000)return[400,{error:'Invalid configuration.'}];next[k]=v}
     if(next.slowModeSeconds<10||next.adBonus!==5||next.adsPerDay>4)return[400,{error:'Keep the approved safety and reward settings.'}];
     await r.query('INSERT INTO medbiomate_api.community_config VALUES($1,$2) ON CONFLICT(community_id) DO UPDATE SET payload=excluded.payload',[groupId,JSON.stringify(next)]);break;
    }
    case 'word':if(!String(body.word||'').trim()||String(body.word).length>120||!['bad','scam'].includes(body.kind))return[400,{error:'Invalid word.'}];await r.query('INSERT INTO medbiomate_api.blocked_words(word,lang,kind) VALUES($1,$2,$3) ON CONFLICT(word) DO UPDATE SET lang=excluded.lang,kind=excluded.kind',[body.word.trim(),String(body.lang||'en').slice(0,12),body.kind]);break;
    case 'allow':if(!String(body.term||'').trim()||body.term.length>120)return[400,{error:'Invalid term.'}];await r.query('INSERT INTO medbiomate_api.allowed_terms VALUES($1) ON CONFLICT DO NOTHING',[body.term.trim()]);break;
    case 'remove-word':await r.query('DELETE FROM medbiomate_api.blocked_words WHERE word=$1',[body.word]);break;
    case 'remove-allow':await r.query('DELETE FROM medbiomate_api.allowed_terms WHERE term=$1',[body.term]);break;
    case 'role':if(!['recruiter','moderator',null].includes(body.role))return[400,{error:'Invalid role.'}];if(body.role==='recruiter'&&body.companyVerified!==true)return[400,{error:'Verify the company first.'}];await r.query('INSERT INTO medbiomate_api.community_trust(user_id,community_id,assigned_role) VALUES($1,$2,$3) ON CONFLICT(user_id,community_id) DO UPDATE SET assigned_role=excluded.assigned_role',[String(body.userId),groupId,body.role]);await cache?.del(`badge:${body.userId}`);await r.touchAuthor(body.userId);break;
    case 'mute':case 'ban':if(!body.userId)return[400,{error:'User required.'}];await r.query("INSERT INTO medbiomate_api.community_mutes(user_id,until_at,reason,banned) VALUES($1,now()+interval '7 days',$2,$3) ON CONFLICT(user_id) DO UPDATE SET until_at=excluded.until_at,reason=excluded.reason,banned=excluded.banned",[String(body.userId),String(body.reason||'Admin review').slice(0,500),body.action==='ban']);break;
    case 'licence':if(!['approved','rejected'].includes(body.status)||body.status==='rejected'&&!body.reason)return[400,{error:'Review status and rejection reason required.'}];await r.query('UPDATE medbiomate_api.licence_verifications SET status=$2,reviewed_by=$3,reviewed_at=now(),reason=$4 WHERE id=$1',[body.id,body.status,uid,String(body.reason||'')]);break;
    case 'photo':await r.query('DELETE FROM medbiomate_api.community_photo_reports WHERE user_id=$1',[String(body.userId)]);break;
    case 'restore':await r.query("UPDATE medbiomate_api.community_messages SET payload=payload||'{\"hidden\":false}'::jsonb||jsonb_build_object('updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint) WHERE group_id=$1 AND id=$2",[groupId,body.id]);await r.query('UPDATE medbiomate_api.community_reports SET resolved=true WHERE message_id=$1',[body.id]);await r.query("UPDATE medbiomate_api.community_ai_reviews SET status='done',failure='Admin approved' WHERE message_id=$1",[body.id]);break;
    case 'pin':await r.query("UPDATE medbiomate_api.community_messages SET payload=payload||'{\"pinned\":true}'::jsonb||jsonb_build_object('updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint) WHERE group_id=$1 AND id=$2",[groupId,body.id]);await r.query("UPDATE medbiomate_api.community_pin_suggestions SET status='approved' WHERE message_id=$1",[body.id]);break;
    case 'dismiss-pin':await r.query("UPDATE medbiomate_api.community_pin_suggestions SET status='dismissed' WHERE message_id=$1",[body.id]);break;
    case 'hide':await r.hide(groupId,body.id,'Admin review');break;
    default:return[400,{error:'Unknown action.'}];
   }
   await invalidate(groupId);return[200,{ok:true}];
  }
  if(admin&&req.method==='GET'&&id?.startsWith('licence-')){
   const [document]=await r.query('SELECT licence,file_type,file_data FROM medbiomate_api.licence_verifications WHERE id=$1',[id.slice(8)]);
   if(!document?.file_data)return[404,{error:'Document unavailable.'}];return[200,{document:{name:document.licence,type:document.file_type,base64:document.file_data.toString('base64')}}];
  }
  if(id==='join'){
   if(req.method!=='POST')return[405,{error:'Method not allowed.'}];
   if(body.consent!==true)return[400,{error:'Community consent is required.'}];
   await r.join(groupId,uid);return[200,{joined:true,communityId:groupId}];
  }
  if(id==='photo')return[403,{error:'Community chat supports text messages only.'}];
  if(req.method==='GET'&&id==='profile')return[200,{author:await author(url.searchParams.get('user')||uid,groupId,uid)}];
  if(req.method==='POST'&&id==='report-photo'){
   const target=String(body.userId||'');if(!target||!(await readUser(target)))return[404,{error:'Profile unavailable.'}];await r.query('INSERT INTO medbiomate_api.community_photo_reports(user_id,reporter_id,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[target,uid,String(body.reason||'Photo report').slice(0,500)]);await r.touchAuthor(target);return[200,{reported:true}];
  }
  if(req.method==='POST'&&id==='licence'){
   const file=body.file;
   if(!String(body.licence||'').trim()||!file||!['application/pdf','image/jpeg','image/png'].includes(file.type)||typeof file.base64!=='string'||file.base64.length>7000000||!/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64))return[400,{error:'Choose a PDF, JPEG or PNG licence document under 5 MB.'}];
   const bytes=Buffer.from(file.base64,'base64');
   if(bytes.length>5000000||!(file.type==='application/pdf'&&bytes.subarray(0,5).toString()==='%PDF-'||file.type==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255||file.type==='image/png'&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))))return[400,{error:'Invalid licence document.'}];
   await r.query('INSERT INTO medbiomate_api.licence_verifications(user_id,licence,file_data,file_type) VALUES($1,$2,$3,$4)',[uid,String(body.licence).slice(0,120),bytes,file.type]);return[201,{submitted:true}];
  }
  if(req.method==='GET'&&(!id||id==='messages')){
   if(!admin)void syncJobs().catch(e=>console.error('Community job sync:',e.message));
   if(url.searchParams.get('thread')){const root=await r.message(groupId,url.searchParams.get('thread'));if(!root||root.hidden&&!admin)return[404,{error:'Thread unavailable.'}]}
   const watermark=now();
   const before=url.searchParams.get('before'),after=url.searchParams.get('after'),thread=url.searchParams.get('thread');
   let stored;
   const cached=!before&&!after&&!thread?await cache?.get(`chat:latest:${groupId}`):null;
   if(cached)stored=JSON.parse(cached);else{stored=await r.list(groupId,{before,after,thread});if(!before&&!after&&!thread)await cache?.set(`chat:latest:${groupId}`,JSON.stringify(stored),{EX:10})}
   const authors=new Map();
   const messages=await Promise.all(stored.map(m=>expose(m,uid,admin,authors)));
   const questions=await r.query("SELECT payload FROM medbiomate_api.community_messages WHERE group_id=$1 AND payload->>'kind'='question' AND payload->>'bestAnswer' IS NULL AND coalesce(payload->>'hidden','false')<>'true' AND created_at>$2 ORDER BY created_at DESC LIMIT 50",[groupId,now()-90*86400000]);
   let cursor=[watermark-1,'~'],changes=[];
   const encoded=url.searchParams.get('sync');
   if(encoded){
    let since;try{since=JSON.parse(Buffer.from(encoded,'base64url').toString());if(!Array.isArray(since)||!Number.isSafeInteger(since[0])||typeof since[1]!=='string'||since[1].length>80)throw Error()}catch{return[400,{error:'Invalid sync cursor.'}]}
    const changed=await r.query(`SELECT payload,coalesce((payload->>'updatedAt')::bigint,created_at) version FROM medbiomate_api.community_messages
     WHERE group_id=$1 AND (coalesce((payload->>'updatedAt')::bigint,created_at),id COLLATE "C")>($2::bigint,$3::text COLLATE "C") AND created_at>$4
     AND (CASE WHEN $5::text IS NULL THEN payload->>'threadRoot' IS NULL ELSE payload->>'threadRoot'=$5 END)
     ORDER BY coalesce((payload->>'updatedAt')::bigint,created_at),id COLLATE "C" LIMIT 500`,[groupId,since[0],since[1],now()-90*86400000,thread||null]);
    changes=await Promise.all(changed.map(row=>expose(row.payload,uid,admin,authors)));
    if(changed.length===500){const last=changed.at(-1);cursor=[Number(last.version),last.payload.id]}
   }
   return[200,{messages,changes,viewerTrust:level,sync:Buffer.from(JSON.stringify(cursor)).toString('base64url'),quota:await quota(),openQuestions:await Promise.all(questions.map(row=>expose(row.payload,uid,admin,authors))),hasMore:stored.length===50}];
  }
  if(id&&action&&req.method==='POST'){
   const message=await r.message(groupId,id);if(!message||message.hidden)return[404,{error:'Message unavailable.'}];
   if(action==='report'){
    await r.report(groupId,id,uid,level==='trusted'?2:1,String(body.reason||'Reported').slice(0,500));await invalidate(groupId);await queueAI(message,true);void ai(message).catch(e=>console.error('Community AI queue:',e.message));return[200,{reported:true}];
   }
   if(action==='suggest-pin'&&level==='mentor'){await r.query('INSERT INTO medbiomate_api.community_pin_suggestions(message_id,proposer_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,uid]);return[200,{suggested:true}]}
   if(action==='hide'&&['mentor','moderator','admin'].includes(level)){await r.hide(groupId,id,'Mentor review');await invalidate(groupId);return[200,{hidden:true}]}
   if(['helpful','best'].includes(action)){
    if(String(message.userId)===uid||ageDays(user,now())<7)return[403,{error:'This vote is not eligible for points.'}];
    let question;if(action==='best'){question=await r.message(groupId,message.replyTo);if(!question||question.kind!=='question'||String(question.userId)!==uid)return[403,{error:'Only the asker may select an answer.'}]}
    try{const award=await r.vote({group:groupId,message,user,kind:action,question,now:now()});if(award.amount&&awardPoints)await awardPoints(award,action==='best'?'Community best answer':'Community helpful');await cache?.del(`badge:${message.userId}`);await r.touchAuthor(message.userId);await invalidate(groupId);return[200,{ok:true}]}catch(e){return[409,{error:e.message}]}
   }
   return[400,{error:'Unknown action.'}];
  }
  if(admin&&req.method==='DELETE'&&id){await r.hide(groupId,id,'Admin removal');await invalidate(groupId);return[200,{deleted:true}]}
  if(req.method!=='POST'||id&&id!=='messages')return[405,{error:'Method not allowed.'}];
  if(await r.muted(uid))return[403,{error:'muted_or_banned'}];
  if(typeof body.text!=='string'||!body.text.trim()||body.text.length>2000||/[<>]/u.test(body.text))return[400,{error:'Write a plain text message of 1–2,000 characters.'}];
  if(Object.keys(body).some(k=>!['text','kind','replyTo','threadRoot','mentions'].includes(k)))return[400,{error:'Unsupported message fields.'}];
  const kind=body.kind||'msg';if(!['msg','question'].includes(kind))return[400,{error:'Invalid message kind.'}];
  const filtered=filterMessage(body.text,await r.rules(),level);
  if(level==='newMember'&&filtered.hasLink)return[403,{error:'New members cannot send links or photos.'}];
  let parent;if(body.replyTo){parent=await r.message(groupId,String(body.replyTo));if(!parent||parent.hidden)return[404,{error:'Reply unavailable.'}]}
  let threadRoot=parent?.threadRoot||((parent?.kind==='job_card'||parent?.kind==='job')?parent.id:null);
  if(body.threadRoot&&body.threadRoot!==threadRoot)return[400,{error:'Invalid thread.'}];
  if(threadRoot){const root=await r.message(groupId,threadRoot),jobs=await loadJobs(),job=jobs.find(j=>String(j.id)===String(root?.jobId));if(!root||root.hidden||!job||!['publish','published','active',''].includes(String(job.status||''))||Date.parse(job.expiresAt||job.expiryDate||'9999-01-01')<=now())return[403,{error:'Job thread closed.'}]}
  const refusal=await limits.consume(groupId,uid,config,dailyAllowance(user,level,groupId,config),staff(level));if(refusal){const {status,...value}=refusal;return[status,value]}
  const message={id:randomUUID(),group:groupId,userId:uid,kind,bodyOriginal:body.text,bodyClean:filtered.clean,masked:filtered.masked,hidden:filtered.hidden,hiddenReason:filtered.hidden?'Scam review':null,mentions:Array.isArray(body.mentions)?body.mentions.slice(0,10).map(String):[],replyTo:parent?.id||null,threadRoot,createdAt:now()};
  await r.save(message,{review:needsAI(message)});if(filtered.masked||filtered.hidden)await strike(uid,groupId,message.id,filtered.hidden?'Scam phrase':'Masked content');await r.join(groupId,uid);await invalidate(groupId);
  if(needsAI(message))void ai(message).catch(e=>console.error('Community AI queue:',e.message));if(parent&&parent.userId!==uid&&notify)void notify({userId:parent.userId,kind:'community_reply',communityId:groupId,messageId:message.id}).catch(e=>console.error('Community reply queue:',e.message));
  if(notify&&Array.isArray(body.mentions))for(const target of [...new Set(body.mentions.map(String))].slice(0,10)){
   if(target===uid||target===parent?.userId)continue;
   const mentioned=await readUser(target);
   if(!mentioned||!body.text.toLowerCase().includes('@'+String(mentioned.name).toLowerCase()))continue;
   const joined=await r.query('SELECT 1 FROM medbiomate_api.community_members WHERE community_id=$1 AND user_id=$2',[groupId,target]);
   if(joined.length)void notify({userId:target,kind:'community_mention',communityId:groupId,messageId:message.id}).catch(e=>console.error('Community mention queue:',e.message));
  }
  return[201,{message:await expose(message,uid,admin),quota:await quota(),...(filtered.masked?{warning:'Inappropriate language and contact details are not allowed.'}:{})}];
 };
 handler.sweep=async()=>{
  // Job feed outages must not starve moderation retries.
  try{await syncJobs()}catch(error){console.error('Community job sync:',error.message)}
  const pending=await r.query("SELECT m.payload FROM medbiomate_api.community_ai_reviews a JOIN medbiomate_api.community_messages m ON m.id=a.message_id WHERE a.status='pending' AND a.next_attempt<=now() ORDER BY a.next_attempt LIMIT 20");
  for(const row of pending)await ai(row.payload);
 };
 handler.nightly=async()=>{
  const members=await r.query('SELECT community_id,user_id FROM medbiomate_api.community_members');
  for(const row of members)await author(row.user_id,row.community_id,row.user_id);
  await r.query('DELETE FROM medbiomate_api.community_messages WHERE created_at<$1',[now()-90*86400000]);
  await r.query("DELETE FROM medbiomate_api.community_attachments a WHERE a.created_at<$1 AND NOT EXISTS(SELECT 1 FROM medbiomate_api.community_messages m WHERE m.payload->>'attachmentId'=a.id)",[now()-86400000]);
  for(const group of groups)await invalidate(group.id);
 };
 return handler;
}
