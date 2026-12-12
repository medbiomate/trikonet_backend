const escaped=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// Keep a source-offset map so matching obfuscated words never rewrites innocent text.
export function normalized(input) {
 let text='',map=[];
 for(let i=0;i<input.length;i++) {
  const c=input[i];if(/[\u200b-\u200f\u2060\ufeff]/u.test(c))continue;
  for(const letter of c.normalize('NFKC')){const v=({'3':'e','0':'o','1':'i','4':'a','5':'s','7':'t','$':'s','@':'a'})[letter]||letter.toLowerCase();text+=v;for(let j=0;j<v.length;j++)map.push(i)}
 }
 // Join complete isolated-letter runs in one pass and preserve source offsets.
 const parts=[...text.matchAll(/(?<![\p{L}\p{N}])(?:\p{L}[ .]+)+\p{L}(?![\p{L}\p{N}])/gu)];
 for(const m of parts.reverse()) {
  const kept=[];let joined='';
  for(let j=0;j<m[0].length;j++)if(!/[ .]/.test(m[0][j])){joined+=m[0][j];kept.push(map[m.index+j])}
  text=text.slice(0,m.index)+joined+text.slice(m.index+m[0].length);
  map.splice(m.index,m[0].length,...kept);
 }
 return {text,map};
}
function contactCopy(input){let text='',map=[];for(let i=0;i<input.length;i++){if(/[\u200b-\u200f\u2060\ufeff]/u.test(input[i]))continue;for(const c of input[i].normalize('NFKC')){text+=c;map.push(i)}}return {text,map}}
export function filterMessage(original,{words=[],allowed=[]}={},level='member') {
 const normalizedSource=normalized(original);let spans=[];
 const boundaries=term=>new RegExp(`(?<![\\p{L}\\p{N}])${escaped(term)}(?![\\p{L}\\p{N}])`,'giu');
 const allowSpans=allowed.flatMap(term=>[...normalizedSource.text.matchAll(boundaries(normalized(term).text))].map(m=>[m.index,m.index+m[0].length]));
 let hidden=false;
 for(const entry of words){const term=normalized(entry.word).text;if(!term)continue;
  // Collapse elongated letters in both dictionary and candidate, retaining offsets.
  const pattern=term.split('').map(c=>/[\p{L}]/u.test(c)?escaped(c)+'+':escaped(c)).join('');
  const regex=new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`,'giu');
  for(const m of normalizedSource.text.matchAll(regex)) {
   if(allowSpans.some(([a,b])=>a<=m.index&&b>=m.index+m[0].length))continue;
   if(entry.kind==='scam')hidden=true;
   spans.push([normalizedSource.map[m.index],normalizedSource.map[m.index+m[0].length-1]+1,'****']);
  }
 }
 const patterns=[[/\b[\w.+-]+\s*(?:@|\bat\b)\s*[\w-]+\s*(?:\.|\bdot\b)\s*[a-z]{2,}\b/giu,'[email hidden]'],[/(?:[a-z][a-z0-9+.-]*:\/\/|(?:mailto|tel):|www\.)[^\s<>]+|\b[\p{L}\p{N}-]+(?:[.\u3002\uff0e][\p{L}\p{N}-]+)*[.\u3002\uff0e][\p{L}]{2,}(?:\/[^\s<>]*)?/giu,'[link hidden]'],[/(?<!\d)\+?\d(?:[\s().-]*\d){6,14}(?!\d)/gu,'[phone hidden]'],[/\b(?:(?:zero|one|two|three|four|five|six|seven|eight|nine)[\s,.-]+){6,14}(?:zero|one|two|three|four|five|six|seven|eight|nine)\b/giu,'[phone hidden]']];
 let hasLink=false;const contacts=contactCopy(original);
 for(const [r,replacement]of patterns)for(const m of contacts.text.matchAll(r)){
  if(replacement==='[link hidden]')hasLink=true;
  if(!['recruiter','moderator','admin'].includes(level))spans.push([contacts.map[m.index],contacts.map[m.index+m[0].length-1]+1,replacement]);
 }
 // Prefer an email over a URL contained in it; never apply overlapping edits.
 spans.sort((a,b)=>a[0]-b[0]||b[1]-a[1]);let clean='',end=0;
 for(const [start,stop,replacement]of spans){if(start<end)continue;clean+=original.slice(end,start)+replacement;end=stop}clean+=original.slice(end);
 return {clean,masked:spans.length>0,hidden,hasLink,needsAI:spans.length>0};
}
