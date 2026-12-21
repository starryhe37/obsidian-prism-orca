import {msg,locale,botStatus} from "./i18n.js";
import {analytics,contextChart,modelChart} from "./charts.js";
import {createOrbit,recentRequests,requestTracker} from "./orbit.js";
import { mountMeters, turnRates, estimateText, measureTurn, activeBots, visitBot, localChat } from "./metrics.js";
// Prism · local overview for Orca 1.4.314. No persistence of chats or network.
import { navigation } from "./workbench.js";
const text = value => typeof value === "string" ? value.trim() : "";
const number = value => Number.isFinite(value) && value >= 0 ? value : null;
const short = value => text(value).replace(/\s+/g," ").slice(0,200);
const format = n => n == null ? "—" : n.toLocaleString(locale());
const messageSelector = "[data-native-chat-message-id]";
const pinnedKey = "obsidian-prism.pinned";

// Mounted transcript rows are virtualized. Only use props on the ancestor path of
// the current pane's own scroller/composer. Never walk siblings, hooks or stores.
function propsOf(node) {
  if (!node) return [];
  let fiber = node[Object.keys(node).find(k => k.startsWith("__reactFiber$"))];
  let root = fiber;
  while (root?.return) root = root.return;
  if (root?.stateNode?.current === root?.alternate && fiber?.alternate) fiber = fiber.alternate;
  const list = [];
  for (let f = fiber; f && list.length < 80; f = f.return) {
    if (f.memoizedProps) list.push(f.memoizedProps);
  }
  return list;
}

function steps(input) {
  if (typeof input === "string" && input.length < 200000) {
    try { input = JSON.parse(input); } catch { return null; }
  }
  let items = input?.plan ?? input?.todos ?? input?.steps;
  if (typeof items === "string" && items.length < 200000) {
    try { items = JSON.parse(items); } catch { return null; }
  }
  if (!Array.isArray(items)) return null;
  return items.map(item => ({
    label:short(item?.step ?? item?.content ?? item?.title ?? item?.text),
    state:text(item?.status).replace("inProgress","in_progress").toLowerCase().replace(/[- ]/g,"_")
  })).filter(item => item.label);
}

function framePlan(frame){
  if(!frame?.payload||frame.payload.truncated||typeof frame.payload.head!=="string"||frame.payload.head.length>200000)return;
  if(frame.provider==="codex"&&frame.kind==="notification:turn/plan/updated")return steps(frame.payload.head);
  if(frame.provider!=="antigravity"||!["plan","plan_update","plan_removed"].includes(frame.kind))return;
  try{
    const data=JSON.parse(frame.payload.head);
    if(frame.kind==="plan_removed")return [];
    const plan=frame.kind==="plan_update"?data.plan:data;
    if(["file","markdown"].includes(plan?.type))return [];
    if(Array.isArray(plan?.entries))return steps({steps:plan.entries});
  }catch{}
}

function userPrompt(m){
  if(m?.role!=="user"||m.source==="hook"||m.restartContinuation)return false;
  const start=m.blocks?.find(b=>b?.type==="text")?.text;
  return typeof start==="string"&&!/^\s*(?:<(?:agent-message|cross-session-message|teammate-message|task-notification|system-reminder|channel)\b|a message arrived from |another claude session sent a message)/i.test(start);
}

export function summarize(messages, includeEvents=false, attributions) {
  let tasks = null, model = "", questions = 0, replies = 0;
  const events = [], byModel=new Map(), records=[];
  function log(m,kind,label,status="") {
    if (!includeEvents) return;
    const date = new Date(m.timestamp ?? m.createdAt ?? NaN);
    events.push({kind,label,status,at:Number.isFinite(+date)?date.toLocaleTimeString(locale(),{hour12:false}):""});
    if (events.length>200) events.shift();
  }
  const calls = new Map(), seen = new Set(), agents = new Map();
  let total = 0;
  for (const m of messages) {
    if (!Array.isArray(m?.blocks) || m.source === "hook") continue;
    const rec={at:number(m.timestamp??m.createdAt),turns:0,replies:0,tokens:0,calls:0,model:""};
    if(includeEvents)records.push(rec);
    const speak = m.blocks.some(b => b?.type === "text" && text(b.text));
    if (userPrompt(m) && speak) { rec.turns=1;tasks=null; questions++;log(m,"对话",msg("用户提问")); }
    if(m.role==="system")for(const b of m.blocks)tasks=framePlan(b?.providerFrame)??tasks;
    if (m.role !== "assistant" && m.role !== "tool") continue;
    if (m.role === "assistant") {
      if (speak) { replies++;log(m,"对话",msg("助手回复"),short(m.model)); }
      model = short(m.model) || model;
      const label=[m.model,m.usage?.model,m.modelId,m.modelLabel,m.metadata?.model,m.metadata?.modelId,m.providerMetadata?.model,attributions?.get(m.id)].map(short).find(Boolean)||msg("模型未标注");
      const item=byModel.get(label)||{label,replies:0,input:0,output:0,estimatedOutput:0,cache:0,hasInput:false,hasOutput:false,hasCache:false};
      rec.model=label; const before=item.input+item.output+item.estimatedOutput;
      if(speak){item.replies++;rec.replies=1}
      if(includeEvents && number(m.usage?.outputTokens)==null)for(const b of m.blocks){
        if(b?.type==="text"&&typeof b.text==="string")item.estimatedOutput+=estimateText(b.text);
      }
      for(const [field,k,known] of [["inputTokens","input","hasInput"],["outputTokens","output","hasOutput"],["cacheReadInputTokens","cache","hasCache"]]){
        const count=number(m.usage?.[field]);
        if(count!=null){item[k]+=count;item[known]=true}
      }
      rec.tokens=item.input+item.output+item.estimatedOutput-before;
      byModel.set(label,item);
    }
    for (const b of m.blocks) {
      if (b?.type === "tool-call") {
        const name = short(b.name) || msg("工具");
        if (b.callId && seen.has(b.callId)) continue;
        if (b.callId) seen.add(b.callId);
        calls.set(name,(calls.get(name) || 0)+1);
        total++;rec.calls++;
        log(m,"工具",name,short(b.state));
        if (/^(update_steps|update_plan|todowrite|write_todos|todo_write|updateplan)$/i.test(name) && b.state !== "failed") {
          tasks = steps(b.input) ?? tasks;
        }
      }
      const group = b?.type === "subagent-group" ? b.agents : b?.type === "subagent" ? [b] : [];
      if (Array.isArray(group)) for (const agent of group) {
        if (!agent) continue;
        const label = short(agent.name || agent.nickname || agent.description || agent.agentType || agent.role) || msg("子智能体");
        agents.set(agent.agentId || agent.id || label, {label,state:short(agent.state || agent.status),
          ...(short(agent.model)?{model:short(agent.model)}:{}),...(number(agent.totalTokens)!=null?{tokens:agent.totalTokens}:{})});
        log(m,"智能体",short(agent.name || agent.agentType) || msg("子智能体"),short(agent.state || agent.status));
      }
    }
  }
  return {records,models:[...byModel.values()],tasks,model,questions,replies,total,events:events.reverse(),tools:[...calls].sort((a,b)=>b[1]-a[1]),agents:[...agents.values()]};
}

const observed=new WeakMap();
const counts=new WeakMap();
function visibleParts(messages){
  const result=new Map();
  for(const m of messages){
    if(!Array.isArray(m?.blocks)||m.source==="hook"||!["assistant","tool","user"].includes(m.role))continue;
    for(const b of m.blocks){
      if(!b||b.type!=="text"||typeof b.text!=="string"||!b.text)continue;
      const key=m.role==="user"?msg("用户消息"):m.role==="tool"?msg("工具结果"):msg("助手回复");
      let entry=counts.get(b);
      if(entry?.length!==b.text.length){entry={length:b.text.length,value:estimateText(b.text)};counts.set(b,entry)}
      result.set(key,(result.get(key)||0)+entry.value);
    }
  }
  return [...result].map(([key,value])=>[key,Math.round(value)]).filter(r=>r[1]);
}
function snapshot(pane,card,includeEvents) {
  const scroll = pane.querySelector("[data-native-chat-scroll]");
  const ancestors = [...propsOf(scroll),...propsOf(card)];
  const session = ancestors.find(p=>Array.isArray(p.session?.messages))?.session;
  const context = ancestors.find(p=>p.contextUsage != null)?.contextUsage;
  const ring = card.querySelector("[data-native-chat-context-usage]");
  const percent = number(context?.percentage) ?? (ring?.dataset.nativeChatContextUsage ? number(Number(ring.dataset.nativeChatContextUsage)) : null);

  const model = Array.from(card.querySelectorAll("button:not(.hs-meter)"),node=>propsOf(node).find(p=>text(p.modelLabel))).find(Boolean);
  // Some providers omit per-message model IDs. Attribute only new assistant rows
  // observed during generation. Never relabel historical turns after a model switch.
  const root = card.closest("[data-native-chat-root]") || pane;
  const working = root.dataset.nativeChatWorking==="true" || !!scroll?.querySelector('[data-native-chat-turn-status="active"]');
  const msgs=session?.messages||[], sessionId=session?.id||session?.sessionId;
  let recent=observed.get(card);
  if(!recent || recent.id!==sessionId){
    recent={id:sessionId,seen:new Set(msgs.map(m=>m.id)),labels:new Map()};
    observed.set(card,recent);
  }
  const picker=card.querySelector('[data-composer-control="model"] button:not(.hs-meter)');
  const selected=short(picker?.getAttribute("aria-label")?.split(",")[0]).replace(/\s+(最大|极高|高|中|低|Max|Extra High|High|Medium|Low)$/i,"")||short(model?.modelLabel);
  for(let i=msgs.length-1;i>=0&&msgs[i]?.role!=="user";i--){
    const m=msgs[i];
    if(!m?.id||m.role!=="assistant"||recent.seen.has(m.id))continue;
    if(working&&selected&&sessionId)recent.labels.set(m.id,selected);
    recent.seen.add(m.id);
  }
  const result = summarize(msgs,includeEvents,recent.labels);
  result.model = selected || result.model;
  const tray = pane.querySelector("[data-native-chat-tasks-slot]");
  const count = (tray?.querySelector("button")||tray)?.textContent.match(/(\d+)\s*\/\s*(\d+)/);
  const finished = result.tasks?.filter(t=>t.state==="completed" || t.state==="done").length;
  const plan = count && +count[2]>0 && +count[1]<=+count[2] ? [+count[1],+count[2]] : result.tasks?.length ? [finished,result.tasks.length] : null;
  if (plan && (finished !== plan[0] || result.tasks?.length !== plan[1])) result.tasks = null;
  const usage=session?.contextUsage?.usage ?? context?.usage ?? session?.usage ?? msgs.findLast(m=>m?.role==="assistant"&&m?.usage)?.usage;
  const raw=context?.categories??session?.contextUsage?.categories;
  const categories=Array.isArray(raw)?raw.filter(c=>short(c?.label)&&number(c.tokens)!=null).map(c=>({key:short(c.key),label:short(c.label),tokens:c.tokens})):[];
  const railId=[...pane.querySelectorAll("[data-native-chat-rail-tick]")].at(-1)?.dataset.nativeChatRailTick;
  const lastQuestion=msgs.findLast(m=>railId&&m.id===railId&&m.role==="user")?.timestamp??msgs.findLast(userPrompt)?.timestamp;
  return {...result,rates:turnRates(msgs),visibleParts:categories.length?[]:visibleParts(msgs),categories,sessionId,botId:session?.botId||ancestors.find(p=>p.bot?.id&&p.chat?.chatId)?.bot?.id,requests:recentRequests(msgs),lastQuestion,plan,working,turn:measureTurn(session),effort:short(model?.optionsLabel || session?.providerSession?.effort),breakdown:Object.fromEntries(["inputTokens","outputTokens","cacheReadInputTokens","cacheCreationInputTokens"].filter(k=>Number.isFinite(usage?.[k])).map(k=>[k,usage[k]])),known:!!session,partial:!!session?.hasMore,percent,
    used:number(context?.usedTokens),limit:number(context?.windowTokens),
    estimated:!!(context?.estimated || ring?.dataset.nativeChatContextUsageEstimated==="true"),
    dock:short(pane.querySelector("[data-native-chat-background-tasks] button")?.getAttribute("aria-label"))};
}

// Only include rendered prose from this pane, never drafts, tool inputs or hidden reasoning.
function rendered(pane) {
  const session = propsOf(pane.querySelector("[data-native-chat-scroll]")).find(p=>Array.isArray(p.session?.messages))?.session;
  const roles = new Map((session?.messages || []).filter(m=>m && m.source!=="hook").map(m=>[m.id,m.role]));
  const rows = [];
  for (const node of pane.querySelectorAll("[data-native-chat-scroll] "+messageSelector)) {
    if (!node.checkVisibility() || node.closest("[data-native-chat-subagent-sheet]")) continue;
    const author = node.dataset.nativeChatMessageAuthor==="agent" ? "assistant" :
      node.dataset.nativeChatMessageAuthor || roles.get(node.dataset.nativeChatMessageId);
    if (!["user","assistant"].includes(author)) continue;
    const parts = [...node.querySelectorAll(".native-chat-markdown, [data-native-chat-find-entry]")].filter(el=>
      el.checkVisibility({visibilityProperty:true}) && el.closest(messageSelector)===node &&
      !el.parentElement.closest(".native-chat-markdown, [data-native-chat-find-entry]") &&
      !el.closest("[data-native-chat-tool-run-members], [hidden], [aria-hidden=true]"));
    const body = parts.map(el=>el.innerText.trim()).filter(Boolean).join("\n\n");
    if (body) rows.push({node, author:author==="user"?msg("我"):msg("助手"),body});
  }
  return rows;
}

function add(parent,tag,cls,label) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (label != null) el.textContent = label;
  parent.append(el);
  return el;
}
function button(parent,cls,label,title,action) {
  const el = add(parent,"button",cls,label);
  el.type = "button";
  el.title = title;
  el.setAttribute("aria-label",title);
  el.addEventListener("click",action);
  return el;
}
const sections={
  explorer:"资源管理器",vault:"智能体","source-control":"源代码控制",checks:"检查项",plugins:"插件",
  sky:"协作星图",progress:"任务进度",transfers:"派发与回复",bots:"模型与 Bot",agents:"子智能体",
  background:"后台任务",files:"已修改文件",docs:"文档",pulls:"拉取请求 (PR)",links:"链接",uploads:"上传内容",find:"查找与复制"
};
function resources(messages){
  const sets={files:new Set(),docs:new Set(),pulls:new Set(),links:new Set(),uploads:new Set()};
  for(const m of messages){
    if(!Array.isArray(m?.blocks)||m.source==="hook")continue;
    for(const b of m.blocks){
      if(!b)continue;
      if(m.role==="user"&&["image","file","attachment"].includes(b.type))
        sets.uploads.add(short(b.name||b.filename)||msg("附件 ")+(sets.uploads.size+1));
      if(m.role!=="assistant")continue;
      if(b.type==="tool-call"&&/^(edit|write|edit_file|write_file|replace_in_file)$/i.test(b.name)&&b.state==="completed"){
        const name=short(b.input?.path||b.input?.file_path);
        if(name)sets.files.add(name);
      }
      if(b.type==="text"&&typeof b.text==="string"){
        for(const match of b.text.matchAll(/\[([^\]\n]{1,100})\]\(([^\s)]{1,512})\)/g)){
          const [,label,url]=match;
          if(/\.(md|pdf|docx?|txt)(#|$)/i.test(url))sets.docs.add(label);
          else if(/^https?:\/\//i.test(url))sets[/\/pull\/\d+/.test(url)?"pulls":"links"].add(label);
        }
      }
    }
  }
  return Object.fromEntries(Object.entries(sets).map(([k,v])=>[k,[...v].slice(-12)]));
}
function draw(parent,s,expanded) {
  const section = (name,value,key) => {
    const box = add(parent,"section");
    if(key)box.dataset.part=key;
    const row = add(box,"h4","",name);
    if (value != null) add(row,"span","",value);
    return box;
  };
  if (s.tasks?.length && s.plan) {
    const total=s.plan[1];
    const box = section(msg("任务清单"),null,"progress");
    const list = add(box,"div","op-task-list");
    const tasks = s.tasks;
    const current = tasks.find(t=>["working","in_progress"].includes(t.state));
    if (current) add(list,"p","op-current-step",current.label);
    for (const item of tasks) {
      const row = add(list,"div","op-task");
      row.classList.add("op-more-task");
      const ok = ["done","completed"].includes(item.state);
      const active = ["working","in_progress"].includes(item.state);
      if (item.state==="failed") row.classList.add("op-failed");
      add(row,"b",ok?"op-ok":active?"op-now":"",ok?"✓":active?"◉":item.state==="skipped"?"–":item.state==="failed"?"×":"○");
      add(row,"span","",item.label);
    }
    if (tasks.length) {
      const more = button(box,"op-expand","",msg("展开或收起任务清单"),()=>show(!list.classList.contains("op-all")));
      function show(all){
        list.classList.toggle("op-all",all);
        more.setAttribute("aria-expanded",String(all));
        more.textContent=all?msg("收起清单"):msg("展开清单 · ")+total+msg(" 步");
      }
      show(expanded);
    }
  }
  if(s.dock)add(section(msg("后台任务"),null,"background"),"p","",s.dock);
  for(const [key,values] of Object.entries(s.resources||{})){
    if(!values.length)continue;
    const group=section(msg(sections[key]),values.length,key);
    for(const value of values)add(group,"p","",value);
  }
  if (s.agents.length) {
    const box = section(msg("子智能体"),null,"agents");
    for (const a of s.agents) {
      const row = add(box,"div","op-pair",a.label);
      add(row,"span","",({completed:msg("完成"),working:msg("运行中"),failed:msg("失败"),idle:msg("空闲")})[a.state] || a.state);
    }
  }
}

export function dashboard(pane) {
  const page=add(pane,"div","op-dashboard");
  page.setAttribute("aria-label",msg("会话分析"));
  const nav=add(page,"nav","op-pages");
  const views=["概览","事件","上下文","工具与任务","错误事件","用量明细"];
  const buttons=views.map(v=>button(nav,"",msg(v),msg(v),()=>select(v)));
  const filters=add(page,"div","op-filters");
  const kind=add(filters,"select");
  kind.setAttribute("aria-label",msg("事件类型"));
  for(const name of ["全部事件","对话","工具","智能体"]) kind.add(new Option(msg(name),name));
  const query=add(filters,"input");
  query.type="search";
  query.placeholder=msg("搜索工具名或事件");
  query.setAttribute("aria-label",query.placeholder);
  const main=add(page,"div","op-summary op-report");
  const foot=add(page,"footer");
  let current=views[0], data, track,metric="tokens",scope="";
  function select(v) {
    current=v;
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(views[i]===v)));
    filters.hidden=v!=="事件"&&v!=="错误事件";
    main.scrollTop=0;
    render();
  }
  function render() {
    if (!data) return;
    const s=data;
    const fragment=document.createDocumentFragment();
    const box=(label,value="")=>{
      const el=add(fragment,"section");
      const title=add(el,"h4","",label);
      add(title,"span","",value);
      return el;
    };
    const stat=(label,value,desc)=>{
      const el=box(label);
      add(el,"b","op-big",value);
      add(el,"p","",desc);
    };
    const bar=(el,v)=>{
      const meter=add(el,"div","op-meter");
      add(meter,"i").style.width=Math.min(100,v)+"%";
    };
    const pct=s.percent==null?"—":(s.estimated?msg("约 "):"")+Number(s.percent.toFixed(1))+"%";
    const progress=s.plan?s.plan.join(" / "):"—";
    if (current==="事件"||current==="错误事件") {
      const term=query.value.trim().toLowerCase();
      const rows=s.events.filter(e=>(current!=="错误事件"||/fail|error|reject|cancel|interrupt/i.test(e.status))&&(!kind.selectedIndex || e.kind===kind.value) && [msg(e.kind),e.label,e.status].join(" ").toLowerCase().includes(term));
      const el=box(msg("最近事件"),rows.length+msg(" 条"));
      el.className="op-wide";
      if(!track || !rows.length) add(el,"p","",track?msg("没有符合条件的事件"):msg("已关闭事件展示，可在工具设置中开启。"));
      for(const e of rows) {
        const row=add(el,"div","op-event");
        add(row,"time","",e.at||"—");
        add(row,"small","",msg(e.kind));
        add(row,"span","",e.label);
        add(row,"small","",e.status);
      }
    } else if(current==="用量明细"){
      const panel=box(msg("按模型统计"),msg("当前已加载的消息"));
      panel.className="op-wide";
      modelChart(panel,s);
      if(s.agents.length){
        const agents=box(msg("子智能体用量"),msg("独立列示，避免重复累计"));
        agents.className="op-wide";
        for(const a of s.agents)add(add(agents,"div","op-pair",a.label+" · "+(a.model||msg("模型未标注"))),"span","",a.tokens==null?"—":format(a.tokens)+" tokens");
      }
      stat(msg("当前模型"),s.effort||msg("默认"),s.model||"—");
      stat(msg("上下文"),pct,format(s.used)+" / "+format(s.limit));
    } else if (current==="上下文") {
      stat(msg("已使用"),format(s.used),"tokens");
      stat(msg("可用余量"),s.limit!=null && s.used!=null?format(Math.max(0,s.limit-s.used)):"—","tokens");
      const el=box(msg("上下文窗口"),pct);
      el.className="op-wide";
      contextChart(el,s);
      add(el,"p","",s.model || msg("当前模型"));
      add(el,"p","",s.limit==null?msg("Orca 未提供窗口上限"):msg("窗口上限 ")+format(s.limit)+" tokens");
      if (s.percent>=85) add(el,"p","",msg("上下文接近上限，可整理当前进度后继续新会话。"));
    } else {
      if (current==="概览") {
        if(!s.models.some(m=>m.label===scope))scope="";
        analytics(box,s,metric,next=>{metric=next;render()},scope,next=>{scope=next;render()});
      }
      const plan=box(msg("任务进度"),progress);
      if(s.plan?.[1]) bar(plan,s.plan[0]/s.plan[1]*100);
      if(!s.tasks?.length) add(plan,"p","",msg("未提供任务清单"));
      for(const t of s.tasks||[]) add(plan,"p","",(["completed","done"].includes(t.state)?"✓ ":["in_progress","working"].includes(t.state)?"◉ ":"○ ")+t.label);
      const tools=box(msg("工具分布"),format(s.total)+msg(" 次"));
      if(!s.total) add(tools,"p","",msg("暂无调用记录"));
      for(const [name,count] of s.tools.slice(0,current==="概览"?4:undefined)) {
        add(add(tools,"div","op-pair",name),"span","",format(count));
        bar(tools,count/s.total*100);
      }
      if(current==="工具与任务") {
        const agents=box(msg("子智能体"),String(s.agents.length));
        agents.className="op-wide";
        for(const a of s.agents) add(add(agents,"div","op-pair",a.label),"span","",a.state);
        if(s.dock) add(agents,"p","",s.dock);
      }
    }
    foot.textContent=(s.partial?msg("仅部分历史"):msg("当前已加载的消息"))+(current==="事件"?msg(" · 最近 200 条，按消息倒序"):"")+msg(" · 仅在本机计算");
    const top=main.scrollTop;
    main.replaceChildren(fragment);
    main.scrollTop=top;
  }
  query.oninput=kind.onchange=render;
  select(current);
  return {page,select,get current(){return current},update(s,showEvents){data=s;track=showEvents;render()},
    reset(){data=null;scope="";main.replaceChildren();query.value="";kind.selectedIndex=0;select(views[0])}};
}

export function mountOverview(pane,card,openStudio) {
  let enabled = false, opened = false, pinned = false, last = "", timer = 0;
  try { pinned = localStorage.getItem(pinnedKey)==="1"; } catch {}
  const layer = add(pane,"div","op-overview");
  layer.dataset.nativeChatTypingRedirectIgnore = "true";
  const trigger = button(layer,"op-tab",msg("概览"),msg("打开会话概览"),()=>{toggle(true); pin.focus({preventScroll:true})});
  const panel = add(layer,"aside","op-sheet");
  panel.setAttribute("aria-label",msg("会话概览"));
  const head = add(panel,"div","op-head");
  add(head,"strong","",msg("会话概览"));
  const pin = button(head,"op-pin",msg("固定"),msg("固定概览，宽屏时为聊天留出空间"),()=>{
    pinned = !pinned;
    try { localStorage.setItem(pinnedKey,pinned?"1":"0"); } catch {}
    toggle(true);
  });
  let topButton;
  const customize=button(head,"op-custom","",msg("自定义分区"),()=>{
    if(menu.matches(":popover-open")){menu.hidePopover();return}
    const box=customize.getBoundingClientRect();
    menu.style.right=Math.max(8,innerWidth-box.right)+"px";
    menu.style.top=box.bottom+5+"px";
    menu.style.maxHeight=Math.max(100,innerHeight-box.bottom-18)+"px";
    menu.showPopover();
  });
  customize.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-width="3" d="M12 5v.1M12 12v.1M12 19v.1"/></svg>';
  const menu=add(layer,"div","op-part-menu");
  menu.popover="auto";menu.setAttribute("role","group");menu.setAttribute("aria-label",msg("自定义分区"));
  menu.ontoggle=()=>customize.setAttribute("aria-expanded",String(menu.matches(":popover-open")));
  add(menu,"small","",msg("自定义分区"));
  const storageKey="obsidian-prism.overview.hidden";
  let hidden=new Set();
  try{hidden=new Set(JSON.parse(localStorage.getItem(storageKey)||"[]"))}catch{}
  for(const [key,label] of Object.entries(sections)){
    const option=button(menu,"",msg(label),msg(label),()=>{
      if(hidden.has(key))hidden.delete(key);else hidden.add(key);
      try{localStorage.setItem(storageKey,JSON.stringify([...hidden]))}catch{}
      parts();
    });
    option.dataset.option=key;option.setAttribute("aria-pressed",String(!hidden.has(key)));
  }
  function parts(){
    for(const n of menu.querySelectorAll("[data-option]"))n.setAttribute("aria-pressed",String(!hidden.has(n.dataset.option)));
    for(const n of panel.querySelectorAll("[data-part],[data-route]"))n.hidden=hidden.has(n.dataset.part||n.dataset.route);
    if(hidden.has("progress"))fold.open=true;
    else if(!summary.getClientRects().length&&opened)fold.open=options.expandStats;
  }
  function dismiss(){toggle(false);(topButton||trigger).focus({preventScroll:true})}
  const content = add(panel,"div","op-content");
  navigation(content,()=>toggle(false));
  const meters=mountMeters(card,openStudio);
  let options={}, botSig="", botEpoch=0;
  const sky=add(content,"div","op-sky");
  sky.setAttribute("role","group");sky.setAttribute("aria-label",msg("智能体协作"));
  let queued=false,latest;
  const tracker=requestTracker(undefined,()=>{
    if(queued)return;
    queued=true;
    queueMicrotask(()=>{
      queued=false;
      if(latest&&opened&&!document.hidden)void refreshBots(latest);
    });
  },localChat);
  const fold=add(content,"details","op-fold");
  const summary=add(fold,"summary");
  const title=add(summary,"div","op-progress-title");
  add(title,"small","",msg("任务进度"));
  const arrow=add(title,"i","op-chevron");
  arrow.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9L12 16L19 9"/></svg>';
  const status=add(summary,"div","hs-status");
  const progress=add(summary,"div","op-meter");
  const fill=add(progress,"i");
  progress.setAttribute("aria-hidden","true");
  let mainInfo;
  const brief=add(status,"strong");
  const counts=add(status,"span");
  const transfers=add(fold,"section","hs-transfers");transfers.dataset.part="transfers";
  const bots=document.createElement("section");bots.className="hs-bots";
  const orbit=createOrbit(sky,async key=>{
    if(!await visitBot(key,propsOf)){
      fold.open=true;note.textContent=msg("无法定位此会话");return false;
    }
    return true;
  });
  function showProgress(s,{pending=0,answered,total,settled}={}){
    const current=s.tasks?.find(t=>["working","in_progress"].includes(t.state));
    const failed=s.tasks?.some(t=>t.state==="failed");
    const plan=s.plan||((pending||settled)&&total?[answered,total]:null);
    const done=s.plan&&s.plan[0]===s.plan[1];
    brief.textContent=failed?msg("任务失败"):pending?msg("等待 Bot 回复"):s.working?(current?.label||msg("运行中")):
      done?msg("已完成"):s.plan?(current?.label||msg("待继续")):settled?(answered===total?msg("Bot 已回复"):msg("请求已结束")):msg("暂无任务清单");
    brief.title=brief.textContent;
    counts.textContent=plan?.join(" / ")||(pending?pending+msg(" 项待回复"):s.working?msg("进行中"):msg("空闲"));
    progress.hidden=!plan;
    fill.style.width=plan?100*plan[0]/plan[1]+"%":"0%";
  }
  async function refreshBots(s){
    const epoch=botEpoch,info=mainInfo;
    const rows=await activeBots();
    if(epoch!==botEpoch||!opened||!layer.isConnected||info!==mainInfo)return;
    const state=tracker.read(info,rows);
    showProgress(s,state);
    orbit.update(rows,{...info,requests:state.requests,participants:state.participants},pane.hasAttribute("data-hs-calm"));
    const key=JSON.stringify([rows,state.transfers,state.participants,s.model,s.working,s.botId]);
    if(key===botSig)return;
    botSig=key;
    const names=new Map(rows.map(r=>[r.botId,r.name]));
    names.set("@main",msg("主聊"));
    transfers.replaceChildren();
    if(state.transfers.length)add(transfers,"h4","",msg("派发与回复"));
    for(const t of state.transfers.slice(0,12).sort((a,b)=>Number(b.status==="等待回复")-Number(a.status==="等待回复")||Number(b.from==="@main")-Number(a.from==="@main"))){
      const line=add(transfers,"div","op-pair");
      add(line,"b","",(names.get(t.from)||"Bot")+" → "+(names.get(t.to)||"Bot"));
      add(line,"span","",msg(t.status));
    }
    bots.replaceChildren();
    add(bots,"h4","",msg("模型与 Bot"));
    if(!s.botId){
      const main=add(bots,"div","hs-bot");
      add(main,"b","",msg("主聊"));add(main,"span","",s.working?msg("运行中"):state.participants.includes("@main")?msg("等待回复"):info.unfinished?msg("待继续"):msg("空闲"));add(main,"small","",s.model||msg("模型未标注"));
    }
    for(const r of rows){
      const b=button(bots,"hs-bot","",msg("前往 ")+r.name+msg(" 的会话"),async()=>{
        if(await visitBot(r.key,propsOf)){if(!pinned)toggle(false)}
        else note.textContent=msg("该会话已变化，请从 Orca 的 Bot 列表打开。");
      });
      b.dataset.live=String(r.live);
      add(b,"b","",r.name);
      add(b,"span","",botStatus(r.status)+" ›");
      const label=(s.botId===r.botId?s.model:"")||r.model||r.label;
      add(b,"small","",label);
      b.title=r.name+" · "+label+" · "+r.label;
      b.setAttribute("aria-label",msg("前往 ")+r.name+msg(" 的会话 · ")+label+" · "+botStatus(r.status));
    }
  }
  const body = add(fold,"div","op-summary");
  fold.append(bots);
  const footer = add(fold,"div","op-foot");
  sky.dataset.part="sky";summary.dataset.part="progress";bots.dataset.part="bots";footer.dataset.part="find";
  parts();
  const search = add(footer,"input");
  search.type = "search";
  search.placeholder = msg("查找屏显消息 · 回车跳转");
  search.setAttribute("aria-label",msg("查找已渲染的聊天消息"));
  let index = 0;
  search.addEventListener("input",()=>{index=0; note.textContent=""});
  search.addEventListener("keydown",e=>{
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();
    const query = search.value.trim().toLowerCase();
    if (!query) return;
    const hits = rendered(pane).filter(r=>r.body.toLowerCase().includes(query));
    if (!hits.length) {note.textContent=msg("屏显消息中无匹配");return;}
    const i = index++ % hits.length;
    const {node} = hits[i];
    node.scrollIntoView({block:"center",behavior:"instant"});
    node.animate?.([{backgroundColor:"#4dbfff38"},{backgroundColor:"transparent"}],{duration:900});
    note.textContent = msg("匹配 ")+(i+1)+" / "+hits.length;
  });
  const actions = add(footer,"div","op-actions");
  button(actions,"",msg("回到最新"),msg("滚动到对话末尾"),()=>{
    const scroll = pane.querySelector("[data-native-chat-scroll]");
    if (scroll) scroll.scrollTo({top:scroll.scrollHeight,behavior:options.smooth&&!pane.hasAttribute("data-hs-calm")?"smooth":"instant"});
  });
  button(actions,"",msg("复制 Markdown"),msg("仅复制已渲染的问答文字，不包含工具调用"),async()=>{
    const rows = rendered(pane);
    if (!rows.length) {note.textContent=msg("暂无可复制的屏显问答");return;}
    try {
      await navigator.clipboard.writeText(rows.map(r=>"## "+r.author+"\n\n"+r.body).join("\n\n"));
      note.textContent=msg("已复制 ")+rows.length+msg(" 条屏显问答");
    } catch {note.textContent=msg("无法写入剪贴板");}
  });
  const note = add(footer,"small");
  note.setAttribute("role","status");
  function refresh(){
    if (document.hidden || !card.checkVisibility()) return;
    let s;
    try { s = snapshot(pane,card,false); }
    catch {
      last = "";
      body.textContent = msg("暂时无法读取此会话。");
      brief.textContent=msg("暂时不可用");
      return;
    }
    meters.update(s,options.meters);
    if(!opened)return;
    mainInfo={unfinished:!!(s.plan&&s.plan[0]<s.plan[1]&&!s.tasks?.some(t=>["failed","cancelled","canceled"].includes(t.state))),orbitIds:options.orbitIds,working:s.working,model:s.model,requests:s.requests,lastQuestion:s.lastQuestion,sessionId:s.sessionId,botId:s.botId};
    latest=s;
    void refreshBots(s);
    const sig = JSON.stringify(s);
    if (sig===last) return;
    showProgress(s);
    if(!fold.open) {last=sig;return;}
    const content = document.createDocumentFragment();
    const focused = document.activeElement === body.querySelector(".op-expand");
    const raw=propsOf(pane.querySelector("[data-native-chat-scroll]")).find(p=>Array.isArray(p.session?.messages))?.session;
    s.resources=resources(raw?.messages||[]);
    draw(content,s,!!body.querySelector(".op-task-list.op-all"));
    body.replaceChildren(content);parts();
    if (focused) body.querySelector(".op-expand")?.focus({preventScroll:true});
    last=sig;
  }
  fold.ontoggle=()=>{last="";refresh()};
  function schedule(){
    clearInterval(timer);
    if(opened || options.meters) {
      refresh();
      timer=setInterval(refresh,950);
    }
  }
  function toggle(show) {
    if(!opened && show) fold.open=hidden.has("progress")||options.expandStats;
    opened = enabled && show;
    panel.classList.toggle("op-pinned",pinned);
    trigger.hidden = opened||!!topButton;
    if(topButton){topButton.hidden=!enabled;topButton.setAttribute("aria-pressed",String(opened))}
    if(!opened&&menu.matches(":popover-open"))menu.hidePopover();
    panel.hidden = !opened;
    trigger.setAttribute("aria-expanded",String(opened));
    pin.setAttribute("aria-pressed",String(pinned));
    pin.setAttribute("aria-label",pinned?msg("取消固定概览"):msg("固定概览"));
    pin.title=pin.getAttribute("aria-label");
    // OverviewPinButton, agy-powertools / MIT.
    pin.innerHTML='<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
    pane.classList.toggle("op-reserve",opened && pinned && pane.clientWidth>=840);
    if (!opened) {
      latest=null;tracker.reset();orbit.reset();botSig=""; ++botEpoch; bots.replaceChildren();last = ""; body.replaceChildren(); search.value=""; note.textContent="";
    }
    schedule();
  }
  let hoverTimer;
  trigger.addEventListener("pointerenter",e=>{
    if (e.pointerType==="mouse" && !pinned) hoverTimer=setTimeout(()=>toggle(true),240);
  });
  trigger.addEventListener("pointerleave",()=>clearTimeout(hoverTimer));
  const reserve=()=>{
    pane.classList.toggle("op-reserve",opened&&pinned&&pane.clientWidth>=840);
    if(opened)head.style.paddingRight=12+content.offsetWidth-content.clientWidth+"px";
  };
  const resize = new ResizeObserver(reserve);
  resize.observe(pane);resize.observe(content);
  const events = new AbortController();
  window.addEventListener("resize",reserve,{signal:events.signal});
  pane.addEventListener("pointerdown",e=>{
    if (opened && !pinned && !layer.contains(e.target)) toggle(false);
  },{signal:events.signal});
  pane.addEventListener("keydown",e=>{if (opened && !pinned && e.key==="Escape" && !layer.contains(e.target)) toggle(false)}, {signal:events.signal});
  layer.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!menu.matches(":popover-open")){e.stopPropagation();e.preventDefault();dismiss()}
  });
  return {
    attach(button){
      topButton=button;
      trigger.hidden=opened||!!button;
      if(button){button.hidden=!enabled;button.setAttribute("aria-pressed",String(opened))}
    },
    toggle(){toggle(!opened)},
    read:()=>{const s=snapshot(pane,card,true);if(!options.eventLog)s.events=[];return s},
    enable(value,prefs) {
      if(options.expandStats!==prefs.expandStats) fold.open=prefs.expandStats;
      options={...prefs};
      last="";
      refresh();
      layer.hidden = !value;
      if (enabled===value) {schedule();return;}
      enabled=value;
      toggle(enabled && pinned);
    },
    dispose() {
      ++botEpoch;latest=null;tracker.reset();orbit.dispose();meters.dispose();
      clearTimeout(hoverTimer);
      clearInterval(timer);
      events.abort();
      resize.disconnect();
      pane.classList.remove("op-reserve");
      layer.remove();
    }
  };
}
