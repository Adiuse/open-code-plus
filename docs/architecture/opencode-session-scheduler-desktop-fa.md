# معماری و ممیزی افزونهٔ بومی OpenCode Desktop

وضعیت: توسعهٔ مکمل PR شمارهٔ ۲، مبتنی بر OpenCode GUI SDK 2.5.1؛ سرویس Scheduler موجود و Sub2API Plus حفظ شده‌اند. این سند جایگزین بخش «GUI launcher / browser portal» در معماری قبلی است. تمام قواعد اجرای زمان‌بندی، جداسازی حساب، Gateway، تحویل مبهم و بازبینی تنظیمات سند قبلی همچنان لازم‌اند.

## هدف و رفتار نهایی

افزونه پس از یک‌بار نصب در تنظیمات سراسری OpenCode Desktop بارگذاری می‌شود. از دکمهٔ **Scheduler** کنار Composer، فرمان **Open Session Scheduler** یا صفحهٔ Settings → Session Scheduler قابل دسترسی است. رابط داخل پنجرهٔ Desktop است؛ هیچ browser، WebView، URL یا ورود دستی توکن در مسیر بومی وجود ندارد. کاربر برای هر حساب و هر Session می‌تواند چندین پیام مستقل تعریف کند؛ انتخاب Build/Plan (فهرست Agent واقعی)، Model و Reasoning Variant (فهرست واقعی OpenCode و در حالت strict اشتراک با Sub2API Plus)، تاریخ، ساعت، منطقهٔ زمانی، تکرار، سیاست موعد دیررس و سیاست تغییر تنظیمات مستقل‌اند. اتصال حساب جاری خودکار است؛ اتصال سایر حساب‌های Linux با مجوز یک‌باره و قابل لغو انجام می‌شود.

```mermaid
flowchart TD
  R["Desktop: Panel / Settings / Composer pill"] -->|"IPC schema; account ID + operation"| M["Electron main: NativeClient"]
  M -->|"read private owner file; encrypted RPC"| A["Scheduler account 1"]
  M -->|"one-time grant; encrypted RPC"| B["Scheduler account 2"]
  M -->|"one-time grant; encrypted RPC"| C["Scheduler account 3"]
  A --> D1["SQLite + engine + adapter 1"]
  B --> D2["SQLite + engine + adapter 2"]
  C --> D3["SQLite + engine + adapter 3"]
  D1 --> O1["OpenCode 1 → dedicated Sub2API group"]
  D2 --> O2["OpenCode 2 → dedicated Sub2API group"]
  D3 --> O3["OpenCode 3 → dedicated Sub2API group"]
```

هر account id باید یکتا و پورت هر سرویس متفاوت باشد. سه پروفایل در یک Provider یا سرویس مشترک OpenCode مرز جداسازی معتبر نیست؛ حساب‌ها باید سرویس/هویت مستقل مطابق معماری پیشین داشته باشند. هیچ حساب جانشین خودکار یا fallback در اتصال یا ارسال وجود ندارد.

## قرارداد و مدل اعتماد

- Renderer فقط API محدود IPC از SDK را می‌بیند: `accounts`, `rpc(account, op, input)`, `owner(op,input)`, `connect(code)`, `disconnect(account,forget)`. عملیات شبکه و فایل فقط در main است. IPC از Schema استفاده می‌کند و سرور ورودی‌های هر عملیات را دوباره اعتبارسنجی می‌کند.
- سرویس با قفل موجود و حساب Linux خودش اجرا می‌شود. در راه‌اندازی، descriptor حساب شامل ID، port و کلید تصادفی ۲۵۶بیتی و ID کلید با فایل اتمیک 0600 در مسیر خصوصی حساب ایجاد می‌شود؛ کلید در هر راه‌اندازی عوض می‌شود. main همان کاربر descriptor را با O_NOFOLLOW و بررسی مالکیت/نوع/مجوز باز می‌کند. فایل کلید مرورگری، رمز OpenCode و کلید Gateway را نمی‌خواند. حساب اختیاری از تنظیم صریح یا تنها مسیر حساب محلی معتبر تعیین می‌شود؛ چند مسیر بدون تنظیم صریح خطاست. فایل مالک در توقف عادی حذف می‌شود؛ پس از crash، راه‌اندازی بعدی جایگزین می‌کند. کلید خام هیچ‌وقت از IPC نمی‌گذرد.
- برای سایر حساب‌ها، مالک صریحاً کد یک‌بارمصرف ۵ دقیقه‌ای می‌سازد. درخواست enrollment فقط متن AES-256-GCM با کلید تصادفی دعوت، AAD دامنهٔ جدا، ID دعوت و account ID است. HKDF-SHA256 از secret دعوت و link ID تصادفی، کلید مستقل لینک می‌سازد. دعوت در موفقیت مصرف می‌شود. max 16 دعوت در لحظه، 128 اتصال مجاز در هر حساب: سقف منابع امنیتی، نه سقف زمان‌بندی. گیرنده credential مشتق‌شده را قبل از درخواست به فایل 0600 خود می‌نویسد تا پاسخ گمشده منجر به تکرار بی‌رویهٔ enrollment نشود. فایل لینک پیش از enrollment با fsync دایرکتوری پایدار می‌شود؛ نام تأییدشده پس از پاسخ معتبر در حافظه نگهداری و در refresh از سرویس دریافت می‌شود، بدون بازنویسی فایل کلید در مسابقه با disconnect؛ قطعیت ثبت در پاسخ نامعتبر/گمشده ادعا نمی‌شود. اطلاعات مجوز در SQLite همان حساب می‌ماند؛ نه DB مشترک و نه اشتراک رمز OpenCode.
- سه مسیر ثابت `POST /api/native/owner`, `/api/native/enroll`, `/api/native/rpc`، روی literal 127.0.0.1، Host دقیق، بدون Origin/Cookie/Authorization مرورگر یا redirect. سرویس بقیهٔ URLها را در حالت native-only رد می‌کند. برای هر درخواست، IV تصادفی 96 bit و tag 128 bit؛ AAD شامل نسخه، جهت، account و link id؛ داده شامل request id تصادفی، timestamp، operation و payload. پاسخ رمزنگاری‌شده شامل account و همان request id است. owner و remote دامنهٔ رمزنگاری جدا دارند. دریافت پاسخ نامعتبر، لینک حذف‌شده، scope نامعتبر، port اشتباه و حساب دیگر: fail closed؛ نه ارسال با حساب دیگر و نه token fallback.
- هر لینک دارای replay ledger در SQLite؛ پنجرهٔ اعتبار ±۱۲۰ ثانیه، حذف امن پس از پنجرهٔ بلندتر، watermark زمانی پایدار برای جلوگیری از فعال‌شدن replay به‌علت عقب‌گرد ساعت، محدودیت 4096 درخواست در پنجره، bounded request/response و deadline شبکه. هیچ secret ثابت در HTTP هدر یا URL نیست. تمام عملیات حساس قبل/بعد از await احراز می‌شوند؛ لغو دسترسی در حین کشف مقصد قبل از ذخیره مانع mutation می‌شود. ownerAction از راه لینک remote مجاز نیست. قطع اتصال فقط مجوز را لغو می‌کند؛ schedule و history باقی می‌مانند. Forget فقط فایل دریافت‌کننده را پاک می‌کند.
- هیچ محرمانگی در برابر دیگر برنامه‌های دارای همان UID یا root ادعا نمی‌شود. credentialها و متن برنامه‌ها با مالکیت OS محافظت می‌شوند، نه رمزگذاری دیسک. دعوت به تعمد توسط مالک به کاربر مورد اعتماد دیگر داده می‌شود و اجازهٔ مدیریت همهٔ برنامه‌های همان حساب و مشاهدهٔ متن آن‌ها را می‌دهد. اتصال شبکه‌ای/اینترنتی، port forwarding و اشتراک پوشهٔ state پشتیبانی نمی‌شود. مهاجم محلی می‌تواند اختلال دسترسی ایجاد کند ولی بدون کلید نمی‌تواند پیام معتبر بخواند یا بسازد.
- مرورگر قدیمی فقط به‌صورت opt-in حفظ شده؛ native هیچ وابستگی به portal، cookie، توکن مرورگر، پورت portal یا اجرای جداگانهٔ GUI در مرورگر ندارد. service port می‌تواند تغییر کند؛ Desktop حساب خود descriptor جدید را می‌خواند، لینک‌های remote با پورت قدیمی fail closed و نیازمند لغو/اتصال صریح جدیدند.

## عدم تداخل با فعالیت کاربر

UI هیچ‌گاه session.switchAgent/model، prompt یا composer را مستقیم صدا نمی‌زند. انتخاب مقصد صرفاً از فهرست ثبت‌شدهٔ همان حساب و انتخاب صریح کاربر است (Session ID مشابه در حساب دیگر مجاز به جابه‌جایی نیست). درخواست‌های یک پنل serial و account-bound، controls در عملیات غیرهم‌زمان غیرفعال؛ request cancellation در unmount، drafts حساب‌محور در حافظه و options کش‌شده برای destination جاری. تغییر مقصد انتخاب‌های قبلی را پاک می‌کند. refresh خواندنی دوره‌ای هنگام ویرایش یا وجود صفحات اضافی فقط خلاصهٔ حساب را می‌گیرد؛ هنگام عملیات حساس یا نمایش دعوت متوقف می‌شود. نسل درخواست و شناسهٔ حساب مانع اعمال پاسخ قدیمی می‌شوند. دکمهٔ Refresh در دسترس است و هر ذخیره دوباره مقصد و تنظیمات را سمت سرویس اعتبارسنجی می‌کند. وضعیت تأییدنشده پنهان، پیش‌نویس هنگام قطع موقت حفظ و هنگام لغو احرازشده پاک می‌شود. تایید صریح اقدامات خطرناک، optimistic revision و شناسهٔ UUID ثابت draft برای جلوگیری از create تکراری با پاسخ نامعلوم. شناسهٔ schedule/occurrence، configuration claim، queue و قوانین تحویل Engine بدون دورزدن از API مشترک حفظ شده‌اند. برای حالت apply، هنوز SDK اتمیک برای ترکیب تنظیمات و prompt با فعالیت واقعی کاربر ندارد؛ تنها محافظت optimistic موجود به‌علاوهٔ queue و بررسی چندمرحله‌ای است. انتخاب پیش‌فرض match است و تغییر واقعی Session نیازمند opt-in.

## ماتریس ممیزی استاتیک و پذیرش محلی

«تأیید» یعنی بررسی کد و/یا آزمون محلی مشخص؛ به معنای آزمایش روی Desktop واقعی کاربر نیست.

| # | الزام / ریسک | شواهد کد و آزمون | نتیجه |
|---:|---|---|---|
| 1 | Panel بومی داخل Desktop | `gui.tsx` ثبت Panel و `panel.tsx` Solid؛ renderer smoke | تأیید |
| 2 | دکمهٔ Scheduler کنار Composer | ComposerPill → ctx.layout.open | تأیید |
| 3 | صفحهٔ مستقل از Session / فرمان | SettingsPage و دو فرمان؛ mock host | تأیید |
| 4 | بدون browser / WebView / openExternal | هیچ فراخوانی از native؛ smoke | تأیید |
| 5 | بارگذاری خودکار بعد از نصب | GUI export و SDK preset، تنظیم global؛ تست build | تأیید قرارداد، live نصب باز |
| 6 | اجرای مستقل از GUI | systemd و Engine پیشین؛ عدم توقف service از cleanup | تأیید کد و regression |
| 7 | توکن دستی حساب جاری حذف | main → native-owner.json با مالکیت OS | تأیید loopback |
| 8 | بدون قرار دادن secret در renderer | IPC محدود؛ فقط دعوت صریح به renderer | تأیید |
| 9 | حساب‌های ۱،۲،۳ | native test با ۳ سرویس و ۱۲ Session | تأیید |
| 10 | چند schedule مستقل در هر Session | ۲۴ schedule، CRUD واقعی | تأیید |
| 11 | دکمه + / کپی / ویرایش / توقف / حذف | Editor و stable id، UI smoke + CRUD | تأیید |
| 12 | تاریخ، ساعت، zone، تکرار، grace | Editor → validateSpec/time؛ regression | تأیید |
| 13 | صفحه‌بندی history | offset 100 و prev/next | تأیید کد |
| 14 | صفحه‌بندی schedule و عدم سقف قراردادی تعداد | ۵ رکورد در هر transfer؛ ۱۲ رکورد آزمون | تأیید |
| 15 | فهرست Session واقعی همان حساب | Adapter.list، ثبت project؛ native test | تأیید mock |
| 16 | نبود fallback حساب | account ID در credential، request و response | تأیید |
| 17 | انتخاب Agent مستقل، Build/Plan در صورت ارائه | catalog، dropdown؛ smoke | تأیید |
| 18 | انتخاب مدل مستقل | provider-bound catalog؛ smoke | تأیید |
| 19 | Reasoning variant و Gateway واقعی | catalog و manifest integration قبلی؛ smoke variant | تأیید mock |
| 20 | pin حفظ effort ذخیره‌شده | Editor selection + api validateSelection و engine قبلی | تأیید |
| 21 | تغییر مقصد، پاک شدن تنظیم قبلی | Editor.changeDestination | تأیید |
| 22 | سیاست match/apply مستقل | انتخاب و هشدار، engine regression | تأیید |
| 23 | جلوگیری از دستکاری composer دستی | فقط عملیات scheduling و IPC مجاز | تأیید |
| 24 | تداخل دو schedule در Session واحد | claims و queue قبلی؛ regression | تأیید |
| 25 | تداخل فعالیت کاربر | adapter fences، optimistic SDK | تأیید mock؛ atomic تضمین نیست |
| 26 | محدودیت مصرف و retry | Engine/Store قبلی؛ regression | تأیید mock |
| 27 | عدم resend تحویل مبهم | occurrence resolve validation و regression | تأیید |
| 28 | تحویل/اجرای مدل جدا | history UI + state | تأیید |
| 29 | اقدامات release/ack/retry/abandon | API مشترک و UI تأیید صریح | تأیید |
| 30 | idempotent native create | UUID draft و Store.create tx؛ تست دو ارسال | تأیید |
| 31 | revision در edit/pause/delete | Store قبلی + API مشترک؛ stale rev test | تأیید |
| 32 | persistence بعد از restart | DB اصلی، ۳ حساب؛ تست restart | تأیید |
| 33 | لینک Desktop پایدار پس از restart | native_links و فایل خصوصی؛ test | تأیید |
| 34 | لغو لینک بدون توقف برنامه‌ها | revoke/disconnect؛ test | تأیید |
| 35 | لغو هنگام دریافت catalog و ذخیره | callback authorized در API؛ دو تست race | تأیید |
| 36 | دعوت کوتاه‌عمر، یک‌بارمصرف | expiration و consume test | تأیید |
| 37 | جلوگیری از replay پس از restart | SQLite replay ledger؛ test | تأیید |
| 38 | جلوگیری از جعل حساب/پیام/کلید | AES-GCM AAD، HKDF، tamper/cross-account test | تأیید |
| 39 | Origin/Cookie/Host و مرورگر غیرمجاز | native guard، legacy disable test | تأیید |
| 40 | فایل خصوصی، symlink و mode ناامن | O_NOFOLLOW؛ chmod/symlink test | تأیید |
| 41 | گردش کلید owner | credential per startup؛ old-key rejected | تأیید |
| 42 | جداسازی draft و overview | Map per account؛ UI smoke با Session ID مشابه | تأیید |
| 43 | کپی export با تأیید و بدون credential | ctx.system.copy، export تنها spec | تأیید کد |
| 44 | خروج renderer، cancellation و timer cleanup | AbortController و onCleanup | تأیید کد |
| 45 | سازگاری browser اختیاری | API مشترک، تمام ۱۰۴ regression پیشین | تأیید |
| 46 | سازگاری SDK نصب‌شده و bundle | `scheduler:typecheck-plugin`, `scheduler:build-plugin` | تأیید |
| 47 | اجرای واقعی UI در میزبان آزمایشی | `tests/scheduler-native-ui-smoke.mjs`, JSDOM و Solid bundle | تأیید |
| 48 | host واقعی Desktop 2.5.1 روی Linux کاربر | در این محیط Desktop نصب نیست | پذیرش live باز |
| 49 | real Gateway/Browser Agent و هویت upstream | بررسی trace غیرحساس در محیط واقعی | پذیرش live باز |
| 50 | advisories SDK قبلی | نسخه runtime SDK عوض نشده؛ ممیزی PR2 | باقی‌ماندهٔ upstream؛ تأیید امنیت مطلق نیست |

## نواقص شناسایی و اصلاح‌شده در این توسعه

- launcher مرورگری، نیاز به دریافت توکن و از دست رفتن گرنت بعد از restart → panel native + ارتباط خودکار سرویس محلی + پیوند مجاز پایدار سایر حساب‌ها.
- سطح دسترسی جداگانهٔ UI با احتمال واگرایی اعتبارسنجی → API مشترک Desktop/legacy با authorization fence.
- امکان ارسال تکراری create در پاسخ گمشده → UUID ثابت draft، هش canonical درخواست و transaction؛ بازیابی ثبت قبلی حتی بعد از موعد یا قطع catalog، و در صورت تغییر یا حذف رکورد بدون ساخت duplicate خطا.
- حساب‌های با Session ID مشابه و فهرست گزینه‌های قدیمی → account-scoped selectors و reset مقصد؛ mock سه حساب.
- خطر استفاده از credential قبلی بعد از restart/لغو، و replay → owner rotation، grants مستقل و replay ledger پایدار، response binding.
- حالت browser قدیمی فعال به‌صورت پیش‌فرض → native-only پیش‌فرض؛ opt-in صریح legacy.
- تداخل refresh با کاربر در حال ویرایش → refresh خلاصه و بدون جایگزینی پیش‌نویس، با محافظ نسل درخواست؛ validation سمت سرور همواره برقرار است.
- انتقال یک‌بارهٔ همهٔ promptهای ذخیره‌شده → صفحه‌بندی keyset پنج‌تایی (جدیدترین ابتدا)؛ سقف کاربردی منابع و دیسک باقی است.

## پذیرش نهایی روی دستگاه واقعی (پیش از استفادهٔ unattended)

۱. با هر Linux user، نسخه Node 24 و OpenCode 2.5.1، project ثبت‌شده، service فعال و plugin ساخته‌شده، entry سراسری را یک‌بار تنظیم و Desktop را restart کنید. بدون token دکمه Scheduler را باز کنید؛ هیچ browser نباید باز شود. اگر UI دیده نشد، host plugin log و مسیر global config و bundle را بررسی کنید؛ به browser fallback نکنید.

۲. در هر حساب مقصد دعوت صریح ایجاد و در Desktop مرکزی وارد کنید؛ سه حساب باید Sessionهای خود را نشان دهند. پس از restart Desktop و service، بدون ورود مجدد باز شوند. Revocation یک لینک را قطع کند و دو حساب دیگر ادامه دهند. لینک لغوشده نتواند داده بخواند یا mutation کند.

۳. سه Session با پیام بی‌ضرر و سه ترکیب Agent/Model/Variant معتبر؛ برای هر کدام دو موعد نزدیک با timezone صریح. یکی از Sessionها عمداً مشغول باشد و یک تنظیم در حین preflight عوض شود؛ تاریخچه باید queue/conflict را نشان دهد نه قطع کردن کار کاربر. در حالت apply، اثر احتمالی تنظیمات Session را بررسی کنید.

۴. Desktop را ببندید، سرویس و OpenCode server روشن بمانند؛ برای موعد بی‌خطر ارسال دقیقاً یک پیام و نتیجهٔ جداگانهٔ مدل را در history تأیید کنید. روی Gateway گروه تک‌حساب، یک پیام tool-call بی‌خطر و trace غیرحساس را بررسی کنید. به‌خصوص هیچ تضمینی از مدل manifest دربارهٔ هویت واقعی upstream یا معنای واقعی reasoning نیست. خطای quota، قطع ارتباط و restart را با عدم resend تحویل نامعلوم بررسی کنید. عدم دسترسی به host واقعی در محیط توسعه دلیل ادعای موفقیت این مرحله نیست.


## باز‌ممیزی تکمیلی و بهینه‌سازی رابط

این مرحله بدون تغییر موتور اجرا یا مرزهای حساب و بدون وابستگی runtime جدید انجام شده است. پنل برای عرض کوچکِ نوار جانبی و نمایش بزرگ Settings از پوستهٔ scoped، رنگ‌های theme میزبان، ساختار واکنش‌گرا، وضعیت اتصال واضح و سه بخش Schedules / History / Accounts استفاده می‌کند. جست‌وجو و فیلتر فقط روی رکوردهای بارگذاری‌شده‌اند؛ برخلاف export، جست‌وجوی سراسری سرور نیستند. Export تمام صفحات همان حساب را با تأیید صریح و بودجهٔ ۸ MiB متن دریافت می‌کند؛ snapshot اتمیک میان صفحات ادعا نمی‌شود.

| الزام تکمیلی | اصلاح و شواهد | نتیجه |
|---|---|---|
| انتخاب Session باز | تطابق origin معتبر OpenCode و Session یکتای ثبت‌شده؛ Session مشابه حساب دیگر خودکار انتخاب نمی‌شود؛ UI smoke | تأیید محلی |
| مدیریت تعداد زیاد زمان‌بندی | خلاصهٔ SQL مستقل، ۵ رکورد جدیدترین ابتدا، cursor مبتنی بر created/id، load more و فیلتر؛ آزمون حذف قبل از cursor و UI smoke | تأیید |
| تاریخچه بدون انتقال غیرضروری پیام | history endpoint مستقل، ۱۰۰ رکورد و more صریح؛ UI smoke | تأیید |
| ذخیره با پاسخ گمشده | UUID و هش canonical در تراکنش، replay پیش از اعتبارسنجی زمان و catalog، گارد مجوز؛ دو آزمون و UI smoke | تأیید |
| تغییر داده پس از ایجاد | receipt برای همان درخواست و revision اولیه؛ عدم ایجاد مجدد پس از حذف یا ویرایش | تأیید |
| جداسازی draft در قطع موقت | خطای typed، پنهان‌سازی تا احراز مجدد؛ پیش‌نویس نامعلوم قفل تا retry بدون تغییر یا discard صریح؛ UI smoke | تأیید |
| خطای حساب دیگر | عملیات owner/overview محدودهٔ خطای مستقل دارد؛ پیش‌نویس حساب جاری پاک نمی‌شود؛ UI smoke | تأیید |
| refresh همزمان با عمل کاربر | epoch و account gate، فقط summary هنگام ویرایش/صفحات بعد؛ cleanup سیگنال و timer | تأیید استاتیک |
| کپی تنظیمات و گزینه‌های live | تاریخ جدید، reset تغییر مقصد و فیلتر Agentهای متعلق به Provider دیگر؛ UI smoke | تأیید |
| تأیید عملیات حساس | نوار تأیید در سرآیند، cancel/discard، عدم retry تحویل نامعلوم، export با هشدار؛ UI smoke | تأیید |
| دوام لینک در enrollment | fsync فایل/دایرکتوری پیش از درخواست؛ حذف بازنویسی پس از ثبت؛ بررسی شناسه قبل از unlink | تأیید استاتیک و regression لینک |
| UI سبک و قابل خواندن | کارت‌های فشرده، theme CSS scoped، overflow متن و grid واکنش‌گرا، برچسب فرم و شمارندهٔ بایت؛ DOM واقعی bundle در JSDOM | تأیید DOM؛ بررسی پیکسلی Desktop واقعی باز |
| قرارداد IPC | خروجی typed برای اتصال/اعتبارسنجی/مجوز، credentialها فقط main؛ آزمون اجرای bundle در میزبان شبیه‌سازی‌شده و سرویس HTTP محلی | تأیید محلی |
| عدم رگرسیون | همهٔ آزمون‌های Node، TypeScript، build و renderer smoke | تأیید محلی |
| پذیرش Desktop/Linux و Gateway | بررسی loader، چیدمان/تم واقعی، prompt و tool-call واقعی و هویت upstream | نیازمند دستگاه مقصد |

محدودیت‌ها: این محیط میزبان واقعی OpenCode Desktop و Gateway عملیاتی کاربر را ندارد. Chromium قابل اجرا نبود؛ بنابراین آزمون DOM به معنای تأیید screenshot، ظاهر پیکسلی، accessibility با screen reader یا رفتار واقعی اندازهٔ پنل نیست. قرارداد SDK همچنان اتمیک نیست و advisories پیشین زنجیرهٔ SDK باقی‌اند. قبل از استفادهٔ unattended مراحل پذیرش واقعی بالا را انجام دهید.

## اصلاح تکمیلی نصب و نمایش پنل در میزبان واقعی

در نخستین پذیرش Linux، سرویس Scheduler با مسیر `WorkingDirectory` دارای کوتیشن توسط systemd رد شد؛ حذف کوتیشن از مقدار مسیر و نگهداری کوتیشن آرگومان `ExecStart` مشکل گزارش‌شده را حل کرد. آزمون installer در HOME ایزوله، مسیر دارای فاصله، نصب مجدد، حفاظت از unit قبلی و backup هنگام replace را پوشش می‌دهد.

در Desktop واقعی 2.5.1 ثبت Composer pill، تب Panel و ناوبری Settings مشاهده شد، اما محتوای پنل ابتدا خالی بود. لاگ سرور فقط بارگذاری موفق bundle را نشان داد. بدون اثبات علت دقیق رندر، دو مورد اصلاح شدند: عرض صریح و stretch/flex برای ریشهٔ دارای inline-size containment (که اندازهٔ ذاتی صفر دارد)، و ErrorBoundary مستقل از IPC برای نمایش خطای کنترل‌شده و Retry. Session باز تنها پس از تأیید origin خوانده می‌شود و tab object پایدار است. آزمون bundle با JSDOM هم Panel و Settings و هم تزریق خطای رندر و بازیابی آن را پوشش می‌دهد؛ آزمون اندازهٔ پیکسلی و رفع کامل پنل خالی روی Desktop واقعی همچنان نیازمند بررسی پس از نصب اصلاح است. 

## اصلاح کنترل انتخاب حساب و اتصال یک Desktop به چند سرویس

در میزبان واقعی، پنل پس از اصلاح اندازه نمایش داده شد، ولی پس از دریافت async فهرست حساب و refresh، مقدار DOM انتخاب‌گر روی Choose account باقی می‌ماند در حالی که state حساب متصل را داشت. آزمون رگرسیون اولیه بدون اصلاح دقیقاً با `'' !== 'aa'` شکست خورد. اکنون علاوه بر value کنترل‌شدهٔ select، گزینهٔ متناظر صریحاً selected می‌شود؛ همهٔ dropdownهای مشترک از همین اصلاح بهره می‌برند. آزمون bundle انتخاب اولیه، تغییر حساب، refresh با جایگزینی گزینه‌ها، Agent/Model/Variant و link کردن دو حساب از UI را تأیید می‌کند.

وجود سرور دوم در OpenCode به‌معنی مجوز دسترسی به Scheduler آن نیست. برای حالتی که دو سرور در یک Desktop مشترک‌اند، `node scheduler/native-invite.mjs [local-account-id]` از طریق همان NativeClient و فقط credential خصوصی مالک Linux، دعوت ۵ دقیقه‌ای می‌سازد. دستور فقط دعوت را چاپ می‌کند، نه رمز یا کلید مالک؛ root و descriptor نامعتبر رد می‌شوند. پس از ورود یک‌بارهٔ دعوت در Accounts، لینک پایدار مرکزی همان حساب را نشان می‌دهد. آزمون loopback واقعی، رد درخواست دعوت از HOME نامرتبط، مجوز درست و پایداری پس از ساخت Client جدید را پوشش می‌دهد.

ثبت حساب، ثبت project scope و انتخاب Session سه مرحلهٔ جدا هستند؛ تا زمانی که مسیر پروژه تحت allowedRoots همان حساب ثبت نشده باشد، مقصد Session قابل انتخاب نیست. اجرای چند حساب روی دستگاه واقعی همچنان نیازمند سرویس مستقل و مجوز صریح هر مالک است.
