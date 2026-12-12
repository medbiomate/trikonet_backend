import {createHmac} from 'node:crypto';
export const communityAdminPage=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Community moderation</title></head><body><h1>Community moderation</h1><label>Community <select id="group"><option value="nursing">Nursing</option><option value="pharmacy">Pharmacy</option><option value="medical-coding">Medical Coding</option><option value="community">Community</option></select></label><nav id="tabs"></nav><p id="status" role="status"></p><main id="content"></main><script src="/admin/community-client.js"></script></body></html>`;
export const communityAdminClient=`
const tabs=['Review queue','Blocked words','Licence verification','Roles and restrictions','Photo reports','Launch settings'];
let data={},tab=tabs[0];
const $=id=>document.getElementById(id);
function text(tag,value,parent){const e=document.createElement(tag);e.textContent=value;parent.append(e);return e;}
function button(label,fn,parent){const b=text('button',label,parent);b.type='button';b.onclick=fn;return b;}
function input(label,name,parent,value='',type='text'){const l=text('label',label+' ',parent);const e=document.createElement('input');e.name=name;e.type=type;if(type==='checkbox')e.checked=value;else e.value=value;l.append(e);return e;}
function form(parent,fields,submit){const f=document.createElement('form');parent.append(f);const inputs={};for(const [label,name,value,type]of fields)inputs[name]=input(label,name,f,value,type);text('button','Save',f).type='submit';f.onsubmit=async e=>{e.preventDefault();const values=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.type==='checkbox'?v.checked:v.type==='number'?Number(v.value):v.value]));await submit(values);};return f;}
async function api(body){const response=await fetch('/admin/community-api',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({communityId:$('group').value,...body})});const result=await response.json();if(!response.ok)throw Error(result.error||'Request failed');return result;}
async function change(body){try{await api(body);$('status').textContent='Saved.';await load();}catch(e){$('status').textContent=e.message;}}
async function load(){try{data=await api({read:true});render();}catch(e){$('status').textContent=e.message;}}
function render(){const root=$('content');root.replaceChildren();text('h2',tab,root);
 if(tab==='Review queue')for(const m of data.review||[]){const item=text('article','',root);text('p',m.bodyOriginal||m.text||'',item);text('p',m.hiddenReason||'Reported',item);button('Restore',()=>change({action:'restore',id:m.id}),item);button('Pin',()=>change({action:'pin',id:m.id}),item);button('Dismiss pin suggestion',()=>change({action:'dismiss-pin',id:m.id}),item);button('Hide',()=>change({action:'hide',id:m.id}),item);button('Mute author 7 days',()=>change({action:'mute',userId:m.userId,reason:'Moderator review'}),item);button('Ban author',()=>change({action:'ban',userId:m.userId,reason:'Confirmed abuse or scam'}),item);}
 if(tab==='Blocked words'){form(root,[['Word or scam phrase','word'],['Language','lang','en'],['Kind: bad or scam','kind','bad']],v=>change({action:'word',...v}));for(const w of data.words?.words||[]){const p=text('p',w.word+' ('+w.kind+', '+w.lang+')',root);button('Remove',()=>change({action:'remove-word',word:w.word}),p);}text('h3','Medical allowlist',root);form(root,[['Clinical term','term']],v=>change({action:'allow',...v}));for(const term of data.words?.allowed||[]){const p=text('p',term,root);button('Remove',()=>change({action:'remove-allow',term}),p);}}
 if(tab==='Licence verification')for(const l of data.licences||[]){const p=text('article',l.user_id+': '+l.licence,root);const a=text('a','Download private document',p);a.href='/admin/community-document?communityId='+encodeURIComponent($('group').value)+'&id='+encodeURIComponent(l.id);form(p,[['Status: approved or rejected','status','approved'],['Reason','reason']],v=>change({action:'licence',id:l.id,...v}));}
 if(tab==='Roles and restrictions'){form(root,[['User ID','userId'],['Role: recruiter or moderator','role','moderator'],['Company verified','companyVerified',false,'checkbox']],v=>change({action:'role',...v}));form(root,[['User ID','userId'],['Action: mute or ban','action','mute'],['Reason','reason']],v=>change(v));}
 if(tab==='Photo reports')for(const p of data.photos||[]){const row=text('article',p.user_id+': '+p.reason,root);button('Approve photo',()=>change({action:'photo',userId:p.user_id}),row);button('Ban account',()=>change({action:'ban',userId:p.user_id,reason:'Confirmed photo abuse'}),row);}
 if(tab==='Launch settings'){form(root,Object.entries(data.config||{}).map(([k,v])=>[k,k,v,typeof v==='boolean'?'checkbox':'number']),v=>change({action:'config',config:v}));text('p','Launch: quotas OFF; 10 second slow mode; 100 messages per user/day safety cap. Enabled quotas use 30 seconds. Content filtering, privacy, reports and strikes remain active.',root);}
}
for(const title of tabs)button(title,()=>{tab=title;render();},$('tabs'));$('group').onchange=load;load();
`;
export async function communityAdminRequest(req,res,url,{session,service,secret,sendJson}) {
 if(!url.pathname.startsWith('/admin/community'))return false;
 const admin=await session(req);
 if(admin&&admin.role!=='Administrator'){sendJson(req,res,403,{error:'Administrator access required.'});return true}
 if(!admin){res.writeHead(302,{Location:'/admin/login','Cache-Control':'no-store'});res.end();return true}
 res.setHeader('Cache-Control','no-store');
 if(req.method==='GET'&&url.pathname==='/admin/community-document'){
  const group=url.searchParams.get('communityId'),id=url.searchParams.get('id');
  if(!['nursing','pharmacy','medical-coding','community'].includes(group)||!/^\d+$/.test(id||'')){sendJson(req,res,400,{error:'Invalid document.'});return true}
  const path='/api/community-admin/'+group+'/licence-'+id,timestamp=String(Math.floor(Date.now()/1000));
  const headers={'x-community-timestamp':timestamp,'x-community-signature':createHmac('sha256',secret()).update(timestamp+'\nGET\n'+path+'\n').digest('hex')};
  const [status,result]=await service({method:'GET',headers},new URL(path,'http://internal'),null,{},'');
  if(status!==200){sendJson(req,res,status,result);return true}
  res.setHeader('Content-Type',result.document.type);res.setHeader('Content-Disposition','attachment; filename="licence-'+id+'"');res.setHeader('X-Content-Type-Options','nosniff');res.end(Buffer.from(result.document.base64,'base64'));return true;
 }
 if(req.method==='GET'&&['/admin/community','/admin/community-client.js'].includes(url.pathname)){
  res.setHeader('Content-Type',url.pathname.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");res.end(url.pathname.endsWith('.js')?communityAdminClient:communityAdminPage);return true;
 }
 if(req.method!=='POST'||url.pathname!=='/admin/community-api'){sendJson(req,res,405,{error:'Method not allowed.'});return true}
 const expected=(req.headers['x-forwarded-proto']==='https'?'https':'http')+'://'+req.headers.host;
 if(req.headers.origin!==expected||!String(req.headers['content-type']||'').startsWith('application/json')){sendJson(req,res,403,{error:'Same-origin JSON request required.'});return true}
 let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>24000){sendJson(req,res,413,{error:'Request too large.'});return true}}
 let body;try{body=JSON.parse(raw)}catch{sendJson(req,res,400,{error:'Invalid JSON.'});return true}
 const group=String(body.communityId||'');if(!['nursing','pharmacy','medical-coding','community'].includes(group)){sendJson(req,res,400,{error:'Invalid community.'});return true}
 const path='/api/community-admin/'+group+'/manage',method=body.read?'GET':'POST',payload=body.read?'':JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000));
 const headers={'x-community-timestamp':timestamp,'x-community-signature':createHmac('sha256',secret()).update(timestamp+'\n'+method+'\n'+path+'\n'+payload).digest('hex')};
 const [status,result]=await service({method,headers},new URL(path,'http://internal'),null,body,payload);sendJson(req,res,status,result);return true;
}
