import {msg,botStatus} from "./i18n.js";
// Obsidian Prism × PowerTools · projected orbits in a compact, keyboard-accessible view.
const circle=Math.PI*2;
const registry=new Map();
const palette=["#80d6c4","#c8afff","#ffc281","#ff94b0","#9bd5ec","#f5dc82","#b0e597","#8aafff","#ffa995","#dc93f7","#8be7f2"];
const slot=(id)=>Array.from(id).reduce((n,c)=>(31*n+c.charCodeAt(0))>>>0,0)%palette.length;

// Orca records a sent request on a text block. A mention alone is not a send.
export function recentRequests(messages,now=Date.now()){
  const result=new Map();
  for(let i=messages.length-1;i>=0&&result.size<24;i--){
    const m=messages[i], stamp=m?.timestamp??m?.createdAt;
    if(Number.isFinite(stamp)&&stamp>now+5000)continue;
    for(const b of [m,...(Array.isArray(m?.blocks)?m.blocks:[])]){
      const req=b?.botRequest;
      if(!req?.toBotId||typeof req.messageId!=="string"||!req.messageId||req.refusal||req.client)continue;
      if(!result.has(req.messageId))result.set(req.messageId,{
        id:req.messageId,to:req.toBotId,from:req.fromBotId,at:Number.isFinite(stamp)?stamp:0
      });
    }
  }
  return [...result.values()];
}

// Follow the local receiving session, not the lifetime of the original ask.
// A Bot can acknowledge a request before its own outbound call has settled.
// Never keep message bodies, tool arguments, subjects or answers in the tracker.
async function readHost(method,params){
  const response=await window.api.runtime.call({method,params});
  if(!response.ok)throw Error("Request status unavailable");
  return response.result;
}
export function requestTracker(call=readHost,changed=()=>{},lookup=()=>undefined){
  const items=new Map(),chats=new Map();
  let scope,started;
  function reset(){items.clear();chats.clear();scope=undefined}
  function remember(req,parent){
    if(items.has(req.id)||!req.id)return;
    items.set(req.id,{...req,parent,checked:0,waiting:false,misses:0});
    return true;
  }
  function poll(entry,now){
    if(entry.busy||entry.finished||now<entry.checked)return;
    entry.busy=true;
    call("bots.request.outcome",{messageId:entry.id}).then(result=>{
      if(items.get(entry.id)!==entry)return;
      if(result?.outcome===undefined){entry.checked=now+4000;return}
      const wasWaiting=entry.waiting;
      if(result.outcome==="answered"&&(wasWaiting||entry.at>=started&&entry.at<=now+5000)){
        entry.forwardUntil=wasWaiting?0:now+1050;
        entry.returnUntil=Math.max(now,entry.forwardUntil)+2100;
      }
      if(entry.outcome!==result.outcome&&wasWaiting&&result.outcome==="answered")entry.acknowledged=now;
      entry.outcome=result.outcome;
      entry.finished=result.outcome!==null;
      entry.waiting=!entry.finished&&!!(result.delivered||result.chatId);
      entry.chatId=result.chatId;
      entry.checked=now+(entry.waiting?800:4000);
      if(!entry.waiting&&!entry.finished&&++entry.misses>=3)entry.finished=true;
      if(wasWaiting!==entry.waiting||entry.finished)changed();
    }).catch(()=>{entry.checked=now+3000}).finally(()=>{entry.busy=false});
  }
  function children(entry,row,now){
    const sessionId=row.sessionId||row.id;
    if(!sessionId)return;
    const last=chats.get(sessionId);
    if(last&&(last.busy||now<last.next))return;
    const token={busy:true,next:now+(entry.waiting||row.live?850:2600)};
    chats.set(sessionId,token);
    call("agentSession.history",{sessionId,direction:"tail",limit:64}).then(result=>{
      if(chats.get(sessionId)!==token||!Array.isArray(result?.page?.items))return;
      entry.scanned=true;
      const messages=result.page.items.map(i=>({
        timestamp:i.observedAt??i.timestamp??i.createdAt??i.timestampMs,
        blocks:i.body?.blocks??i.blocks,botRequest:i.body?.botRequest
      }));
      let added=false;
      for(const child of recentRequests(messages,now)){
        if(child.at&&child.at<entry.at-1000)continue;
        if(!entry.waiting&&child.at>Math.max(entry.at+90000,entry.acknowledged||0))continue;
        if(remember({...child,from:row.botId},entry.id))added=true;
      }
      if(added)changed();
    }).catch(()=>{token.next=now+3000}).finally(()=>{token.busy=false});
  }
  function read(info,rows,now=Date.now()){
    const key=info.sessionId||info.botId||"@main";
    if(key!==scope){reset();scope=key;started=now}
    for(const req of info.requests)remember(req);
    let pending=0;
    const requests=[],active=new Set(),targets=new Map(),participants=new Set();
    // Preserve the chain's origin without replaying already answered cables.
    function retain(entry){
      const seen=new Set();
      while(entry&&!seen.has(entry.id)){
        seen.add(entry.id);
        participants.add(entry.from||info.botId||"@main");
        participants.add(entry.to);
        entry=items.get(entry.parent);
      }
    }
    for(const entry of items.values()){
      if(!entry.finished)poll(entry,now);
      if(entry.waiting||entry.returnUntil>now||entry.parent&&!entry.finished&&!entry.misses)retain(entry);
      if(entry.waiting){
        requests.push({from:entry.from,to:entry.to,waiting:true});
        pending++;
      }else if(entry.returnUntil>now){
        requests.push(entry.forwardUntil>now?{from:entry.from,to:entry.to,waiting:true}:
          {from:entry.to,to:entry.from||info.botId||"@main",waiting:true,reply:true});
      }
      // The first response may be only an acknowledgement. Continue discovery
      // during the relay, even when the original chat is already idle.
      const latest=!entry.scanned&&info.lastQuestion&&entry.at>=info.lastQuestion;
      if(!entry.waiting&&!(entry.outcome==="answered"&&(latest||now-(entry.acknowledged||entry.at)<90000)))continue;
      const row=entry.chatId&&(lookup(entry.to,entry.chatId)||
        rows.find(r=>r.botId===entry.to&&(r.id===entry.chatId||r.sessionId===entry.chatId)));
      const destination=row||rows.find(r=>r.botId===entry.to&&r.live);
      if(!destination)continue;
      if(row?.live&&entry.outcome==="answered"&&entry.at>=(info.lastQuestion||started))retain(entry);
      const id=destination.sessionId||destination.id;
      const old=targets.get(id);
      if(!old||entry.at>old.entry.at)targets.set(id,{entry,destination});
    }
    for(const [id,{entry,destination}] of targets){
      if(active.size>=5)break;
      active.add(id);
      children(entry,destination,now);
    }
    for(const id of chats.keys())if(!active.has(id))chats.delete(id);
    if(items.size>128){
      const current=new Set(info.requests.map(r=>r.id));
      for(const [id,e] of items)if(!current.has(id)&&!e.waiting&&!e.busy)items.delete(id);
    }
    const current=[...items.values()].filter(e=>e.waiting||e.outcome&&e.at&&e.at>=(info.lastQuestion??started));
    const answered=current.filter(e=>e?.outcome==="answered").length;
    const settled=current.length>0&&pending===0&&current.every(e=>e.outcome);
    const transfers=[...items.values()].filter(e=>e.waiting||e.outcome&&(e.at>=(info.lastQuestion||started)||e.acknowledged>=started))
      .sort((a,b)=>Number(b.waiting)-Number(a.waiting)||b.at-a.at)
      .map(e=>({from:e.from||info.botId||"@main",to:e.to,status:e.waiting?"等待回复":e.outcome==="answered"?"已回复":"已结束"}));
    return {requests,participants:[...participants],pending,answered,total:current.length,settled,transfers};
  }
  return {read,reset};
}

export function systemFor(rows,info,otherViews=[]){
  const owner=info.botId||rows.find(r=>info.sessionId&&(r.id===info.sessionId||r.sessionId===info.sessionId))?.botId;
  const primary="@main";
  const unique=new Map();
  for(const r of rows){
    if(!r.botId)continue;
    const old=unique.get(r.botId);
    if(!old||(!old.live&&r.live))unique.set(r.botId,r);
  }
  const senders=new Set([info,...otherViews].flatMap(v=>v.participants||[]));
  for(const r of rows)if(r.live&&r.fromBotId){senders.add(r.botId);senders.add(r.fromBotId)}
  for(const v of [info,...otherViews]){
    for(const req of v.requests||[]){
      if(req.waiting||unique.get(req.to)?.live){
        senders.add(req.from||v.botId||(v===info?owner:null)||primary);
        senders.add(req.to);
      }
    }
  }
  const mainLive=senders.has(primary)||!!(!owner&&(info.working||info.unfinished));
  const score=r=>(senders.has(r.botId)?4:0)+(r.live?2:0)+(r.botId===owner&&info.working?1:0);
  const candidates=[...unique.values()].filter(r=>!info.orbitIds?.length||info.orbitIds.includes(r.botId));
  const bots=candidates.filter(score).sort((a,b)=>score(b)-score(a)).slice(0,mainLive?4:5);
  const stars=candidates.filter(r=>!score(r)).sort((a,b)=>a.botId.localeCompare(b.botId)).slice(0,10);
  const byId=new Map(bots.map(b=>[b.botId,b]));
  const links=new Map();
  function connect(from,to){
    if(!from||!to||from===to)return;
    if((from!==primary&&!byId.has(from))||(to!==primary&&!byId.has(to)))return;
    links.set(JSON.stringify([from,to]),{from,to});
  }
  for(const v of [info,...otherViews]){
    const origin=v===info?(owner||primary):v.botId||rows.find(r=>v.sessionId&&(r.id===v.sessionId||r.sessionId===v.sessionId))?.botId;
    for(const req of v.requests||[]){
      const target=byId.get(req.to);
      if(!req.waiting&&!(req.to===primary?info.working:target?.live))continue;
      connect(req.from||origin,req.to);
    }
  }
  for(const r of rows)if(r.live&&r.fromBotId)connect(r.fromBotId,r.botId);
  return {primary,owner,bots,stars,mainLive,links:[...links.values()]};
}

// Individual orbital planes, with bounded speed differences so labels never lap.
export function lane(i){
  return [[97,53,-16],[79,66,23],[95,55,17],[81,68,-24],[90,61,0]][i];
}
export function position(i,count,time){
  const [a,b,degrees]=lane(i),tilt=degrees*Math.PI/180;
  const phase=time+circle*i/count-tilt+.085*Math.sin(time*(i+2)+i);
  const x=a*Math.cos(phase),y=b*Math.sin(phase);
  return [125+x*Math.cos(tilt)-y*Math.sin(tilt),96+y*Math.cos(tilt)+x*Math.sin(tilt)];
}
// Route a transfer in screen space. Opposite endpoints use the outside of the
// central planet. The quadratic never depends on the satellites' orbit paths.
export function flight([x,y],[u,v],route={}){
  const dx=u-x,dy=v-y,len=Math.hypot(dx,dy)||1;
  const mx=(x+u)/2,my=(y+v)/2;
  const radial=(x===125&&y===96)||(u===125&&v===96);
  const nx=dy/len,ny=-dx/len;
  // Select one side when a transfer starts. A mid-flight sign change would
  // snap the stream to the opposite side as the endpoints orbit the centre.
  const offset=(mx-125)*nx+(my-96)*ny;
  if(!route.side)route.side=Math.abs(offset)<35&&Math.abs(ny)>.65?(ny<0?1:-1):(offset<0?-1:1);
  const distance=offset*route.side;
  const bend=radial?Math.min(31,len*.41):Math.max(route.both?40:-38,90-2*distance);
  const cx=mx+nx*route.side*bend,cy=my+ny*route.side*bend;
  return "M"+x+" "+y+"Q"+cx+" "+cy+" "+u+" "+v;
}
export function createOrbit(sky,go){
  const abort=new AbortController(),opts={signal:abort.signal};
  const space=document.createElementNS("http://www.w3.org/2000/svg","svg");
  space.setAttribute("viewBox","0 0 250 208");space.setAttribute("aria-hidden","true");
  space.setAttribute("preserveAspectRatio","none");
  const seats=[[25,59],[208,42],[67,151],[172,165],[230,126],[84,33],[14,144],[140,39],[110,175],[177,83]];
  sky.append(space);
  const nodes=new Map(),routes=[];
  let info,scene,previous="",onScreen=true,paused=false,frame=0,last=0,phase=.46,still=false;
  const io=new IntersectionObserver(entries=>{onScreen=entries.at(-1).isIntersecting;schedule()});
  io.observe(sky);
  function schedule(){
    cancelAnimationFrame(frame);frame=0;last=0;
    if(scene)draw(0);
    if(!still&&scene?.bots.length&&onScreen&&!paused&&!document.hidden)frame=requestAnimationFrame(step);
  }
  function step(t){
    if(!last||t-last>=33){
      const dt=last?Math.min(.1,(t-last)/1000):0;
      last=t;draw(dt);
    }
    frame=requestAnimationFrame(step);
  }
  function draw(dt){
    if(!still)phase=(phase+dt*.119)%circle;
    const pos=new Map([[scene.primary,[125,96]]]);
    for(const [i,r] of scene.bots.entries()){
      const [x,y]=position(i,scene.bots.length,phase);
      const node=nodes.get(r.botId);
      node.style.transform="translate("+(x*.4-50)+"cqw,"+(y-96)+"px)";
      node.style.zIndex=String(Math.round(y));
      pos.set(r.botId,[x,y]);
    }
    for(const route of routes){
      const d=flight(pos.get(route.from),pos.get(route.to),route);
      for(const path of route.group.children)path.setAttribute("d",d);
    }
  }
  function planet(id,main){
    let el=nodes.get(id);
    if(el)return el;
    el=document.createElement(main?"div":"button");el.className=main?"op-sun":"op-planet";
    if(!main){
      el.type="button";
      el.onclick=async e=>{
        e.preventDefault();e.stopPropagation();
        const old=sky.querySelector('[aria-current="true"]');
        old?.removeAttribute("aria-current");el.setAttribute("aria-current","true");
        if(!still)el.firstChild.animate([{scale:1},{scale:.84},{scale:1.12},{scale:1}],{duration:340});
        if(await go(el.dataset.key)===false){el.removeAttribute("aria-current");old?.setAttribute("aria-current","true")}
      };
    }
    el.append(document.createElement("i"),document.createElement("small"));
    sky.append(el);nodes.set(id,el);return el;
  }
  function update(rows,data,calm){
    info=data;registry.set(sky,info);
    const next=systemFor(rows,data,[...registry].filter(([other])=>other!==sky&&other.isConnected).map(([,v])=>v));
    const sig=JSON.stringify([next,data.working,data.model,calm]);
    if(sig===previous)return;
    previous=sig;still=calm;
    if(scene?.primary!==next.primary){for(const n of nodes.values())n.remove();nodes.clear()}
    // Preserve slots when activity reorders the host's list.
    if(scene&&scene.primary===next.primary){
      const rank=id=>scene.bots.findIndex(b=>b.botId===id);
      next.bots.sort((a,b)=>(rank(a.botId)<0?99:rank(a.botId))-(rank(b.botId)<0?99:rank(b.botId)));
    }
    scene=next;
    const transmitting=new Set([...(data.participants||[]),...scene.links.flatMap(link=>[link.from,link.to])]);
    const sun=planet(scene.primary,true);
    sun.title=scene.owner?msg("项目主聊"):data.model||msg("当前聊天");sun.dataset.live=String(scene.mainLive);
    sun.lastChild.textContent=!scene.owner&&data.working?msg("主聊中"):msg("主聊");
    const compact=!scene.mainLive&&!scene.bots.length;
    sky.dataset.rest=String(compact);
    sun.hidden=!scene.mainLive&&scene.stars.length===10;
    sun.dataset.star=String(!scene.mainLive);
    const visible=[...scene.bots,...scene.stars];
    for(const [id,node] of nodes)if(id!==scene.primary&&!visible.some(b=>b.botId===id)){node.remove();nodes.delete(id)}
    const colors=new Set();
    for(const r of visible.slice().sort((a,b)=>a.botId.localeCompare(b.botId))){
      const el=planet(r.botId,false);
      const seat=scene.stars.indexOf(r);
      el.dataset.star=String(seat>=0);
      if(seat>=0){
        const [x,y]=seats[seat];
        el.style.transform="translate("+(x*.4-50)+"cqw,"+((y-96)*(compact ? .44 : 1))+"px)";
        el.style.zIndex="1";
      }
      let j=slot(r.botId);while(colors.has(j))j=(j+1)%palette.length;
      colors.add(j);
      el.style.setProperty("--orb",palette[j]);
      el.setAttribute("aria-current",String(scene.owner===r.botId));
      el.dataset.key=r.key;el.dataset.live=String(transmitting.has(r.botId)||(r.live||scene.owner===r.botId&&data.working)&&r.status!=="等待确认");
      el.dataset.wait=String(r.status==="等待确认");
      const status=transmitting.has(r.botId)&&!r.live?msg("等待回复"):r.status;
      el.lastChild.textContent=r.name;el.title=r.name+" · "+botStatus(status)+" · "+r.label;
      el.setAttribute("aria-label",msg("前往 ")+r.name+" · "+botStatus(status));
    }
    const prior=routes.splice(0);
    for(const link of scene.links){
      const both=scene.links.some(r=>r.from===link.to&&r.to===link.from);
      let route=prior.find(r=>r.from===link.from&&r.to===link.to&&r.both===both);
      if(!route){
        const group=document.createElementNS(space.namespaceURI,"g");
        group.dataset.source=link.from;group.dataset.target=link.to;
        for(const cls of ["cable","tail","dot"]){
          const path=document.createElementNS(space.namespaceURI,"path");
          path.setAttribute("pathLength","100");path.setAttribute("class",cls);
          group.append(path);
        }
        space.append(group);
        route={...link,group,both,side:both?1:0};
      }
      route.group.style.color=getComputedStyle(nodes.get(link.from)).getPropertyValue("--orb");
      routes.push(route);
    }
    for(const route of prior)if(!routes.includes(route))route.group.remove();
    schedule();
  }
  // Keep every orbit moving on hover. Only hold still during the physical press.
  function release(){if(paused){paused=false;schedule()}}
  sky.addEventListener("pointerdown",e=>{if(e.target.closest(".op-planet")){paused=true;schedule()}},opts);
  for(const type of ["pointerup","pointercancel","blur"])window.addEventListener(type,release,{...opts,capture:true});
  document.addEventListener("visibilitychange",schedule,opts);
  function reset(){
    registry.delete(sky);scene=null;previous="";paused=false;sky.removeAttribute("data-paused");
    cancelAnimationFrame(frame);for(const n of nodes.values())n.remove();nodes.clear();
    while(routes.length)routes.pop().group.remove();
  }
  return {update,reset,dispose(){reset();io.disconnect();abort.abort();space.remove()}};
}
