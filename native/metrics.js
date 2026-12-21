import {msg,locale} from "./i18n.js";
// Only use the current pane's loaded messages and Orca's local bot roster.
import {openBotChat} from "./host.js";
import {contextChart,speedChart} from "./charts.js";
const fmt=n=>n==null?"—":n.toLocaleString(locale());
const numeric=n=>Number.isFinite(n)&&n>=0?n:null;
function make(parent,tag,cls,txt){
  const el=document.createElement(tag);
  el.className=cls;
  if(txt!=null)el.textContent=txt;
  if(tag==="button")el.type="button";
  parent.append(el);
  return el;
}
export function estimateText(text){
  const latin=text.match(/[\x00-\x7f]/g)?.length||0;
  return latin/4+text.length-latin;
}
export function measureTurn(session){
  const messages=session?.messages||[];
  let start=messages.length-1;
  while(start>=0 && (messages[start]?.role!=="user"||messages[start]?.source==="hook"))start--;
  let chars=0,generated=0,output=null,reasoning=false,finish=0;
  for(let i=start+1;i<messages.length;i++){
    const m=messages[i];
    if(m?.role!=="assistant" || m.source==="hook")continue;
    const tokens=numeric(m.usage?.outputTokens);
    if(tokens!=null)output=(output??0)+tokens;
    for(const b of Array.isArray(m.blocks)?m.blocks:[]){
      if(b?.type==="reasoning"||b?.type==="thinking")reasoning=true;
      if(b?.type!=="text"||typeof b.text!=="string")continue;
      chars+=b.text.length;
      generated+=estimateText(b.text);
    }
    finish=Math.max(finish,numeric(m.completedAt)??numeric(m.timestamp)??0);
  }
  const at=numeric(messages[start]?.timestamp);
  const seconds=at && finish>at?(finish-at)/1000:null;
  return {key:String(session?.id||session?.sessionId||"")+":"+String(messages[start]?.id??at??start),chars,output,reasoning,
    estimate:Math.round(generated),seconds:seconds && seconds<86400?seconds:null};
}
export function turnRates(messages){
  const rates=[];
  let start=0,stop=0,count=0;
  function finish(){if(count>0&&stop>start&&start>0&&stop-start<86400000)rates.push(count*1000/(stop-start))}
  for(const m of messages.slice(-600)){
    if(!m||m.source==="hook")continue;
    if(m.role==="user"){finish();start=numeric(m.timestamp)||0;count=0;stop=0}
    if(m.role!=="assistant")continue;
    stop=Math.max(stop,numeric(m.completedAt)??numeric(m.timestamp)??0);
    count+=numeric(m.usage?.outputTokens)??(Array.isArray(m.blocks)?m.blocks.reduce((sum,b)=>sum+(b?.type==="text"&&typeof b.text==="string"?estimateText(b.text):0),0):0);
  }
  finish();return rates.slice(-40);
}
export function mountMeters(card,openStudio){
  const row=make(card,"div","hs-meters");
  function attach(){
    const group=card.querySelector('[data-composer-control="model"]')||card.querySelector(".toolbar")||card;
    if(row.parentElement!==group)group.append(row);
  }
  attach();
  const watch=new MutationObserver(()=>{if(!row.isConnected || row.parentElement===card)attach()});
  watch.observe(card,{subtree:true,childList:true});
  row.dataset.nativeChatTypingRedirectIgnore="true";
  const pop=make(row,"div","hs-pop");
  pop.popover="auto";
  pop.setAttribute("role","dialog");
  const tabs=[msg("上下文"),msg("输出速率")];
  let selected=-1, previous, speed=null, latest, sig="";
  const buttons=tabs.map((title,i)=>{
    const btn=make(row,"button","hs-meter");
    btn.setAttribute("aria-label",title+" · "+msg("详情"));
    btn.setAttribute("aria-haspopup","dialog");
    // Ring & SpeedIcon from agy-powertools (MIT). See THIRD_PARTY_NOTICES.md.
    btn.innerHTML=i===0?'<svg width="16" height="16" viewBox="0 0 18 18" style="transform:rotate(-90deg)" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="9" r="6.5" stroke-opacity=".2"/><circle cx="9" cy="9" r="6.5" stroke-dasharray="40.84" stroke-dashoffset="40.84"/></svg>':
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.1" stroke-width="2.15"/><path d="M7.7 16.3a6.1 6.1 0 1 1 8.6 0" stroke-width="1.55" stroke-opacity=".35"/><line x1="12" y1="12.2" x2="12" y2="6.4" stroke-width="2" style="transform-origin:12px 12.2px;transition:transform 220ms ease-out"/><circle cx="12" cy="12.2" r="1.5" fill="currentColor" stroke="none"/></svg>';
    make(btn,"span","");
    btn.onclick=()=>{
      if(selected===i && pop.matches(":popover-open")){pop.hidePopover();return}
      selected=i;detail();
      if(!pop.matches(":popover-open"))pop.showPopover();
      place();
    };
    return btn;
  });
  function place(){
    if(selected<0||!pop.matches(":popover-open"))return;
    const rect=buttons[selected].getBoundingClientRect();
    pop.style.left=Math.max(6,Math.min(innerWidth-pop.offsetWidth-6,rect.right-pop.offsetWidth))+"px";
    pop.style.top=Math.max(6,rect.top-pop.offsetHeight-9)+"px";
  }
  function detail(){
    if(!latest)return;
    const s=latest,t=s.turn;
    pop.replaceChildren();
    make(pop,"strong","",selected===0?msg("上下文窗口"):msg("输出速率"));
    const pair=(name,value)=>make(make(pop,"div","hs-pair",name),"b","",value||"—");
    if(selected===0){
      contextChart(pop,s);
      make(pop,"button","hs-detail",msg("查看上下文  ›")).onclick=()=>{pop.hidePopover();openStudio("上下文")};
    }else{
      speedChart(pop,s.rates||[]);
      pair(msg("本轮可见回复"),fmt(t.chars)+msg(" 字符"));
      pair(msg("输出量"),t.output!=null?fmt(t.output)+" tokens":msg("约 ")+fmt(t.estimate)+" tokens");
      pair(msg("平均速率"),speed==null?msg("等待输出"):(t.output==null?msg("约 "):"")+speed.toFixed(1)+" tok/s");
      make(pop,"small","",t.output==null?msg("按可见回复估算，中文约一字一个 token，英文约四个字符一个 token。"):msg("使用 Orca 报告的输出 token。"));
    }
  }
  pop.addEventListener("toggle",()=>{if(!pop.matches(":popover-open"))selected=-1});
  return {update(s,show){
    row.hidden=!show;
    if(!show){if(pop.matches(":popover-open"))pop.hidePopover();return;}
    latest=s;
    const t=s.turn, now=performance.now(), qty=t.output??t.estimate;
    if(!previous||previous.key!==t.key||previous.exact!==(t.output!=null)||qty<previous.qty){
      previous={key:t.key,exact:t.output!=null,qty,at:now};speed=null;
    }else if(qty>previous.qty && now-previous.at>200) {
      speed=(qty-previous.qty)*1000/(now-previous.at);
    }else if(!qty)previous.at=now;
    if(!s.working&&t.seconds && qty)speed=qty/t.seconds;
    buttons[0].title=s.estimated?msg("上下文占用（Orca 估算）"):msg("上下文占用");
    buttons[1].title=t.output==null?msg("本轮可见输出速率（估算）"):msg("本轮平均输出速率");
    const percent=s.limit>0&&s.used!=null?100*s.used/s.limit:s.percent;
    const labels=[percent==null?msg("上下文"):Number(percent.toFixed(1))+"%",
      speed==null?"— tok/s":speed.toFixed(1)+" tok/s"];
    buttons[0].dataset.tone=percent>=95?"error":percent>=80?"warning":"muted";
    buttons[1].dataset.tone=speed==null?"muted":speed>=60?"success":speed<25?"warning":"muted";
    const next=JSON.stringify([labels,s.working,s.model,s.used,s.limit,s.effort,t.chars,t.output,s.categories,s.visibleParts,s.rates,s.breakdown]);
    if(next===sig)return;
    sig=next;row.classList.toggle("hs-busy",s.working);
    row.style.setProperty("--hs-fill",Math.min(s.percent||0,100)+"%");
    buttons[0].querySelector("circle:last-child").setAttribute("stroke-dashoffset",40.84*(1-Math.min(100,percent||0)/100));
    const angle=speed==null?-80:Math.min(105,-105+Math.log1p(Math.max(0,speed)/15)/Math.log1p(16)*210);
    buttons[1].querySelector("line").style.transform="rotate("+angle+"deg)";
    buttons.forEach((b,i)=>{b.lastElementChild.textContent=labels[i];b.setAttribute("aria-label",tabs[i]+" · "+msg("详情 · ")+labels[i])});
    if(selected>=0&&!pop.matches(":focus-within")){detail();place();}
  },dispose(){watch.disconnect();row.remove()}};
}

let cache=[], targets=new Map(), until=0, pending;
const chatIndex=new Map();
// The condensed Bot list can omit an idle chat that is still waiting on a relay.
export function localChat(botId,chatId){
  return chatIndex.get(JSON.stringify([botId,chatId]));
}
export function botRows(bots,byBot){
  const out=[];
  for(const bot of bots){
    if(!bot?.id)continue;
    const items=byBot[bot.id];
    if(!Array.isArray(items))continue;
    for(const c of items){
      if(!c?.chatId || c.closed)continue;
      const jobs=Array.isArray(c.running)?c.running:[];
      const live=c.live==="replying"||c.live==="needs-you"||c.running===true||jobs.length>0;
      const key=JSON.stringify([bot.id,c.chatId]);
      const status=c.live==="needs-you"||jobs.some(j=>j.state==="needs-you")?"等待确认":c.live==="replying"?"回复中":live?jobs.length+" 项运行中":"空闲";
      const model=[c.modelLabel,c.model,c.modelId,jobs[0]?.model,bot.modelLabel,bot.model,bot.modelId,bot.launch?.model,bot.launch?.options?.model,bot.agent?.model,({antigravity:"Antigravity",codex:"Codex",dsh:"DeepSeek Harness",claude:"Claude"})[bot.agent],bot.agentId,bot.agent].find(x=>typeof x==="string"&&x.trim());
      out.push({key,model,botId:bot.id,sessionId:c.liveSessionId,fromBotId:c.fromBotId||jobs.find(j=>j?.fromBotId)?.fromBotId,name:bot.name||"Bot",label:jobs[0]?.title||c.title||(c.origin==="home"?msg("主会话"):msg("会话")),live,status,at:numeric(c.lastActiveAt)||0,
        bot:{id:bot.id,hostId:"local",folderWorkspaceId:bot.folderWorkspaceId},id:c.chatId});
    }
  }
  return out.sort((a,b)=>Number(b.live)-Number(a.live)||b.at-a.at);
}
async function host(method,params) {
  const response=await window.api.runtime.call({method,params});
  if(!response.ok)throw Error("Host unavailable");
  return response.result;
}
export async function activeBots(){
  if(!window.api?.runtime?.call)return [];
  if(pending)return pending;
  if(performance.now()<until)return cache;
  pending=host("bots.list").then(async roster=>{
    const bots=roster.bots.filter(b=>b.id&&(!b.hostId||b.hostId==="local"));
    const owned={chats:{}};
    let cursor=0;
    async function readNext(){
      while(cursor<bots.length){
        const bot=bots[cursor++];
        try{owned.chats[bot.id]=(await host("bots.chatTree",{botId:bot.id})).chats}
        catch{continue}
      }
    }
    await Promise.all(Array.from({length:Math.min(bots.length,4)},readNext));
    const seen=new Set();
    const all=botRows(bots,owned.chats);
    chatIndex.clear();
    for(const {botId,id,sessionId,live} of all){
      const record={botId,id,sessionId,live};
      chatIndex.set(JSON.stringify([botId,id]),record);
      if(sessionId)chatIndex.set(JSON.stringify([botId,sessionId]),record);
    }
    const rows=all.filter(r=>{
      if(!r.live&&seen.has(r.bot.id))return false;
      seen.add(r.bot.id);return true;
    });
    targets=new Map(rows.map(r=>[r.key,r]));
    cache=rows.map(({key,model,botId,sessionId,fromBotId,name,label,status,live,id})=>({key,model,botId,sessionId,fromBotId,name,label,status,live,id}));
    return cache;
  }).catch(()=>{targets.clear();chatIndex.clear();return cache=[]}).finally(()=>{until=performance.now()+(cache.some(r=>r.live)?1300:3800);pending=null});
  return pending;
}
export async function visitBot(key,propsOf){
  const item=targets.get(key);
  if(!item)return false;
  for(const el of document.querySelectorAll("[data-bot-sidebar-chat]")){
    if(propsOf(el).some(p=>p.bot?.id===item.bot.id&&p.chat?.chatId===item.id && p.bot.hostId==="local")){
      el.click();return true;
    }
  }
  if(!item.bot.folderWorkspaceId)return false;
  try{return await openBotChat(item.bot,item.id)}catch{return false}
}
