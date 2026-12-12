import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {communityAdminRequest,communityAdminClient} from './admin.mjs';
import {verifyCommunityAdmin} from '../communities.mjs';
const secret='s'.repeat(64);
function response(){return {headers:{},setHeader(k,v){this.headers[k]=v},writeHead(status,h){this.status=status;Object.assign(this.headers,h)},end(body){this.body=body}}}
function req(method,body,origin='http://staging'){const request=Readable.from(body?[JSON.stringify(body)]:[]);return Object.assign(request,{method,headers:{host:'staging',origin,'content-type':'application/json'}})}
test('Admin pages require a signed-in administrator and reject cross-origin writes',async()=>{
 const res=response();await communityAdminRequest(req('GET'),res,new URL('http://staging/admin/community'),{session:async()=>null});assert.equal(res.status,302);assert.equal(res.headers.Location,'/admin/login');
 const forbidden=response();let called=false;await communityAdminRequest(req('POST',{communityId:'nursing',action:'ban'},'http://attacker'),forbidden,new URL('http://staging/admin/community-api'),{session:async()=>({role:'Administrator'}),sendJson:(_q,r,code,body)=>{r.status=code;r.body=body},service:()=>{called=true}});assert.equal(forbidden.status,403);assert.equal(called,false);
});
test('Admin proxy signs the exact internal method/path/body; client script compiles',async()=>{
 new Function(communityAdminClient);
 const res=response();await communityAdminRequest(req('POST',{communityId:'nursing',action:'hide',id:'m1'}),res,new URL('http://staging/admin/community-api'),{session:async()=>({id:'admin',role:'Administrator'}),secret:()=>secret,sendJson:(_q,r,code,body)=>{r.status=code;r.body=body},service:async(r,url,session,body,raw)=>{assert(verifyCommunityAdmin(r.headers,r.method,url.pathname,raw,secret));assert.equal(body.id,'m1');return[200,{ok:true}]}});assert.equal(res.status,200);
});
