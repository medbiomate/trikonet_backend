import {calculateCandidateCompletion} from '../candidate-profile.mjs';
// Owner-approved launch settings. Quota mode uses 30s; launch uses 10s.
export const defaults = Object.freeze({quotaEnabled:false,homeDaily:10,otherDaily:3,newMemberDaily:2,adBonus:5,adsPerDay:4,slowModeSeconds:10});
export const privileged = level => ['recruiter','moderator','admin'].includes(level);
export const staff = level => ['moderator','admin'].includes(level);
export const ageDays = (user,now=Date.now()) => Math.max(0,(now-Date.parse(user.createdAt||user.created_at||new Date(now).toISOString()))/86400000);
export function trust(user,stats={},now=Date.now()) {
 if(['admin','recruiter','moderator'].includes(stats.assignedRole))return stats.assignedRole;
 const days=ageDays(user,now);
 let level=days<3||calculateCandidateCompletion({...user.profile,name:user.name,email:user.email})<70?'newMember':'member';
 if(days>=30&&stats.helpfulCount>=20&&!stats.strikes30)level='trusted';
 if(days>=90&&stats.bestAnswers>=10&&stats.verifiedLicence)level='mentor';
 if(stats.strikes7>=3)level=({mentor:'trusted',trusted:'member',member:'newMember'})[level]||level;
 return level;
}
export function dailyAllowance(user,level,group,config) {
 if(privileged(level))return -1;
 if(level==='newMember')return config.newMemberDaily;
 const home=homeCommunity(user);
 if(home!==group)return config.otherDaily;
 return level==='mentor'?-1:level==='trusted'?20:config.homeDaily;
}
export function homeCommunity(user) {
 const profession=String(user.profile?.profession||user.profile?.category||user.profile?.role||user.profession||'');
 if(/pharmac/i.test(profession))return 'pharmacy';
 if(/nurs|midwi/i.test(profession))return 'nursing';
 if(/cod(?:er|ing)|billing/i.test(profession))return 'medical-coding';
 return null;
}
export function jobTitle(user) {
 const s=String(user.profile?.profession||user.profile?.category||user.profile?.role||user.profession||'');
 const choices=[[/nurs.*assist|assist.*nurs/i,'Nurse Assistant'],[/nurs/i,'Staff Nurse'],[/pharm.*assist/i,'Pharmacy Assistant'],[/pharm/i,'Pharmacist'],[/lab|patholog/i,'Lab Technician'],[/cod|billing/i,'Medical Coder'],[/radio/i,'Radiographer'],[/student/i,'Student']];
 return choices.find(([r])=>r.test(s))?.[1]||'Fresher';
}
export function publicAuthor(user,privacy={},stats={},viewerId,shared=false,now=Date.now()) {
 const own=String(viewerId)===String(user.id);
 const profile=user.profile||{};
 const result={id:String(user.id),name:String(user.name||'Member'),jobTitle:jobTitle(user),trust:trust(user,stats,now)};
 if(!stats.photoReported&&(own||privacy.photo==='everyone'||((privacy.photo||'communities')==='communities'&&shared)))result.photoUrl=profile.photoUrl||profile.avatarUrl||profile.photo||user.photoUrl||null;
 if(privacy.showExperience!==false)result.experienceYears=experienceYears(profile);
 if(privacy.showLicence!==false)result.licences=[...(Array.isArray(profile.licenses)?profile.licenses:typeof profile.licenses==='string'?profile.licenses.split(','):[]).map(name=>({name:String(name),verified:false})),...(stats.licences||[]).filter(l=>l.status!=='rejected').map(l=>({name:l.licence,verified:l.status==='approved'}))];
 if(result.licences){const unique=new Map();for(const licence of result.licences){const prior=unique.get(licence.name);unique.set(licence.name,{name:licence.name,verified:licence.verified||prior?.verified||false})}result.licences=[...unique.values()]}
 if(privacy.showStats!==false){result.helpfulCount=stats.helpfulCount||0;result.bestAnswers=stats.bestAnswers||0}
 return result;
}
export function istDay(now=Date.now()) {
 const shifted=new Date(now+19800000);
 return {day:shifted.toISOString().slice(0,10).replaceAll('-',''),expires:Math.floor((Date.parse(shifted.toISOString().slice(0,10)+'T00:00:00Z')+86400000-19800000)/1000)};
}

function experienceYears(profile){const n=Number(profile.experienceYears);if(Number.isFinite(n))return Math.max(0,Math.floor(n));const entries=Array.isArray(profile.workExperience)?profile.workExperience:[];const starts=entries.map(e=>Date.parse(e.startDate||e.from||'')).filter(Number.isFinite);if(starts.length)return Math.max(0,Math.floor((Date.now()-Math.min(...starts))/31557600000));const parsed=String(profile.experience||'').match(/^(\d+)\s*(?:years?|yrs?)/i);return parsed?Number(parsed[1]):null}
