import {istDay} from './policy.mjs';
// Redis serializes every limit check and mutation across devices/workers.
export const sendScript=`
local slow=redis.call('TTL',KEYS[1])
if ARGV[6]=='0' and slow>0 then return {'slow_mode',slow} end
local count=tonumber(redis.call('GET',KEYS[2]) or '0')
if count>=100 then return {'daily_cap',0} end
local free=tonumber(redis.call('GET',KEYS[3]) or '0')
local extra=tonumber(redis.call('GET',KEYS[4]) or '0')
local ads=tonumber(redis.call('GET',KEYS[5]) or '0')
if ARGV[1]=='1' and tonumber(ARGV[2])>=0 then
 if redis.call('EXISTS',KEYS[6])==1 then return {'quota_exhausted',math.max(0,tonumber(ARGV[5])-ads)} end
 if free<tonumber(ARGV[2]) then redis.call('INCR',KEYS[3]);redis.call('EXPIREAT',KEYS[3],ARGV[3])
 elseif extra>0 then redis.call('DECR',KEYS[4])
 else return {'quota_exhausted',math.max(0,tonumber(ARGV[5])-ads)} end
end
redis.call('INCR',KEYS[2]);redis.call('EXPIREAT',KEYS[2],ARGV[3])
if ARGV[6]=='0' then redis.call('SET',KEYS[1],'1','EX',ARGV[4]) end
return {'ok',0}
`;
export const adScript=`
if redis.call('EXISTS',KEYS[3])==1 then return 1 end
if redis.call('EXISTS',KEYS[4])==1 then return 0 end
if tonumber(redis.call('GET',KEYS[1]) or '0')>=tonumber(ARGV[1]) then return 0 end
redis.call('INCR',KEYS[1]);redis.call('EXPIREAT',KEYS[1],ARGV[3])
redis.call('INCRBY',KEYS[2],ARGV[2]);redis.call('EXPIREAT',KEYS[2],ARGV[3])
redis.call('SET',KEYS[3],'1','EXAT',ARGV[3]);return 1
`;
export function createLimits(redis,now=Date.now) {
 const keys=(group,user)=>{const {day,expires}=istDay(now());return {expires,keys:[`chat:slow:${group}:${user}`,`chat:count:${group}:${user}:${day}`,`chat:free:${group}:${user}:${day}`,`chat:extra:${group}:${user}:${day}`,`chat:ads:${user}:${day}`,`chat:blocked:${user}:${day}`]}};
 return {
  async consume(group,user,config,allowance,isStaff=false){const k=keys(group,user);const [error,value]=await redis.eval(sendScript,{keys:k.keys,arguments:[config.quotaEnabled?'1':'0',String(allowance),String(k.expires),String(config.quotaEnabled?30:Math.max(10,Number(config.slowModeSeconds)||10)),String(config.adsPerDay),isStaff?'1':'0']});if(error==='ok')return null;return {status:error==='quota_exhausted'?402:429,error,...(error==='slow_mode'?{retryAfter:Number(value)}:{adsLeftToday:Number(value)})}},
  async status(group,user,config,allowance){const k=keys(group,user);const [free,extra,ads,blocked,count]=await redis.mGet([...k.keys.slice(2),k.keys[1]]);return {quotaEnabled:config.quotaEnabled,freeLeft:blocked?0:allowance<0?Math.max(0,100-Number(count||0)):Math.max(0,allowance-Number(free||0)),extraLeft:blocked?0:Number(extra||0),adsLeftToday:blocked||allowance<0?0:Math.max(0,config.adsPerDay-Number(ads||0))}},
  async verifiedAd(group,user,config,transaction){if(!config.quotaEnabled)return false;const k=keys(group,user);return Number(await redis.eval(adScript,{keys:[k.keys[4],k.keys[3],`chat:ad-receipt:${transaction}`,k.keys[5]],arguments:[String(config.adsPerDay),String(config.adBonus),String(k.expires)]}))===1},
  async blockQuota(group,user){const k=keys(group,user);await redis.set(k.keys[5],'1',{EXAT:k.expires});await redis.set(k.keys[3],'0',{EXAT:k.expires})},
 };
}
