import {createEnhancedHandler} from './community-chat/runtime.mjs';
import {createHash} from 'node:crypto';
// Table is provisioned separately; runtime credentials do not require DDL rights.
export function createPostgresCommunityRepository(pool) {
 if(process.env.MEDBIOMATE_COMMUNITY_CHAT_V2==='1')return {createHandler:options=>createEnhancedHandler(pool,options)};
 return {
  async list(group){const {rows}=await pool.query('SELECT payload FROM medbiomate_api.community_messages WHERE group_id=$1 ORDER BY created_at DESC LIMIT 100',[group]);return rows.map(r=>r.payload)},
  async save(message){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['community:'+createHash('sha256').update(message.userId).digest('hex')]);const {rows:old}=await c.query('SELECT payload FROM medbiomate_api.community_messages WHERE id=$1',[message.id]);if(old[0]){await c.query('COMMIT');return old[0].payload}if(!message.admin){const {rowCount}=await c.query('SELECT id FROM medbiomate_api.community_messages WHERE user_id=$1 AND created_at>$2 LIMIT 1',[message.userId,message.createdAt-5000]);if(rowCount)throw Error('Please wait a few seconds before sending again.')}await c.query('INSERT INTO medbiomate_api.community_messages(id,group_id,user_id,payload,created_at) VALUES ($1,$2,$3,$4::jsonb,$5)',[message.id,message.group,message.userId,JSON.stringify(message),message.createdAt]);await c.query('COMMIT');return message}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}},
  async remove(group,id){await pool.query('DELETE FROM medbiomate_api.community_messages WHERE group_id=$1 AND id=$2',[group,id])},
 };
}
