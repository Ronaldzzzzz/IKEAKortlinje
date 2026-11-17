// 由模擬器產生期望畫面，輸出 C++ 測試 (逐像素比對韌體 render)
const fs=require('fs');
const path=require('path');
const ROOT=path.join(__dirname,'..','..');
const html=fs.readFileSync(path.join(ROOT,'simulator','index.html'),'utf8');
const SCRIPT=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>'));
const el=()=>({classList:{add(){},remove(){},toggle(){}},style:{},dataset:{},textContent:'',value:'',addEventListener(){},appendChild(){},append(){},querySelectorAll:()=>[],getContext:()=>new Proxy({},{get:()=>()=>{}})});
const g={document:{getElementById:el,createElement:el,addEventListener(){},querySelectorAll:()=>[]},window:{addEventListener(){}},performance:{now:()=>0},requestAnimationFrame:()=>{},setTimeout:()=>0,clearTimeout(){},console,ClockFace:require(path.join(ROOT,'simulator','clock_face.js')),Interlude:require(path.join(ROOT,'simulator','interlude.js')),AlarmCore:require(path.join(ROOT,'simulator','alarm_core.js')),DeviceApi:require(path.join(ROOT,'simulator','device_api.js'))};
const names=Object.keys(g);
const api=new Function(...names,SCRIPT+';playTone=()=>{};playPortamento=()=>{};playMelody=()=>{};return {renderMonster,clearBuffer,get buffer(){return buffer},setMON(m){MON=m},setDEX(d,a){DEX=d;monActive=a;MON=DEX[a]},monView,monNewEgg,MON_SPECIES};')(...names.map(n=>g[n]));
const formId=k=>{const o=['egg','baby','slime','bat'];if(o.includes(k))return o.indexOf(k);const m=/^sp(\d+)_(\d)$/.exec(k);return 4+(+m[1])*3+(+m[2])-2;};
const allForms=['egg','baby'];api.MON_SPECIES.forEach((_,i)=>{for(let s=2;s<=4;s++)allForms.push(`sp${i}_${s}`);});
const scenes=[];
const S=(name,o)=>scenes.push(Object.assign({name,form:'sp0_3',hunger:3,mood:2,poopXs:[],sick:false,x:12,dir:1,hopUntil:0,hour:10,now:100000,statusPage:-1,action:null,challenge:null,dex:null,active:0,shelf:null,wins:3,losses:1,power:17,ageMin:5000},o));
for(const f of allForms) for(const now of [100000,100500]) S(`form ${f} ${now}`,{form:f,now,x:f==='egg'?12:20});
for(const f of ['baby','sp5_4','sp7_3']) S(`sleep ${f}`,{form:f,hour:2,now:100700}), S(`sleep sick ${f}`,{form:f,hour:2,sick:true,now:101000});
for(let h=0;h<=4;h++) for(let m=0;m<=4;m+=2) for(const now of [100000,100300]) S(`gauge h${h} m${m} ${now}`,{hunger:h,mood:m,now});
for(let p=0;p<4;p++) { S(`need hungry ph${p}`,{hunger:0,now:100200+p*300}); S(`need sick ph${p}`,{sick:true,now:100200+p*300}); S(`need right edge ph${p}`,{poopXs:[10],x:30,form:'sp0_4',now:100200+p*300}); }
S('poop overlap',{poopXs:[10,20,30],x:18,hunger:4,mood:4});
S('hop',{hopUntil:100100,mood:4,hunger:4});
S('flip dir',{dir:-1,hunger:4,mood:4,x:40});
for(const now of [100000,100250]) for(const e of ['slime','bat']) S(`challenge ${e} ${now}`,{challenge:{enemy:e,until:200000},now,hunger:4,mood:4});
for(let p=0;p<5;p++) for(const now of [100000,100400]) S(`status ${p} ${now}`,{statusPage:p,now});
S('status mood0',{statusPage:1,mood:0}); S('status mood4',{statusPage:1,mood:4}); S('status power 99',{statusPage:2,power:99}); S('status day',{statusPage:3,ageMin:20000}); S('status W L',{statusPage:4,wins:12,losses:30});
const dex=[['sp3_4',0,15000,4],['sp7_4',7,21000,12],['sp1_4',1,19000,0],['sp9_4',9,25000,7]];
for(const sel of [0,1,2,3,4]) for(const now of [100000,100300]) S(`shelf sel${sel} ${now}`,{statusPage:5,dex,active:1,shelf:{sel,detail:false},now});
for(const sel of [1,2,4]) for(const now of [100000,100300,100500]) S(`shelf detail ${sel} ${now}`,{statusPage:5,dex,active:1,shelf:{sel,detail:true},now});
S('shelf no egg',{statusPage:5,dex:[...dex,['sp2_3',2,9000,1]],active:4,shelf:{sel:4,detail:false}});
for(const t of [0,100,300,500,900,1300,1500]) { S(`eat food ${t}`,{action:{type:'eat',start:100000-t,item:'food'},hunger:2}); S(`eat cake left ${t}`,{action:{type:'eat',start:100000-t,item:'cake'},dir:-1,x:25}); }
for(const t of [0,110,500]) S(`refuse ${t}`,{action:{type:'refuse',start:100000-t},hunger:4});
for(const t of [0,400,800,950,1100]) S(`medicine ${t}`,{action:{type:'medicine',start:100000-t}});
for(const t of [0,200,640,1000,1250]) S(`clean ${t}`,{action:{type:'clean',start:100000-t,poopBefore:[9,18,30]}});
for(const t of [100,900,1100,1700,1900,2300]) S(`hatch ${t}`,{form:'baby',action:{type:'hatch',start:100000-t,from:'egg'},x:24});
for(const t of [100,1100,1800,2300,2500,3000]) S(`evolve ${t}`,{form:'sp4_3',action:{type:'evolve',start:100000-t,from:'sp4_2'},x:20});
for(const t of [0,250,500,777]) S(`train aim ${t}`,{action:{type:'train',start:100000-t,phase:'aim'}});
for(const ok of [true,false]) for(const st of [0,200,520,700,1000]) S(`train shoot ${ok} ${st}`,{action:{type:'train',start:90000,phase:'shoot',shootAt:100000-st,ok,lvl:ok?8:3}});
const turns=[{me:true,hit:true},{me:false,hit:false},{me:true,hit:true},{me:false,hit:true},{me:true,hit:true}];
for(const t of [0,300,899,1000,1300,1500,2000,2300,3000,4500,5000,5500,6000,7000]) { S(`battle win ${t}`,{action:{type:'battle',start:100000-t,enemy:'bat',turns,win:true,done:t>=5400},form:'sp11_4'}); S(`battle lose ${t}`,{action:{type:'battle',start:100000-t,enemy:'slime',turns:turns.map(x=>({me:x.me,hit:!x.hit})),win:false},form:'baby'}); }

const pix=()=>{let s='';for(let i=0;i<378;i++)s+=api.buffer[i]?'#':'.';return s;};
const out=[];
for(const sc of scenes){
  const clock=new Date(2026,10,12,sc.hour,0).getTime();
  let m=Object.assign(api.monNewEgg(clock),{form:sc.form,species:-1,hunger:sc.hunger,mood:sc.mood,poopXs:sc.poopXs.slice(),poop:sc.poopXs.length,sick:sc.sick,wins:sc.wins,losses:sc.losses,power:sc.power,ageMin:sc.ageMin});
  if(sc.dex){ const d=sc.dex.map(([f,sp,age,w])=>Object.assign(api.monNewEgg(clock),{form:f,species:sp,ageMin:age,wins:w})); api.setDEX(d,sc.active); m=d[sc.active]; m.clock=clock; }
  else api.setDEX([m],0);
  const v=api.monView;
  Object.assign(v,{x:sc.x,dir:sc.dir,hopUntil:sc.hopUntil,pauseUntil:1e12,nextStep:1e12,target:undefined,statusPage:sc.statusPage,statusUntil:1e12,challenge:sc.challenge?Object.assign({},sc.challenge):null,action:sc.action?JSON.parse(JSON.stringify(sc.action)):null,shelf:sc.shelf?Object.assign({},sc.shelf):{sel:0,detail:false}});
  api.clearBuffer(); api.renderMonster(sc.now);
  out.push({sc,clock,x:v.x,exp:pix()});
}
const C=[];
const actType={eat:'ACT_EAT',refuse:'ACT_REFUSE',clean:'ACT_CLEAN',medicine:'ACT_MEDICINE',hatch:'ACT_HATCH',evolve:'ACT_EVOLVE',train:'ACT_TRAIN',battle:'ACT_BATTLE'};
for(const {sc,clock,x,exp} of out){
  const L=[];
  L.push(`reset();`);
  if(sc.dex){ L.push(`P.dexN=${sc.dex.length}; P.active=${sc.active};`); sc.dex.forEach(([f,sp,age,w],i)=>L.push(`Tamagotchi::MonsterPet::newEgg(P.dex[${i}],${clock/1000}); P.dex[${i}].form=${formId(f)}; P.dex[${i}].species=${sp}; P.dex[${i}].ageMin=${age}; P.dex[${i}].wins=${w};`)); L.push(`P.M=&P.dex[P.active];`); }
  else L.push(`P.M->form=${formId(sc.form)}; P.M->ageMin=${sc.ageMin}; P.M->wins=${sc.wins}; P.M->losses=${sc.losses}; P.M->power=${sc.power};`);
  L.push(`P.M->clock=${clock/1000}; P.M->hunger=${sc.hunger}; P.M->mood=${sc.mood}; P.M->sick=${sc.sick?1:0}; P.M->poop=${sc.poopXs.length};`);
  sc.poopXs.forEach((p,i)=>L.push(`P.M->poopXs[${i}]=${p};`));
  L.push(`P.view.x=${x}; P.view.dir=${sc.dir}; P.view.hopUntil=${sc.hopUntil}; P.view.statusPage=${sc.statusPage}; P.view.statusUntil=4000000000u;`);
  if(sc.shelf) L.push(`P.view.shelfSel=${sc.shelf.sel}; P.view.shelfDetail=${sc.shelf.detail};`);
  if(sc.challenge) L.push(`P.view.challenge=true; P.view.challengeEnemy=${formId(sc.challenge.enemy)}; P.view.challengeUntil=${sc.challenge.until};`);
  const a=sc.action;
  if(a){
    L.push(`P.act=Tamagotchi::Action(); P.act.type=Tamagotchi::${actType[a.type]}; P.act.start=${a.start};`);
    if(a.item) L.push(`P.act.item=MonsterSprites::ICON_${a.item.toUpperCase()};`);
    if(a.from) L.push(`P.act.from=${formId(a.from)};`);
    if(a.type==='evolve') L.push(`P.act.recentred=${sc.now-a.start>=2400};`);
    if(a.type==='train') L.push(`P.act.aiming=${a.phase==='aim'}; P.act.shootAt=${a.shootAt||0}; P.act.ok=${!!a.ok}; P.act.lvl=${a.lvl||0};`);
    if(a.poopBefore) { L.push(`P.act.poopBeforeN=${a.poopBefore.length};`); a.poopBefore.forEach((p,i)=>L.push(`P.act.poopBefore[${i}]=${p};`)); }
    if(a.turns){ let me=0,hit=0; a.turns.forEach((t,i)=>{if(t.me)me|=1<<i;if(t.hit)hit|=1<<i;}); L.push(`P.act.nTurns=${a.turns.length}; P.act.turnMe=${me}; P.act.turnHit=${hit}; P.act.win=${a.win}; P.act.enemy=${formId(a.enemy)};`); }
  }
  L.push(`check(${JSON.stringify(sc.name)}, ${sc.now}, "${exp}");`);
  C.push('  { '+L.join(' ')+' }');
}
fs.mkdirSync(path.join(__dirname,'build'),{recursive:true});
fs.writeFileSync(path.join(__dirname,'build','scenes.inc'), C.join('\n')+'\n');
console.error(scenes.length+' scenes');
