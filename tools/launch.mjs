// Check the local installation before launching. Never fetch code or run at logon.
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { changeRenderer, rememberInstall } from "./chat-renderer.mjs";

function locate() {
  if (process.argv[2] && process.argv[2]!=="--check-only") return path.resolve(process.argv[2]);
  const paths = [];
  try {
    paths.push(...execFileSync("powershell.exe", ["-NoProfile","-NonInteractive","-Command",
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Process -Name Orca -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty Path -Unique; (Get-Command orca.exe -ErrorAction SilentlyContinue).Source"],
      {encoding:"utf8",windowsHide:true}).trim().split(/\r?\n/).filter(Boolean).map(p=>path.basename(path.dirname(p))==="bin"?path.resolve(path.dirname(p),"../.."):path.dirname(p)));
  } catch {}
  for(let p=import.meta.dirname;path.dirname(p)!==p;p=path.dirname(p)) paths.push(p);
  paths.push(path.join(process.env.LOCALAPPDATA || "", "Programs","Orca"),path.join(process.env.ProgramFiles || "", "Orca"));
  return paths.find(p=>fs.existsSync(path.join(p,"Orca.exe")) && fs.existsSync(path.join(p,"resources/app.asar.unpacked/out/package.json")));
}
const base=locate();
if (!base || !fs.existsSync(path.join(base,"Orca.exe"))) throw Error("Run Horizon.cmd with the Orca installation folder as its argument.");
try {
  const {version}=changeRenderer("install",base);
  rememberInstall(base,version);
  console.log("Horizon checked Orca",version);
} catch(err) {
  console.error("Horizon update skipped:",err.message);
  process.exitCode=1;
}
// Even a future, incompatible Orca build must remain launchable.
if(!process.argv.includes("--check-only")){
  const child=spawn(path.join(base,"Orca.exe"),[],{cwd:base,detached:true,stdio:"ignore",windowsHide:false});
  child.unref();
}
