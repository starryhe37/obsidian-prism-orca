// Optional visual regression. Run with a local Chrome or Edge via CHROME_PATH.
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

const chrome=process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe";
const dir=mkdtempSync(join(tmpdir(),"orca-corner-"));
const read=name=>readFileSync(new URL("../native/"+name,import.meta.url),"utf8");
const page=join(dir,"check.html");
function run(html,...args){
  writeFileSync(page,html);
  return execFileSync(chrome,["--headless=new","--no-first-run","--disable-background-networking",
    "--user-data-dir="+join(dir,"profile"),"--window-size=480,360","--virtual-time-budget=700",
    ...args,pathToFileURL(page).href],{windowsHide:true,stdio:["ignore","pipe","pipe"],timeout:30000}).toString();
}
const fixture=`<!doctype html><html data-hs-icons=large data-hs-palette=obsidian data-hs-base=dark>
<style>${read("chat.css")}
html{background:#0b0b0e}body{margin:0}
section{box-sizing:border-box;position:fixed;width:200px;height:120px;overflow:auto}
</style><body>
<section data-slot=hover-card-content style="left:32px;top:32px"></section>
<section data-slot=dropdown-menu-content style="left:248px;top:32px"></section>
<section data-slot=dialog-content style="left:32px;top:168px"></section>
<section data-slot=popover-content style="left:248px;top:168px"></section>
<script type=module>
${read("workbench.js").replace('"./i18n.js"',JSON.stringify("data:text/javascript;base64,"+Buffer.from(read("i18n.js").replace('"./messages.js"',JSON.stringify("data:text/javascript;base64,"+Buffer.from(read("messages.js")).toString("base64")))).toString("base64"))).replace('"./host.js"',JSON.stringify("data:text/javascript;base64,"+Buffer.from(read("host.js")).toString("base64")))}
window.requestAnimationFrame=fn=>setTimeout(fn,16);
bindEdges();
document.body.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:240,clientY:160}));
</script>`;

// Measure the brightest physical pixel along each normal to the quarter arc.
// At fractional scaling a one-pixel stroke can be split between adjacent pixels.
function measure(img){
  const canvas=document.createElement("canvas");
  canvas.width=img.width;canvas.height=img.height;
  const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
  const data=ctx.getImageData(0,0,img.width,img.height).data,scale=img.width/480;
  const pixel=(x,y)=>data[4*(Math.floor(y*scale)*img.width+Math.floor(x*scale))];
  const results=[];
  for(const dx of [-1,1])for(const dy of [-1,1]){
    const r=dx===1&&dy===-1?10:14;
    const x=240+dx*(8+r),y=160+dy*(8+r);
    const peaks=[];
    for(let i=0;i<=36;i++){
      const a=Math.PI*i/72;
      let peak=0;
      for(let d=r-2;d<=r+.5;d+=.08)peak=Math.max(peak,pixel(x-dx*Math.cos(a)*d,y-dy*Math.sin(a)*d));
      peaks.push(peak);
    }
    results.push([Math.min(...peaks),Math.max(...peaks),pixel(x,y),pixel(x-dx*r,y-dy*r)]);
  }
  return results;
}
try{
  const checks=[];
  for(const [dpr,fallback] of [[1],[1.25],[1.5],[2],[1.5,true]]){
    const file=join(dir,"rim.png");
    const pageStyle=fallback?fixture.replace("@supports (background-clip:border-area)","@supports (background-clip:unsupported)"):fixture;
    run(pageStyle,"--force-device-scale-factor="+dpr,"--screenshot="+file);
    const png=readFileSync(file);
    assert.equal(png.readUInt32BE(16),480*dpr);
    checks.push([fallback?"1.5 (fallback)":dpr,png.toString("base64")]);
  }
  const html='<body>'+checks.map(([,data])=>'<img src="data:image/png;base64,'+data+'">').join("")+
    '<script>'+measure.toString()+';window.onload=()=>document.body.textContent=JSON.stringify(Array.from(document.images,measure))</script>';
  const dump=run(html,"--dump-dom");
  const rows=JSON.parse(dump.match(/<body>(\[.*?\])<\/body>/s)[1]);
  assert.equal(rows.length,checks.length);
  rows.forEach((corners,index)=>{
    console.log("DPR",checks[index][0],"[arc min, arc max, inside, outside]",JSON.stringify(corners));
    assert.equal(corners.length,4);
    for(const [min,max,inside,outside]of corners){
      assert.ok(min>inside+32&&min>=max*.32&&max>95,"gap or dim rim");
      assert.ok(inside<46&&outside<35,"glow escaped the rim");
    }
  });
}finally{
  rmSync(dir,{recursive:true,force:true,maxRetries:4});
}
