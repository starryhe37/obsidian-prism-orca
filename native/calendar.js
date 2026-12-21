// Civil days use UTC only for arithmetic. Read the user's calendar in local time.
const day=86400000;
const serial=(y,m,d)=>Date.UTC(y,m-1,d)/day;
const chinese=new Intl.DateTimeFormat("en-u-ca-chinese",{timeZone:"UTC",month:"numeric",day:"numeric"});
const lunar={"1/1":"festival","5/5":"dragon","7/7":"qixi","8/15":"moon"};
export const names={spring:"春日森林",summer:"盛夏草地",autumn:"金色秋千",winter:"初雪森林",festival:"春节",dragon:"端午",qixi:"七夕",moon:"中秋",easter:"复活节",earth:"地球日",halloween:"万圣节",thanks:"感恩节",christmas:"圣诞节"};
// Gregorian Easter, Meeus/Jones/Butcher
export function easter(y){
  const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4;
  const f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3);
  const h=(19*a+b-d-g+15)%30,k=c%4;
  const l=(32+2*e+2*Math.floor(c/4)-h-k)%7;
  const n=h+l-7*Math.floor((a+11*h+22*l)/451)+114;
  return serial(y,Math.floor(n/31),n%31+1);
}
export function thanksgiving(y){
  const first=serial(y,11,1);
  return first+21+(11-new Date(first*day).getUTCDay())%7;
}
export function resolve(today,candidates,fallback){
  const active=candidates.filter(c=>today>=c.on-13&&today<=c.on+2);
  active.sort((a,b)=>Number(b.on===today)-Number(a.on===today)||b.on-a.on||Number(!!b.cn)-Number(!!a.cn));
  return active[0]?.id||fallback;
}
export function occasion(date=new Date()){
  const year=date.getFullYear(),month=date.getMonth()+1;
  const today=serial(year,month,date.getDate());
  const dates=[{on:easter(year),id:"easter"},{on:serial(year,4,22),id:"earth"},
    {on:serial(year,10,31),id:"halloween"},{on:thanksgiving(year),id:"thanks"},{on:serial(year,12,25),id:"christmas"}];
  // Only the 16 possible feast dates matter. Reject intercalary months (e.g. "6bis").
  if(chinese.resolvedOptions().calendar==="chinese")for(let on=today-2;on<=today+13;on++){
    const parts=Object.fromEntries(chinese.formatToParts(new Date((on+.5)*day)).map(p=>[p.type,p.value]));
    const id=lunar[parts.month+"/"+parts.day];
    if(id)dates.push({on,id,cn:true});
  }
  return resolve(today,dates,["winter","spring","summer","autumn"][Math.floor(month%12/3)]);
}
export function nextChange(now){
  return new Date(now.getFullYear(),now.getMonth(),now.getDate()+1).getTime()-now.getTime();
}
