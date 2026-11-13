#include "Arduino.h"
#include "Preferences.h"
#define private public
#include "Tamagotchi.h"
#undef private
#include <cstdio>
#include <string>
RetroSounds::SoundPlayer RetroSounds::player;
Tamagotchi::MonsterPet Tamagotchi::pet;
struct Frame { uint8_t px[9][42]; void clear(){memset(px,0,sizeof px);} void drawPixel(int x,int y,bool v){ if(x<0||x>=42||y<0||y>=9){printf("OOB %d %d\n",x,y);return;} px[y][x]=v;} };
static Tamagotchi::MonsterPet &P = Tamagotchi::pet;
static int fails = 0, total = 0;
static void reset(){ P.dexN=1; P.active=0; P.M=&P.dex[0]; Tamagotchi::MonsterPet::newEgg(P.dex[0],0); P.act=Tamagotchi::Action(); P.view=Tamagotchi::MonsterPet::View(); }
static void check(const char*name, uint32_t now, const char*exp){
  Frame f; f.clear(); P.render(f, now); total++;
  std::string got; for(int y=0;y<9;y++)for(int x=0;x<42;x++) got+= f.px[y][x]?'#':'.';
  if(got!=exp){ fails++; if(fails<=6){ printf("FAIL %s\n  expected | got\n",name); for(int y=0;y<9;y++) printf("  %.42s | %.42s\n", exp+y*42, got.c_str()+y*42);} }
}
static uint32_t fakeEpoch = 0; static uint32_t tsrc(){ return fakeEpoch; }
static void runMs(uint32_t ms){ for(uint32_t i=0;i<ms;i+=10){ g_millis+=10; P.update(); RetroSounds::player.update(); } }
static void minute(){ fakeEpoch+=60; g_millis+=60000; P.update(); P.view.challenge=false; if(P.act.type){ g_millis+=4000; P.update(); } }
int main(){
  RetroSounds::player.begin(21);
#include "scenes.inc"
  printf("render: %d/%d scenes match simulator\n", total-fails, total);

  // ---- 規則 / 時間 / 存檔 ----
  g_nvs.clear(); P.timeSource = tsrc; fakeEpoch = 0; g_millis = 1000;
  reset(); P.begin();
  printf("boot before NTP: form=%d clock=%u\n", P.M->form, P.M->clock);
  runMs(3*60*1000); printf("3 min no NTP: ageMin=%u\n", P.M->ageMin);
  fakeEpoch = 1794448800; /* 2026-11-12 10:00 local */ runMs(100); printf("NTP sync: clock=%u ageMin=%u\n", P.M->clock, P.M->ageMin);
  int writes0 = g_nvsWrites, sleptMin = 0;
  for(int m=0; m<15*1440; m++){
    minute();
    if(P.sleeping()) sleptMin++;
    if(m%60==0){ P.M->hunger=4; P.M->mood=4; P.M->poop=0; P.M->sick=0; }
  }
  printf("15 days: form=%d (%s) stage=%d species=%d ageMin=%u slept=%d%% nvs saves/day=%.0f\n", P.M->form, MonsterSprites::FORM_NAMES[P.M->form], P.stage(), P.M->species, P.M->ageMin, sleptMin*100/(15*1440), (g_nvsWrites-writes0)/15.0/4);
  // 從 10:00 起 4 小時白天不照顧
  while(true){ time_t tt=P.M->clock; struct tm tm; localtime_r(&tt,&tm); if(tm.tm_hour==10 && tm.tm_min==0) break; minute(); }
  P.M->hunger=4; P.M->mood=4; P.M->hungerAcc=0; P.M->moodAcc=0; P.M->poop=0; P.M->digest=0; P.M->poopTimer=-1;
  for(int i=0;i<4*60;i++) minute();
  printf("4h daytime no care: hunger=%d (expect 4-5=... 240/45=5 -> 0) mood=%d (240/60=4 -> 0)\n", P.M->hunger, P.M->mood);
  P.M->hunger=4; P.M->mood=4; P.M->hungerAcc=0; P.M->moodAcc=0;
  while(true){ time_t tt=P.M->clock; struct tm tm; localtime_r(&tt,&tm); if(tm.tm_hour==23 && tm.tm_min==0) break; minute(); P.M->hunger=4; P.M->mood=4; P.M->hungerAcc=0; P.M->moodAcc=0; }
  for(int i=0;i<4*60;i++) minute();
  printf("4h night no care: hunger=%d (expect 4-2=2..1) mood=%d (expect 2)\n", P.M->hunger, P.M->mood);
  // 存檔 / 讀檔
  P.save(); uint32_t age=P.M->ageMin; uint8_t form=P.M->form;
  Tamagotchi::MonsterPet Q; Q.timeSource=tsrc; Q.begin(); printf("reload: form %d==%d age %u==%u n=%d\n", Q.M->form, form, Q.M->ageMin, age, Q.dexN);
  fakeEpoch += 3*86400; g_millis+=1000; Q.update(); printf("offline 3 days: age +%u min (cap 1440), clock aligned=%d\n", Q.M->ageMin-age, Q.M->clock==fakeEpoch);
  // 按鍵流程 (白天)
  while(true){ time_t tt=P.M->clock; struct tm tm; localtime_r(&tt,&tm); if(tm.tm_hour==12) break; minute(); }
  P.M->hunger=2; P.M->sick=0; P.M->poop=0; P.M->mood=3; P.key(1); printf("feed: hunger 2->%u act=%d\n", P.M->hunger, P.act.type); runMs(2000);
  P.key(2); runMs(450); P.key(2); printf("train lvl=%d ok=%d power=%d\n", P.act.lvl, P.act.ok, P.M->power); runMs(1500);
  P.debug("poop"); P.debug("poop"); printf("poops=%d xs=%d,%d\n", P.M->poop, P.M->poopXs[0], P.M->poopXs[1]); P.key(3); printf("clean: poop=%d\n", P.M->poop); runMs(1500);
  P.debug("sick"); P.key(3); printf("medicine: sick=%d\n", P.M->sick); runMs(1600);
  int moves=0, last=P.view.x, lo=99, hi=0; for(int i=0;i<2000;i++){ g_millis+=10; P.update(); if(P.view.x!=last){moves++;last=P.view.x;} lo=std::min(lo,last); hi=std::max(hi,last);} printf("idle 20s: %d steps, x %d..%d\n", moves, lo, hi);
  P.debug("fill"); P.debug("fill"); printf("dex n=%d active=%d canNewEgg=%d\n", P.dexN, P.active, P.canNewEgg());
  for(int i=0;i<6;i++) P.key(4); printf("statusPage=%d shelfSel=%d\n", P.view.statusPage, P.view.shelfSel);
  P.key(3); P.key(3); P.key(3); P.key(2); P.key(2); printf("new egg: n=%d active=%d form=%d\n", P.dexN, P.active, P.M->form);
  for(int i=0;i<6;i++) P.key(4); P.key(1); P.key(2); P.key(2); printf("switched: active=%d form=%d\n", P.active, P.M->form);
  int wins=0; P.M->form=MonsterSprites::speciesForm(0,4); for(int i=0;i<1000;i++){ P.act=Tamagotchi::Action(); P.M->power=40; P.startBattle(MonsterSprites::FORM_SLIME); wins+=P.act.win; } printf("battle 完全體 power40 win rate=%.0f%% (spec ~48%%)\n", wins/10.0);
  printf("%s\n", fails? "RENDER FAILURES": "ALL RENDER OK");
  return fails?1:0;
}
