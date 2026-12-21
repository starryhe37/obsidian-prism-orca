import {msg,locale} from "./i18n.js";
// All charts use loaded conversation records. Missing provider data stays unknown.
const n=v=>Number.isFinite(v)&&v>=0?v:null;
const fmt=v=>v==null?"—":Math.round(v).toLocaleString(locale());
const pct=v=>Number.isFinite(v)?v.toFixed(1)+"%":"—";
const colors=["#669fff","#ff9a57","#46c9ad","#b69aff","#ec94c2","#dec15a"];
const svgNS="http://www.w3.org/2000/svg";
function add(parent,tag,cls="",text){
  const e=document.createElement(tag);e.className=cls;
  if(text!=null)e.textContent=text;
  if(tag==="button")e.type="button";
  parent.append(e);return e;
}
export function spark(parent,series,color=colors[0]){
  const svg=document.createElementNS(svgNS,"svg");
  svg.setAttribute("viewBox","0 0 300 48");svg.setAttribute("preserveAspectRatio","none");
  svg.setAttribute("class","hs-sparkline");svg.setAttribute("aria-hidden","true");
  const peak=Math.max(1,...series);
  const d=series.map((v,i)=>i*300/Math.max(1,series.length-1)+","+(46-42*v/peak)).join(" L");
  for(const area of [true,false]){
    const path=document.createElementNS(svgNS,"path");
    path.setAttribute("d",area?"M0,48 L"+d+" L300,48 Z":"M"+d);
    path.setAttribute("fill",area?color:"none");
    path.setAttribute("stroke",area?"none":color);
    path.setAttribute("stroke-width","2");path.setAttribute("opacity",area?".12":"1");svg.append(path);
  }
  parent.append(svg);
}
function pair(parent,label,value,tone){
  const row=add(parent,"div","hs-stat-line");
  if(tone)add(row,"i").style.background=tone;
  add(row,"span","",label);add(row,"b","",value);return row;
}
function segments(parent,parts,denominator){
  const band=add(parent,"div","hs-band");
  for(const [label,value,tone] of parts){
    if(!value||!denominator)continue;
    const bit=add(band,"i");bit.style.background=tone;
    bit.style.width=Math.min(100,value*100/denominator)+"%";bit.title=label+" · "+fmt(value);
  }
}
export function contextChart(parent,s){
  const used=n(s.used),limit=n(s.limit),p=limit&&used!=null?100*used/limit:s.percent;
  pair(parent,msg("已使用 ")+pct(p),fmt(used)+" / "+fmt(limit));
  const free=limit!=null&&used!=null?Math.max(0,limit-used):null;
  const parts=(s.categories||[]).filter(c=>c.key!=="free"&&n(c.tokens)!=null).map((c,i)=>[c.label,c.tokens,colors[i%colors.length]]);
  const total=parts.reduce((sum,c)=>sum+c[1],0);
  if(used==null||total>used)parts.length=0;
  if(!parts.length)parts.push([msg("已用上下文"),used,colors[0]]);
  else if(total<used)parts.push([msg("未分类"),used-total,"#85899a"]);
  if(!limit&&p!=null)segments(parent,[[msg("已用比例"),p,colors[0]]],100);
  else segments(parent,parts,limit);
  for(const [label,value,tone] of [...parts,[msg("剩余空间"),free,"#81849454"]]){
    const line=pair(parent,label,fmt(value),tone);
    add(line,"small","",pct(limit&&value!=null?100*value/limit:null));
  }
  const b=s.breakdown||{},input=n(b.inputTokens),cache=n(b.cacheReadInputTokens);
  if(cache!=null||input!=null){
    add(parent,"div","hs-legend",msg("最近一次输入"));
    const rows=[[msg("缓存读取"),cache,"#669fff"],[msg("输入"),input,"#ffc332"]];
    if(cache!=null&&input!=null)segments(parent,rows,cache+input);
    for(const [label,value,tone] of rows)if(value!=null)pair(parent,label,fmt(value),tone);
  }
  if(s.estimated)add(parent,"small","hs-caption",msg("上下文占用由 Orca 估算"));
  if(!s.categories?.length&&s.visibleParts?.length){
    add(parent,"div","hs-legend",msg("已加载文字构成 · 按字数估算"));
    const rows=s.visibleParts.map(([label,value],i)=>[label,value,colors[i%colors.length]]);
    const sum=rows.reduce((a,r)=>a+r[1],0);
    segments(parent,rows,sum);
    for(const [label,value,color] of rows){
      const row=pair(parent,label,fmt(value),color);
      add(row,"small","",pct(value*100/sum));
    }
    add(parent,"small","hs-caption",msg("占比按可见文字计算，不含未公开的系统提示和隐藏内容。"));
  }
}
export function modelChart(parent,s,compact=false){
  const rows=s.models.map(m=>({...m,tokens:m.input+m.output+Math.round(m.estimatedOutput)})).sort((a,b)=>b.tokens-a.tokens);
  const sum=rows.reduce((acc,r)=>acc+r.tokens,0);
  if(!rows.length)add(parent,"p","",msg("此会话还没有回复。"));
  for(const [i,m] of rows.entries()){
    const tone=colors[i%colors.length];
    const row=pair(parent,m.label,m.tokens?fmt(m.tokens)+" tokens":m.replies+msg(" 条回复"),tone);
    row.title=m.label;
    if(sum)segments(parent,[[m.label,m.tokens,tone]],sum);
    const note=msg("输入 ")+(m.hasInput?fmt(m.input):"—")+msg("　输出 ")+(m.estimatedOutput?msg("估算 "):"")+(m.hasOutput||m.estimatedOutput?fmt(m.output+m.estimatedOutput):"—");
    add(parent,"small","hs-caption",note+(compact?"":msg("　缓存读取 ")+(m.hasCache?fmt(m.cache):"—")+"　"+m.replies+msg(" 条回复")));
  }
  if(rows.some(m=>m.estimatedOutput))add(parent,"small","hs-caption",msg("缺失输出按可见文本估算，缺失输入未计入。"));
}
export function speedChart(parent,points){
  if(!points.length)return;
  const series=points.slice(-40);
  const rate=x=>x.toFixed(1)+" tok/s";
  pair(parent,msg("近 ")+series.length+msg(" 轮均值"),rate(series.reduce((a,b)=>a+b,0)/series.length));
  pair(parent,msg("峰值速度"),rate(Math.max(...series)));
  pair(parent,msg("最近速度"),rate(series.at(-1)));
  spark(parent,series.length===1?[series[0],series[0]]:series,"#45c79e");
}
export function analytics(box,s,metric,onMetric,scope,onScope){
  const all=s.records||[];
  const records=scope?all.filter(r=>r.model===scope):all;
  const models=scope?s.models.filter(m=>m.label===scope):s.models;
  const timed=records.filter(r=>Number.isFinite(r.at));
  const end=timed.reduce((v,r)=>Math.max(v,r.at),0)||Date.now();
  const start=timed.reduce((v,r)=>Math.min(v,r.at),end);
  const span=Math.max(60000,end-start+1),base=end+1-span;
  function bins(count,key,source=timed){
    const values=Array(count).fill(0);
    for(const r of source)values[Math.max(0,Math.min(count-1,Math.floor((r.at-base)*count/span)))]+=r[key]||0;
    return values;
  }
  const cards=box("","");cards.className="op-wide hs-stats";cards.replaceChildren();
  const tokens=models.reduce((a,m)=>a+m.input+m.output+Math.round(m.estimatedOutput),0);
  const estimates=models.some(m=>m.estimatedOutput);
  for(const [label,value,desc,key] of [
    [scope?msg("模型回复"):msg("对话轮数"),scope?models[0]?.replies:s.questions,scope?msg("仅此模型"):s.replies+msg(" 条可见回复"),scope?"replies":"turns"],
    [msg("累计 Token"),tokens||null,estimates?msg("含估算输出 · 仅已加载"):msg("已知输入与输出"),"tokens"],
    [msg("工具调用"),scope?records.reduce((v,r)=>v+r.calls,0):s.total,scope?msg("仅此模型"):s.tools.length+msg(" 种工具"),"calls"]
  ]){
    const card=add(cards,"article");
    add(card,"span","",label);add(card,"b","op-big",fmt(value));add(card,"small","hs-caption",desc);
    if(timed.length)spark(card,bins(36,key));
  }
  const heat=box(msg("用量热力图"));
  heat.className="op-wide";
  const controls=add(heat.firstChild,"div","hs-segments");
  if(s.models.length>1){
    const select=add(controls,"select");
    select.setAttribute("aria-label",msg("按模型筛选用量"));
    select.add(new Option(msg("全部模型"),""));
    for(const m of s.models)select.add(new Option(m.label,m.label));
    select.value=scope;select.onchange=()=>onScope(select.value);
  }
  for(const [key,label] of [["tokens","Token"],["turns",scope?msg("回复"):msg("对话")],["calls",msg("工具")]]){
    const b=add(controls,"button","",label);
    b.setAttribute("aria-pressed",String(key===metric));b.onclick=()=>onMetric(key);
  }
  const date=t=>new Date(t).toLocaleString(locale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:span<86400000?"2-digit":undefined});
  if(timed.length){
    const cells=bins(371,scope&&metric==="turns"?"replies":metric),peak=Math.max(1,...cells);
    const grid=add(heat,"div","hs-matrix");
    for(const [i,v] of cells.entries()){
      const e=add(grid,"i");
      if(v)e.style.background="rgba(106,158,255,"+(.22+.78*Math.sqrt(v/peak))+")";
      e.title=date(base+i*span/cells.length)+" · "+fmt(v);
    }
    const ticks=add(heat,"div","hs-axis");
    for(const f of [0,.5,1])add(ticks,"span","",date(base+span*f));
  }else add(heat,"p","",msg("消息缺少时间戳，暂无时间分布。"));
  const distribution=box(msg("按模型统计"),msg("已加载的输入与输出"));
  distribution.className="op-wide";
  modelChart(distribution,s);
  if(all.some(r=>r.at!=null)&&models.length){
    const activity=box(msg("模型活动时间线"),msg("按时间分段 · 颜色越深用量越多"));
    activity.className="op-wide";
    for(const [i,m] of models.entries()){
      const row=add(activity,"div","hs-timeline");
      add(row,"span","",m.label).title=m.label;
      const values=bins(32,"tokens",timed.filter(r=>r.model===m.label)),peak=Math.max(...values,1);
      for(const [j,v] of values.entries()){
        const bit=add(row,"i");
        if(v){bit.style.background=colors[i%colors.length];bit.style.opacity=.35+.65*Math.sqrt(v/peak)}
        bit.title=date(base+j*span/32)+" · "+fmt(v)+" tokens";
      }
    }
  }
}

export function quotaChart(parent,limits){
  parent.replaceChildren();
  for(const [id,label] of Object.entries({antigravity:"Antigravity",codex:"Codex",claude:"Claude",copilot:"Copilot",deepseek:"DeepSeek"})){
    const item=limits?.[id];
    if(!item||["unavailable","error","idle"].includes(item.status))continue;
    const rows=(item.buckets?.length?item.buckets:[item.session,item.weekly,item.monthly]).filter(w=>n(w?.usedPercent)!=null);
    if(!rows.length)continue;
    let lastGroup="";
    for(const w of rows){
      const left=Math.max(0,100-w.usedPercent);
      const [family,range]=String(w.name||"").split(/\s*·\s*/);
      const group=range?family.replace("Claude and GPT models",msg("Claude 和 GPT 模型")).replace("Gemini Models",msg("Gemini 模型")):label;
      if(group!==lastGroup){add(parent,"strong","hs-quota-title",group);lastGroup=group}
      const period=range==="Weekly"?msg("周限额"):range==="Five Hour"?msg("5 小时限额"):range||w.name||
        (w===item.weekly?msg("周限额"):w===item.monthly?msg("月限额"):w.windowMinutes?w.windowMinutes/60+msg(" 小时限额"):msg("会话限额"));
      const row=pair(parent,period,msg("剩余 ")+Number(left.toFixed(1))+"%");
      if(left<=10)row.querySelector("b").style.color="#ffb530";
      const ring=add(row,"i","hs-quota-ring");
      ring.style.setProperty("--left",left+"%");ring.style.color=left<10?"#ffb530":"#49bf92";
      const d=new Date(w.resetsAt);
      if(w.resetsAt&&Number.isFinite(+d))add(parent,"small","hs-caption",d.toLocaleString(locale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})+msg(" 重置"));
    }
  }
}
