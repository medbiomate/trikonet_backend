import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const pgBin=process.env.PG_BIN_DIR||'/opt/homebrew/opt/postgresql@16/bin';
const dir=await mkdtemp(join(tmpdir(),'medbiomate-safety-'));
const freePort=()=>new Promise((resolve,reject)=>{const server=createServer();server.on('error',reject);server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port))})});
const command=(exe,args,options={})=>{const r=spawnSync(exe,args,{encoding:'utf8',...options});if(r.status!==0)throw Error(`${exe} failed: ${r.error?.message||r.stderr||r.stdout}`);return r.stdout};
let postgres=false,redis;let exitCode=1;
try{
 const pgPort=await freePort(),redisPort=await freePort();
 command(join(pgBin,'initdb'),['-D',join(dir,'pg'),'-U','postgres','-A','trust','--no-locale','-E','UTF8']);
 command(join(pgBin,'pg_ctl'),['-D',join(dir,'pg'),'-l',join(dir,'pg.log'),'-o',`-h 127.0.0.1 -p ${pgPort} -k ${dir}`,'-w','start']);postgres=true;
 command(join(pgBin,'createdb'),['-h','127.0.0.1','-p',String(pgPort),'-U','postgres','medbiomate_community_safety_test']);
 command(join(pgBin,'psql'),['-h','127.0.0.1','-p',String(pgPort),'-U','postgres','-d','medbiomate_community_safety_test','-v','ON_ERROR_STOP=1'],{input:await readFile(join(root,'migrations/community-chat.sql'),'utf8')});
 redis=spawn(process.env.REDIS_SERVER||'redis-server',['--bind','127.0.0.1','--port',String(redisPort),'--save','','--appendonly','no','--dir',dir],{stdio:'ignore'});
 await new Promise((resolve,reject)=>{redis.once('error',reject);const deadline=Date.now()+5000;const check=()=>{const r=spawnSync(process.env.REDIS_CLI||'redis-cli',['-h','127.0.0.1','-p',String(redisPort),'ping'],{encoding:'utf8'});if(r.status===0&&r.stdout.trim()==='PONG')resolve();else if(Date.now()>deadline)reject(Error('Local Redis did not start'));else setTimeout(check,50)};check()});
 const env={...process.env,MEDBIOMATE_SAFETY_LOCAL:'1',MEDBIOMATE_SAFETY_DB:`postgresql://postgres@127.0.0.1:${pgPort}/medbiomate_community_safety_test`,MEDBIOMATE_SAFETY_REDIS:`redis://127.0.0.1:${redisPort}`};
 exitCode=await new Promise((resolve,reject)=>{const test=spawn(process.execPath,['--test','community-chat/safety.integration.test.mjs'],{cwd:root,env,stdio:'inherit'});test.once('error',reject);test.once('exit',code=>resolve(code??1))});
}finally{
 if(redis){redis.kill('SIGTERM');await new Promise(resolve=>{if(redis.exitCode!==null)return resolve();redis.once('exit',resolve)})}
 if(postgres)command(join(pgBin,'pg_ctl'),['-D',join(dir,'pg'),'-m','immediate','-w','stop']);
 await rm(dir,{recursive:true,force:true});
}
process.exitCode=exitCode;
