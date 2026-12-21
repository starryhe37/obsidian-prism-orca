import {msg,languages} from "./i18n.js";
import {saveAppearance,canRestoreAppearance} from "./workbench.js";
import {activeBots} from "./metrics.js";
import {modelChart,quotaChart} from "./charts.js";
import {landscape,mountForest} from "./forest.js";
import {names,occasion} from "./calendar.js";
import {mountDualMascotStage} from "../panel/mascot-rig.js";
import {dashboard} from "./overview.js";
import {pluginKey,identifyPlugin} from "./host.js";
export const petList=[["crab","c","螃蟹"],["cat","k","猫"],["dragon","d","小龙"],["whale","w","鲸鱼"]];
export const habitats={auto:"随时间轮换",lamp:"台灯",lantern:"灯笼",candle:"蜡烛",campfire:"篝火",crystal:"水晶",starjar:"星星罐",cactus:"仙人掌",hourglass:"沙漏",coffee:"咖啡",books:"书本",vinyl:"唱片机"};
const petSettings={pets:"showMascots",orcaWhale:"orcaWhale",coat:"rainbowCoat",habitats:"showHabitats"};
const presets={
  "完整光效":{mode:"auto",wave:true,waveLevel:"100",edgeGlow:true,compact:false,animation:true},
  "专注编码":{mode:"glow",wave:true,waveLevel:"35",edgeGlow:true,compact:true,animation:true},
  "静默省电":{mode:"off",wave:false,edgeGlow:false,animation:false}
};
const skin=[
  ["外观与版面",[
    ["scheme","Orca 明暗模式","同步 Orca 设置 → 外观。自动模式按操作系统的明暗切换。",{dark:"深色",light:"浅色",system:"系统自动"}],
    ["palette","主题配色方案","选择深空或暖岩会配置 Orca 两套明暗主题、终端与编辑器。自设定只调整聊天与插件界面。",{warm:"Alabaster 暖岩",obsidian:"Obsidian 深空",custom:"自设定"}],
    ["terminalBackgroundOpacity","Orca 背景不透明度","同步 Orca 的窗口背景设置，影响终端和聊天背景。输入框始终保持不透明。"],
    ["paper","背景色"],["ink","前景色"],["highlight","强调色"],
    ["cool","聊天表面质感","为对话区底部叠加柔和的光幕。"],
    ["ambient","环境氛围光浓度","调节对话区底部光幕的浓度。",{"0":"关闭 (0%)","35":"微光 (35%)","70":"柔和 (70%)","100":"标准 (100%)"}],
    ["material","底部光晕","改变聊天区底部柔光的分布。",{soft:"极夜琉纱",halo:"幽邃光晕",plain:"纯色"}],
    ["accent","强调色","输入框、主聊星球和上下文用量条的光色。",{sky:"钴蓝",iris:"鸢尾紫",amber:"琥珀金",mono:"单色"}],
    ["radius","界面圆角","控制输入框和概览面板的轮廓。",{sharp:"利落锐角",balanced:"均衡标准",soft:"柔和圆润"}],
    ["iconScale","图标大小","调整导航、工具栏、概览与菜单的图标和点击范围。",{normal:"默认",large:"稍大"}],
    ["sidebar","侧栏高亮","项目和 Bot 使用简洁的单色高光。"],
    ["chatFont","聊天字体","",{host:"跟随 Orca",system:"系统字体",yahei:"微软雅黑"}],
    ["compact","紧凑聊天行距"],["font","代码字体","仅更改聊天中的代码片段。",{host:"跟随 Orca",cascadia:"Cascadia",mono:"等宽"}],
    ["ligatures","代码连字"]
  ]],
  ["交互与动效",[
    ["mode","输入框光效","选择鼠标悬停、环绕或静态描边。",{auto:"悬停",orbit:"环绕",glow:"泛光",off:"关闭"}],
    ["wave","字符水波","在整块聊天画布上移动或点击。"],
    ["waveLevel","字符水波亮度","调整字符和点击波纹的浓度。",{"35":"微光 35%","70":"柔和 70%","100":"标准 100%"}],
    ["reduceVisualEffects","Orca 减少视觉效果","同步系统外观设置。开启后优先减少动效。"],
    ["animation","动态效果","关闭后停止聊天水波运动、环绕与桌宠动画。系统减少动画优先。"],
    ["smooth","平滑回到最新消息"],["edgeGlow","靠近侧栏时亮起"]
  ]],
  ["节日氛围",[["season","四季与节日森林","装饰仅沿输入框上沿显示。悬停时飘落，移开后停止。按本地日期自动换装。"]]],
  ["聊天桌宠",[["pets","显示桌宠","在输入框上方显示已选择的成员。"],["habitats","栖息地摆件"],["habitat","聊天栖息地","选择桌宠身边的摆件，或根据时间轮换。",habitats],["orcaWhale","虎鲸配色"],["coat","彩虹披风"]]]
];
const tools=[["工具设置",[
  ["overview","右侧概览","简略时只显示任务进度，展开可查看本机 Bot。"],
  ["expandStats","默认展开详情"],["meters","输入框状态栏","上下文和输出速率。"],
  ["eventLog","会话事件","仅在本机展示已加载的消息和工具事件。"]
]]];
const powerKeys=new Set(["language","edgeGlow","overview","expandStats","eventLog"]);
function el(parent,tag,cls,text){
  const node=document.createElement(tag);
  node.className=cls;
  if(text!=null)node.textContent=text;
  if(tag==="button")node.type="button";
  parent.append(node);return node;
}
function btn(parent,text,click,cls=""){
  const b=el(parent,"button",cls,text);b.onclick=click;return b;
}
export function mountStudio({prefs,apply,read}){
  const abort=new AbortController(),signal=abort.signal;
  let rail,section="工具",folder="全部",timer,prior,host,last="",busy=false;
  const page=el(document.body,"section","hs-studio");
  page.hidden=true;
  page.dataset.nativeChatTypingRedirectIgnore="true";
  page.setAttribute("aria-label","Obsidian Prism × PowerTools");
  page.dataset.paintsOverNativeViews="";
  const inner=el(page,"div","hs-inner");
  const head=el(inner,"header","hs-header");
  el(head,"div","hs-brand","✦");
  el(head,"h2","","Obsidian Prism × PowerTools");
  const picker=el(head,"label","hs-language");
  el(picker,"span","",msg("语言"));
  const lang=el(picker,"select","");
  lang.setAttribute("aria-label",msg("语言"));
  for(const [id,label] of Object.entries(languages))lang.add(new Option(id==="auto"?msg("跟随 Orca"):label,id));
  lang.value=prefs.language;
  lang.onchange=async()=>{
    lang.disabled=true;
    await save({language:lang.value});
    lang.value=prefs.language;
    lang.disabled=false;
  };
  const switcher=el(head,"div","hs-segments");
  const toggle=["工具","美化"].map(name=>btn(switcher,msg(name),()=>choose(name)));
  const closeBtn=btn(head,"×",close,"hs-close");
  closeBtn.setAttribute("aria-label",msg("关闭 Obsidian Prism × PowerTools"));
  const notice=el(inner,"div","hs-notice");
  notice.setAttribute("role","status");
  const report=dashboard(inner);
  const config=el(inner,"div","hs-config");
  const empty=el(inner,"p","hs-empty",msg("打开一个聊天会话后可查看统计。"));
  const settingsBtn=btn(report.page.querySelector(".op-pages"),msg("设置"),()=>choose("工具","设置"));
  function ensureRail(){
    if(rail?.isConnected)return;
    const anchor=document.querySelector('[data-app-rail-item="plugins"]')||
      document.querySelector('[data-app-rail-item="workspaces"]');
    if(!anchor)return;
    rail=document.createElement("button");
    rail.type="button";rail.className="hs-rail";
    rail.title=msg("Obsidian Prism × PowerTools · 工具与美化");
    rail.setAttribute("aria-label","Obsidian Prism × PowerTools");
    rail.setAttribute("aria-pressed",String(!page.hidden));
    rail.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/></svg>';
    // Use the same live theme tokens as the unselected native rail icons.
    rail.classList.add("text-muted-foreground");
    rail.onclick=()=>page.hidden?open():close();
    anchor.after(rail);
  }
  const levels=new Map();
  function enhancePicker(){
    for(const [slider,entry] of levels){
      if(slider.isConnected&&slider.contains(entry.thumb))continue;
      entry.remove();levels.delete(slider);
    }
    for(const thumb of document.querySelectorAll("[data-effort-thumb]")){
      const slider=thumb.closest('[role="slider"]'),line=slider?.parentElement;
      if(!line||levels.has(slider))continue;
      line.classList.add("hs-effort");
      const heading=el(line,"div","hs-effort-label",msg("推理等级"));
      const level=el(heading,"strong","");
      const fill=el(slider,"span","hs-effort-fill");
      fill.setAttribute("aria-hidden","true");
      for(let i=0;i<32;i++){
        const star=el(fill,"i","");
        star.style.cssText="left:"+((i*61.803)%100)+"%;top:"+(8+((Math.sin((i+1)*74.2)+1)*195.6)%82)+"%;animation-delay:"+(-i*.67)+"s;animation-duration:"+(2.5+i%6*.6)+"s";
      }
      function sync(){
        const min=Number(slider.ariaValueMin??0),max=Number(slider.ariaValueMax??1);
        const ratio=Math.max(0,Math.min(1,(Number(slider.ariaValueNow)-min)/(max-min||1)));
        level.textContent=slider.getAttribute("aria-valuetext")||slider.title||String(slider.ariaValueNow??"");
        slider.style.setProperty("--effort",String(ratio));
        line.dataset.grade=ratio>=.99?"max":ratio>.5?"high":"low";
      }
      const motion=new MutationObserver(sync);
      motion.observe(slider,{attributes:true,attributeFilter:["aria-valuenow","aria-valuetext","aria-valuemin","aria-valuemax","title"]});
      sync();
      const usage=document.createElement("button");
      usage.type="button";usage.className="op-usage-link";
      usage.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M20 11a9 9 0 0 1 0 8H4A9 9 0 0 1 15 6M12 14l7-8"/><circle cx="12" cy="14" r="1.4"/></svg>'+msg("查看用量明细")+'<span>›</span>';
      const flyout=el(line,"div","hs-usage-flyout");
      flyout.popover="manual";flyout.setAttribute("role","dialog");flyout.setAttribute("aria-label",msg("用量"));
      usage.setAttribute("aria-haspopup","dialog");usage.setAttribute("aria-expanded","false");
      let timeout;
      function hide(){
        clearTimeout(timeout);
        if(flyout.matches(":popover-open"))flyout.hidePopover();
        usage.setAttribute("aria-expanded","false");
      }
      function position(){
        const r=usage.getBoundingClientRect(), width=flyout.offsetWidth;
        const shell=usage.closest("[data-agent-launch-picker],[role=menu]")?.getBoundingClientRect();
        if(shell&&shell.width<innerWidth*.8){r.x=shell.x;r.width=shell.width}
        const x=r.right+width+18<=innerWidth?r.right+12:r.left>=width+18?r.left-width-12:Math.max(6,Math.min(r.left,innerWidth-width-6));
        flyout.style.left=x+"px";
        flyout.style.top=Math.max(6,Math.min(innerHeight-flyout.offsetHeight-8,r.bottom-flyout.offsetHeight))+"px";
      }
      function show(){
        clearTimeout(timeout);
        if(!flyout.isConnected||flyout.matches(":popover-open"))return;
        flyout.replaceChildren();
        el(flyout,"div","hs-caption",msg("用量"));
        const quotas=el(flyout,"div","hs-quotas");
        el(flyout,"strong","hs-quota-title",msg("按模型统计 · 当前会话"));
        const snapshot=read();
        if(snapshot)modelChart(flyout,snapshot,true);
        else el(flyout,"p","",msg("暂无会话用量"));
        btn(flyout,msg("打开完整统计  ›"),()=>{
          hide();document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));open("用量明细");
        },"hs-detail");
        flyout.showPopover();position();usage.setAttribute("aria-expanded","true");
        Promise.resolve().then(()=>window.api?.rateLimits?.get?.()).then(limits=>{
          if(quotas.isConnected&&flyout.matches(":popover-open")){quotaChart(quotas,limits);position()}
        }).catch(()=>{});
      }
      function later(){clearTimeout(timeout);timeout=setTimeout(()=>{if(!flyout.matches(":hover,:focus-within")&&!usage.matches(":hover"))hide()},220)}
      usage.onpointerenter=()=>{clearTimeout(timeout);timeout=setTimeout(show,160)};
      usage.onpointerleave=flyout.onpointerleave=later;
      flyout.onpointerenter=()=>clearTimeout(timeout);
      usage.onkeydown=e=>{if(e.key==="ArrowRight"){e.preventDefault();show();flyout.querySelector("button").focus()}};
      flyout.onkeydown=e=>{if(["ArrowLeft","Escape"].includes(e.key)){e.stopPropagation();e.preventDefault();hide();usage.focus()}};
      levels.set(slider,{thumb,remove(){
        hide();flyout.remove();
        motion.disconnect();line.classList.remove("hs-effort");delete line.dataset.grade;
        slider.style.removeProperty("--effort");fill.remove();heading.remove();usage.remove();
      }});
      usage.onclick=e=>{e.stopPropagation();show()};
      line.append(usage);
    }
  }
  function markSettings(){
    for(const label of document.querySelectorAll("[data-stacked] label[for]")){
      if(!["Appearance · Theme preset","皮肤 · 当前主题预设"].includes(label.textContent))continue;
      const list=label.closest("[data-stacked]").parentElement?.parentElement;
      if(!list || !["Power Tools · Overview","Power Tools · 右侧概览"].some(title=>list.textContent.includes(title)))continue;
      const shell=list.parentElement;
      (shell && shell.querySelectorAll("[data-stacked]").length===list.querySelectorAll("[data-stacked]").length &&
        !shell.querySelector('img,video,[role="switch"][aria-label*="Horizon"]') ?shell:list).setAttribute("data-hs-settings","");
    }
  }
  function refresh(){
    if(page.hidden||section!=="工具"||folder==="设置"||document.hidden)return;
    let s;
    try{s=read()}catch{}
    empty.hidden=!!s;
    report.page.classList.toggle("hs-empty-report",!s);
    const sig=JSON.stringify(s)||"";
    if(sig===last)return;
    last=sig;
    if(s)report.update(s,prefs.eventLog);
    else report.reset();
  }
  async function fetchSettings(){
    try{
      await identifyPlugin();
      host=await window.api?.plugins?.getSettings?.({pluginKey});
    }catch{host=null}
    if(!page.hidden&&!config.hidden&&!busy)drawSettings();
  }
  async function save(changes){
    if(busy)return;
    busy=true;notice.textContent="";
    const title=document.activeElement?.getAttribute("aria-label");
    try{
      // The header is available on the initial report before any settings page opens.
      // Read the active installation before writing so the next poll cannot revert it.
      if(!host?.values && window.api?.plugins?.getSettings &&
          Object.keys(changes).some(k=>powerKeys.has(k)||petSettings[k]||k.startsWith("host:"))){
        await fetchSettings();
      }
      const patch={};
      if(window.api?.plugins?.listThemes&&("restore" in changes||"scheme" in changes||"terminalBackgroundOpacity" in changes||"reduceVisualEffects" in changes||changes.palette&&changes.palette!=="custom")){
        const current=await saveAppearance(changes);
        // A native settings event may already have applied a different day/night slot.
        if(prefs.palette==="custom"&&!changes.palette&&!changes.restore)delete current.palette;
        Object.assign(patch,current);
      }else if("scheme" in changes){
        changes.base=changes.scheme==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):changes.scheme;
      }
      if(host?.values)for(const [k,v] of Object.entries(changes)){
        if(petSettings[k])changes["host:"+petSettings[k]]=v;
      }
      for(const [k,v]of Object.entries(changes)){
        const name=k.replace(/^host:/,"");
        if(k.startsWith("host:")||powerKeys.has(k)&&host?.values){
          const result=await window.api.plugins.setSetting({pluginKey,key:name,value:v});
          if(!result?.ok)throw Error(msg("未能保存这项设置，请检查本地插件状态。"));
          host.values[name]=v;
        }
        if(!k.startsWith("host:")&&k!=="restore"&&!(k in patch))patch[k]=v;
      }
      apply(patch);
    }catch(e){notice.textContent=e.message}
    finally{
      busy=false;
      if(!page.hidden&&!config.hidden){
        drawSettings();
        if(title)Array.from(config.querySelectorAll("[aria-label]")).find(el=>el.getAttribute("aria-label")===title)?.focus({preventScroll:true});
      }
    }
  }
  let preview,rig,previewId="auto";
  function clearPreview(){
    preview?.dispose();preview=null;
    rig?.destroy();rig=null;
  }
  function showForest(block){
    const pick=el(block,"div","hs-setting");
    const tip=el(pick,"b","",msg("场景预览"));
    const select=el(pick,"select","");
    select.setAttribute("aria-label",msg("预览节日与季节"));
    for(const [id,label] of Object.entries({auto:msg("今天 · ")+msg(names[occasion()]),...names}))select.add(new Option(msg(label),id));
    select.value=previewId;
    preview=mountForest(block,true);
    const seasons=el(block,"div","hs-seasons");
    for(const id of Object.keys(names)){
      const button=el(seasons,"button","");
      button.type="button";button.dataset.scene=id;
      const canvas=el(button,"canvas","");
      canvas.width=360;canvas.height=132;
      const c=canvas.getContext("2d");c.scale(2,2);
      // Draw at the same height as a real composer, with a narrower meadow.
      c.scale(.75,.75);landscape(c,240,88,id);
      el(button,"span","",msg(names[id]));
      button.onclick=()=>{select.value=id;update()};
    }
    function update(){
      for(const b of seasons.children)b.setAttribute("aria-pressed",String(b.dataset.scene===select.value));
      previewId=select.value;
      tip.textContent=previewId==="auto"?msg("悬停预览 · 今天"):msg("悬停预览 · 不影响聊天");
      preview.update(previewId,!prefs.animation||matchMedia("(prefers-reduced-motion: reduce)").matches);
    }
    select.onchange=update;update();
  }
  function showRig(block){
    const ids=petList.filter(([k])=>prefs[k]).map(([,id])=>id+"1");
    const stage=el(block,"div","hs-cast");
    el(stage,"small","",prefs.pets?msg("栖息地预览　·　点一下跳跃，拖动抛起"):msg("桌宠已隐藏，选择成员即可上阵"));
    if(ids.length&&prefs.pets){
      if(prefs.season){
        const strip=el(stage,"canvas","hs-cast-ground");strip.width=1800;strip.height=160;
        const context=strip.getContext("2d");context.scale(2,2);landscape(context,900,80,occasion());
      }
      const actors=el(stage,"div","op-actors");
      rig=mountDualMascotStage(actors,{mascot:"r:"+ids.join(","),tapJump:true,showHabitats:prefs.habitats,orcaWhale:prefs.orcaWhale,
        reducedMotion:!prefs.animation||matchMedia("(prefers-reduced-motion: reduce)").matches,
        storage:{getItem:()=>null,setItem:()=>{}}});
      rig.setChromaticCoat(prefs.coat);
      rig.setHabitatPreview(prefs.habitat);
    }
    const roster=el(block,"div","hs-roster");
    el(roster,"b","",msg("上阵桌宠"));
    for(const [key,id,label] of petList){
      const on=prefs[key]&&prefs.pets;
      const button=btn(roster,(on?"✓  ":"＋  ")+msg(label),()=>{
        const selected=petList.filter(([k])=>k===key?!on:prefs.pets&&prefs[k]);
        const patch={pets:!!selected.length};
        if(selected.length){
          for(const [k] of petList)patch[k]=selected.some(([name])=>name===k);
          if(host?.values)patch["host:activeMascots"]=selected.map(([,key])=>key).join(",");
        }
        save(patch);
      });
      button.setAttribute("aria-label",msg("上阵 · ")+msg(label));
      button.setAttribute("aria-pressed",String(on));
    }
  }
  function drawSettings(){
    clearPreview();
    config.replaceChildren();
    const isSkin=section==="美化";
    const groups=isSkin?[...skin]:[...tools];
    const rows=host?.settings?.filter(s=>!powerKeys.has(s.key))||[];
    if(rows.length){
      const group=(title,filter)=>{
        const items=rows.filter(filter).map(s=>["host:"+s.key,"跟随 Orca 更新","仅在已安装聊天增强时检查新版兼容性。",
          s.enum?Object.fromEntries(s.enum.map((v,i)=>[v,s.enumLabels?.[i]||v])):null]);
        if(items.length)groups.push([title,items]);
      };
            group("配置与更新",s=>s.key==="followUpdates");
    }
    if(isSkin){
      const presetsRow=el(config,"div","hs-preset");
      el(presetsRow,"b","",msg("场景预设"));
      for(const [label,values]of Object.entries(presets)){
        const item=btn(presetsRow,msg(label),()=>save(values));
        item.setAttribute("aria-pressed",String(Object.entries(values).every(([k,v])=>prefs[k]===v)));
      }
    }
    if(isSkin&&canRestoreAppearance())btn(config.querySelector(".hs-preset"),msg("还原本次外观修改"),()=>save({restore:true}));
    const tabs=el(config,"div","hs-categories");
    if(isSkin)for(const name of ["全部",...groups.map(([name])=>name)]){
      const tab=btn(tabs,msg(name),()=>{folder=name;drawSettings()});
      tab.setAttribute("aria-pressed",String(folder===name));
    }
    else btn(tabs,msg("‹  返回概览"),()=>choose("工具"));
    for(const [group,items]of groups){
      if(isSkin&&folder!=="全部"&&group!==folder)continue;
      el(config,"h3","",msg(group));
      const block=el(config,"div","hs-block");
      if(group==="节日氛围")showForest(block);
      if(group==="聊天桌宠")showRig(block);
      for(const [key,title,hint,options] of items){
        const color=["paper","ink","highlight"].includes(key);
        if(key==="habitat"&&!prefs.habitats)continue;
        if(color&&prefs.palette!=="custom"||key==="accent"&&prefs.palette==="custom")continue;
        const name=key.replace(/^host:/,"");
        const val=key.startsWith("host:")?(host.values[name]??rows.find(s=>s.key===name)?.default):prefs[key];
        const row=el(block,"div","hs-setting");
        const label=el(row,"div","");
        el(label,"b","",msg(title));
        if(hint)el(label,"small","",msg(hint));
        if(key==="terminalBackgroundOpacity"){
          const control=el(row,"div","hs-segments hs-opacity");
          const slider=el(control,"input","");
          slider.type="range";slider.min="0";slider.max="100";slider.step="1";slider.value=String(Math.round((val??1)*100));
          slider.setAttribute("aria-label",msg(title));
          const amount=el(control,"output","");
          slider.oninput=()=>{amount.textContent=slider.value+"%";slider.setAttribute("aria-valuetext",amount.textContent)};
          slider.oninput();
          slider.onchange=()=>save({[key]:Number(slider.value)/100});
        }else if(color){
          const control=el(row,"div","hs-segments");
          el(control,"span","",val);
          const input=el(control,"input","");input.type="color";input.value=val;
          input.setAttribute("aria-label",msg(title));
          input.onchange=()=>save({[key]:input.value});
        }else if(options && Object.keys(options).length>4){
          const input=el(row,"select","");
          input.setAttribute("aria-label",msg(title));
          for(const [value,text]of Object.entries(options))input.add(new Option(msg(text),value));
          input.value=val;input.onchange=()=>save({[key]:input.value});
        }else if(options){
          const control=el(row,"div","hs-segments");
          for(const [value,label]of Object.entries(options)){
            const option=btn(control,msg(label),()=>save({[key]:value}));
            if(key==="accent")option.dataset.tone=value;
            option.setAttribute("aria-label",msg(title)+" · "+msg(label));
            option.setAttribute("aria-pressed",String(value===val));
          }
        }else{
          const input=btn(row,"",()=>save({[key]:!val}),"hs-switch");
          input.setAttribute("aria-label",msg(title));
          input.setAttribute("role","switch");
          input.setAttribute("aria-checked",String(!!val));
        }
      }
    }
    if(!isSkin){
      el(config,"h3","",msg("协作星图"));
      const choices=el(config,"div","hs-block hs-roster");
      el(choices,"small","",msg("最多选 10 个 Bot。留空自动显示，最多 5 颗星球同时运行。"));
      const auto=btn(choices,msg("自动"),()=>save({orbitIds:[]}));
      auto.setAttribute("aria-pressed",String(!prefs.orbitIds.length));
      activeBots().then(rows=>{
        if(!choices.isConnected)return;
        const names=new Map(rows.map(r=>[r.botId,r.name]));
        for(const id of prefs.orbitIds)if(!names.has(id))names.set(id,msg("已离线 · ")+id.slice(-5));
        for(const [id,name] of names){
          const on=prefs.orbitIds.includes(id);
          const option=btn(choices,name,()=>save({orbitIds:on?prefs.orbitIds.filter(v=>v!==id):[...prefs.orbitIds,id]}));
          option.disabled=!on&&prefs.orbitIds.length>=10;
          option.setAttribute("aria-pressed",String(on));
        }
      });
    }
    el(config,"small","hs-about","Obsidian Prism × PowerTools   /   GPL-3.0   ·   RMvdesi / Obsidian Prism + WhiteBr1ck / agy-powertools");
  }
  function choose(name,tab="概览"){
    clearPreview();section=name;folder=name==="美化"?"全部":tab;
    toggle.forEach((b,i)=>b.setAttribute("aria-pressed",String(["工具","美化"][i]===section)));
    report.page.hidden=name==="美化"||tab==="设置";
    config.hidden=!report.page.hidden;empty.hidden=true;
    notice.textContent="";page.scrollTop=0;
    if(config.hidden){config.replaceChildren();last="";report.select(tab);refresh()}
    else {drawSettings();void fetchSettings()}
  }
  function close(){
    clearPreview();clearInterval(timer);report.reset();last="";
    page.hidden=true;config.replaceChildren();
    rail?.setAttribute("aria-pressed","false");
    if(prior?.isConnected)prior.focus({preventScroll:true});
  }
  function open(tab="概览"){
    if(page.hidden)prior=document.activeElement;
    page.hidden=false;
    const edge=rail?.getBoundingClientRect().right;
    page.style.left=edge>0&&edge<160?Math.round(edge+6)+"px":"0px";
    rail?.setAttribute("aria-pressed","true");
    choose(tab==="美化"?"美化":"工具",tab==="美化"?"全部":tab);
    clearInterval(timer);timer=setInterval(refresh,1500);
    toggle[section==="美化"?1:0].focus({preventScroll:true});
  }
  document.addEventListener("keydown",e=>{
    if(page.hidden)return;
    if(e.key==="Escape"){e.stopPropagation();e.preventDefault();close()}
  },{capture:true,signal});
  document.addEventListener("pointerdown",e=>{
    if(!page.hidden&&!page.contains(e.target)&&!rail?.contains(e.target))close()
  },{signal,capture:true});
  const observer=new MutationObserver(records=>{
    if(!rail?.isConnected)ensureRail();
    if([...levels.keys()].some(n=>!n.isConnected)||records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&(n.matches("[data-effort-thumb]")||n.querySelector("[data-effort-thumb]")))))enhancePicker();
    if(records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&(n.matches("[data-stacked]")||n.querySelector("[data-stacked]")))))markSettings();
  });
  observer.observe(document.body,{childList:true,subtree:true});
  ensureRail();markSettings();enhancePicker();
  return {open,syncLanguage(){if(!busy)lang.value=prefs.language},currentTab(){return page.hidden?null:section==="美化"?section:config.hidden?report.current:"设置"},refreshAppearance(){if(!busy&&!page.hidden&&!config.hidden&&section==="美化")drawSettings()},dispose(){for(const entry of levels.values())entry.remove();levels.clear();clearPreview();clearInterval(timer);abort.abort();observer.disconnect();page.remove();rail?.remove();document.querySelectorAll('.op-usage-link').forEach(n=>n.remove());document.querySelectorAll("[data-hs-settings]").forEach(n=>n.removeAttribute("data-hs-settings"))}};
}
