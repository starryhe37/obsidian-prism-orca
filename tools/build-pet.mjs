// SPDX-License-Identifier: GPL-3.0-only
// Render RMvdesi's Obsidian Prism pixel layers into a single Orca pet bundle.
import { buildClipLayers, PALETTES, drawLayerSet } from "../panel/mascot-rig.js";
import { crc32, deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const dir = new URL("../pets/prism-trio/", import.meta.url);
const width = 264, height = 96, scale = 4, columns = 8;
const poses = {
  idle: [8, "idle", 380], "running-right": [8, "walk", 100], "running-left": [8, "walk", 100],
  waving: [6, "happy", 170], jumping: [8, "happy", 110], failed: [6, "loaf", 310],
  waiting: [8, "gaze", 280], running: [8, "walk", 130], review: [8, "lookNod", 240],
};
const animations = {};
const stride = 1 + columns * width * 4;
const pixels = Buffer.alloc(stride * height * Object.keys(poses).length);
for (const [row, [name, [frames, pose, ms]]] of Object.entries(poses).entries()) {
  animations[name] = {row, frames, frameDurationsMs: Array(frames).fill(ms)};
  for (let frame = 0; frame < frames; frame++) {
    for (const [index, kind] of ["whale", "cat", "dragon"].entries()) {
      const tick = (frame + index * 2) % frames;
      const layers = buildClipLayers(kind, pose, tick, {
        dir: name === "running-left" ? "left" : "right",
        eyeScan: tick < 3 ? -1 : 1, blink: tick === 5 && pose !== "walk",
      });
      const lift = name === "jumping" ? Math.round(5 * Math.sin(Math.PI * tick / 7))
        : pose === "happy" || kind === "whale" ? Number(tick < 3) : 0;
      const ctx = {
        set fillStyle(color) {
          if (color.startsWith("#")) this.color = Buffer.from(color.slice(1) + "ff", "hex").readUInt32BE();
          else {
            const [r,g,b,a] = color.slice(5,-1).split(",").map(Number);
            this.color = Buffer.from([r,g,b,Math.round(255*a)]).readUInt32BE();
          }
        },
        fillRect(x,y,w,h) {
          assert(x >= 0 && y >= 0 && x+w <= width && y+h <= height, [kind,name,x,y,w,h].join(" "));
          for (let j=y; j<y+h; j++) for (let i=x; i<x+w; i++) {
            pixels.writeUInt32BE(this.color, (row*height+j)*stride+1+(frame*width+i)*4);
          }
        }
      };
      drawLayerSet(ctx, 2+index*22, 12-lift, scale, PALETTES[kind], layers);
    }
  }
}
function uint(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; }
function chunk(tag, bytes) {
  const data = Buffer.concat([Buffer.from(tag), bytes]);
  return Buffer.concat([uint(bytes.length), data, uint(crc32(data))]);
}
const image = Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),
  chunk("IHDR", Buffer.concat([uint(columns*width), uint(height*Object.keys(poses).length), Buffer.from([8,6,0,0,0])])),
  chunk("IDAT", deflateSync(pixels, {level:9})), chunk("IEND", Buffer.alloc(0))]);
const manifest = {
  id: "obsidian-prism-trio", displayName: "Prism · 蓝鲸、猫与小龙",
  description: "Obsidian Prism by RMvdesi · GPL-3.0-only · Orca trio",
  spritesheetPath: "trio.png", frame: {width,height}, fps: 8, defaultAnimation: "idle", animations
};
mkdirSync(dir, {recursive:true});
writeFileSync(new URL("trio.png", dir), image);
writeFileSync(new URL("pet.json", dir), JSON.stringify(manifest,null,2)+"\n");
