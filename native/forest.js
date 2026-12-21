import {occasion,names,nextChange} from "./calendar.js";

// One silhouette throughout the year. Only the palette, props and particles change.
const palettes={
  spring:["334c65","8ecab5","f7b1c6","ffdce4","508c79"],
  summer:["143954","68c2b6","229883","8ae4a7","29776c"],
  autumn:["553951","f0b267","ce622f","ffcb76","985638"],
  winter:["192843","9bbddd","829dc7","e4f7ff","768fbd"],
  christmas:["192843","9bbddd","829dc7","e4f7ff","768fbd"],
  festival:["192843","9bbddd","829dc7","e4f7ff","768fbd"],
  dragon:["0a3d3c","78cab9","337d53","bfe473","237c68"],
  qixi:["271d56","a580d7","8454bd","ffc2ed","694a99"],
  moon:["322750","f3b367","af632d","ffe29a","765036"],
  easter:["486682","ffe7ac","99c977","fff393","76af70"],
  earth:["134044","83cca1","2f985e","bcef92","318458"],
  halloween:["301943","c66787","733d94","ff9734","57386b"],
  thanks:["512539","f49956","b84d29","ffb657","763f2a"]
};
const tau=Math.PI*2;
function brush(c){
  function dot(x,y,r,color,h=r,angle=0){
    c.fillStyle=color;c.beginPath();c.ellipse(x,y,r,h,angle,0,tau);c.fill();
  }
  function path(d,color,width=0){
    const p=new Path2D(d);
    if(width){c.lineWidth=width;c.strokeStyle=color;c.stroke(p)}
    else{c.fillStyle=color;c.fill(p)}
  }
  function glow(x,y,r,color){
    const a=c.createRadialGradient(x,y,0,x,y,r);
    a.addColorStop(0,color);a.addColorStop(1,color.slice(0,7)+"00");dot(x,y,r,a);
  }
  return {dot,path,glow};
}
// The horizon is the top edge of the composer. Leave the sky transparent.
export function landscape(c,w,h,id,staticSwing=true){
  const {dot,path,glow}=brush(c);
  const [night,sky,leaf,light,field]=palettes[id].map(v=>"#"+v);
  const snow=["winter","christmas","festival"].includes(id);
  let seed=23;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  c.save();c.translate(0,h-1);
  const top=x=>-4-.85*Math.sin(x*.033)-.56*Math.cos(x*.11)-.44*Math.sin(x*.27)-.35*Math.sin(x*.51);
  const fill=c.createLinearGradient(0,-6,0,1);
  fill.addColorStop(0,snow?"#eff7ff":light);
  fill.addColorStop(1,snow?"#aabedb":field);
  c.beginPath();c.moveTo(1,1);c.quadraticCurveTo(9,-4,24,top(24));
  for(let x=24;x<w-22;x+=2)c.lineTo(x,top(x)-rnd()*.7);
  c.quadraticCurveTo(w-9,-4,w-1,1);c.lineTo(w-1,3);c.lineTo(1,3);c.closePath();
  c.fillStyle=fill;c.fill();
  if(snow){
    // Quiet snowbank with a few wind-sculpted drifts, no landscape behind the chat.
    for(let x=42;x<w-40;x+=62+rnd()*98)dot(x,top(x)+.6,5+rnd()*10,"#e6f3ff",.8+rnd());
    if(w<180){c.restore();return}
  }
  if(!snow)for(let x=17;x<w-15;x+=3+rnd()*6){
    const y=top(x);
    path("M"+x+" "+y+"l"+(rnd()*4-2)+" -"+(1+rnd()*3),rnd()<.5?field:light,1);
    if(rnd()<.18)dot(x,y-2,1.5,light);
  }
  if(w<200){c.restore();return}
  c.translate(Math.min(82,w*.24),-4);
  // Low, scalloped shrubs at the foot of the tree.
  for(const [x,r] of [[-60,5],[-52,8],[-42,6],[-35,9],[-27,5]]){
    if(x+Math.min(82,w*.24)<8)continue;
    dot(x,-2,r,field,r*.55);
    dot(x,-r*.55,r*.78,leaf,r*.58);
    dot(x-1,-r*.86,r*.68,snow?"#edf7ff":light+"ab",r*.34);
    if(!snow)dot(x+2,-3,1.1,light);
  }
  // Miniature cut-paper canopy, branches and the two ropes of the swing.
  path("M-12 0Q-5 -3 -7 -20L-20 -33L-6 -26L-2 -40L1 -26L21 -35L12 -25L30 -25L27 -22L5 -21Q-2 -9 6 0Z","#89624e");
  path("M-5 -2Q-2 -9 -4 -22L-10 -26","#d59b6c",1.5);
  if(staticSwing){path("M12 -23V-5M24 -23V-5","#e2c797",1);
  c.fillStyle="#d39a65";c.fillRect(10,-6,16,2.4)}
  for(const [x,y,r]of [[-20,-29,12],[-9,-39,13],[7,-38,12],[19,-32,10],[29,-29,6],[-6,-29,10]]){
    dot(x,y+2,r,night,r*.73);
    dot(x,y,r,leaf,r*.78);
    for(let i=0;i<32;i++){
      const a=rnd()*tau,d=r*Math.sqrt(rnd());
      dot(x+Math.cos(a)*d,y+Math.sin(a)*d*.75,1+rnd()*2.6,Math.sin(a)<-.15?light+"aa":night+"48",1+rnd()*1.5,a*.75);
    }
  }
  if(snow){
    // Keep the same branch, canopy and swing silhouettes under the snow.
    for(const [x,y,r] of [[-20,-34,11],[-9,-45,12],[7,-44,11],[19,-37,9],[29,-32,5],[-5,-33,8]]){
      dot(x,y,r,"#c4dbee",r*.36);
      dot(x-1,y-1,r*.92,"#f5fbff",r*.32);
    }
    path((staticSwing?"M10 -7H26":"")+"M-11 -1Q-9 -4 -6 -1","#eef8ff",1.7);
    if(id==="christmas"){
      path("M-28 -32Q-14 -21 -2 -35Q11 -21 27 -31","#ffe5a8",.95);
      for(const [i,[x,y]] of [[-26,-30],[-20,-27],[-13,-27],[-6,-31],[1,-32],[8,-28],[15,-27],[23,-29]].entries()){
        const color=["#e94246","#ffe484","#24b28d"][i%3];
        path("M"+x+" "+y+"v3","#ffe8a0",.9);
        glow(x,y+3,5,color+"a0");dot(x,y+3,2.2,color);dot(x-.6,y+2.4,.7,"#fff");
      }
      glow(-3,-43,11,"#ffdc7a99");
      path("M-3 -50L-1 -45L4 -45L0 -42L1 -37L-3 -40L-7 -37L-6 -42L-10 -45L-5 -45Z","#ffca45");
      for(const [x,y,color] of [[-25,-7,"#cb394b"],[-16,-10,"#e3962b"],[-9,-6,"#ed5963"]]){
        c.fillStyle=color;c.fillRect(x,y,8,-y);c.fillStyle="#ffe699";c.fillRect(x+3,y,2,-y);c.fillRect(x-1,y,10,2);
      }
    }
  }
  if(id==="festival"){
    c.save();c.translate(57,0);
    glow(0,-11,21,"#ffad3244");
    dot(0,-5,9,"#c12726",6);dot(0,-13,8,"#ffcc91",7);
    path("M-7 -10Q0 -7 7 -10Q5 -3 0 -2Q-5 -3 -7 -10","#41272b");
    for(const s of [-1,1]){
      dot(s*3,-13,1,"#422027");dot(s*5,-11,1.3,"#ef8167",.8);
      dot(s*10,-19,4,"#d9382a",2,s*-.38);
      dot(s*12,-20,1.3,"#ffe58d");
    }
    path("M-8 -16Q-8 -26 0 -26Q8 -26 8 -16Z","#eb362d");
    path("M-8 -17H8","#ffcb45",2);dot(0,-21,2,"#ffe687");
    dot(0,-6,4,"#ffb627",2.6);
    path("M-8 -7Q0 -3 8 -7L5 -1H-5Z","#ffdf68");dot(-2,-6,2,"#fff4b2",.8);
    c.restore();
  }
  function pond(x,r){
    dot(x,0,r+2,night,3.8);
    dot(x,1,r,"#549fc0",3.1);dot(x,1,r*.84,"#95dfeb",1.9);
    dot(x-r*.48,2,5,"#efffff",.6);dot(x+r*.62,.5,4,"#efffff",.5);
  }
  if(id==="earth"){
    pond(63,26);
    for(const [x,s,color] of [[52,1,"#ffca58"],[74,-1,"#90ceff"]]){
      c.save();c.translate(x,-2);c.scale(s,1);
      path("M-4 -3L-11 -7L-6 0Z",color);
      dot(0,0,7,color,3.8);dot(4,-5,4,color);dot(5,-6,.92,night);
      path("M7 -6L11 -5L7 -4Z","#f58432");dot(-2,-1,4,night+"55",2,.1);
      dot(0,3,8,"#f1ffff",.65);dot(-7,-10,1,"#bfefff",2,-.5);dot(-11,-8,1,"#bfefff");
      c.restore();
    }
  }
  if(id==="thanks"){
    dot(58,-8,13,"#b04e1c",9);dot(57,-11,11,"#e58836",6);dot(53,-13,4,"#ffbf65",1.5,-.3);
    for(const s of [-1,1]){
      path("M"+(58+s*12)+" -10l"+s*6+" -6","#fff1cc",2.4);
      dot(58+s*18,-16,2,"#fff1cc");dot(58+s*16,-18,1.7,"#fff1cc");
      dot(58+s*10,-9,4.6,"#9b3f1a",7,s*.73);
      dot(58+s*10,-10,3.6,"#de7024",5.6,s*.73);
    }
    path("M39 -6Q58 -3 77 -6L70 0H46Z","#ae5535");
    path("M39 -6Q58 -3 77 -6","#ffd289",1.7);
  }
  if(id==="halloween"){
    pond(86,16);glow(86,-13,15,"#bca6ff77");
    if(staticSwing){
    path("M79 -8V-17C79 -27 93 -27 93 -17V-8L89 -11L86 -8L83 -11Z","#f5ecff");
    dot(83,-17,1.1,night,1.7);dot(88,-17,1.1,night,1.7);dot(85,-14,1,night);
    }
    for(const [x,y] of [[46,-5],[60,-5],[53,-15]]){
      glow(x,y,10,"#ff8c2a75");dot(x,y-6,1.3,"#88ab5a",2,.4);
      dot(x,y,7,"#d65719",5.5);dot(x,y,4,"#ff9828",5.8);
      dot(x-2.5,y-1,1.1,night);dot(x+2.5,y-1,1.1,night);dot(x,y+2,2,night,.85);
    }
  }
  if(id==="festival")for(const x of [-23,31]){
    glow(x,-17,10,"#ffb62e9a");path("M"+x+" -26v16",light,1);dot(x,-17,4,"#ff3530",5);dot(x,-17,1.8,"#ff9638",4);
  }
  if(id==="moon"){
    glow(61,-27,29,light+"77");dot(61,-27,14,"#ffe2a2");
    dot(46,-4,5,"#fff3de",4);dot(43,-9,3,"#fff3de");dot(42,-13,1.1,"#fff3de",4,-.3);dot(45,-13,1.1,"#fff3de",4,.15);
  }
  if(id==="qixi"){
    for(let i=0;i<44;i++){const x=rnd()*66+34;dot(x,-15-.34*x+rnd()*12,.4+rnd()*.8,i%2?light:"#c3baff")}
    for(const [x,color] of [[60,"#9adfff"],[70,"#ffb4d6"]]){
      glow(x,-24,9,color+"88");
      path("M"+x+" -30l1.6 4 4.3 .3 -3.3 2.9 1 4.2 -3.6 -2.2 -3.6 2.2 1 -4.2 -3.3 -2.9 4.3 -.3Z",color);
    }
    path("M40 -1Q65 -32 90 -1","#ddbaf2",1.7);
    for(let i=0;i<7;i++){const x=i*8+40,y=-3-Math.sin(i*Math.PI/6)*15;path("M"+x+" "+y+"q2 -3 4 0q2 -3 4 0",light,1)}
  }
  if(id==="dragon"){
    pond(75,34);c.save();c.translate(0,3);
    path("M48 -9Q71 -4 93 -8L99 -17L105 -13L100 -12Q98 -1 85 -2H57Z","#d97337");
    path("M57 -15L64 -1M69 -15L76 -1M81 -15L88 -1",light,1.6);dot(101,-14,1,night);c.restore();
  }
  if(id==="easter")for(let i=0;i<3;i++){
    const x=45+i*14;
    if(id==="easter"){dot(x,-5,4,["#ffb7be","#98c8ff","#fff494"][i],5.6);dot(x,-5,4,"#fff9",1)}

  }
  c.restore();
}
function particles(c,w,h,id,seconds){
  const {dot,path,glow}=brush(c);
  const color=id==="summer"?"#ffe382":"#"+palettes[id][3];
  const snow=["winter","christmas"].includes(id);
  for(let i=0;i<Math.min(44,Math.ceil(w/34));i++){
    const t=seconds*(.65+i%7*.1)+i*117.34;
    const x=(w*((i*.61803398875)%1)+23*Math.sin(t*.51+i)+w)%w,y=(i*137.1+Math.sin(i*49.11)*54+60+t*19)%(h+20)-10;
    c.save();c.translate(x,y);c.rotate(.55*Math.sin(t));c.globalAlpha=.45+(i%4)*.14;
    if(snow||id==="festival"&&i%5)dot(0,0,.68+i%3*.3,"#f6fbff");
    else if(id==="festival"){c.fillStyle=i%2?"#ff4a37":"#ffd66a";c.fillRect(-2,-3,4,i%3?4:8);dot(0,0,1,"#ffe49b")}
    else if(id==="dragon"){path("M-5 1Q0 -10 5 1Q7 6 0 5Q-7 6 -5 1","#a4de78");path("M-4 0Q0 4 4 0M-2 4L3 -2","#418752",1.3)}
    else if(id==="halloween")path("M-8 -4L-2 -2L0 -4L2 -2L8 -4L5 1L2 1L0 4L-2 1L-5 1Z","#452055");
    else if(id==="qixi"){path("M0 5C-12 -3 -3 -8 0 -3C3 -8 12 -3 0 5",i%2?color:"#ff8fb4")}
    else if(id==="moon"){for(let j=0;j<4;j++){c.rotate(tau/4);dot(0,1.5,.9,color,1.4)}}
    else if(id==="autumn"||id==="thanks")path("M0 -6L2 -2L5 -3L4 0L6 1L1 3L0 6L-1 3L-6 1L-4 -1L-5 -3L-2 -2Z",i%2?color:"#ff8746");
    else if(id==="summer"||id==="earth"&&i%2){glow(0,0,7,color+"99");dot(0,0,1.2,color)}
    else dot(0,0,2,color,4,t*.4);
    c.restore();
  }
  if(id==="festival"){
    const p=seconds%6;
    if(p<1.8)for(let i=0;i<34;i++){
      const a=i*tau/34,r=24*Math.sqrt(p);
      dot(w*.55+Math.sin(a)*r,38+Math.cos(a)*r+p*p*5,1.7-.8*p,i%2?color:"#fc614e");
    }
  }
}
export function mountForest(parent,preview=false){
  const root=document.createElement("div");
  root.className=preview?"hs-sample":"hs-forest";root.setAttribute("aria-hidden","true");
  const ground=document.createElement("canvas"),snow=document.createElement("canvas");
  const swing=document.createElement("i");swing.className="hs-swing";
  const ghost=document.createElement("i");ghost.className="hs-ghost";
  root.append(ground,swing,ghost,snow);parent.append(root);
  root.hidden=true;
  let timer,frame=0,last=0,id="",choice="",still=true,visible=true,disposed=false,hover=false;
  let ctx,w,h;
  function stop(){
    cancelAnimationFrame(frame);frame=0;
    ctx?.clearRect(0,0,w,h);
  }
  function loop(ms){
    if(disposed||!hover||!choice||!visible||still||document.hidden||!ctx){stop();return}
    if(ms-last>=33){
      last=ms;ctx.clearRect(0,0,w,h);particles(ctx,w,h,id,ms*.001);
    }
    frame=requestAnimationFrame(loop);
  }
  function setHover(inside){
    if(inside===hover)return;
    hover=inside;
    if(!hover)stop();else if(!frame)loop(performance.now());
  }
  function paint(){
    clearTimeout(timer);stop();
    w=root.clientWidth;h=root.clientHeight;
    if(disposed||!choice||document.hidden||!visible||!w||!h)return;
    const now=new Date();
    id=choice==="auto"?occasion(now):choice;
    if(choice==="auto")timer=setTimeout(paint,nextChange(now)+30);
    root.dataset.scene=id;root.title=names[id];
    const ratio=Math.min(devicePixelRatio||1,2,3600/w);
    function setup(canvas){
      canvas.width=Math.ceil(w*ratio);canvas.height=Math.ceil(h*ratio);
      const c=canvas.getContext("2d");c.scale(ratio,ratio);return c;
    }
    landscape(setup(ground),w,h,id,false);
    swing.hidden=w<200;swing.style.left=Math.min(82,w*.24)+11.5+"px";
    ghost.hidden=id!=="halloween"||w<200;ghost.style.left=Math.min(82,w*.24)+79+"px";
    ghost.style.animationPlayState=swing.style.animationPlayState=still?"paused":"running";
    ctx=setup(snow);
    if(hover)loop(performance.now());
  }
  const observer=new ResizeObserver(paint);
  observer.observe(root);
  const intersection=new IntersectionObserver(entries=>{visible=entries.at(-1).isIntersecting;paint()});
  intersection.observe(root);
  const events=new AbortController(), opts={signal:events.signal};
  if(preview){
    root.addEventListener("pointerenter",()=>setHover(true),opts);
    root.addEventListener("pointerleave",()=>setHover(false),opts);
  }
  document.addEventListener("visibilitychange",()=>{setHover(false);paint()},opts);
  window.addEventListener("blur",()=>setHover(false),opts);
  window.addEventListener("focus",paint,opts);
  return {setHover,update(value,calm){
    if(choice===value&&still===calm)return;
    if(!value)setHover(false);
    choice=value;still=calm;root.hidden=!value;paint();
  },dispose(){
    disposed=true;stop();clearTimeout(timer);observer.disconnect();intersection.disconnect();
    events.abort();root.remove();
  }};
}
