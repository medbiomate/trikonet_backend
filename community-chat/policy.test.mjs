import test from 'node:test';
import assert from 'node:assert/strict';
import {filterMessage} from './filter.mjs';
import {defaults,publicAuthor,istDay,dailyAllowance,trust} from './policy.mjs';
const rules={words:[{word:'sex',kind:'bad'},{word:'ass',kind:'bad'},{word:'registration fee',kind:'scam'}],allowed:['breast cancer screening','sex hormone']};
test('Acceptance 15: masked phone/email/obfuscated profanity; clinical and innocent whole words survive',()=>{
 for(const [input,output]of [['call 98765 43210','call [phone hidden]'],['abc at gmail dot com','[email hidden]'],['s.3.x','****'],['s e x','****'],['breast cancer screening','breast cancer screening'],['lab assistant','lab assistant'],['class','class'],['sex hormone','sex hormone']])assert.equal(filterMessage(input,rules).clean,output);
 assert(filterMessage('registration fee',rules).hidden);
 assert.equal(filterMessage('one two three four five six seven eight nine',rules).clean,'[phone hidden]');
});
test('Acceptance 15: privacy projection never serializes hidden profile fields or raw account',()=>{
 const user={id:'u1',name:'Anjali',photoUrl:'https://private/photo.jpg',email:'private@example.test',profile:{experienceYears:8},createdAt:'2026-01-01'};
 const hidden=publicAuthor(user,{photo:'nobody',showExperience:false,showLicence:false,showStats:false},{},'other',true);
 const serialized=JSON.stringify(hidden);for(const s of ['photo.jpg','email','experienceYears','licences','helpfulCount','bestAnswers'])assert(!serialized.includes(s));
 assert(!JSON.stringify(publicAuthor(user,{}, {},'other',false)).includes('photo.jpg'));
 assert(JSON.stringify(publicAuthor(user,{}, {},'other',true)).includes('photo.jpg'));
 assert(!JSON.stringify(publicAuthor(user,{photo:'everyone'},{photoReported:true},'other',true)).includes('photo.jpg'));
});
test('Acceptance 15: link masking exemption is server role only',()=>{
 assert(filterMessage('wa.me/123456789',rules,'member').masked);
 assert.equal(filterMessage('https://example.com',rules,'recruiter').clean,'https://example.com');
 assert(filterMessage('https://example.com',rules,'newMember').hasLink);
});
test('IST quota boundary, launch defaults and home trust allowances',()=>{
 assert.equal(defaults.quotaEnabled,false);assert.equal(defaults.slowModeSeconds,10);
 const before=istDay(Date.parse('2026-12-10T18:29:59Z')),after=istDay(Date.parse('2026-12-10T18:30:00Z'));
 assert.equal(before.day,'20261210');assert.equal(after.day,'20261211');assert.equal(before.expires,Date.parse('2026-12-10T18:30:00Z')/1000);
 assert.equal(dailyAllowance({profession:'Nurse'},'member','nursing',defaults),10);
 assert.equal(dailyAllowance({profession:'Nurse'},'member','pharmacy',defaults),3);
 assert.equal(trust({createdAt:'2026-12-10'},{},Date.parse('2026-12-10T12:00Z')),'newMember');
});
