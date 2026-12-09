import {readFile} from 'node:fs/promises';
export async function readWordPressConfig(){
 const path=process.env.TRIKONET_WORDPRESS_CONFIG||new URL('./wordpress-publisher.json',import.meta.url);
  const config=JSON.parse(process.env.TRIKONET_WORDPRESS_CONNECTION_JSON||await readFile(path,'utf8'));
 const origin=new URL(config.origin);
 if(origin.protocol!=='https:'||origin.origin!==config.origin||!config.siteId||(!/^[a-f0-9]{64}$/.test(config.publicKey||'')&&(typeof config.secret!=='string'||config.secret.length<32)))throw Error('Invalid WordPress connection configuration.');
 const frontend=new URL(config.frontendOrigin||'https://www.trikonet.com');
 if(frontend.protocol!=='https:'||frontend.origin!==frontend.href.replace(/\/$/,''))throw Error('Invalid frontend origin.');
 return {...config,frontendOrigin:frontend.origin};
}
// Connection-scoped lock serializes revisions across backend processes.
export function createWordPressLock(pool,{maxQueued=8,queueTimeoutMs=10_000}={}){
 let active=false;const waiting=[];
 const busy=()=>Object.assign(Error('Publisher is busy. Please retry.'),{code:'WP_PUBLISHER_BUSY'});
 const leave=()=>{const next=waiting.shift();if(next){clearTimeout(next.timer);next.resolve(leave);}else active=false;};
 const enter=()=>{
  if(!active){active=true;return Promise.resolve(leave);}
  if(waiting.length>=maxQueued)return Promise.reject(busy());
  return new Promise((resolve,reject)=>{
   const entry={resolve,timer:null};
   entry.timer=setTimeout(()=>{const at=waiting.indexOf(entry);if(at>=0)waiting.splice(at,1);reject(busy());},queueTimeoutMs);
   waiting.push(entry);
  });
 };
 return async()=>{
 // Wait in JavaScript before taking a database connection. Otherwise concurrent
 // publishers can fill the pool waiting for the named lock while its owner
 // needs another connection to read/write the job.
 const leaveLocal=await enter();let connection;
 try{connection=await pool.getConnection();const [rows]=await connection.query("SELECT GET_LOCK('trikonet-wordpress-publisher',10) acquired");if(Number(rows[0]?.acquired)!==1)throw busy();}
 catch(error){try{connection?.release();}catch{}leaveLocal();throw error;}
 // A dropped connection has already given up its named lock. Releasing must never
 // throw: it runs after the reply is sent, and an error there used to crash the process.
 let released=false;
 return async()=>{if(released)return;released=true;try{await connection.query("SELECT RELEASE_LOCK('trikonet-wordpress-publisher')");connection.release();}catch(error){console.warn('WordPress publisher lock release failed:',error.message);try{connection.destroy();}catch{}}finally{leaveLocal();}};
};}
