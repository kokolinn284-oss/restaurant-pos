# Hostinger ပေါ်တွင် Restaurant POS တင်သုံးခြင်း

ဒီစာရွက်စာတမ်းက ဒီ project ကို Hostinger မှာ တင်ရာတွင် လိုအပ်တဲ့ အဆင့်များနှင့်
သတိပြုရမည့်အချက်များကို ဖော်ပြထားပါတယ်။

| အချက် | Hostinger VPS (အကြံပြု) | Hostinger Web App (Business/Cloud) |
|---|---|---|
| Node.js | 22.13+ ကို ကိုယ်တိုင်တင် | 22.x/24.x ရွေးနိုင် |
| SQLite database | လွယ်ကူ၊ ထိန်းသိမ်းရလွယ် | ရ၊ ဒါပေမယ့် `hbuilds/current` အပြင်ဘက်မှာ ထားရမည် |
| Data ဆက်လက်တည်ရှိမှု | ကိုယ်ပိုင် disk၊ စိတ်ချရ | Deploy တိုင်း ဖိုင်အသစ်ဖြစ်သောကြောင့် path ဂရုပြုရ |
| Printer (LAN/ESC-POS) | ဆိုင်ကွန်ရက်ထဲမှ ချိတ်နိုင် | Cloud ကနေ ဆိုင်ရှိ printer ဆီ မရောက်နိုင် |
| Instance အရေအတွက် | 1 ခုသာ | 1 ခုသာ |

> **အရေးကြီး** — ဒီ app သည် SQLite ဖိုင်တစ်ခုတည်းကို သုံးပါတယ်။ Process/instance
> တစ်ခုထက်ပိုပြီး run လျှင် database ပျက်စီးနိုင်ပါတယ်။ Load balancer နောက်မှာ
> instance များစွာ မချထားပါနှင့်။

---

## 1. ကြိုတင်ပြင်ဆင်ချက်

- **Node.js 22.13 သို့မဟုတ် အထက်** လိုအပ်ပါတယ် (`node:sqlite` အတွက်)။
  `node -v` ဖြင့် စစ်ပါ။ Hostinger Web App တွင် Node version ကို `22.x` သို့မဟုတ်
  `24.x` ရွေးပါ။
- `.env.example` ကို ကြည့်ပြီး လိုအပ်တဲ့ တန်ဖိုးများ ပြင်ပါ။
- Data folder နှစ်ခုကို **build output အပြင်ဘက်** တွင် ထားပါ —
  - `POS_DATA_DIR` → `pos.db` နှင့် upload ပုံများ
  - `POS_BACKUP_DIR` → နေ့စဉ် backup ဖိုင်များ (၃၀ ရက် သိမ်း)
- Deploy တစ်ခါတိုင်း ဒီ folder နှစ်ခုကို မဖျက်ပါနှင့်၊ မဖြစ်စေပါနှင့်။

---

## 2. Hostinger Web App (Business / Cloud Plan)

1. Hostinger Dashboard → **Websites → Create site → Web App** ကို ရွေးပါ။
2. Domain (သို့မဟုတ် temporary domain) ရွေးပါ။
3. Code ကို **GitHub repository** မှ import လုပ်ပါ (သို့မဟုတ် `.zip` upload လုပ်ပါ)။
   Hostinger က ချိတ်ထားတဲ့ GitHub account ထဲကို repo **copy** တစ်ခု ဖန်တီးပြီး
   ထို copy မှ deploy လုပ်ပါတယ်။ နောက်ပိုင်း update များကို ထို copy repo သို့
   push ရပါမည် (မူရင်း repo သို့ push လျှင် auto-deploy မဖြစ်ပါ)။
4. **Build & output settings** တွင်:
   - **Framework preset**: `Other` (`Express` preset တွင် build command မပေါ်ပါ)
   - **Node version**: `24.x` (သို့မဟုတ် `22.x`)
   - **Build command**: `npm run build`
   - **Output directory**: `dist`
   - **Entry file**: `server/index.js`
5. **Environment Variables** တွင် အောက်ပါတို့ကို ထည့်ပါ:

   | Key | Value (ဥပမာ) |
   |---|---|
   | `POS_DATA_DIR` | `/home/u123456789/pos-data` |
   | `POS_BACKUP_DIR` | `/home/u123456789/pos-backups` |
   | `POS_TRUST_PROXY` | `1` |

   `PORT` ကို Hostinger က အလိုအလျောက် ပေးတာဖြစ်လို့ ထည့်ရန် မလိုပါ။
   **`NODE_ENV=production` ကို မထည့်ပါနှင့်** — build လုပ်ချိန် `npm` က
   devDependencies (vite, @vitejs/plugin-react) ကို ချန်လှပ်သွားပြီး
   `vite: command not found` ဖြင့် build fail ဖြစ်ပါတယ်။
   Username ကို File Manager ထဲက `/home/...` path မှာ ကြည့်ပြီး ပြင်ပါ။
6. **Deploy** နှိပ်ပါ။ Build log တွင် error မရှိပါက app အလုပ်လုပ်နေပါပြီ။
7. ပထမဆုံး ဖွင့်ပြီးနောက် ဝန်ထမ်း/မီနူး စသည်တို့ကို ပြင်ဆင်ပါ။

### Web App တွင် သတိထားရမည့်အချက်များ

- Hostinger က deploy တိုင်း `hbuilds/versions/<id>` အသစ် ဖန်တီးပြီး
  `hbuilds/current` ကို ချိန်းပါတယ်။ **ထို folder အတွင်း ရေးထားတဲ့ ဖိုင်များ
  ပျက်သွားနိုင်တာဖြစ်လို့** database ကို `POS_DATA_DIR` ဖြင့် အပြင်ဘက်သို့
  ရွှေ့ထားရပါမယ်။
- Environment variable ပြောင်းလျှင် redeploy လုပ်ရပါမယ်။
- Cloud server ကနေ ဆိုင်အတွင်းရှိ network printer (ESC/POS) ဆီ တိုက်ရိုက်
  မချိတ်နိုင်ပါ။ ငွေရှင်းပြီးနောက် **browser print (သို့မဟုတ် PDF)** ကို
  သုံးပါ။ Offline ဖြစ်နေချိန်တွင်လည်း browser print အလုပ်လုပ်ပါတယ်။
- Offline/PWA အလုပ်လုပ်ရန် **HTTPS** လိုအပ်ပါတယ် (Hostinger က default ပေးပါတယ်)။

### Copy repo သို့ push မရသည့်အခါ — Web Terminal ဖြင့် ကိုယ်တိုင် deploy

> 2026-11-17 မှစ၍ `shwepyithit568-commits/restaurant-pos` တွင် `kokolinn284-oss` ကို
> Write collaborator ထည့်ထားပြီး local repo ၏ `origin` သည် repo နှစ်ခုလုံးဆီ
> push လုပ်ပါတယ်။ ပုံမှန်အားဖြင့် `git push origin main` တစ်ချက်နှင့်
> Hostinger က auto-deploy လုပ်ပါမည်။ အောက်ပါနည်းကို အရေးပေါ်/အရန် သုံးပါ။

Public repo (`kokolinn284-oss/restaurant-pos`) ကို push ပြီးနောက်
hPanel → File Manager → `.../hbuilds/current/nodejs` ဖွင့်ပြီး **Terminal** နှိပ်ကာ:

```bash
export PATH=/opt/alt/alt-nodejs24/root/usr/bin:$PATH
git fetch https://github.com/kokolinn284-oss/restaurant-pos.git main
git reset --hard FETCH_HEAD
./node_modules/.bin/vite build --outDir ../dist-new
rm -rf dist.old && mv dist dist.old && mv ../dist-new dist
```

- `npm run build` ကို Web Terminal ထဲ မသုံးပါနှင့် — shell တွင် `npm` မရှိသလို
  `vite build` က `dist` ကို အရင်ရှင်းလိုက်တာကြောင့် build fail ဖြစ်ပါက site ပျက်သွားနိုင်ပါတယ်။
  အထက်ပါအတိုင်း folder အသစ်ထဲ build ပြီးမှ လဲပါ။
- Node path `alt-nodejs24` သည် hosting version ပေါ် မူတည်၍ ပြောင်းနိုင်ပါတယ်။
  `readlink /proc/<node-pid>/exe` ဖြင့် စစ်ပါ။
- ဤနည်းဖြင့် `hbuilds/current` ကို ကိုယ်တိုင်ပြင်ထားသည်ဖြစ်လို့ နောက် Hostinger
  **Deploy** တစ်ခါ လုပ်လျှင် copy repo ရှိ code ဖြင့် အစားထိုးခံရပါမည်။
  ထို့ကြောင့် push ပြီးပါက GitHub auto-deploy ကို အသုံးပြုပါ။

---

## 2.1 ဆိုင်နှင့် နမူနာပြ — Web App နှစ်ခု တွဲသုံးခြင်း

code တစ်ခုတည်း (`main`) ကို deployment နှစ်ခုအဖြစ် တင်ပါ။ **branch အသစ် မဖွဲ့ပါနှင့်** —
တစ်ပတ်အတွင်း fix တစ်ခု တဖက်ပဲ ရောက်ပြီး နမူနာဘက်က ချိုင့်တွေ ကျန်တတ်ပါတယ်။ ခြားနားချက်မှာ
environment variable နှင့် data directory သာ ဖြစ်ပါစေ။

| | ဆိုင် (`sitawgyi…`) | နမူနာပြ (`restaurant…`) |
|---|---|---|
| purpose | ကောင်တာအမှန် သုံးတဲ့ till | လူအမြင်မှာ စမ်းကြည့်နိုင်တဲ့ showcase |
| `POS_DATA_DIR` | `/home/USERNAME/pos-sitawgyi-data` | `/home/USERNAME/pos-demo-data` |
| `POS_BACKUP_DIR` | `/home/USERNAME/pos-sitawgyi-backups` | `/home/USERNAME/pos-demo-backups` |
| `TZ` | `Asia/Yangon` | `Asia/Yangon` |
| `POS_TRUST_PROXY` | `1` | `1` |
| `POS_DEMO` | **မထည့်ပါနှင့်** | `1` |
| `POS_DEMO_HINT` | — | `Owner 1234 · Cashier 1111 · Waiter 2222` |
| seeded demo ledger | `purge-demo.mjs` ဖြင့် ရှင်းရမယ် | **ထားရမယ်** — ဒါတွေက ပြသ content |
| `reset-demo.mjs` | ဘယ်တော့မှ မသုံးရ | အချိန်မှတ် (§2.1.5) |
| `GET /api/backup` | ရပါတယ် | demo guard က 403 ဖြင့် ပိတ်ထားမယ် |

Repo တစ်ခုတည်းကို Web App နှစ်ခုက ဆက်ထားတာ ရည်ရွယ်ချက်ရှိရှိပါ — directory နှစ်ခု သီးခြားစီ
ခွဲထားတာက အရေးကြီးဆုံး။ `POS_DATA_DIR` တစ်ခုတည်းကို နှစ်ဦးသုံးလျှင် ဆိုင် ledger နဲ့ demo ledger
တစ်ဖိုင်ထဲ ရောသွားပါမယ်။

တစ်ခု သိထားရမှာ: push တစ်ခါက **နှစ်ခုလုံး**ကို auto-build ပြန်လုပ်ပေးတာ၊ schema migration ပါတဲ့
commit ဆိုရင် demo DB ပေါ်မှာလည်း ပြေးပါမယ်။ ဒါက ရည်ရွယ်ချက်ပါ (code နှစ်မျှာ မကျန်အောင်)၊ ဒါပေမဲ့
migration အသစ်တစ်ခု demo မှာ အောင်၊ ဆိုင်မှာ မအောင် ဖြစ်နိုင်တဲ့ အနေအထားမျိုးကို ရှောင်ပါ။

### 2.1.1 Web App အသစ် ဖွင့်တဲ့ အဆင့်

1. hPanel → **Websites → Create site → Web App** (§2 အတိုင်း)။ domain ကို ဆိုင်ဘက်
   `sitawgyi.dataitm.com`၊ နမူနာဘက် `restaurant.dataitm.com` အဖြစ် ခွဲရွေးပါ။
2. Build settings အားလုံး §2 အတိုင်းပဲ — preset `Other`, Node `24.x`, build `npm run build`,
   output `dist`, entry `server/index.js`။
3. Environment Variables ထဲ အထက်ဇယားက တန်ဖိုးတွေ ထည့်ပါ — `/home/USERNAME/` ကို File Manager
   ထဲက လက်ရှိ path ဖြင့် လဲပါ။ `NODE_ENV` ကို **မထည့်ပါနှင့်** (§2, အဆင့် 5)။
4. **Deploy** နှိပ်ပါ။ env ပြောင်းပြီးသား ဖြစ်မှ demo guard အသက်ဝင်မယ် (§2.1.4)။

> `.env` ဖိုင်ကို Hostinger Web App မှာ အသုံးမပြုနိုင်ပါ — panel environment variables သာ။ Entry file ကို
> `server/index.js` အဖြစ် တိုက်ရိုက် run တာဖြစ်လို့ `package.json` ရဲ့ `start` (`node --env-file-if-exists=.env …`)
> မှာ သတ်မှတ်ထားတဲ့ `.env` ဖတ်ခြင်း မရောက်ပါ။

### 2.1.2 ဆိုင်ဘက် ပထမအကြိမ် ပြင်ဆင်ခြင်း

အစီအစဉ် ပြောင်းရင် အချိန်ကုန်တာများပါတယ် — demo data ရှင်းပြီးမှ မီနူးရိုက်တာ အဆင်ပြေဆုံး:

1. Deploy ဖြစ်ပြီး browser ဖွင့် → `1234` နဲ့ ဝင် → **Owner PIN ကို အရင်ပြောင်းပါ**
   (Settings → ဝန်ထမ်း)။
2. Settings မှာ ဆိုင်အမည်၊ လိပ်စာ၊ ဖုန်း၊ အခွန်/ဝန်ဆောင်ခ နှုန်း၊ payment method၊ printer တွေကို
   ဆိုင်အမှန်အတိုင်း ဖြည့်ပါ။
3. မီနူး/အမျိုးအစား/စားပွဲ/ဝန်ထမ်း/ပစ္စည်းစာရင်း တွေကို ဆိုင်အမှန်ဖြင့် ဖြည့်ပြီး seed ဟင်းတွေကို
   `MenuAdmin` ကနေ ဖျက်ပါ၊ ဒါမှမဟုတ် မိတ်ဆက်အနေနဲ့ ထားပါ။
4. demo ledger ရှင်းဖို့ အဆင်သင့်ဖြစ်ရင် hPanel မှ app ကို **Stop** လုပ်ပြီး Web Terminal (§2 ၏
   "Copy repo သို့ push မရသည့်အခါ" ခေါင်းစဉ်) ထဲ:

   ```bash
   export PATH=/opt/alt/alt-nodejs24/root/usr/bin:$PATH
   ls -l ~/pos-sitawgyi-data/pos.db-wal     # app ရပ်ထားရင် size 0 ဖြစ်ရမယ်
   node ~/hbuilds/current/scripts/purge-demo.mjs \
     --data-dir=$HOME/pos-sitawgyi-data --customers
   # dry run: ဘယ်ဇယားက ဘယ်လောက်ဖျက်မလဲ ပြပြီး exit 2 — ဘာမှ မထိသေး
   node ~/hbuilds/current/scripts/purge-demo.mjs \
     --data-dir=$HOME/pos-sitawgyi-data --customers --yes
   ```

   `--yes` မပါဘဲ ဘာမှ မဖျက်ပါ။ `--yes` နဲ့တင် `pos.pre-purge-<stamp>.db` ကို ရေးပြီး ပြန်ဖတ်အတည်ပြုကာမှ
   transaction တစ်ခုတည်းအတွင်း ဖျက်ပါတယ်။ WAL ထဲ page လက်ကျန်ရှိနေရင် (app မရပ်သေး) စကရစ်ပ်
   ကိုယ်တိုင် ငြင်းပါတယ်။
5. hPanel မှ **Start/Redeploy** → ဘီလ်တစ်ခုဖွင့်ပြီး ရက်လွှဲအချိန် မှန်မမှန် စစ်ပါ (§2.1.3)။

### 2.1.3 အတည်ပြုရန် နှစ်ဦးစလုံးအတွက်

```bash
curl -s https://<domain>/api/health
```

| field | ဆိုင် | နမူနာပြ |
|---|---|---|
| `ok` / `db` | `true` / `up` | `true` / `up` |
| `tzOffsetMinutes` | `390` | `390` |
| `sqliteTzOffsetMinutes` | `390` | `390` |
| `tzConsistent` | `true` | `true` |
| `demo` | `false` | **`true`** |

`demo` က မျှော်လင့်တဲ့ တန်ဖိုးမပေးရင် env ကို panel ထဲထည့်ပြီး **Redeploy** လုပ်ပါ — Restart က build
အဟောင်းရဲ့ environment ကို ပြန်သုံးတာမို့ guard ပိတ်ထားတယ်ထင်နေပေမဲ့ ပွင့်နေဆဲ ဖြစ်တတ်ပါတယ် (§9.1 HANDOFF)။
Monitor checks တွေ `/api/health` ကို timeout ≥ 10s နဲ့ ချထားရပါမယ် (§9 HANDOFF)။

### 2.1.4 နမူနာပြဘက် demo mode — အစီအစဉ် အရေးကြီးတယ်

`POS_DEMO=1` ဖြစ်သွားရင် guard က `PATCH /api/settings`၊ staff/PIN၊ role grants တွေကိုပါ ပိတ်ထားမိတာမို့
**config ကို အရင် ချထားပြီးမှ** demo mode သွင်းပါ:

1. §2.1.1 အတိုင်း Web App + env (`POS_DATA_DIR` သီးခြား) ဖွင့်ပါ။ `POS_DEMO` ကို **မထည့်သေးပါနှင့်**။
2. ဝင်ပြီး ဆိုင်အမည်ကို နမူနာ-brand ဖြင့် ပြောင်းပါ (ဥပမာ `စည်တော်ကြီး (နမူနာ)`) — screenshot တွေ
   ဆိုင်အမှန်လို့ မထင်အောင်။ အခွန်နှုန်း၊ payment method၊ promotion တွေလည်း စမ်းကြည့်သူတွေ
   မြင်ရတဲ့ မျက်နှာပြင် လှပအောင် ပြင်ထားပါ။
3. seed demo ledger (ဘီလ်၊ PO/GRN၊ expense) တွေကို **မဖျက်ပါနှင့်** — ဒါတွေက Reports/KDS/Analytics
   အလုပ်လုပ်နေပုံ ပြတဲ့ content တွေ ဖြစ်ပါတယ်။
4. panel env ထဲ `POS_DEMO=1` နှင့် `POS_DEMO_HINT=Owner 1234 · Cashier 1111 · Waiter 2222` ထည့်ပြီး
   **Redeploy**။ login card မှာ နမူနာ badge၊ topbar မှာ နမူနာ chip ပေါ်ရပါမယ်။
5. PIN တွေကို public ကြေညာထားတဲ့အတွက် လုံခြုံရေးက guard ပေါ် မူတည်နေပါတယ် — `POS_DEMO` ကို
   ဖျက်မယ့်အခါ **PIN အရင်ပြောင်းပါ**။

### 2.1.5 နမူနာ data ကို ပြန်ထားခြင်း (snapshot)

Golden snapshot ဆိုတာ demo data တိကျစွာ ပြသနိုင်နေချိန်ရဲ့ ပုံတူဖိုင် တစ်ခု — guard က master data ကို
ကာထားပေမဲ့ ဘီလ်/audit တွေ စုနေတာကို ရှင်းဖို့ သုံးပါတယ်။

```bash
export PATH=/opt/alt/alt-nodejs24/root/usr/bin:$PATH
ls -l ~/pos-demo-data/pos.db-wal            # app ရပ်ထားမှ size 0
node ~/hbuilds/current/scripts/reset-demo.mjs --data-dir=$HOME/pos-demo-data --save --yes
# → pos.demo-golden.db ရေးပြီး ပြန်ဖတ်အတည်ပြုပါတယ်
node ~/hbuilds/current/scripts/reset-demo.mjs --data-dir=$HOME/pos-demo-data          # dry run, exit 2
node ~/hbuilds/current/scripts/reset-demo.mjs --data-dir=$HOME/pos-demo-data --yes    # ပြန်တင်
```

**အချိန်မှတ် (cron) ချမှတ်တာက VPS/PM2 မှာသာ အဆင်ပြေပါတယ်** — snapshot ပြန်တင်ဖို့ SQLite connection
အားလုံး ပိတ်ထားရပါမယ်၊ Web App ကိုတော့ cron ကနေ ရပ်လို့မရပါ။ Web App plan မှာဆိုရင် တစ်ပတ်တစ်ခါ
panel မှ Stop → အထက်က `--yes` → Start လုပ်တာ လုံလောက်ပါတယ် — guard ရှိနေသမျှ ဘီလ်စုနေတာက
demo ကို မပျက်စီးစေပါ။ VPS (§3) မှာ:

```cron
0 4 * * * pm2 stop restaurant-pos && sleep 3 && cd /var/www/restaurant-pos && /usr/bin/node scripts/reset-demo.mjs --data-dir=/home/USERNAME/pos-demo-data --yes && pm2 start restaurant-pos
```

`--yes` တိုင်းမှာ အစားထိုးခံရမယ့် database ကို `pos.pre-reset-<stamp>.db` အဖြစ် ၃ မိတ္တူ သိမ်းထားပါတယ်
(`--keep=` ဖြင့် ပြောင်းလို့ရတယ်)။

### 2.1.6 ဘယ်တော့မှ မလုပ်ရပါ

- **ဆိုင်ရဲ့ `pos.db` / `uploads/` ကို နမူနာဘက် copy မလုပ်ရ** — ဖျောက်လို့မရနိုင်တဲ့ အမှား။ ဖောက်သည်
  ဖုန်း၊ supplier စာချုပ်၊ နေ့စဉ်အရောင်း တွေ public ဖြစ်သွားပါမယ်။ demo DB ထဲ ရောသွားပြီဆိုရင်
  snapshot ပြန်တင်ပြီး အဲဒီ data ကို public ဖြစ်သွားပြီးလို့ သဘောထားပါ။
- ဆိုင်ဘက်မှာ `POS_DEMO=1` မထည့်ရ — ကောင်တာက menu အသစ် မတင်နိုင်၊ tax မပြောင်းနိုင် ဖြစ်သွားပါမယ်။
- နမူနာဘက်မှာ `purge-demo.mjs` မလုပ်ရ — ကြည့်ရှုသူမြင်ရမယ့် ရောင်းစာရင်းနဲ့ stock ဇယားတွေ လွတ်သွားပါမယ်။
- restore endpoint မရှိပါ — `GET /api/backup` က download သာ။ ပြန်ထည့်တာက ဖိုင်ကို `pos.db` အဖြစ်
  ကူးတာဖြစ်လို့ app ရပ်ထားမှ လုပ်ရမယ် (§4)။

---

## 3. Hostinger VPS (အကြံပြု — Data နှင့် Printer အတွက်)

ဥပမာ — Ubuntu 24.04 VPS၊ domain `pos.example.com`။

### 3.1 Node.js 22 တင်

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v   # v22.13.0 သို့မဟုတ် အထက် ဖြစ်ရမည်
```

### 3.2 Code ယူပြီး build လုပ်

```bash
sudo mkdir -p /var/www/restaurant-pos
sudo chown $USER:$USER /var/www/restaurant-pos
git clone <YOUR_REPO_URL> /var/www/restaurant-pos
cd /var/www/restaurant-pos
cp .env.example .env
nano .env        # POS_DATA_DIR, POS_BACKUP_DIR, POS_TRUST_PROXY=1 ပြင်ပါ
npm ci
npm run build
```

### 3.3 PM2 ဖြင့် run

`ecosystem.config.cjs` ထဲက `/home/USERNAME/...` နှင့် `cwd` ကို သင့် server
အတွက် ပြင်ပါ။

```bash
sudo npm i -g pm2
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup    # ပြသလာသော command ကို run ပါ
```

စစ်ဆေးရန် — `pm2 logs restaurant-pos`၊ `curl http://127.0.0.1:3000/api/shop`။

### 3.4 Nginx reverse proxy + HTTPS

```bash
sudo apt install -y nginx
sudo nano /etc/nginx/sites-available/restaurant-pos
```

```nginx
server {
  listen 80;
  server_name pos.example.com;
  client_max_body_size 12m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    # SSE (/api/events) အတွက် buffering ပိတ်ထားရမည်
    proxy_buffering off;
    proxy_read_timeout 3600s;
  }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/restaurant-pos /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d pos.example.com
```

Firewall —

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
```

> MySQL/PostgreSQL မလိုပါ။ SQLite ဖိုင်ကို `POS_DATA_DIR` ထဲမှာ သိမ်းပါတယ်။

---

## 4. Backup နှင့် ပြန်လည်ထည့်သွင်းခြင်း

- App က နေ့စဉ် `POS_BACKUP_DIR/pos-YYYY-MM-DD.db` ကို အလိုအလျောက်
  backup လုပ်ပြီး ရက် ၃၀ ထိ သိမ်းထားပါတယ်။
- လက်ဖြင့် backup — admin အနေဖြင့် `GET /api/backup` (login လိုအပ်) ကို
  download လုပ်နိုင်ပါတယ်။
- ပြန်ထည့်ရန် — app ကို ရပ်ပြီး backup ဖိုင်ကို `POS_DATA_DIR/pos.db`
  အဖြစ် ကူးထည့်ပါ။ ထို့နောက် `pm2 restart restaurant-pos`။
- Hostinger Web App သုံးလျှင် `pos-data` folder ကို File Manager မှ
  periodic download လုပ်ထားပါ (plan backup တွင် မပါနိုင်)။

---

## 5. Update လုပ်ခြင်း

VPS:

```bash
cd /var/www/restaurant-pos
git pull
npm ci
npm run build
pm2 restart restaurant-pos
```

Web App: `git push origin main` လုပ်ပါ — `origin` က
`kokolinn284-oss/restaurant-pos` နှင့် Hostinger copy repo နှစ်ခုလုံးဆီ
push လုပ်ပြီး Hostinger က auto-deploy လုပ်ပါတယ်။
copy repo သို့ push မရပါက အပေါ် (2. ကဏ္ဍ) ရှိ Web Terminal နည်းဖြင့် deploy လုပ်ပါ။
`POS_DATA_DIR` က build အပြင်ဘက်ဖြစ်လို့ data မပျက်ပါ။

---

## 6. Offline နှင့် PWA အပြုအမူ

- App သည် service worker ဖြင့် UI ကို cache လုပ်ထားပြီး၊ ကွန်ရက်ပြတ်ချိန်တွင်
  စားပွဲရွေး → အစားအသောက်ထည့် → ငွေရှင်း → ပြေစာထုတ် အထိ ဆက်လုပ်နိုင်ပါတယ်။
- ငွေရှင်းပြီး order များကို browser ထဲ (localStorage) တွင် သိမ်းထားပြီး
  ကွန်ရက်ပြန်ရလျှင် အလိုအလျောက် (နှင့် Sync ခလုတ်ဖြင့်) server သို့ ပို့ပါတယ်။
  ထပ်ခါထပ်ခါ ပို့သော်လည်း order မပွားပါ (`client_ref` ဖြင့် တားထားသည်)။
- Offline data သည် **ထို browser/device တစ်ခုတည်း** အတွက်သာ ဖြစ်ပါတယ်။
  Browser data ရှင်းလင်းခြင်း၊ Incognito သုံးခြင်း၊ တခြား device ဖြင့်
  ဝင်ခြင်းတို့တွင် မျှဝေမရပါ။
- ဆိုင်တွင် အနည်းဆုံး device တစ်ခုကို ပုံမှန် online ထားပြီး sync လုပ်ပေးပါ။
- Sync မအောင်မြင်သေးသော order များကို App ထိပ်ရှိ Sync badge တွင်
  ကြည့်နိုင်ပါတယ်။

---

## 7. ပြဿနာဖြေရှင်းခြင်း

| လက္ခဏာ | အကြောင်းရင်း / ဖြေရှင်းနည်း |
|---|---|
| `node:sqlite` error | Node 22.13 အောက် ဖြစ်နေသည်။ Node version မြှင့်ပါ။ |
| Deploy ပြီးတိုင်း data ပျောက် | `POS_DATA_DIR` ကို `hbuilds/current` အတွင်း ထားမိသည်။ အပြင်ဘက်သို့ ရွှေ့ပါ။ |
| `vite: command not found` | Environment variables ထဲတွင် `NODE_ENV=production` ထည့်ထားသည်။ ဖျက်ပြီး redeploy လုပ်ပါ။ |
| 502 / app မတက် | `pm2 logs`၊ build log စစ်ပါ။ `PORT` ကို ကိုယ်တိုင် မသတ်မှတ်ပါနှင့် (Web App)။ |
| Realtime အလုပ်မလုပ် | Nginx တွင် `proxy_buffering off;` ထည့်ပါ။ |
| Sync မဝင် | Online ဖြစ်ကြောင်း၊ ဝန်ထမ်း role (waiter က ငွေရှင်းပြီး sync မလုပ်နိုင်) စစ်ပါ။ |
| Printer မထုတ် | Cloud မှ LAN printer မရောက်နိုင်ပါ။ Browser print သုံးပါ။ |

---

## 8. ကိုးကား

- [How to add a Node.js web app in Hostinger](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/)
- [Node.js Hosting](https://www.hostinger.com/nodejs-hosting)
