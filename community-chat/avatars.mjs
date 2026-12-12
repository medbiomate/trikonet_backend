import {createHmac,timingSafeEqual} from 'node:crypto';
import {chatRepository} from './repository.mjs';
// The reference avatar uses Image.network. Short-lived bearer URLs let native
// Image.network load a photo without exposing the original private image_ref.
// Privacy is checked again on every image request, including photo reports.
export function createAvatarAccess({pool,readUser,secret,origin=()=>process.env.MEDBIOMATE_API_ORIGIN,now=Date.now}) {
 const r=chatRepository(pool);
 const sign=value=>createHmac('sha256',secret()).update(value).digest('base64url');
 async function reference(author,viewer){
  const user=await readUser(author);if(!user)return null;
  const privacy=await r.privacy(author);
  if(author!==viewer&&privacy.photo!=='everyone'&&!((privacy.photo||'communities')==='communities'&&await r.shared(author,viewer)))return null;
  if((await r.query('SELECT 1 FROM medbiomate_api.community_photo_reports WHERE user_id=$1 LIMIT 1',[author])).length)return null;
  const [image]=await r.query('SELECT image_ref FROM medbiomate_api.candidate_profile_images WHERE user_id=convert_to($1,\'UTF8\')',[author]);
  return image?.image_ref||user.profile?.photo||user.profile?.photoUrl||user.photoUrl||null;
 }
 return {
  async urlFor(author,viewer){author=String(author);viewer=String(viewer);if(!await reference(author,viewer))return null;
   const encoded=Buffer.from(JSON.stringify({author,viewer,expires:Math.floor(now()/60000)*60000+120000})).toString('base64url');
   return `${origin()}/api/community-avatar?token=${encoded}.${sign(encoded)}`;
  },
  async handle(req,res,url){
   if(url.pathname!=='/api/community-avatar')return false;
   res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
   const missing=()=>{res.writeHead(404);res.end();return true};
   if(req.method!=='GET')return missing();
   const token=url.searchParams.get('token')||'';if(token.length>2048)return missing();
   const [encoded,signature]=token.split('.');if(!encoded||!signature)return missing();
   const expected=Buffer.from(sign(encoded)),received=Buffer.from(signature);if(expected.length!==received.length||!timingSafeEqual(expected,received))return missing();
   let claims;try{claims=JSON.parse(Buffer.from(encoded,'base64url').toString());if(typeof claims.author!=='string'||typeof claims.viewer!=='string'||!Number.isFinite(claims.expires)||claims.expires<now())return missing()}catch{return missing()}
   const ref=await reference(claims.author,claims.viewer);if(!ref)return missing();
   let bytes,mime;
   const data=String(ref).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
   if(data){mime=data[1];bytes=Buffer.from(data[2],'base64')}
   else{
    let target;try{target=new URL(ref,'https://api.medbiomate.com')}catch{return missing()}
    if(target.protocol!=='https:'||!['api.medbiomate.com','www.medbiomate.com','medbiomate.com'].includes(target.hostname)||!/^\/(?:media\/|wp-content\/uploads\/)/.test(target.pathname))return missing();
    const response=await fetch(target,{redirect:'error',signal:AbortSignal.timeout(5000)});if(!response.ok)return missing();mime=response.headers.get('content-type')?.split(';')[0];if(!['image/jpeg','image/png','image/webp'].includes(mime)||Number(response.headers.get('content-length')||0)>150000)return missing();bytes=Buffer.from(await response.arrayBuffer());
   }
   if(bytes.length>150000)return missing();res.setHeader('Content-Type',mime);res.end(bytes);return true;
  },
 };
}
