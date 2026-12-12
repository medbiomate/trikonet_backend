// Prepare a reviewable staging payload only. This command never deploys or restarts anything.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const output=process.argv[2];if(!output)throw Error('Pass an output directory outside the source tree.');
const base=JSON.parse(await readFile(join(root,'docs/community-safety-staging-base.json'),'utf8'));
const payload={target:'mb-community-staging-node',source:'/srv/medbiomate-rebuild/staging/community-chat-20261210/backend',files:{}};
for(const [name,expected]of Object.entries(base)){
 const bytes=await readFile(join(root,name));payload.files[name]={expected,proposed:createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64')};
}
await mkdir(resolve(output),{recursive:true});await writeFile(join(resolve(output),'community-safety-staging.json'),JSON.stringify(payload,null,2)+'\n',{mode:0o600});
console.log('Prepared three-module staging payload. Review the PR and approve staging deployment before applying it.');
