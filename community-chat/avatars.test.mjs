import test from 'node:test';
import assert from 'node:assert/strict';
import {createAvatarAccess} from './avatars.mjs';
test('Signed native avatar URLs conceal source and recheck privacy, reports, signatures and expiry',async()=>{
 let photo='communities',reported=false,clock=120000;
 const source='data:image/png;base64,'+Buffer.from('private image').toString('base64');
 const pool={async query(sql){if(sql.includes('user_privacy'))return {rows:[{payload:{photo}}]};if(sql.includes('community_photo_reports'))return {rows:reported?[{found:1}]:[]};if(sql.includes('candidate_profile_images'))return {rows:[{image_ref:source}]};if(sql.includes('JOIN medbiomate_api.community_members'))return {rows:[{found:1}]};throw Error('Unexpected query')}};
 const access=createAvatarAccess({pool,readUser:async id=>({id}),secret:()=>'x'.repeat(64),origin:()=>'https://staging.test',now:()=>clock});
 const url=await access.urlFor('author','viewer');assert(url);assert(!url.includes('private'));assert(!url.includes('data:image'));
 const request=async url=>{const res={headers:{},setHeader(k,v){this.headers[k]=v},writeHead(code){this.code=code},end(body){this.body=body}};await access.handle({method:'GET'},res,new URL(url));return res};
 assert.equal((await request(url)).body.toString(),'private image');
 photo='nobody';assert.equal(await access.urlFor('author','viewer'),null);assert.equal((await request(url)).code,404);
 photo='communities';reported=true;assert.equal(await access.urlFor('author','viewer'),null);assert.equal((await request(url)).code,404);
 reported=false;assert.equal((await request(url+'bad')).code,404);clock+=200000;assert.equal((await request(url)).code,404);
});
