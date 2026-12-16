# ماتریس ممیزی استاتیک OpenCode Session Scheduler

**دامنه:** تمام بندهای [سند معماری](opencode-session-scheduler-fa.md)، قرارداد OpenCode 2.5.1، کد Scheduler، رابط، نصب، مرز حساب/پروژه، تست و پذیرش Sub2API Plus. این ممیزی و اصلاحات در همان [PR #2](https://github.com/Adiuse/open-code-plus/pull/2) انجام شده‌اند؛ مبنای بازبینی اولیه commit `8ab413b55e5805a85c6a8132be0b14aabb253b00` است. این سند هیچ ادعایی دربارهٔ نصب یا اجرای واقعی روی دستگاه کاربر ندارد.

## روش و معنی وضعیت

- **تأیید محلی:** مسیر کد بررسی شده و تست محلی مناسب (SQLite واقعی، HTTP واقعی محلی، SDK نصب‌شده با پاسخ کنترل‌شده، mock یا build) موفق است.
- **بازبینی استاتیک:** کد یا قرارداد بررسی شده؛ آزمون محلی محدود است.
- **نیازمند پذیرش زنده:** ساختار یا پیاده‌سازی موجود است، اما شواهد عملیاتی نسخه/حساب/سرویس واقعی در دسترس نیست. این وضعیت معادل تکمیل پذیرش نیست.
- **وابستگی بیرونی:** رفع یا اثبات کامل به OpenCode یا Sub2API Plus واقعی وابسته است. SDK محلی فقط قرارداد serialization و پاسخ مورد انتظار را نشان می‌دهد.

مرجع تست‌های رگرسیون: [scheduler.test.mjs](../../tests/scheduler.test.mjs)، [scheduler-http.test.mjs](../../tests/scheduler-http.test.mjs). مرجع عملیاتی: [راهنمای نصب و تنظیمات](../../scheduler/README.md).

## ۱. ماتریس تطبیق الزامات

| شناسه / بند سند | الزام و معیار | شواهد کد و آزمون | نتیجه و حدود |
|---|---|---|---|
| R01 / ۱–۳ | دکمه + بالا و پایین؛ چندین تعریف مستقل برای همان Session یا Sessionهای مختلف؛ بدون سقف ثابت فهرست | [index.html](../../scheduler/public/index.html)، [app.js](../../scheduler/public/app.js): `newDraft`، `card`؛ HTTP CRUD، unique ID؛ smoke DOM | تأیید محلی؛ مشاهدهٔ رابط واقعی در مرورگر/دسکتاپ لازم |
| R02 / ۲–۳،۵ | انتخاب پروژه و Session واقعی با ID، عنوان فقط برای نمایش | [adapter.mjs](../../scheduler/adapter.mjs): `scopes/list/verify`؛ تست مالکیت، symlink، مقصد archived و overlap | تأیید محلی؛ pagination با SDK واقعی نیازمند بررسی زنده |
| R03 / ۲،۶–۷ | ارسال یک‌باره به همان ID، بدون ساخت Session تازه یا تغییر تاریخچه | [engine.mjs](../../scheduler/engine.mjs): `handle`، Adapter `submit`؛ تست واقعی serialization مسیر prompt با ID ثابت و بدون model override | تأیید قرارداد محلی؛ انتخاب صریح تنظیمات طبق بخش ۵؛ دریافت دقیق در Session واقعی لازم |
| R04 / ۲،۶–۸ | interval (از جمله ۵ ساعت)، daily، weekly، next due و occurrence مستقل | [time.mjs](../../scheduler/time.mjs): `validateSpec/nextDue/elapsed`؛ تست interval و daily/weekly در DST، Store `materialize` | تأیید محلی؛ ۵ ساعت صرفاً قاعده زمانی است |
| R05 / ۲–۳،۶–۷ | ویرایش پیام، موعد، تکرار، مقصد؛ revision و حفظ تاریخچه | [store.mjs](../../scheduler/store.mjs): `replace/assertEditable`، HTTP PUT؛ تست revision، edit و جلوگیری از بازاستفاده موعد attempted/abandoned | تأیید محلی؛ پیام تحویل‌شده تغییر نمی‌کند |
| R06 / ۲–۳،۷ | توقف/فعال‌سازی، لغو/حذف با تأیید، عدم interrupt | Store `setEnabled/remove/resolve/promote`؛ UI confirm؛ تست pause و edit حین preflight، missed policy | تأیید محلی؛ close/stop سیستم واقعی لازم |
| R07 / ۳ | خطای قابل فهم و حفظ پیش‌نویس؛ کپی اختیاری؛ وضعیت فعلی و next due | UI `act/refresh/showLogin/card`، status label، detail و clipboard با تأیید؛ HTTP auth/CRUD و DOM smoke | تأیید محلی برای CRUD؛ کپی و ظاهر واقعی نیازمند پذیرش مرورگر |
| R08 / ۴،۱۱ | سرویس پس‌زمینه مستقل از GUI و MCP Bridge | [serve.mjs](../../scheduler/serve.mjs)، [run-scheduler.sh](../../scripts/run-scheduler.sh)، [install-scheduler-service.sh](../../scripts/install-scheduler-service.sh)؛ engine clock مستقل از network | بازبینی استاتیک + bash syntax؛ systemd واقعی و بسته شدن UI هنوز لازم |
| R09 / ۴،۱۱ | extension point رسمی/companion مجاز، ورودی از OpenCode | [gui.tsx](../../scheduler/plugin/src/gui.tsx)، GUI SDK 2.5.1؛ Vite build و typecheck؛ UI وب companion | تأیید build؛ launcher بومی است، مدیریت کامل در companion نه پنجره بومی؛ load واقعی Desktop لازم |
| R10 / ۴.۱،۵ | Scheduler مستقل از Provider، بدون fallback/OAuth/تغییر Provider یا حساب؛ مدل فقط با انتخاب صریح در همان Provider | Adapter فقط OpenCode loopback، `session.prompt` با ID و text؛ تست SDK؛ هیچ فراخوانی مستقیم ChatGPT؛ از بازبینی بخش ۶ GET محدود manifest Gateway اختیاری | تأیید محلی؛ رفتار واقعی Provider تحت کنترل OpenCode/Gateway است |
| R11 / ۴.۱،۱۰،۱۲ | مسیر واقعی Sub2API Plus، Browser Agent پروفایل همان حساب، Tool Calling واقعی | [قرارداد PR #5](https://github.com/Adiuse/sub2api-/pull/5)، مستند config و acceptance در README؛ Scheduler از Session موجود استفاده می‌کند | وابستگی بیرونی / پذیرش زنده؛ تست mock نمی‌تواند این مسیر را اثبات کند |
| R12 / ۵،۹ | حساب جدا؛ port/credential/state مستقل؛ accountId از مالک نه payload | `readAccount`، run script check CLI bind، Store meta account، HTTP strict fields؛ تست DB owner mismatch و spoof | تأیید محلی؛ portal با سه سرویس HTTP مستقل تست شد؛ آزمون سه کاربر لینوکس و سه سرور واقعی لازم |
| R13 / ۵،۹ | دامنهٔ پروژه معتبر و واقعی، عدم انتخاب مقصد جایگزین | Adapter `scopes/verify` دو بار قبل از تحویل، realpath، رد scope هم‌پوشان، archived و project mismatch؛ تست direct rejection | تأیید محلی؛ config تغییر یافته در سرور واقعی تست شود |
| R14 / ۵ | ابزار، sandbox، مجوز اجرا، Manager/Subagent مطابق OpenCode؛ مستقل از Bridge job | Adapter هیچ Shell/tool اجرا نمی‌کند؛ هیچ ایجاد Session و هیچ قبول Bridge job؛ prompt با delivery queue | بازبینی استاتیک؛ چرخه واقعی ابزار و permission نیازمند پذیرش |
| R15 / ۶ | Schedule و Occurrence مستقل، account/project/session، snapshot، revision، UTC، شناسه و شمارنده | Store schema v3، `idFor`، request_id، meta account، history؛ تست FIFO/ID، migration | تأیید محلی؛ عنوان از کشف Session، مالک از meta به‌جای ستون تکراری؛ تاریخچه زمان ثبت تأیید را نشان می‌دهد، نه زمان پذیرش ناشناخته سرور |
| R16 / ۶،۸ | SQLite atomic، migration نسخه‌دار، restart و عدم بازپخش | Store BEGIN IMMEDIATE، unique(schedule_id,due)، WAL/FULL، `recover`؛ تست file DB، v1 migration، دو handle | تأیید محلی؛ قبل از upgrade پشتیبان‌گیری در حالت توقف |
| R17 / ۷–۸ | FIFO در همان Session، claim اتمیک و سقف موازی حساب | Store `candidates/claim/promote`، Engine `concurrency/batch`؛ تست claim مستقیم، دو connection، due ties | تأیید محلی؛ race با کاربر/Bridge بیرون از قفل داخلی است؛ queue SDK باید زنده تست شود |
| R18 / ۷،۱۰ | Session busy/inbox مشغول، بدون interrupt و انتظار | Adapter `preflight`: active + inbox + verify؛ `delivery:'queue'`؛ تست busy، عدم مصرف attempts در preflight | تأیید محلی؛ guardهای اضافهٔ بخش ۵؛ race واقعی و queue server نیازمند پذیرش |
| R19 / ۷–۸ | جلوگیری از ارسال در race edit/pause/delete | `checking` قبل از شبکهٔ ارسال، `promote` atomic revision/enabled predicate، stop-before-submit؛ تست pause/edit، abandoned occurrence | تأیید محلی؛ پس از dispatch نمی‌توان پیام را پس گرفت |
| R20 / ۷–۸ | delivery vs execution، correlation و تاریخچه | Adapter `submit/findDelivery/execution`، Store `finish/noteExecution`، UI detail؛ تست ack exact ID/body، pagination و interleaving | تأیید محلی؛ نتیجهٔ idle واقعی و Gateway trace لازم |
| R21 / ۸ | crash/timeout ambiguity، هیچ blind replay، reconciliation | request_id پایدار و مهاجرت ID قبلی، `recover/unknown/reconciled`؛ تست crash-before/after-submit، generic 409 و timeout، exact ack | تأیید محلی؛ exactly-once بیرونی تضمین نشده؛ نبود evidence = delivery_unknown |
| R22 / ۸ | rate limit، reset معتبر/Retry-After، backoff محدود، عدم account fallback | `confirmedRejection/reportedRetryUntil`، Engine `defer/hold`، Store `usageHold`؛ تست 429، reported delay، provider مشترک، explicit acknowledgment | تأیید محلی؛ hold برای همان session/provider معلوم در همان حساب است؛ درخواست از قبل in-flight قابل بازپس‌گیری نیست |
| R23 / ۴.۱،۸ | تفکیک authentication، destination/browser binding، unavailable/timeout و مدل ناموفق | Adapter `reasonFor/confirmedRejection/executionError`، UI وضعیت؛ تست structured errors و unknown post-submit | تأیید محلی قرارداد SDK؛ نام/error-body واقعی Gateway هنوز باید با trace غیرحساس تطبیق داده شود |
| R24 / ۸ | reboot/suspend، skip و latest-only catch-up، عدم burst | Store `materialize/setEnabled`، time `elapsed`؛ تست missed/coalescing، resume، interval | تأیید محلی؛ wake-from-suspend یا اجرای زمان دقیق تضمین نمی‌شود |
| R25 / ۲،۸ | timezone IANA، UTC، DST و بازهٔ تاریخ | time `localToUtc/nextDue`؛ تست Tehran، DST gap/fold، روزانه/هفتگی؛ UI timezone | تأیید محلی؛ سال ۲۰۰۰–۲۱۰۰؛ موعد نامعتبر/دوپهلو رد یا در recurrence رد می‌شود |
| R26 / ۸–۹ | تک فرآیند، stop/restart، قفل و مالکیت فایل | flock، فایل خصوصی، DB owner، Engine stop/fatal؛ تست recovery و دو DB connection | بازبینی استاتیک و تأیید محلی تراکنش؛ دو پروسه و systemd واقعی باید زنده تست شود |
| R27 / ۹ | local-only API auth، CSRF، Host، عدم token در URL/لاگ | [http.mjs](../../scheduler/http.mjs)، serve loopback، cookie مجزا و TTL، logout revoke، CSP؛ تست auth، CSRF، spoof، expiry و replay | تأیید محلی؛ HTTP فقط loopback؛ portal opt-in یک‌بارمصرف و grant موقت طبق بخش ۵؛ امنیت سیستم‌عامل/کاربر شرط است |
| R28 / ۹ | secrets خارج از DB/copy/log؛ داده خصوصی با مجوز محدود | scripts، serve 0700/0600، token جدا، raw error body ثبت نمی‌شود؛ copy محدود به spec و تأیید صریح | بازبینی استاتیک؛ SQLite رمزنگاری‌شده نیست؛ مالک لینوکس باید از فایل محافظت کند |
| R29 / ۹،۱۱ | بودجهٔ منابع، retention، history و عملیات قابل تنظیم | [settings.mjs](../../scheduler/settings.mjs)، README جدول تنظیمات؛ test bounds، redaction و dedupe، fair rotation | تأیید محلی؛ redaction امن‌پاک‌کردن نیست و metadata را برای جلوگیری از ارسال دوباره حفظ می‌کند؛ ظرفیت دیسک محدود است |
| R30 / ۱۰–۱۲ | شواهد جامع تست، build، نصب، مسیر واقعی و عدم ادعای پذیرش بدون trace | مجموعه تست، SDK serialization، typecheck/build، راهنمای live زیر | تست محلی موفق؛ تعریف پایان عملیاتی هنوز برقرار نشده چون OpenCode واقعی و Gateway در دسترس نبود |

## ۲. یافته‌ها و اصلاحات ممیزی

| ID | شدت / نقص | اصلاح و شاهد رگرسیون |
|---|---|---|
| F01 | بالا — claim قبلی قبل از preflight مانند dispatch بود؛ pause/edit و crash می‌توانستند ارسال یا ابهام کاذب ایجاد کنند | وضعیت checking، revision-checked promote، بازیابی pre-submit در برابر dispatch؛ تست preflight crash و pause/edit race |
| F02 | بالا — شناسه/ack کافی نبود و پاسخ 409/متن شبیه 429 می‌توانست retry خطرناک بسازد | ID timestamp-compatible و حفظ ID v1، ACK exact session/ID/body، ردشدن صریح در برابر ambiguous، تست exact acknowledgement/409 |
| F03 | بالا — امکان leapfrog از claim مستقیم و توقف بررسی خطاهای قدیمی | FIFO در query و transaction، دو handle، rotation بر اساس reconcile_checked، clock مستقل از network؛ تست claim و fairness |
| F04 | بالا — تلاش busy به‌عنوان attempt ارسال حساب می‌شد، limite budget و hold کافی نبود | شمارندهٔ جدا failures/attempts، backoff و Retry-After، hold همان provider/حساب، release صریح؛ تست busy/429/provider |
| F05 | بالا — نتیجه مدل می‌توانست از پیام کاربر دیگر یا تاریخچه ناقص برداشت شود | paging، exact user text/ID، idle attributable، interleaving unknown، طبقه‌بندی خطاهای ساختاری؛ تست history pagination و مدل |
| F06 | بالا — مقصد overlap/archived یا مسیر symlink خطر نقض scope داشت | realpath و scope unambiguous، دوباره verify، هشدار discovery budget؛ تست mismatch/symlink/overlap |
| F07 | بالا — cookie با token ثابت و logout فقط در مرورگر بود | random session جدا، expiry/revoke در سرور، strict field/CSRF/Host، محدودیت connection/body، تست token-as-cookie و cookie replay |
| F08 | متوسط — رفتار وقفه، missed/paused و تکرار اشتباه قابل وقوع بود | اعمال مجدد سیاست missed روی resume، جلوگیری از reuse موعد abandoned/attempted، calendar حد ۲۱۰۰؛ تست catch-up/weekly/abandon |
| F09 | متوسط — بودجه‌های ثابت و نبود سیاست نگهداری مستند | settings محدود و قابل پیکربندی، max message، retention opt-in با حفظ ID، rotation؛ تست settings/redaction |
| F10 | متوسط — نقص دیدپذیری UI و از دست رفتن پیش‌نویس با expiry | آخرین وضعیت، موعد، attempts، correlation و detail execution، کپی اختیاری با تأیید متن، حفظ پیش‌نویس در re-login؛ HTTP/DOM smoke |
| F11 | متوسط — نصب می‌توانست unit سفارشی را جایگزین کند و PATH سرویس CLI را پیدا نکند | نصب اتمیک، --replace صریح و backup، PATH مسیر Node و OpenCode، lock/file safety، bash syntax |
| F12 | بالا — خطاهای persistence هنگام reconcile یا finish ممکن بود پنهان شوند | تفکیک I/O شبکه/DB، بررسی نتیجهٔ finish، توقف fatal و انتظار برای settle شدن batch؛ تست disk failure و lost claim |
| F13 | متوسط — ردشدن 429 پیش از تحویل فقط یک Session را کند می‌کرد، نه provider معلوم همان حساب | منبع hold پایدار مستقل از hold ارثی و حتی حذف برنامه، backoff گزارش‌شده، بازبینی provider مشترک و release صریح؛ تست 429 و جلوگیری از hold چرخه‌ای |
| F14 | وابستگی‌ها | نتیجهٔ اسکن و اصلاحات در بخش تست و امنیت ثبت شده‌اند. |

## ۳. اجرای تست و محدودیت شواهد (ممیزی اولیه پیش از توسعهٔ چند حساب)

| اجرا | نتیجه نهایی محیط محلی |
|---|---|
| `TMPDIR=<writable-temp-dir> npm test` | ۵۸ موفق، ۰ ناموفق؛ ۱۹ تست Bridge قبلی + ۳۹ تست Scheduler/HTTP (۲۳ تست افزوده نسبت به پیاده‌سازی اول) |
| `npm run typecheck`، `npm run build` | موفق |
| `npm run scheduler:build-plugin`، typecheck منبع GUI با TypeScript | موفق |
| `bash -n scripts/run-scheduler.sh scripts/install-scheduler-service.sh` | موفق |
| smoke DOM + API HTTP محلی | موفق، فقط تست عملکرد محدود و نه browser visual |
| نسخه SDK | `@opencode/client@2.5.1` و `@opencode/plugin@2.5.1`؛ بدون تغییر نسخه SDK هدف |

تست DOM با JSDOM در یک HTTP server محلی (ورود → افزودن دو برنامه → نمایش ذخیره‌شده → pause) موفق بود؛ این smoke مکمل خارج از suite مخزن بود و نه آزمون واقعی مرورگر. Chromium در محیط اجرا binary قابل استفاده نداشت. اتصال به حساب‌های واقعی کاربر، user systemd و Gateway/Browser Agent واقعی فراهم نشد. هیچ تماس مستقیمی با ChatGPT و هیچ تغییر credential یا حساب انجام نشده است.

### اسکن وابستگی‌ها (npm audit)

| دامنه | قبل | بعد از اصلاح |
|---|---|---|
| root runtime (`npm audit --omit=dev`) | ۱ high در Zod | ۰ یافتهٔ گزارش‌شده؛ ارتقاء Zod 3.25.76 → 4.6.7، تست و typecheck موفق |
| GUI plugin (`npm audit`) | ۲۰ یافته (۱ critical، ۳ high، ۱۵ moderate، ۱ low) | ۱۶ گزارش (۰ critical، ۱ high، ۱۵ moderate، ۰ low)؛ Vite 7.3.1 → 7.3.8، Solid 1.9.9 → 1.9.21، Seroval 1.3.2 → 1.6.12، esbuild 0.27.7 → 0.28.2 در lockfile |
| موارد باقیمانده در SDK GUI | زنجیرهٔ transitive `@opencode/plugin@2.5.1 → @opencode/util@2.5.1` | `tar` high (نسخهٔ نصب‌شده 7.5.24)، و ۱۵ گزارش moderate در زنجیرهٔ npm packaging، glob/minimatch و sigstore/tuf. اصلاح خودکار سازگار انجام شد، ولی این موارد رفع نشده‌اند؛ به‌روزرسانی upstream یا بازآزمایی سازگاری برای رفع لازم است. |

نسخهٔ SDK رسمی 2.5.1 عمداً حفظ شد تا قرارداد هدف تغییر نکند. `npm audit fix --force` یا override عمدهٔ وابستگی‌های پین‌شده بدون آزمون Desktop اعمال نشده است. ساخت launcher فقط import رسمی GUI و بازکردن URL loopback دارد؛ وابستگی‌های زنجیرهٔ SDK همچنان در نصب وجود دارند و یافتهٔ اسکن به معنای اثبات بهره‌برداری از مسیر Scheduler نیست. با وجود کاهش هشدارها، این PR را به‌عنوان بدون آسیب‌پذیری یا آمادهٔ production معرفی نمی‌کنیم. اسکن پایگاه npm محدود به اطلاعات موجود در زمان ممیزی است.

## ۴. پذیرش زنده الزامی قبل از Merge/فعال‌سازی

| شناسه | روی محیط واقعی کاربر | شواهد لازم برای تأیید |
|---|---|---|
| L01 | نصب همان branch و build افزونه در OpenCode 2.5.1؛ بازکردن command/composer pill و داشبورد | نسخه، build، تصویر/ثبت عملکرد + بالا و پایین، ویرایش، توقف، حذف، تاریخچه، کپی |
| L02 | نصب سرویس در کاربر لینوکس هدف؛ دو موعد harmless یک‌باره یکی پس از دیگری ـ UI بسته | journal غیرحساس، session ID ثابت، occurrence/request/message ID، دقیقاً یک user message در هر موعد |
| L03 | یک Session busy؛ برنامهٔ هم‌زمان در همان Session و Session دیگر | انتظار، FIFO، نبود interrupt، حفظ سقف parallel و queue behavior در race |
| L04 | توقف/راه‌اندازی service پیش و پس از submit؛ سناریوی suspend/offline | داده باقی بماند، missed/catch-up محدود، unknown بدون replay، reconciliation با شناسهٔ واقعی |
| L05 | جداگانه با دو Linux user، دو OpenCode server و پروژه‌های غیرهم‌پوشان | عدم دسترسی cookie/token/config/DB یا Session حساب دیگر؛ رد مقصد نامعتبر؛ عدم fallback |
| L06 | پیکربندی Provider همان Session به Gateway حساب‌پین‌شده Sub2API Plus؛ زمان‌بندی پیام harmless و یک read-only tool محلی | trace غیرحساس Scheduler → OpenCode → Gateway → Browser Agent همان حساب → پاسخ و tool result در OpenCode؛ عدم دسترسی مستقیم Scheduler به ابزار/مرورگر |
| L07 | Provider/Gateway محدودیت 429، auth، browser binding، unavailable و timeout | status صحیح و Retry-After معتبر یا backoff محافظه‌کارانه؛ تحویل جدا از اجرای مدل، بدون ارسال مبهم مجدد یا تغییر حساب |
| L08 | بررسی outcome, retry, history و account boundary روی نسخهٔ واقعی SDK/Server | exact ack/pagination/idle semantics، اجرای دوباره پس از restart بدون duplicate؛ تطبیق error taxonomy با Gateway واقعی |

**نتیجهٔ ممیزی:** نواقص قابل شناسایی در کد Scheduler اصلاح شده‌اند؛ پذیرش عملیاتی کامل تا ثبت شواهد L01–L08 و بررسی هشدارهای وابستگی باقیمانده باز است. وضعیت تحویل نامشخص عمداً fail-closed باقی می‌ماند؛ هیچ تضمین exactly-once خارجی یا زمان reset حساب داده نمی‌شود.

## ۵. ممیزی توسعهٔ چند حساب و انتخاب تنظیمات اجرا

**مبنای توسعه:** commit ممیزی اولیه `2ad729b61790d5260f5677d43a69794b3802aa62` در همان PR #2. این بخش تکمیل‌کنندهٔ ۳۰ ردیف قبلی است؛ نسخهٔ schema فعلی ۳ است. جزئیات معماری در بخش ۱۳ سند اصلی.

| شناسه | الزام | شواهد پیاده‌سازی و آزمون | نتیجه |
|---|---|---|---|
| M01 | سه یا بیشتر حساب مستقل، هرکدام چند Session و چند برنامه | [portal.mjs](../../scheduler/portal.mjs)، [portal-client.mjs](../../scheduler/public/portal-client.mjs)، [HTTP](../../scheduler/http.mjs)؛ سه HTTP server و DB مستقل حتی با project/session ID یکسان | تأیید محلی؛ سه حساب واقعی لازم |
| M02 | انتخاب حساب، نمای کلی همهٔ زمان‌بندی‌ها، CRUD و حفظ پیش‌نویس مستقل | [portal.html](../../scheduler/public/portal.html)، [app.js](../../scheduler/public/app.js): account selector، metadata overview، account context و exclusive UI؛ تست portal CRUD و smoke DOM | تأیید محلی؛ نمای واقعی Desktop لازم |
| M03 | جداسازی سرویس و دسترسی، عدم انتقال اعتبارنامهٔ دائمی | pairing code یک‌بارمصرف ۵ دقیقه‌ای فقط از local login، grant ۸ ساعته فقط حافظه، درخواست بدون cookie، exact Origin/Host/account identity، revoke grant مستقل و revoke همه توسط مالک | تأیید محلی؛ تست expiry/reuse/spoof/cross-account/revoke |
| M04 | حفظ اجرای پس‌زمینه بدون portal و عدم proxy | portal static-only، API هر حساب مستقل، هیچ DB/credential server-side مرکزی؛ تست static asset only و logout بدون حذف schedule | تأیید محلی؛ user systemd و origin واقعی لازم |
| M05 | Build/Plan و Agent واقعی از scope | [selection.mjs](../../scheduler/selection.mjs)، Adapter `catalog` با agent.list location، فیلتر primary/all غیرمخفی؛ تست catalog و SDK switchAgent | تأیید محلی؛ فهرست Agent واقعی لازم |
| M06 | مدل و سطح استدلال (Variant) معتبر همان Provider | API model.list، مدل chat enabled، فهرست Variant، مدل/Agent default foreign رد می‌شود؛ تست schema/catalog/removed variant و SDK switchModel | تأیید محلی؛ نگاشت variant واقعی در Gateway لازم |
| M07 | پیش‌فرض حفظ تنظیمات، Match-only در برابر Apply | انتخاب nullable با policy صریح؛ match هیچ switch نمی‌کند؛ apply با quiet window و guard؛ تست legacy/match/apply | تأیید محلی؛ رفتار واقعی switchها لازم |
| M08 | snapshot مستقل، migration v2→v3، شواهد durable | [store.mjs](../../scheduler/store.mjs): selection/resolved/observed، configuration_events؛ تست ID/مهاجرت/رویدادها | تأیید محلی |
| M09 | عدم تداخل با اجرای جاری و inbox | Adapter idleSnapshot، latest message، timestamps و بازه آرام؛ تست busy/inbox و تغییر snapshot در زمان catalog | تأیید محلی؛ race نهایی سرور atomic نیست |
| M10 | عدم تداخل با ویرایش/توقف/حذف حین switch | Engine claimValid + beginConfiguration + recordConfiguration، guard قبل/بعد، pause/delete tests، حفظ hold حتی بعد از delete، بدون rollback | تأیید محلی؛ API خارجی CAS ندارد |
| M11 | قطع ارتباط/crash در پیکربندی، retry و recovery | configuring → blocked_configuration نیازمند بازبینی؛ ثبت requested/verified/blocked، retry صریح و اصلاح binding ناقص SQL بازبینی؛ تست crash/abandon/retry | تأیید محلی |
| M12 | صف مستقل Sessionها، عدم تغییر مدل قبل از اتمام کار قبلی، سقف account | FIFO و gate اجرای pending وابسته به selection؛ تست concurrent same session و other session | تأیید محلی؛ busy race واقعی لازم |
| M13 | تحویل از اجرای مدل جدا؛ تشخیص تنظیم واقعی/نامشخص و عدم replay | اولین assistant منتسب به user message شناسه‌دار، resolved vs observed، configuration_review_required مستقل از 429، deadline؛ تست mismatch/unverified/ack | تأیید محلی؛ trace واقعی مدل/ابزار لازم |
| M14 | launcher داخل OpenCode، مسیر مستقل local/portal | [gui.tsx](../../scheduler/plugin/src/gui.tsx) با دو Command و pill portal در صورت config؛ build و typecheck GUI | تأیید build؛ native GUI load واقعی لازم |
| M15 | حفظ Account/Provider binding به Sub2API Plus و کنترل permission | فقط مدل same-provider انتخاب صریح، هیچ credential مستقیم ChatGPT؛ کلید Gateway فقط private account-local در حالت strict بخش ۶، هیچ permission override، مستند شرط عدم atomicity | بازبینی استاتیک + تست SDK؛ پذیرش Sub2API Plus واقعی باز است |

### نتیجه تست این توسعه

- `npm test`: **۸۴ تست موفق، ۰ ناموفق**؛ ۱۹ تست Bridge و ۶۵ تست Scheduler/HTTP/portal (۲۶ تست رگرسیون افزوده نسبت به ممیزی اولیهٔ ۵۸ تست).
- `npm run test:scheduler` زیرمجموعهٔ ۶۵ تست Scheduler شامل سه سرویس، pairing، catalog، race، restart و migration.
- `npm run typecheck`، `npm run build`، `npm run scheduler:build-plugin`، typecheck GUI: موفق.
- smoke مکمل DOM خارج از suite مخزن: ورود local، ساخت کد اتصال، ایجاد دو برنامه، pause و revoke؛ portal سه حساب، انتخاب Agent/model/variant، نمای کلی، حفظ پیش‌نویس هنگام switch و logout حساب؛ هر دو موفق. این تست‌ها از پاسخ‌های کنترل‌شده SDK/HTTP و DOM محلی استفاده کرده‌اند، نه Chromium یا Desktop واقعی.
- هیچ نسخهٔ SDK یا وابستگی در این توسعه تغییر نکرده؛ هشدارهای قبلی SDK GUI پابرجا هستند. هیچ دسترسی به حساب واقعی یا secret کاربر انجام نشد.

### شواهد پذیرش زنده افزوده

| ID | سناریو | معیار پذیرش واقعی |
|---|---|---|
| L09 | سه Linux owner و OpenCode server مستقل، portal روی loopback، اتصال یک‌بارمصرف و کنترل مجوز | هر حساب ۳ یا چند Session و scheduleهای مستقل، هیچ دسترسی بدون pairing و هیچ Provider/account fallback؛ لغو grant حساب B به A/C یا وظایف background اثر نگذارد |
| L10 | Build/Plan و چند مدل/Variant واقعاً ارائه‌شده توسط Sub2API Plus | فهرست واقعی SDK، انتخاب و تأیید همان مدل/Variant در پیام assistant و trace غیرحساس Gateway؛ در صورت عدم پشتیبانی توقف بدون جایگزین |
| L11 | دستی هم‌زمان در OpenCode: تغییر Agent، تغییر مدل، شروع prompt و pause/edit/delete حین آماده‌سازی | هیچ switch بعد از تشخیص تداخل، ثبت رویداد و blocked_configuration، بدون ارسال مبهم یا rollback کور؛ بررسی پنجرهٔ race خارجی پیش از ادعای قفل سراسری |
| L12 | چند موعد هم‌زمان با انتخاب متفاوت در همان Session، restart وسط configuration و پس از prompt | FIFO و انتظار پایان مشاهدهٔ قبلی، recovery دستی برای configuration، reconciliation پیام و عدم تکرار، hold مستقل در mismatch |
| L13 | portal و local GUI launcher در OpenCode Desktop نصب شده و سیستم واقعی | دو command، pill، گزینه‌های واقعی، overview و انتخاب حساب/Session، همهٔ برنامه‌ها پس از بسته‌شدن portal و OpenCode UI در account service باقی بمانند |

**مرز اثبات:** SDK نصب‌شده دستورات switchAgent و switchModel را جدا از prompt می‌فرستد؛ endpoint اتمیک شرطی برای مجموعهٔ این تغییرات در قرارداد بررسی‌شده وجود ندارد. کنترل optimistic activity و قفل داخلی Scheduler احتمال تداخل را کاهش می‌دهند و در صورت شناسایی تداخل fail-closed عمل می‌کنند، ولی race نهایی با client خارجی را به‌طور مطلق حذف نمی‌کنند. فقط پیاده‌سازی و تست محلی تأیید شده است؛ پذیرش L01–L13 نیازمند دستگاه کاربر و Gateway واقعی است.

## ۶. بازبینی مجدد بندبه‌بند و رفع نواقص (پایه `eb611923`)

مبنای این مرحله آخرین head همان PR #2 و قرارداد SDK 2.5.1، به‌همراه کد واقعی manifest در شاخهٔ Sub2API Plus `feat/v7-web-api-compatibility` است. پیش از تغییر فایل‌ها، هش Git نسخهٔ محلی فایل‌های Scheduler/تست/اسناد با tree GitHub تطبیق داده شد. ۴۵ الزام پیشین به قوت خود باقی‌اند؛ این ۱۰ ردیف تکمیلی (مجموع ۵۵) جزئیات بازبینی کاربر را ثبت می‌کنند.

| ID | الزام یا نقص کشف‌شده | اصلاح و شاهد آزمون | نتیجه |
|---|---|---|---|
| A01 | داشبورد مرکزی بیش از یک حساب، چند Session/موعد مستقل | portal و account scope بدون backend مشترک؛ تست ۳ حساب، ۴/۳/۵ Session (۱۲ مقصد)، ۲۴ Schedule و تنظیمات متمایز، رد مقصد حساب دیگر | تأیید محلی؛ حساب‌های واقعی لازم |
| A02 | اعتبارسنجی صرف SDK برای effort کافی نبود (M06) | `gateway.mjs`: modelID/slug، capability manifest واقعی حساب، خواندن تنظیمات Variant، default و تعارض، بدون حدس از نام | اصلاح؛ mock HTTP + تست فیلتر/تعارض؛ اثر واقعی مدل نیازمند trace |
| A03 | منبع manifest باید همان Provider/Account باشد (M03/M15) | فایل private دارای accountId/ProviderID، تطبیق دقیق URL/key در SDK provider.get، رد کلید redacted/ناموجود، route override و header نامعتبر، no redirect و no raw secret | اصلاح؛ تست فایل، key mismatch، عدم درخواست به مقصد دیگر و redirect |
| A04 | تغییر نگاشت effort با ثابت ماندن نام Variant | `selection.gatewayEffort` pin سرور در schema v3، مقایسه در موعد، UI نمایش effort واقعی؛ برنامه legacy بدون pin نیازمند re-save در strict | اصلاح؛ تست pin/remap و spoof API |
| A05 | حذف capability در حین switch | manifest مجدد پس از switchها قبل از fence انتهایی؛ توقف بدون prompt یا rollback، ثبت history | اصلاح؛ تست حذف effort حین switch |
| A06 | strict inherited delivery قبلی با selection=null ممکن بود gate را دور بزند | claim و candidates pending برای strict و resolved_selection؛ guard حتی برای inherited | اصلاح؛ تست legacy pending هنگام فعال‌کردن strict و pending resolved |
| A07 | revocation/expiry شناسایی‌شده بعد از await دیر اعمال می‌شد | recheck grant پس از body، verify/catalog و قبل mutation/rsp حساس؛ پاک کردن نمای منقضی | اصلاح؛ تست revoke حین POST و expiry حین خواندن catalog |
| A08 | اتصال غیرهم‌زمان یک ID/port ممکن بود رقابت کند | رزرو در PortalRegistry و حفظ کنترل UI | اصلاح؛ تست concurrent enroll |
| A09 | فقط اولین assistant بررسی می‌شد؛ پایان بدون شاهد ممکن بود review نشود | بررسی همه assistantهای منتسب و ثبت نخستین mismatch؛ hold حتی failure بدون شاهد | اصلاح؛ ۲ تست رگرسیون |
| A10 | حفظ مسیر Gateway و جداسازی تنظیمات حساب به‌صورت عملی | strict فعال‌شدنی per-account، شرط fail-closed در صورت نبود key/endpoint اثبات‌پذیر، راهنمای نصب، عدم تغییر prompt/permission/Provider | تأیید محلی؛ نیاز به group اختصاصی و trace زنده |

**نتیجهٔ تست:** `npm test`: ۱۰۴ موفق، ۰ ناموفق (۱۹ Bridge، ۸۵ Scheduler/HTTP/portal/Gateway؛ ۲۰ تست افزوده نسبت به ۸۴). `tests/scheduler-gateway.test.mjs` شامل ۱۳ تست جدید config/manifest/SDK/engine/redirect/PIN است؛ ۵ تست Portal/HTTP و ۲ تست مشاهدهٔ execution نیز اضافه شدند. Mock HTTP از سرور loopback واقعی Node استفاده می‌کند ولی Gateway واقعی یا ChatGPT نیست. Typecheck و build root و launcher موفق؛ وابستگی‌ها تغییر نکردند و ۱۶ هشدار شناخته‌شدهٔ SDK GUI از ممیزی پیشین همچنان حل‌نشده‌اند.

### پذیرش زندهٔ تکمیلی

| ID | سناریو | معیار پذیرش |
|---|---|---|
| L14 | سه حساب واقعی با group اختصاصی و API key همان حساب؛ strict=1 | تطبیق Provider endpoint/key در SDK واقعی، مقایسهٔ فهرست مدل/effort gateway بدون افشای key؛ هیچ درخواست یا fallback حساب دیگر؛ اگر SDK key را پنهان می‌کند، blocked و نیاز به attestation امن |
| L15 | تغییر effort/model allowlist و Variant در Gateway در حین انتظار و اجرا | گزینه حذف و ارسال مسدود؛ no fallback؛ trace غیرحساس payload و Browser Agent همان حساب برای effort واقعی مطابق pin |
| L16 | revoke/expiry portal در محیط Desktop چند حساب، و interleaving کاربر واقعی | بدون commit پس از revoke، بدون نمایش دادهٔ حساب منقضی، background مستقل؛ بررسی پنجرهٔ race خارجی و ثبت نتیجه |

**محدودیت صریح:** group-scoped manifest (حتی local fallback) تضمین نمی‌کند Browser Agent واقعاً effort را اعمال کرده یا API-key group فقط یک upstream دارد. نتیجهٔ عملیاتی L01–L16 باز است. سه endpoint جدا در SDK نیازمند قفل اتمیک سمت سرور برای تضمین مطلق عدم تداخل با User/Bridge هستند. هیچ تغییری در مخزن Gateway داده نشده و هیچ حساب یا اعتبارنامهٔ واقعی در این محیط استفاده نشده است.

## ممیزی تکمیلی Desktop

مسیر launcher و الزام توکن دستی مرورگر در توسعهٔ جدید جایگزین شده‌اند؛ آزمون‌های قبلی همچنان به عنوان regression معتبرند. نتیجهٔ بندبه‌بند ۵۰ الزام Native Desktop، قرارداد احراز هویت و پذیرش‌های live باز: [ماتریس Desktop](opencode-session-scheduler-desktop-fa.md).
