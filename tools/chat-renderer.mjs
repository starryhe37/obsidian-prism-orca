// Local, reversible installation of the Prism chat UI. No changes to app.asar or executable.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
const digest = value => createHash("sha256").update(value).digest("hex");

// Inspect the assets reachable from Orca's own entry points. A stale chunk in
// assets/ must not make an incompatible update look compatible.
export function compatibleBuild(renderer, html) {
  const info = JSON.parse(fs.readFileSync(path.join(renderer,"../package.json"),"utf8"));
  const release = /^1\.(\d+)\.(\d+)$/.exec(info.version);
  if (info.name !== "orca-compiled-output" || !release || +release[1]<4 ||
      (+release[1]===4 && +release[2]<314))
    throw Error("Expected Orca Windows 1.4.314 or a compatible stable 1.x build");
  const assets = path.join(renderer,"assets");
  if (fs.realpathSync(assets)!==assets) throw Error("Unexpected renderer assets link");
  const pending = new Set([...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']\.\/assets\/([\w.-]+\.js)["']/gi)].map(m=>m[1]));
  const found = {};
  let composer=false,scroll=false;
  const seen = new Set();
  while (pending.size && seen.size<3000) {
    const names=[...pending].sort((a,b)=>rank(a)-rank(b));
    pending.clear();
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const file=path.join(assets,name);
      if (!fs.existsSync(file) || fs.realpathSync(file)!==file || !fs.statSync(file).isFile()) continue;
      const code=fs.readFileSync(file,"utf8");
      if (code.includes("native-chat-composer-card") ||
          ["data-native-chat-composer-scope","border-chat-composer-border","bg-chat-composer-surface"].every(k=>code.includes(k))) composer=true;
      if (/["'\x60]data-native-chat-scroll["'\x60]\s*:/.test(code) && code.includes("overflow-y-auto")) scroll=true;
      if (!found.client && ["setRightSidebarTab","setRightSidebarOpen","updateSettings"].every(k=>code.includes(k))) found.client=name;
      if (/^bot-session-open[-.]/.test(name) && code.includes("structuredSession") && code.includes("folderWorkspaceId")) found.bot=name;
      if (found.client && composer && scroll && found.bot) break;
      for (const m of code.matchAll(/["'\x60]\.\/([\w.-]+\.js)["'\x60]/g)) if (!seen.has(m[1])) pending.add(m[1]);
    }
    if (found.client && composer && scroll && found.bot) break;
  }
  const missing=[!composer&&"composer",!scroll&&"chat scroller",!found.client&&"workspace store"].filter(Boolean);
  if(missing.length) throw Error("Unsupported Orca renderer: missing "+missing.join(", ")+". No files changed.");
  return { version:info.version, assets:found };
  function rank(name) {
    return /^(index-|client-|NativeChatComposer-|structured-agent-session-|bot-session-open-)/.test(name)?0:1;
  }
}

const payload = ["native/i18n.js", "native/messages.js", "native/chat.js", "native/host.js", "native/chat.css", "native/overview.js", "native/studio.js", "native/metrics.js", "native/calendar.js", "native/forest.js", "native/orbit.js", "native/charts.js", "native/workbench.js", "panel/mascot-rig.js", "panel/prism-ripple.js", "LICENSE", "THIRD_PARTY_NOTICES.md"];
const project=fs.realpathSync(path.resolve(import.meta.dirname,".."));
const trackingFile=path.join(project,".horizon-local","follow.json");
function fingerprint(){
  const hash=createHash("sha256");
  for(const name of [...payload,"tools/chat-renderer.mjs"]) hash.update(digest(fs.readFileSync(path.join(project,name))));
  return hash.digest("hex");
}
// Opt-in is scoped to one local project, Orca installation and set of reviewed assets.
// Keep the receipt outside Orca's install directory, which an update can replace.
export function rememberInstall(root,version,file=trackingFile){
  if(!file) throw Error("Cannot locate the per-user settings folder");
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+"."+randomUUID()+".tmp";
  try {
    fs.writeFileSync(tmp,JSON.stringify({project,root:fs.realpathSync(root),version,hash:fingerprint()}),{flag:"wx"});
    fs.renameSync(tmp,file);
  } finally {if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
}
export function forgetInstall(root,file=trackingFile){
  if(!file || !fs.existsSync(file)) return;
  const saved=JSON.parse(fs.readFileSync(file,"utf8"));
  if(saved.root===fs.realpathSync(root)) fs.unlinkSync(file);
}
export function followUpdate(file=trackingFile){
  if (!file || !fs.existsSync(file)) return "unregistered";
  const saved=JSON.parse(fs.readFileSync(file,"utf8"));
  if(saved.project!==project || saved.root!==fs.realpathSync(saved.root)) return "different installation";
  if(fingerprint()!==saved.hash) throw Error("Local enhancement changed. Run Install.cmd to review and install it.");
  const result=changeRenderer("install",saved.root,false,true);
  if(!result.changed && result.version===saved.version) return "current "+result.version;
  rememberInstall(saved.root,result.version,file);
  return "restored "+result.version;
}
export function requireExternalProject(base, dir=project) {
  const rel=path.relative(base,dir);
  if (!rel || (!path.isAbsolute(rel) && rel!==".." && !rel.startsWith(".."+path.sep)))
    throw Error("Move the plugin outside the Orca installation folder first. The updater can delete that entire folder, including workspaces.");
}
export function changeRenderer(action, root, source = false, automatic = false) {
  if (!["install","remove","status"].includes(action) || !root) throw Error("Usage: node tools/chat-renderer.mjs install|remove|status <Orca directory> [--source]");
  const base = fs.realpathSync(root);
  if (!source && action==="install") requireExternalProject(base);
  const renderer = path.join(base, source ? "src/renderer" : "resources/app.asar.unpacked/out/renderer");
  const index = path.join(renderer,"index.html");
  const target = path.join(source ? renderer : path.join(base,"resources"), "obsidian-prism-chat");
  const backup = path.join(target, "index.original.html");
  const receipt = path.join(target,"installed.json");
  const url = (source ? "./" : "../../../") + "obsidian-prism-chat/native/";
  const marker = "<!-- Obsidian Prism chat -->";
  const tags = marker + '\n    <link rel="stylesheet" href="'+url+'chat.css">\n    <script type="module" src="'+url+'chat.js"></script>\n  ';
  if (fs.realpathSync(index) !== index || !fs.statSync(index).isFile()) throw Error("Unexpected renderer link");
  const html = fs.readFileSync(index,"utf8");
  const installed = html.includes(tags);
  if (action === "status") return {installed, index};
  if (installed !== html.includes(marker) || !html.includes("</head>")) throw Error("Unexpected renderer markup");
  if (fs.existsSync(target) && (fs.realpathSync(target) !== target || !fs.existsSync(backup))) throw Error("Foreign destination; leaving it untouched");
  // Packaged Electron may read only the original asset length. Reclaim space
  // from indentation between preload tags. Preserve all original tags and CSP.
  function render(original) {
    const withTags = original.replace("</head>",tags+"</head>");
    if (source) return withTags;
    const compact = withTags.replace(/>\s+<link rel="modulepreload"/g, '><link rel="modulepreload"');
    const room = Buffer.byteLength(original) - Buffer.byteLength(compact);
    if (room < 0) throw Error("Not enough space in the packaged renderer; use --source");
    return compact + " ".repeat(room);
  }
  const original = installed ? fs.readFileSync(backup,"utf8") : html;
  const result = render(original);
  if (installed && result !== html) throw Error("Renderer changed since installation; no files overwritten");
  let changed=false;
  const atomic = (file, data) => {
    if (fs.existsSync(file) && fs.realpathSync(file)!==file) throw Error("Unexpected destination link");
    if (fs.existsSync(file) && fs.readFileSync(file).equals(Buffer.from(data))) return;
    changed=true;
    const tmp = file+"."+randomUUID()+".tmp";
    fs.writeFileSync(tmp, data, {flag:"wx"});
    try { fs.renameSync(tmp,file); } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  };
  if (action === "remove") {
    if (!installed) return {installed:false,index};
    if (!fs.existsSync(backup) || fs.readFileSync(backup,"utf8") !== original) throw Error("Renderer changed since installation; no files overwritten");
    atomic(index,original);
    for (const name of [...payload, "index.original.html","installed.json"]) {
      const file = path.join(target, name);
      if (fs.existsSync(file) && fs.realpathSync(file) === file) fs.unlinkSync(file);
    }
    for (const dir of ["native","panel",""]) {
      const folder = path.join(target,dir);
      if (fs.existsSync(folder) && !fs.readdirSync(folder).length) fs.rmdirSync(folder);
    }
    return {installed:false,index};
  }
  let version="source", assets={};
  if (source) {
    if (!fs.existsSync(path.join(base,"src/main")) || !fs.existsSync(path.join(base,"electron.vite.config.ts"))) throw Error("Expected Orca source tree");
  } else {
    if (!fs.existsSync(path.join(base,"Orca.exe"))) throw Error("Missing Orca.exe");
    ({version,assets}=compatibleBuild(renderer,original));
  }
  const files = payload.map(name => {
    let data=fs.readFileSync(new URL("../"+name,import.meta.url));
    if(name==="native/host.js")data=Buffer.from(data.toString().replace("/* orca-assets */ {}",JSON.stringify(assets)));
    return [name,data];
  });
  const hashes=Object.fromEntries(files.map(([name,data])=>[name,digest(data)]));
  if (fs.existsSync(target)) {
    const old=fs.existsSync(receipt)?JSON.parse(fs.readFileSync(receipt,"utf8")):null;
    if (!old || old.sha256!==digest(fs.readFileSync(backup))) throw Error("Invalid installation receipt or backup");
    for(const [name] of files){
      const file=path.join(target,name);
      if(!fs.existsSync(file))continue;
      if(fs.realpathSync(file)!==file)throw Error("Unexpected destination link");
      if(automatic){
        const current=digest(fs.readFileSync(file));
        if(current!==hashes[name] && current!==old.hashes?.[name]) throw Error("Modified enhancement file: "+name);
      }
    }
  }
  if (installed || fs.existsSync(target)) {
    const prior=fs.readFileSync(backup,"utf8");
    if (prior!==original) {
      const old=fs.existsSync(receipt)?JSON.parse(fs.readFileSync(receipt,"utf8")):null;
      if (source || installed || old?.sha256!==digest(prior) || old.version===version || original.includes("obsidian-prism-chat"))
        throw Error("Existing backup differs; no files overwritten");
      // The updater replaced index.html but preserved our resource folder.
      // Only the new build's original may ever be restored on uninstall.
      atomic(backup,original);
    }
  } else {
    fs.mkdirSync(target);
    fs.writeFileSync(backup,html,{flag:"wx"});
  }
  for (const [name,data] of files) {
    const file = path.join(target,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    if (fs.realpathSync(path.dirname(file)) !== path.dirname(file)) throw Error("Unexpected directory link");
    atomic(file,data);
  }
  if (fs.readFileSync(index,"utf8")!==html) throw Error("Orca changed during installation. Please retry.");
  atomic(receipt,JSON.stringify({version,sha256:digest(original),hashes})+"\n");
  if (!installed) atomic(index,result);
  return {installed:true,index,backup,version,changed,assets};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let root = process.argv[3];
  if (root === "--running") {
    const paths = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty Path -Unique"],
      {encoding:"utf8", windowsHide:true}).trim().split(/\r?\n/).filter(Boolean);
    if (paths.length !== 1) throw Error("Open one Orca installation first, or pass its folder instead.");
    root = path.dirname(paths[0]);
  }
  const action=process.argv[2], source=process.argv.includes("--source");
  if(action==="remove" && !source) forgetInstall(root);
  const result=changeRenderer(action,root,source);
  if(action==="install" && !source && process.platform==="win32") rememberInstall(root,result.version);
  console.log(result);
}
