# معماری پیشنهادی OpenCode Session Scheduler

**وضعیت:** مشخصات معماری و پیاده‌سازی ممیزی‌شدهٔ Scheduler در همین PR؛ آزمون زنده در محیط کاربر و پذیرش کامل Sub2API Plus همچنان لازم است. راهنمای نصب: [Scheduler README](../../scheduler/README.md). [ماتریس ممیزی استاتیک و پذیرش](opencode-session-scheduler-audit-fa.md).

**مخزن:** Adiuse/open-code-plus  
**مبنای معماری:** README نسخه 0.3.1 و [PR #1 — Account/Project/Task Architecture](https://github.com/Adiuse/open-code-plus/pull/1). این سند مستقل است و بدون تغییر سند PR #1 یا مرزهای آن توسعه یافته است.

## ۱. هدف و سناریوی کاربر

افزونه‌ای برای OpenCode طراحی می‌کنیم که بتواند در تاریخ و ساعت انتخاب‌شده، یک پیام یا دستورالعمل را به **همان Session مشخص** ارسال کند. برای نمونه، کاربر شب پیش از خواب یک پیام برای ساعت ۰۳:۰۰ بامداد تنظیم می‌کند، با این انتظار که سقف مصرف حسابش تا آن زمان بازیابی شده باشد. سرویس در زمان تعیین‌شده تلاش می‌کند پیام را به Session قبلی تحویل دهد تا کار با همان تاریخچه ادامه پیدا کند.

این قابلیت سقف مصرف را تغییر نمی‌دهد، زمان reset را تضمین یا حدس نمی‌زند، و برای دور زدن محدودیت مصرف، تغییر حساب، تغییر اعتبارنامه یا مسیریابی به مدل/حساب دیگری استفاده نمی‌شود.

اصل UX: مدیریت **چندین زمان‌بندی مستقل**، نه یک زمان‌بندی برای هر Session. با دکمهٔ «+» کاربر می‌تواند هر تعداد زمان‌بندی مستقل برای یک Session یا Sessionهای مختلف تعریف کند. سقف قراردادی یک یا چند ردیف وجود ندارد؛ ظرفیت ذخیره‌سازی و حفاظت از منابع باید مستند و قابل پیکربندی باشند.

## ۲. امکانات قطعی

| قابلیت | شرح |
|---|---|
| افزودن چندین زمان‌بندی | دکمه + ردیف مستقل جدید ایجاد می‌کند؛ هر ردیف تاریخ، ساعت، پیام و مقصد خودش را دارد. |
| انتخاب Session | انتخاب Session واقعی همان حساب و پروژه؛ نمایش نام و شناسه، نه اتکا به عنوان تکراری. |
| ارسال یک‌باره | در تاریخ و ساعت تعیین‌شده. |
| ارسال تکرارشونده | تکرار زمانی قابل‌پیکربندی؛ نمونه‌ها: هر ۵ ساعت، روزانه و هفتگی. |
| ویرایش | تغییر زمان، تکرار، Session مقصد و پیام آینده؛ حفظ تاریخچهٔ اجراهای قبلی. |
| توقف و فعال‌سازی | جلوگیری از تحویل‌های آینده بدون حذف سابقه. |
| لغو و حذف | لغو موعدهای ارسال‌نشده، با تأیید حذف و حفظ سابقه مطابق سیاست نگهداری. |
| حفظ Session | ارسال به ID همان Session، بدون ساخت Session جدیدِ جایگزین و بدون از دست دادن تاریخچه. |
| بررسی مشغول بودن | در صورت مشغول بودن Session، پیام در صف انتظار باقی می‌ماند. |
| ثبت نتیجه | تاریخچهٔ موعد، وضعیت، تلاش، تحویل، خطا و شناسهٔ همبستگی. |
| ذخیرهٔ دائمی | زمان‌بندی‌ها و وضعیت تحویل پس از ری‌استارت سرویس حفظ می‌شوند. |
| سرویس پس‌زمینه | مستقل از باز بودن رابط گرافیکی OpenCode. |
| مدیریت محدودیت مصرف | ثبت وضعیت و انتظار/بازبینی محدود؛ بدون درخواست مکرر یا تغییر حساب. |
| منطقهٔ زمانی | انتخاب و نمایش صریح timezone برای هر زمان‌بندی، با ذخیرهٔ زمان UTC. |
| جداسازی حساب | هر حساب اکوسیستم، سرویس و فضای دادهٔ مستقل دارد. |
| جلوگیری از ارسال تکراری | شناسهٔ پایدار برای هر موعد و آشتی‌دادن وضعیت پس از قطع یا ری‌استارت. |

## ۳. طرح رابط پیشنهادی

~~~text
┌──────────────────────────────────────────────────────────┐
│ Session Scheduler                           2 فعال  [+] │
│ مدیریت زمان‌بندی پیام‌ها                                 │
├──────────────────────────────────────────────────────────┤
│ زمان‌بندی ۱                     فعال  [توقف]  [حذف]      │
│ Session مقصد: Worker status response                     │
│ تاریخ: 2026-12-16          ساعت: 03:00                    │
│ منطقه زمانی: Asia/Tehran                                 │
│ تکرار: فقط یک‌بار                                        │
│ متن: از آخرین نقطه ادامه بده و مراحل باقی‌مانده را تکمیل کن.│
│ [ویرایش / ذخیره]                                        │
├──────────────────────────────────────────────────────────┤
│ زمان‌بندی ۲                     فعال  [توقف]  [حذف]      │
│ Session مقصد: Manager status check                       │
│ تاریخ: 2026-12-16          ساعت: 08:00                    │
│ منطقه زمانی: Asia/Tehran                                 │
│ تکرار: روزانه                                            │
│ متن: وضعیت وظایف این پروژه را بررسی و گزارش کن.           │
│ [ویرایش / ذخیره]                                        │
├──────────────────────────────────────────────────────────┤
│                 [+ افزودن زمان‌بندی جدید]                │
│ [کپی تنظیمات (اختیاری)]         [تاریخچهٔ تحویل‌ها]       │
└──────────────────────────────────────────────────────────┘
~~~

این یک طرح تعاملی پیشنهادی است، نه تصویر یا ادعای وجود رابط فعلی. تاریخ‌ها و نام‌ها صرفاً نمونه‌اند. دکمه + باید هم از بالای صفحه و هم از انتهای فهرست در دسترس باشد. افزودن، ویرایش، توقف/فعال‌سازی، حذف، تاریخچه و ذخیره باید واقعاً کار کنند؛ بدون کنترل تزئینی. پس از خطا، پیام واضح نمایش داده شود و پیش‌نویس از دست نرود. زمان اجرای بعدی و وضعیت فعلی هر ردیف نمایش داده شود.

لیست Sessionها فقط از سرور معتبر حساب فعلی گرفته می‌شود. در صورت حذف یا جابه‌جایی Session، زمان‌بندی به صورت مسدود گزارش می‌شود و مقصد دیگری به صورت خودکار انتخاب نمی‌شود.

کپی تنظیمات یک قابلیت اختیاری برای انتقال تنظیمات غیرمحرمانه است و ایجاد زمان‌بندی اجرایی تنها با ثبت موفق در سرویس زمان‌بندی انجام می‌شود.

## ۴. اجزای معماری

~~~text
OpenCode UI / Scheduler plugin or companion UI
  | authenticated local control API
  v
Account-local Scheduler Service
  |-- Scheduler Registry (definitions and revision)
  |-- Occurrence Registry (durable execution state and history)
  |-- Clock / recurrence / timezone
  |-- Per-session queue / delivery lock
  |-- OpenCode API adapter / reconciliation
  v
One OpenCode Server for the owning account
  |-- Project A / Session A
  |-- Project B / Session B
  v
Existing OpenCode provider and tool permissions
~~~

- **رابط/افزونه:** مدیریت CRUD، انتخاب Session و نمایش وضعیت؛ منطق زمان‌بندی نباید فقط یک تایمر داخل UI باشد.
- **Scheduler Service:** سرویس دائمی پس‌زمینه برای هر حساب لینوکس؛ مستقل از MCP Bridge و رابط گرافیکی.
- **Delivery Engine:** ارسال پیام به session ID واقعی با استفاده از API همان سرور OpenCode و اعتبارنامهٔ همان حساب.
- **Persistence:** ثبت تعریف زمان‌بندی، موعد مستقل، وضعیت، تلاش‌ها و تاریخچه به صورت اتمیک و ماندگار.

کد فعلی Bridge، از جمله src/client.ts و src/worker.ts، نمونهٔ استفاده از کلاینت OpenCode و session.prompt را دارد. قابلیت موجود ارسال پیام مبنای بررسی Adapter است، نه اثبات وجود API idempotency یا پشتیبانی افزونه از رابط سفارشی. در مرحلهٔ اول باید نسخهٔ نصب‌شدهٔ OpenCode و SDK/API واقعی بررسی شوند. اگر extension point رسمی برای افزودن صفحه و دکمهٔ + کافی نبود، رابط companion محلی با همین UX و سرویس پس‌زمینه ایجاد شود؛ تغییر مستقیم یا جعل UI رسمی و ادعای نصب افزونهٔ بومی بدون آزمون مجاز نیست.

پیشنهاد اجرایی قابل بررسی: سرویس کاربری systemd روی لینوکس با restart policy و یک فرآیند فعال به ازای هر حساب؛ ترتیب راه‌اندازی و وابستگی به OpenCode باید تثبیت و تست شود. اگر UI بسته باشد، تا زمانی که سیستم، سرویس Scheduler و سرور OpenCode در دسترس باشند، زمان‌بندی اجرا می‌شود. هنگام خاموشی یا suspend سیستم، ارسال دقیق تضمین نمی‌شود.

### ۴.۱ استقلال از Provider و پذیرش اتصال به Sub2API Plus

هستهٔ Scheduler مستقل از Provider است و بدون Sub2API Plus هم قابل اجراست؛ نباید Provider یا حساب Session را تغییر دهد؛ تنظیم مدل/Agent/Variant در همان Provider فقط با درخواست صریح کاربر و سیاست بخش ۱۳ مجاز است. پیش‌فرض حفظ تنظیمات فعلی است. برای اکوسیستم هدف کاربر، آزمون پذیرش عملیاتی باید با Gateway پروژهٔ [Sub2API Plus (Adiuse/sub2api-)](https://github.com/Adiuse/sub2api-) یکپارچه باشد. مرجع قرارداد Browser Agent Tool Calling: [PR #5 در مخزن Sub2API Plus](https://github.com/Adiuse/sub2api-/pull/5) و سند docs/OPENCODE_BROWSER_AGENT_TOOL_CALLING_FA.md. این وابستگی در حال توسعه و نیازمند آزمون زنده است؛ وجود سند به معنای آماده بودن Gateway یا اتصال عملیاتی نیست.

~~~text
OpenCode Session Scheduler (per account)
  | scheduled message -> existing session ID
  v
OpenCode Server (same account / project / session)
  | account-scoped provider configuration + API credential
  v
Sub2API Plus Gateway (account-pinned routing)
  | text-based local tool conversion / Browser Agent
  v
Browser Agent + dedicated browser profile of the same ChatGPT account
  v
ChatGPT
~~~

- Scheduler پیام را فقط به Session موجود از طریق API OpenCode می‌فرستد؛ در حالت strict بخش ۱۴ صرفاً GET فهرست قابلیت از Gateway همان حساب مجاز است. خودش client مستقیم ChatGPT یا Browser Agent نیست و نیازی به نگهداری cookie یا OAuth حساب ChatGPT ندارد.
- در سناریوی پذیرش Sub2API Plus، Provider آن Session باید برای Gateway و API key محدود به همان اکوسیستم پیکربندی شود. Scheduler به مقصد معتبر OpenCode پیام می‌فرستد و Provider فعلی Session را تغییر نمی‌دهد؛ انتخاب یا پیکربندی Provider با کاربر و OpenCode است. برای سایر Providerهای مجاز نیز همین Scheduler بدون وابستگی به Gateway کار می‌کند.
- مسیریابی حساب و اتصال به پروفایل مرورگر اختصاصی همان حساب مسئولیت Gateway است؛ اجرای ابزار، دریافت نتایج ابزار و مجوز اجرا همچنان مسئولیت OpenCode باقی می‌ماند.
- خطاهای rate limit، authentication، browser binding، unavailable و timeout در صورت وجود از قرارداد واقعی Gateway/OpenCode استخراج، تفکیک و به وضعیت‌های Scheduler نگاشت شوند. تأیید تحویل پیام به OpenCode معادل موفقیت درخواست Gateway یا اجرای کار نیست.
- هیچ اتصال مستقیم جایگزین به ChatGPT، تغییر حساب، fallback به OAuth یا عبور از سقف مصرف برای جبران اجرای زمان‌بندی‌شده مجاز نیست.
- آزمون نهایی باید مسیر کامل Scheduler -> OpenCode -> Sub2API Plus -> Browser Agent -> ChatGPT را در حساب مشخص و Session واقعی اثبات کند، شامل بازگشت پاسخ و یک چرخه Tool Calling با ابزار واقعی OpenCode. بدون آمادگی PR پیاده‌سازی Gateway و آزمون زنده، پذیرش یکپارچگی Sub2API Plus اعلام نشود؛ توسعه و تست مستقل Scheduler به Gateway وابسته نیست.

## ۵. مرز Account / Project / Session

بر اساس معماری PR #1، هر حساب ChatGPT یک اکوسیستم مستقل است؛ هر پروژه Manager Session، Context و تیم خودش را دارد. زمان‌بندی قابلیت حساب‌محور است ولی هر زمان‌بندی فقط مقصد مشخص و مجاز در پروژهٔ متعلق به همان حساب را دارد.

| محیط | اتصال مجاز |
|---|---|
| amirlin2 / Account 1 | سرور OpenCode خودش در 127.0.0.1:49374 |
| oc-worker1 / Account 2 | سرور OpenCode خودش در 127.0.0.1:49375 |

- یک نصب و تنظیمات جداگانه، credential جداگانه، registry و history جداگانه برای هر حساب لینوکسی.
- مالکیت accountId از تنظیمات معتبر سرویس و احراز هویت درخواست تعیین می‌شود، نه body دلخواه کاربر.
- projectId و sessionId هنگام ایجاد، ویرایش، کشف Session، خواندن پیام/وضعیت زنده و درست پیش از تحویل با سرور/رجیستری معتبر مالکیت بررسی شوند. تاریخچهٔ خصوصی ثبت‌شدهٔ همان حساب حتی پس از حذف پروژه به‌عنوان شواهد محلی حفظ می‌شود؛ وجود آن به معنی دسترسی فعلی به Session نیست.
- عنوان Session، مسیر ورودی دلخواه یا شمارهٔ پورت به تنهایی اثبات مالکیت نیست.
- هیچ دسترسی یا dispatch بین حساب‌ها، fallback OAuth، ورود به حساب دیگر یا جابه‌جایی credential مجاز نیست.
- اگر Session از پروژهٔ خودش حذف شده یا مالکیت آن قابل تأیید نیست، تحویل مسدود شود، نه اینکه Session جدید ساخته شود.
- عملیات Scheduler به خودی خود یک Job قبول‌شده در Bridge نیست؛ وضعیت تحویل با موفقیت اجرای وظیفه یا Evidence-Based Acceptance متفاوت است.
- اجرای ابزارها، مجوزها، sandbox، Manager/Subagentها و سیاست‌های Provider در OpenCode باقی می‌مانند. Scheduler پیام را در محدودهٔ مجاز تحویل می‌دهد و فقط در صورت انتخاب صریح کاربر، تنظیمات اجرایی مجاز همان Session را طبق بخش ۱۳ بررسی/اعمال می‌کند؛ مجوز ابزار یا Provider را تغییر نمی‌دهد.
- این ماژول جایگزین Dot، MCP Bridge یا Manager نیست و به اتصال اثبات‌نشدهٔ Dot وابسته نیست.

## ۶. قرارداد دادهٔ پیشنهادی

### Schedule (تعریف زمان‌بندی)

- scheduleId: شناسهٔ پایدار و یکتا
- accountId، projectId، sessionId: مالک و مقصد معتبر
- sessionTitle: فقط برای نمایش و غیرقابل استفاده به عنوان شناسهٔ مالکیت
- message: متن پیام
- mode: once / interval / daily / weekly
- startAtLocal ،timezone (IANA)، nextDueAtUtc
- interval یا قاعده recurrence، در صورت تکرارشونده بودن
- enabled، revision، createdAt، updatedAt، cancelledAt (اختیاری)
- سیاست موعددیررس، retry محدود و تنظیمات backoff

### Occurrence (موعد ارسال مستقل)

- occurrenceId: شناسهٔ یکتا و پایدار برای هر نوبت از هر scheduleId
- scheduleId، scheduleRevision، accountId، projectId، sessionId
- dueAtUtc و زمان واقعی تحویل، payload snapshot / revision مرتبط
- status، attemptCount، nextAttemptAtUtc، reasonCode
- deliveryRequestId و شناسهٔ پیام OpenCode در صورت تأیید API
- createdAt، updatedAt، lastError غیرحساس

شناسهٔ موعد باید با قیود یکتایی روی زمان‌بندی و موعد/نسخه پایدار شود. ویرایش نباید موجب تحویل دوبارهٔ موعد در حال تحویل یا قبلاً تحویل‌شده گردد. زمان‌بندی و موعد از هم مستقل‌اند: هر برنامه می‌تواند چندین موعد داشته باشد، هر موعد حداکثر یک تحویل تأییدشده و تاریخچهٔ مستقل دارد.

فرمت دقیق persistence و schema پس از بررسی وابستگی‌ها انتخاب شود. پیشنهاد: SQLite محلی با transaction، unique constraint، migration نسخه‌دار و دسترسی فایل محدود به کاربر مالک؛ یا ذخیره‌ساز معادل با همان خواص اتمیک و قابلیت بازیابی. متن پیام ممکن است حساس باشد؛ log نباید متن کامل، token، cookie یا credential را به طور پیش‌فرض ثبت کند.

## ۷. چرخهٔ زمان‌بندی و تحویل

۱. کاربر مقصد، تاریخ، ساعت، timezone، تکرار و متن را ثبت می‌کند. سرویس مالکیت را اعتبارسنجی کرده و تعریف و اولین موعد را پایدار ذخیره می‌کند.
۲. وقتی موعد فرا می‌رسد، سرویس موعد را با claim اتمیک و قفل محدود به session در حساب خودش تصاحب می‌کند.
۳. مالکیت مقصد و وضعیت Session را مجدداً بررسی می‌کند. اگر Session مشغول باشد، موعد در صف انتظار می‌ماند و پس از فاصلهٔ مناسب بازبینی می‌شود؛ بدون قطع اجرای فعلی.
۴. پس از تأیید آماده‌بودن Session و در محدودهٔ مجوزها، با API همان سرور پیام برای همان ID ارسال می‌شود.
۵. وقتی API تحویل را تأیید کرد، شناسهٔ پاسخ ثبت و موعد delivered می‌شود. این وضعیت فقط تحویل پیام است، نه اثبات موفقیت تولید مدل، اجرای ابزار یا کار پروژه.
۶. اگر زمان‌بندی تکرارشونده باشد، موعد مستقل بعدی مطابق تقویم تعریف‌شده تولید می‌شود. موعدهای قبلی با تغییر recurrence مخدوش نمی‌شوند.
۷. با pause/cancel، موعدهای ارسال‌نشده متوقف می‌شوند. پیام تحویل‌شده قابل پس‌گرفتن نیست و توقف Scheduler نباید به طور خودکار Session در حال اجرا را interrupt کند.

وضعیت‌های پیشنهادی: scheduled، queued_busy، blocked_usage_limit، blocked_authentication، blocked_destination، blocked_unavailable، blocked_configuration، checking، configuring، dispatching، delivered، delivery_unknown، failed، missed، cancelled.

اگر چند موعد برای یک Session آماده باشند، صف با ترتیب زمان موعد و tie-break پایدار مدیریت شود. قفل داخلی Scheduler هم‌زمانی Scheduler را کنترل می‌کند؛ برای جلوگیری از race با کاربر یا Bridge نیز باید API واقعی و رفتار busy/race سرور تست شود. اجرای parallel در Sessionهای متفاوت فقط در سقف مجاز همان حساب صورت گیرد.

## ۸. مدیریت محدودیت مصرف، خطا و بازیابی

- محدودیت مصرف به عنوان مانع قابل‌مشاهده با وضعیت blocked_usage_limit ثبت شود؛ اگر reset یا Retry-After معتبر واقعاً از Provider/API دریافت می‌شود، می‌توان از آن برای موعد بعدی بازبینی استفاده کرد.
- اگر زمان reset در دسترس نیست، آن را حدس نزن؛ از backoff محافظه‌کارانه، سقف تلاش و در صورت لزوم اقدام دستی استفاده کن.
- ایجاد یک برنامهٔ هر ۵ ساعت صرفاً قاعدهٔ زمانی کاربر است، نه اثبات آزادشدن سهمیه یا مجوز برای ارسال بی‌رویه.
- خطای احراز هویت، حذف Session، قطع سرور و خطای مدل از یکدیگر تفکیک و در UI ثبت شوند.
- تا پیش از اثبات اینکه درخواست واقعاً ارسال نشده است، retry خودکار بعد از خطای مبهم شبکه یا crash انجام نشود.
- اگر در فاصلهٔ پذیرش درخواست توسط OpenCode و ثبت delivered سرویس crash کند، وضعیت delivery_unknown است. در صورت امکان، سرویس با ID پایدار/قرارداد idempotency واقعی API یا مقایسهٔ قابل اعتماد پیام ثبت‌شده، وضعیت را reconcile کند.
- در نبود اثبات قطعی یا idempotency واقعی API، سیستم باید delivery_unknown را حفظ کرده و برای تصمیم کاربر متوقف شود؛ ارسال دوبارهٔ کورکورانه ممنوع است. صرف unique ID داخلی تضمین exactly-once در سرویس خارجی نیست.
- هم‌زمانی دو فرآیند Scheduler نباید دو claim موفق برای یک occurrence داشته باشد؛ با transaction و owner lock تست شود. در پیاده‌سازی تک‌فرآیندی، flock متعلق به کاربر به جای lease زمان‌دار از خروج هم‌زمان جلوگیری می‌کند؛ فقط دارندهٔ قفل بازیابی را آغاز می‌کند.
- فهرست موعدهایی که هنگام خاموشی/تعلیق از دست رفته‌اند باید بعد از startup بررسی شوند. پیشنهاد پیش‌فرض: یک ارسال جبرانی حداکثر برای آخرین موعد در بازهٔ ارفاقی محدود و با سیاست صریح؛ موعدهای قدیمی missed ثبت شوند. ارسال همهٔ پیام‌های انباشته به صورت ناگهانی ممنوع باشد. کاربر بتواند سیاست skip یا catch-up مجاز را انتخاب کند.
- برای ساعت محلی نامعتبر یا دوپهلو در تغییر ساعت تابستانی، زمان UTC باید با سیاست صریح resolve شود یا نیاز به تأیید کاربر داشته باشد؛ تکرار روزانه باید متناسب با timezone محلی و interval مطابق تعریف فاصلهٔ زمانی عمل کند.

## ۹. امنیت و حریم خصوصی

- API رابط مدیریت در سطح همان کاربر محلی احراز هویت شود؛ پیش‌فرض loopback یا socket محلی؛ بدون انتشار کنترل Scheduler در اینترنت.
- اعتبارنامهٔ OpenCode از secret store حساب خودش خوانده شود؛ در تنظیمات قابل کپی، PR، لاگ و Registry ذخیره نشود.
- اعتبارنامه، دادهٔ Session و متن پیام‌ها بین دو حساب یا پروژه مخلوط نشوند.
- حذف و تغییر زمان‌بندی به مالک معتبر محدود باشد. درخواست spoof شده با IDهای حساب، پروژه یا Session دیگر رد شود.
- زمان‌بندی، مجوز اضافی برای اجرای Shell/ابزار ایجاد نمی‌کند و هیچ اجرای محلی خارج از API مجاز OpenCode انجام نمی‌دهد.
- وضعیت و تاریخچه باید امکان audit فراهم کنند؛ حذف/نگهداری تاریخچه، ظرفیت Registry، اندازهٔ پیام، تعداد موعدهای آینده، زمان backoff و بودجهٔ عملیات به صورت شفاف مستند و configurable باشند.

## ۱۰. ماتریس پذیرش

| سناریو | معیار پذیرش |
|---|---|
| چند ردیف و دکمه + | ایجاد بیش از یک موعد برای یک Session و برای دو Session مستقل، بدون سقف ثابت UI |
| CRUD و pause/cancel | تغییر فقط موعدهای آینده؛ عدم ارسال پیام لغوشده؛ ثبت تاریخچه |
| ارسال یک‌باره | پیام دقیق در Session تعیین‌شده، با حفظ تاریخچه و بدون Session جدید |
| recurrence | هر موعد occurrenceId مستقل، تاریخ اجرای بعدی صحیح؛ interval و daily/weekly معتبر |
| UI بسته | سرویس پس‌زمینه پیام را در موعد ارسال کند |
| Restart | برنامه‌ها، occurrence و وضعیت تحویل حفظ شوند؛ پیام تأییدشده بازپخش نشود |
| Crash after submit | وضعیت مبهم reconcile شود یا delivery_unknown بماند، بدون ارسال مجدد کور |
| Session busy | در صف بماند؛ بعد از آمادگی و بررسی مالکیت تحویل شود؛ بدون interrupt |
| محدودیت مصرف | وضعیت قابل مشاهده، عدم تحویل پی‌درپی و عدم fallback بین حساب‌ها |
| دو زمان‌بندی هم‌زمان | نظم پایدار برای یک Session و سقف هم‌زمانی حساب |
| ساعت و timezone | UTC، منطقه زمانی محلی، مرز روز و DST درست |
| System offline/suspend | ثبت missed/catch-up با سیاست صریح و عدم ارسال انبوه |
| مقصد حذف‌شده | خطای روشن بدون ساخت Session یا انتخاب مقصد جدید |
| Account isolation | هیچ خواندن/نوشتن/ارسال با جعل شناسه‌های حساب دیگر مجاز نباشد |
| Project isolation | Session متعلق به پروژهٔ دیگر قابل انتخاب از scope غیرمجاز نباشد |
| یکپارچگی Sub2API Plus | پیام زمان‌دار در Session واقعی با provider متصل به Gateway، Browser Agent همان حساب و چرخه Tool Calling معتبر، بدون fallback، اثبات شود |
| خطای Gateway | قطع Gateway/Browser Agent و محدودیت مصرف 429 به وضعیت مشخص نگاشت شود، بدون ارسال مجدد کور یا استفاده از حساب دیگر |
| شواهد زنده | در OpenCode واقعی، پیام زمان‌دار و حفظ Session و اجرای بعدی با trace غیرحساس اثبات شوند |

تست واحد، یکپارچه، بازیابی، امنیت و آزمون زنده روی نسخهٔ واقعی OpenCode لازم است؛ تست Mock به تنهایی تأیید رابط یا تحویل زنده نیست.

## ۱۱. مراحل پیشنهادی توسعه

1. بررسی نسخه و extension point رسمی OpenCode نصب‌شده، قرارداد session list/get/active/prompt، امکان همبستگی/idempotency و ثبت محدودیت‌ها.
2. طراحی دادهٔ نسخه‌دار، جداسازی حساب/پروژه، time calculation و persistence اتمیک.
3. توسعه سرویس پس‌زمینه، صف Session، dispatch adapter، وضعیت‌ها و reconciliation.
4. ساخت رابط مدیریت با دکمه +، قابلیت CRUD، تاریخچه، ویرایش و pause/resume؛ اتصال واقعی به API محلی.
5. نصب جداگانه برای هر کاربر لینوکس؛ config و راهنمای operational برای startup، shutdown و restart.
6. اجرای همهٔ سناریوهای پذیرش؛ ثبت نسخه، commit، test command، نتیجه و محدودیت‌های باقی‌مانده.
7. تکمیل پیاده‌سازی و ماتریس ممیزی در همین PR بنا بر درخواست کاربر، سپس بازبینی و آزمون زنده پیش از فعال‌سازی عملیاتی.

## ۱۲. تعریف پایان

قابلیت زمانی تکمیل‌شده محسوب می‌شود که کاربر بتواند در یک رابط واقعی چندین زمان‌بندی با دکمهٔ + بسازد و مدیریت کند، سرویس مستقل از UI اجرا گردد، پیام دقیق به Session مقصد و حساب مجاز تحویل شود و مسیر واقعی provider از Sub2API Plus و Browser Agent همان حساب عبور کند، خطا و محدودیت مصرف به روش ایمن مدیریت شوند، رفتار ری‌استارت و جداسازی حساب‌ها با آزمون و شواهد زنده تأیید شده باشد.

تصمیم‌های افزوده‌شده دربارهٔ SQLite، systemd، حالت delivery_unknown و سیاست missed/catch-up پیشنهادهای اجرایی برای جلوگیری از ازدست‌رفتن یا ارسال تکراری‌اند؛ جزئیات نهایی باید بعد از بررسی API و نسخهٔ OpenCode تثبیت شوند. در این PR Scheduler مستقل، سرویس SQLite و systemd پیشنهادی، رابط companion و ورودی افزونهٔ GUI پیاده شده‌اند. تست‌ها از نتیجهٔ زندهٔ OpenCode Desktop و Sub2API Plus متمایزند؛ تا اجرای آزمون زنده هیچ تضمین موفقیت عملیاتی ادعا نمی‌شود.

**به‌روزرسانی ممیزی اولیه:** schema v2، تفکیک checking/dispatching، بازبینی اتمیک revision، شناسهٔ سازگار با SDK و حفظ شناسهٔ v1، بازیابی محافظه‌کارانه، صف منصفانه و سقف‌های قابل تنظیم، و ثبت نتیجهٔ Provider در کنار تحویل OpenCode پیاده شده‌اند. وضعیت‌های اجرای مدل مستقل از status تحویل هستند. جزئیات و آزمون‌های لازم در ماتریس ممیزی آمده‌اند.

## ۱۳. توسعه چند حساب و تنظیمات اجرا

### ۱۳.۱. داشبورد مرکزی، با سرویس مستقل برای هر حساب

هدف: در یک داشبورد واقعی، کاربر بتواند تعداد دلخواه حساب‌های OpenCode را به‌صورت مجاز متصل کند؛ هر حساب چندین Session و برای هر Session هر تعداد تعریف زمان‌بندی مستقل داشته باشد. نمونهٔ سه حساب و ۳ یا ۴ Session در هر حساب صرفاً نمونه است، نه سقف. نمای کلی زمان‌بندی‌های حساب‌های متصل، انتخاب حساب برای ایجاد/ویرایش، و پیش‌نویس و تاریخچهٔ جداگانه لازم‌اند. انتقال تعریف بین حساب‌ها به‌صورت خودکار ممنوع است.

~~~text
OpenCode GUI launcher / local multi-account portal (static UI only)
  ├─ explicit pairing / account A authorization -> Scheduler A -> DB A -> OpenCode A
  ├─ explicit pairing / account B authorization -> Scheduler B -> DB B -> OpenCode B
  └─ explicit pairing / account C authorization -> Scheduler C -> DB C -> OpenCode C
~~~

- همان معماری PR #1: یک Linux user، OpenCode server و account.json و store مستقل برای هر حساب. حساب جدید از طریق معرفی شناسه و پورت واقعی سرویس مستقل خود اضافه می‌شود. یک سرور مشترک با چند هویت Provider بدون مرز جداگانه، به‌عنوان جداسازی معتبر حساب‌ها پذیرفته نمی‌شود.
- portal روی loopback و پورت جداگانه است و موتور اجرا، DB، پروکسی اعتبارنامه یا backend مشترک ندارد. هر سرویس به‌طور opt-in فقط Origin دقیق portal را می‌پذیرد. کاربر ابتدا در داشبورد محلی مالک حساب وارد شده، کد یک‌بارمصرف ۵ دقیقه‌ای می‌گیرد؛ portal توکن دائمی را نمی‌پذیرد. grant تصادفی ۸ ساعته فقط در حافظهٔ صفحه نگهداری و در logout/لغو دسترسی/ری‌استارت سرویس باطل می‌شود. ارسال cookie در ارتباط portal ممنوع است. اطلاعات مالک حساب قبل از ارسال کد و در پاسخ‌ها تطبیق داده می‌شود. اعتبارنامهٔ OpenCode، ChatGPT و Gateway منتقل نمی‌شوند.
- یک نمای کلی فقط metadata زمان‌بندی‌ها را نشان می‌دهد؛ مدیریت کامل از طریق انتخاب حساب صاحب تعریف است. جابه‌جایی حساب در حین عملیات async UI ممنوع است؛ پیش‌نویس‌ها جدا هستند. خروج از یک حساب یا بستن portal وظایف background را متوقف نمی‌کند. بارگذاری مجدد صفحه نیازمند اتصال دوباره است. مالک حساب می‌تواند همهٔ grantهای portal را از داشبورد محلی لغو کند.
- این اعتماد محدود به origin محلی و فرایند معتبر است؛ جعل سرویس loopback به‌وسیلهٔ فرایند مخرب محلی خارج از تضمین CORS است. سرویس‌ها نباید عمومی یا proxy شوند.

### ۱۳.۲. قرارداد انتخاب برای هر Schedule و Occurrence

- `selection = null` یا نبود آن: رفتار قدیمی، مدل و Agent جاری Session.
- `selection = {agent, model: {providerID,id,variant?}, policy}`: Agent یا مدل می‌تواند null باشد؛ مدل فقط از Provider جاری همان Session، بدون fallback. Agent از primary/all غیرمخفی واقعی، مدل از مدل‌های chat فعال در scope و Variant از گزینه‌های گزارش‌شدهٔ همان مدل. نام نمایشی برای هویت استفاده نمی‌شود؛ API باید ID واقعی را بپذیرد. گزینهٔ پیش‌فرض مدل یعنی variant صریح وجود ندارد؛ برای انتخاب صرف سطح استدلال، ابتدا مدل فعلی را صریحاً انتخاب کنید.
- `policy: match` پیش‌فرض امن انتخاب صریح: فقط در صورت انطباق، بدون mutation. `policy: apply` اجازهٔ صریح اعمال در موعد و فقط پس از اثبات حالت آزاد؛ تنظیم باقی‌ماندهٔ Session بعد از ارسال خودکار rollback نمی‌شود. مجوزهای Build/Plan/ابزار از OpenCode می‌آیند؛ Scheduler هیچ مجوز یا Agent جدیدی ایجاد نمی‌کند.
- فهرست catalog از SDK 2.5.1 `agent.list` / `model.list` با directory احراز شده؛ `session.switchAgent` / `session.switchModel` با `model.variant`. Provider و حساب پیش از ارسال مجدداً بررسی می‌شوند. تغییر ناخواسته یا default Agent در Provider دیگری مسدود می‌شود و هیچ prompt در Provider نامعتبر به‌صورت آگاهانه فرستاده نمی‌شود. تغییر جانبی اعلام‌شدهٔ Agent در همان Provider فقط در صورت مشاهدهٔ دقیق و بدون فعالیت مداخله‌گر پذیرفته می‌شود. پذیرش اثر variant در Sub2API Plus باید زنده اثبات شود.
- schema v3: مهاجرت v1/v2 بدون تغییر occurrence/request ID. snapshot انتخاب با وقوع موعد، پیکربندی هدف تأییدشده، پیکربندی مشاهده‌شده در پاسخ‌های assistant منتسب (اولین مشاهده و در صورت اختلاف نخستین شاهد اختلاف)، اختلاف/نیاز بازبینی مستقل، timestamp و رویدادهای durable پیکربندی. تاریخچهٔ آخرین ۲۰ رویداد را نشان می‌دهد؛ DB رویدادها را نگه می‌دارد. هیچ raw secret یا خطای خام در این رویدادها ثبت نمی‌شود.

### ۱۳.۳. قفل و جلوگیری از تداخل

۱. claim اتمیک و FIFO Session مانند قبل؛ اگر موعد پیشین مرتبط با انتخاب تنظیمات هنوز اجرای مشاهده‌نشده دارد، موعد بعدی همان Session حق تغییر تنظیمات یا ارسال ندارد. Sessionهای دیگر طبق سقف موازی حساب مستقل‌اند.
۲. preflight: scope، busy/active، inbox، آخرین شناسهٔ پیام، agent/model و timestamp فعالیت. catalog و سیاست را اعتبارسنجی کن و بعد از بازهٔ آرام configurable (پیش‌فرض ۱ ثانیه) دوباره snapshot بگیر.
۳. قبل از هر mutation، claim پیکربندی `configuring` و هدف را پایدار ثبت کن. قبل از هر API switch، revision/enable/delete، توقف سرویس، محدودیت مصرف و snapshot Session را بررسی کن؛ درخواست switch و نتیجهٔ مشاهده‌شده را در رویداد جدا ثبت کن. بعد از هر switch، Agent/مدل مورد انتظار، inbox، busy، آخرین پیام و timestamps فعالیت دوباره بررسی شوند.
۴. هر اختلاف/خطای مبهم، توقف یا ویرایش در جریان پیکربندی، مقصد حذف‌شده یا crash در configuring به `blocked_configuration` نیازمند بازبینی تبدیل می‌شود. ارسال یا ادامهٔ mutation کور ممنوع؛ حتی با حذف برنامه، hold مربوط به Session تا لغو صریح یا بازبینی محفوظ می‌ماند. تغییرات انجام‌شده را به‌صورت خودکار برنگردان؛ ممکن است کاربر در فاصلهٔ زمانی وارد Session شده باشد.
۵. پس از تأیید نهایی، promote اتمیک revision و request ID سپس ارسال `delivery: queue`. وقوع تحویل و موفقیت مدل همچنان جداست. مشاهدهٔ اختلاف Agent/مدل/Variant واقعی یا نتیجهٔ غیرقابل‌اثبات، پیام را دوباره نمی‌فرستد و موعدهای بعدی همان Session را تا بازبینی کاربر مسدود می‌کند.
۶. ضمانت اتمیک فقط برای صف درون Scheduler است. SDK 2.5.1 در prompt پارامتر Agent/model/variant یا compare-and-swap ندارد. سه فراخوانی جداگانهٔ switchAgent، switchModel و prompt حتی با چند fence دارای یک پنجرهٔ race خارجی‌اند؛ هیچ ادعای قفل سراسری User/Bridge یا عدم تداخل مطلق نداریم. برای تضمین اتمیک واقعی، endpoint شرطی/lease در OpenCode Server و پذیرش زنده لازم است. سیاست match-only در حالت‌هایی که تغییر تنظیمات مشترک نامطلوب است توصیه می‌شود.

### ۱۳.۴. پذیرش این توسعه

- حداقل سه سرویس mock مستقل با project/session ID یکسان: تنها سرویس انتخاب‌شده schedule را بپذیرد؛ grant اشتباه، Origin غیرمجاز، کد استفاده‌شده، کد منقضی و spoof account رد شوند. portal بدون proxy است و account owner امکان revocation مستقل دارد.
- تست‌های catalog واقعی قرارداد SDK، mode match/apply، variant غیرمجاز، Provider دیگر، Agent پیش‌فرض ناخواسته، busy/inbox، فعالیت کاربر در میان switch، pause/delete، restart در configuring، retry دستی، FIFO، observed execution mismatch و schema migration.
- پذیرش زنده: سه حساب واقعی، چند Session هرکدام، portal باز و بسته، Agent/Variant قابل مشاهده، کاربر هم‌زمان در OpenCode واقعی و Gateway account-bound با trace غیرحساس. تا آن زمان پیاده‌سازی محلی و تست خودکار مجزا از پذیرش عملیاتی گزارش شود.

## ۱۴. تکمیل و بازبینی بندبه‌بند: داشبورد و سطح استدلال Sub2API Plus

### ۱۴.۱ حالت strict، منبع واقعی قابلیت‌ها و اتصال حساب

در بازبینی commit `eb611923` مشخص شد نمایش Variant از SDK به‌تنهایی پشتیبانی Gateway را ثابت نمی‌کرد. در این نسخه [gateway.mjs](../../scheduler/gateway.mjs) به سرویس **محلی هر حساب** اضافه شده است. این حالت برای اکوسیستم هدف الزامی و در سرویس عمومی Provider-independent اختیاری است؛ در نصب Sub2API Plus، متغیر `OPENCODE_SCHEDULER_GATEWAY_REQUIRED=1` و فایل خصوصی `gateway.json` هر حساب را فعال کنید. راهنمای عملی و نمونهٔ بدون secret در [Scheduler README](../../scheduler/README.md#strict-sub2api-plus-capability-discovery-per-account).

- مرجع Gateway بررسی‌شده در شاخهٔ `feat/v7-web-api-compatibility`: [gateway.go](https://github.com/Adiuse/sub2api-/blob/feat/v7-web-api-compatibility/backend/internal/server/routes/gateway.go) مسیر GET `/backend-api/codex/models` با API-key authorization؛ [openai_codex_models_handler.go](https://github.com/Adiuse/sub2api-/blob/feat/v7-web-api-compatibility/backend/internal/handler/openai_codex_models_handler.go) ساخت/merge/فهرست group؛ [openai_codex_model_metadata.go](https://github.com/Adiuse/sub2api-/blob/feat/v7-web-api-compatibility/backend/internal/service/openai_codex_model_metadata.go) فهرست مشترک `supported_reasoning_levels` و تعارض metadata. SDK 2.5.1 در `model.list`، `modelID` و `variants[].settings/body` و در `provider.get` اطلاعات تنظیمات endpoint را برمی‌گرداند.
- مالک باید برای هر OpenCode server یک API-key group مجزا و اختصاصی به Browser Agent همان حساب ایجاد کند، بدون fallback به حساب دیگر. فایل private accountId/ProviderID/baseUrl/key با مالک و permission صحیح، خواندن بدون symlink، و تطبیق دقیق Provider واقعی SDK با Base URL و کلید همان حساب پیش از هر GET. کلید نامشخص/پنهان/متفاوت و هویت یا header مسیر نامعتبر = fail-closed. اگر سرور واقعی کلید را پنهان کند، لازم است قرارداد امن attestation سمت OpenCode/Gateway فراهم شود؛ غیرفعال‌کردن کنترل راه‌حل نیست.
- Endpoint فقط HTTPS یا HTTP loopback، بدون redirect، body حداکثر ۴ MiB و deadline، بدون generation، بدون درخواست مستقیم ChatGPT. کلید و پاسخ خام Gateway از API داشبورد، log، history، DB و export خارج نمی‌شوند. هیچ کلید یا مسیر از فرم برنامه پذیرفته نمی‌شود.
- اشتراک مدل‌ها: مدل chat فعال SDK در Provider فعلی، `modelID` برابر `slug` قابل عرضهٔ Gateway؛ اشتراک effort: Variant دارای تنظیم واقعی `reasoningEffort` / `reasoning_effort` / `reasoning.effort` و effort اعلام‌شده در manifest. نام Variant هیچ‌گاه به‌عنوان effort حدس زده نمی‌شود. Default نامعتبر، مدل/Variant حذف‌شده، override تغییر مسیر و تعارض metadata انتخاب خودکار جایگزین ندارند. UI منبع را (Gateway-advertised یا فقط OpenCode) صریح نشان می‌دهد.
- `selection.gatewayEffort` فقط همراه مدل دارای Variant صریح ذخیره می‌شود؛ مقدار از سرور تثبیت می‌شود و در v3 snapshot موجود بدون migration جدید جا دارد. در strict mode ذخیرهٔ مجدد Variantهای قدیمی بدون pin لازم است. در صورت تغییر نگاشت ID ثابت به effort متفاوت، برنامه متوقف می‌شود. در موعد و پس از switchها پیش از آخرین fence دوباره بررسی می‌شود؛ strict inherited نیز وارد مسیر guard می‌شود. حالت OpenCode-only حق اجرای یک pin Gateway را ندارد.
- **مرز اثبات:** manifest گروه ممکن است metadata محلی یا fallback تولید کند؛ این اثبات اشتراک قابلیت اعلام‌شده است، نه اثبات اثر واقعی داخل Browser Agent یا membership انحصاری گروه. پیکربندی اختصاصی Gateway و trace واقعی ضروری است. هیچ prompt در مسیر نامعتبر آگاهانه ارسال نمی‌شود؛ API اتمیک OpenCode همچنان موجود نیست.

### ۱۴.۲ بازبینی جداسازی داشبورد و جلوگیری از تداخل

- انقضای grant و revocation بعد از تمام awaitهای خواندن مقصد، catalog، JSON body و بلافاصله قبل از تغییر DB دوباره بررسی می‌شود. عملیات revocation در میانهٔ validation مانع commit یا افشای پاسخ حساب می‌شود. اتصال هم‌زمان در Registry روی ID و port رزرو می‌شود، logout/401 نمای خصوصی و پیش‌نویس حساب منقضی را پاک می‌کند.
- حتی اگر schedule selection نداشته باشد، strict Gateway قبل از ارسال guard، snapshot و verified target ثبت می‌کند. تمام deliveryهای وابسته به پیکربندی یا strict، و تحویل pending قدیمی هنگام روشن‌کردن strict، مانع claim بعدی در همان Session تا مشاهدهٔ پایان کار می‌شوند. Session دیگر مستقل می‌ماند.
- تمام پیام‌های assistant منتسب به همان user message بررسی می‌شوند؛ تغییر تنظیمات در پاسخ بعدی همان turn نیز mismatch است. اگر پایان اجرای guard شده بدون شاهد تنظیمات رخ دهد، hold بازبینی مستقل حفظ می‌شود. هیچ بازپخش یا rollback خودکار انجام نمی‌شود.

### ۱۴.۳ ماتریس پذیرش دقیق این بازبینی

| بند درخواست | تحقق در کد | آزمون یا مرز |
|---|---|---|
| سه یا بیشتر حساب، ۳/۴/۵ Session و چند برنامه مستقل | portal account selector و API مستقل، هر حساب دارای DB و scopes جدا | تست سه سرویس، ۱۲ Session و ۲۴ برنامه با Agent/model/variant متفاوت؛ تعداد داده نمونه سقف نیست |
| افزودن/ویرایش/حذف/توقف چند برنامه از داشبورد | فرم هر حساب، context جدا، API revision + validation | تست واقعی HTTP، منع cross-account، auth/revoke/expiry race |
| Build/Plan، مدل، effort مستقل | SDK agent.list/model.list/switchAgent/switchModel، selection + Gateway pin | تست قرارداد SDK، manifest mock HTTP، pin و remap |
| اعتبارسنجی پیش از ارسال، انتظار idle، switch و بررسی صحت | Engine و Adapter preflight → quiet fence → guarded mutation → fresh manifest → promote → queue | تست busy، inbox، pause/delete، restart، حذف effort حین switch و mismatch |
| حفظ جداسازی | exact account/service/project/session، manifest read-only با همان Provider key و private config | تست key/base URL mismatch، نبود کلید، redirects، account spoof، storage permissions |
| حداقل تغییر در Gateway موجود | استفاده از مسیر manifest موجود، بدون تغییر Gateway و بدون prompt خارج OpenCode | live Browser Agent semantic effort و account-bound group باید جداگانه اثبات شود |

این بازبینی تضمین اتمیک میان clientهای خارجی یا تأیید نصب واقعی نیست. شواهد جدید در [ماتریس ممیزی](opencode-session-scheduler-audit-fa.md) بخش ۶ ثبت شده‌اند.

## ۱۴. افزونهٔ بومی Desktop (توسعهٔ پس از PR #2)

بخش‌های UI مرورگر و launcher در این سند مربوط به طراحی قبلی‌اند؛ مسیر پیشنهادی جدید برای OpenCode Desktop پنل بومی، IPC محدود، اتصال خودکار حساب خود کاربر و پیوند پایدار و قابل لغو سایر حساب‌هاست. معماری اجرا، store، محدودیت مصرف و strict Gateway بخش‌های پیشین تغییر نکرده است. سند اجرایی جدید و ماتریس کامل ۵۰ الزام: [OpenCode Desktop Scheduler](opencode-session-scheduler-desktop-fa.md).
