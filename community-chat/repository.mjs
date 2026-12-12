import {defaults} from './policy.mjs';
export function chatRepository(pool) {
 const q=async(sql,values=[]) => (await pool.query(sql,values)).rows;
 return {
  query:q,
  async config(group){return {...defaults,...(await q('SELECT payload FROM medbiomate_api.community_config WHERE community_id=$1',[group]))[0]?.payload}},
  async rules(){const [words,allowed]=await Promise.all([q('SELECT word,kind,lang FROM medbiomate_api.blocked_words'),q('SELECT term FROM medbiomate_api.allowed_terms')]);return {words,allowed:allowed.map(r=>r.term)}},
  async privacy(user){return (await q('SELECT payload FROM medbiomate_api.user_privacy WHERE user_id=$1',[String(user)]))[0]?.payload||{}},
  async savePrivacy(user,value){await q('INSERT INTO medbiomate_api.user_privacy(user_id,payload) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload',[String(user),JSON.stringify(value)]);await this.touchAuthor(user)},
  async touchAuthor(user){await q("UPDATE medbiomate_api.community_messages SET payload=payload||jsonb_build_object('updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint) WHERE user_id=$1 AND created_at>$2",[String(user),Date.now()-90*86400000])},
  async join(group,user){await q('INSERT INTO medbiomate_api.community_members VALUES($1,$2) ON CONFLICT DO NOTHING',[group,String(user)])},
  async shared(a,b){return (await q('SELECT 1 FROM medbiomate_api.community_members a JOIN medbiomate_api.community_members b USING(community_id) WHERE a.user_id=$1 AND b.user_id=$2 LIMIT 1',[String(a),String(b)])).length>0},
  async stats(user,group){const id=String(user);const [roles,votes,answers,strikes,licences,photo]=await Promise.all([
   q('SELECT * FROM medbiomate_api.community_trust WHERE user_id=$1 AND community_id=$2',[id,group]),
   q("SELECT count(*)::int n FROM medbiomate_api.community_votes WHERE author_id=$1 AND kind='helpful'",[id]),
   q("SELECT count(*)::int n FROM medbiomate_api.community_point_awards WHERE user_id=$1 AND reason='Community best answer'",[id]),
   q("SELECT count(*) FILTER(WHERE created_at>now()-interval '7 days')::int week,count(*)::int month_count FROM medbiomate_api.community_strikes WHERE user_id=$1 AND created_at>now()-interval '30 days'",[id]),
   q('SELECT licence,status FROM medbiomate_api.licence_verifications WHERE user_id=$1',[id]),q('SELECT 1 FROM medbiomate_api.community_photo_reports WHERE user_id=$1 LIMIT 1',[id])]);
   return {assignedRole:roles[0]?.assigned_role,helpfulCount:votes[0]?.n||0,bestAnswers:answers[0]?.n||0,strikes7:strikes[0]?.week||0,strikes30:strikes[0]?.month_count||0,licences,verifiedLicence:licences.some(l=>l.status==='approved'),photoReported:photo.length>0};
  },
  async muted(user){return (await q('SELECT * FROM medbiomate_api.community_mutes WHERE user_id=$1 AND (banned OR until_at>now())',[String(user)]))[0]},
  async strike(user,group,id,reason){
   await q('INSERT INTO medbiomate_api.community_strikes(user_id,message_id,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[String(user),id,reason]);
   const [counts]=await q("SELECT count(*) FILTER(WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date)::int today,count(*)::int week FROM medbiomate_api.community_strikes WHERE user_id=$1 AND created_at>now()-interval '7 days'",[String(user)]);
   if(counts.week>=5)await q("INSERT INTO medbiomate_api.community_mutes(user_id,until_at,reason) VALUES($1,now()+interval '7 days','5 strikes in a week') ON CONFLICT(user_id) DO UPDATE SET until_at=excluded.until_at,reason=excluded.reason",[String(user)]);
   return counts;
  },
  async message(group,id){return (await q('SELECT payload FROM medbiomate_api.community_messages WHERE group_id=$1 AND id=$2',[group,id]))[0]?.payload},
  async list(group,{before,after,thread}={}) {
   const rows=await q(`SELECT payload FROM medbiomate_api.community_messages WHERE group_id=$1 AND created_at>$2
    AND ($3::text IS NULL OR (created_at,id)<(SELECT created_at,id FROM medbiomate_api.community_messages WHERE id=$3 AND group_id=$1))
    AND ($4::text IS NULL OR (created_at,id)>(SELECT created_at,id FROM medbiomate_api.community_messages WHERE id=$4 AND group_id=$1))
    AND (CASE WHEN $5::text IS NULL THEN payload->>'threadRoot' IS NULL ELSE payload->>'threadRoot'=$5 END)
    ORDER BY created_at ${after?'ASC':'DESC'},id ${after?'ASC':'DESC'} LIMIT 50`,[group,Date.now()-90*86400000,before||null,after||null,thread||null]);
   return rows.map(r=>r.payload);
  },
  async save(message,{review=false}={}){
   const c=await pool.connect();try{
    await c.query('BEGIN');
    await c.query('INSERT INTO medbiomate_api.community_messages(id,group_id,user_id,payload,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',[message.id,message.group,message.userId,JSON.stringify(message),message.createdAt]);
    if(review)await c.query('INSERT INTO medbiomate_api.community_ai_reviews(message_id) VALUES($1) ON CONFLICT DO NOTHING',[message.id]);
    await c.query('COMMIT');return message;
   }catch(error){await c.query('ROLLBACK');throw error}finally{c.release()}
  },
  async hide(group,id,reason){await q("UPDATE medbiomate_api.community_messages SET payload=payload||jsonb_build_object('hidden',true,'hiddenReason',$3::text,'updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint) WHERE group_id=$1 AND id=$2",[group,id,reason])},
  async report(group,id,user,weight,reason){await q('INSERT INTO medbiomate_api.community_reports(message_id,reporter_id,weight,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[id,String(user),weight,reason]);const [r]=await q('SELECT sum(weight)::int weight FROM medbiomate_api.community_reports WHERE message_id=$1 AND NOT resolved',[id]);if(r.weight>=3)await this.hide(group,id,'reports');return r.weight},
  async review(group){return await q("SELECT payload FROM medbiomate_api.community_messages WHERE group_id=$1 AND (payload->>'hidden'='true' OR id IN(SELECT message_id FROM medbiomate_api.community_reports WHERE NOT resolved) OR id IN(SELECT message_id FROM medbiomate_api.community_ai_reviews WHERE status='pending') OR id IN(SELECT message_id FROM medbiomate_api.community_pin_suggestions WHERE status='pending')) ORDER BY created_at DESC LIMIT 100",[group])},
  async vote({group,message,user,kind,question,now}) {
   const c=await pool.connect();try{
    await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['chat-vote:'+message.userId]);
    const {rows:[locked]}=await c.query('SELECT payload FROM medbiomate_api.community_messages WHERE id=$1 AND group_id=$2 FOR UPDATE',[message.id,group]);if(!locked||locked.payload.hidden)throw Error('Message unavailable.');
    if(kind==='best'){
     const {rows:[root]}=await c.query('SELECT payload FROM medbiomate_api.community_messages WHERE id=$1 AND group_id=$2 FOR UPDATE',[question.id,group]);
     if(!root||root.payload.bestAnswer)throw Error('Question already closed.');
     await c.query("UPDATE medbiomate_api.community_messages SET payload=payload||jsonb_build_object('bestAnswer',$2::text,'updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint) WHERE id=$1",[question.id,message.id]);
    }else{
     const {rowCount}=await c.query("SELECT 1 FROM medbiomate_api.community_votes WHERE voter_id=$1 AND author_id=$2 AND kind='helpful' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date",[String(user.id),message.userId]);if(rowCount)throw Error('Daily Helpful vote for this author already used.');
    }
    const {rowCount}=await c.query('INSERT INTO medbiomate_api.community_votes(message_id,voter_id,kind,author_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[message.id,String(user.id),kind,message.userId]);if(!rowCount)throw Error('Already voted.');
    const {rows:[total]}=await c.query("SELECT coalesce(sum(amount),0)::int n FROM medbiomate_api.community_point_awards WHERE user_id=$1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(now() AT TIME ZONE 'Asia/Kolkata')::date",[message.userId]);
    const amount=Math.max(0,Math.min(kind==='best'?5:1,15-total.n));const event=`${kind}:${message.id}:${user.id}`;
    await c.query('INSERT INTO medbiomate_api.community_point_awards(event_id,user_id,amount,reason) VALUES($1,$2,$3,$4)',[event,message.userId,amount,kind==='best'?'Community best answer':'Community helpful']);
    await c.query("UPDATE medbiomate_api.community_messages SET payload=payload||jsonb_build_object('updatedAt',(extract(epoch from clock_timestamp())*1000)::bigint)||CASE WHEN $2='best' THEN '{\"isBestAnswer\":true}'::jsonb ELSE jsonb_build_object('helpfulCount',coalesce((payload->>'helpfulCount')::int,0)+1) END WHERE id=$1",[message.id,kind]);
    if(amount){
     // Credit the existing dedicated wallet in the same transaction as the vote.
     await c.query("INSERT INTO medbiomate_point_wallets(user_id,payload) VALUES($1,'{\"points\":0,\"history\":[],\"challenges\":[],\"transactions\":[],\"downloads\":[]}') ON CONFLICT(user_id) DO NOTHING",[message.userId]);
     await c.query(`UPDATE medbiomate_point_wallets SET payload=(payload::jsonb||jsonb_build_object('points',coalesce((payload::jsonb->>'points')::int,0)+$2::int,'history',coalesce(payload::jsonb->'history','[]'::jsonb)||$3::jsonb))::text WHERE user_id=$1`,[message.userId,amount,JSON.stringify([{id:event,amount,label:kind==='best'?'Community best answer':'Community helpful',at:now}])]);
     await c.query('UPDATE medbiomate_api.community_point_awards SET delivered_at=now() WHERE event_id=$1',[event]);
    }
    await c.query('COMMIT');return {amount,event,userId:message.userId};
   }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
  },
 };
}
