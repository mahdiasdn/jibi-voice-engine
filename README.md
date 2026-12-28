# jibi-voice-engine — ویس فارسی به متن، روی گوشی

ماژول جدا و متن‌باز تبدیل فایل صوتی/ویدیویی فارسی به متن، کامل روی گوشی کاربر.
این ماژول برای جیبی ساخته شده ولی مستقل است: سورس بقیه جیبی در این ریپو نیست و عمومی هم نمی‌شود؛ فقط همین ماژول با مجوز GPL منتشر می‌شود.

- آدرس زنده: https://jibi-voice-engine.mahdiasadyan.workers.dev
- حالت embed: https://jibi-voice-engine.mahdiasadyan.workers.dev/embed
- مجوز: GPL-3.0-or-later (متن کامل در `LICENSE`، انتساب در `NOTICE`)

## حریم خصوصی

- صدا و متن از گوشی بیرون نمی‌روند؛ تبدیل با WebAssembly داخل مرورگر انجام می‌شود.
- هیچ `initData`، توکن یا شناسه‌ای به این ماژول نمی‌رسد و ماژول هیچ داده‌ای به هیچ سروری نمی‌فرستد.
- تنها ترافیک شبکه، دانلود چهار فایل موتور و مدل در اولین استفاده است — فقط بعد از رضایت کاربر، فقط از منابع پین‌شده زیر، و هر فایل قبل از اجرا با اندازه و SHA-256 بررسی می‌شود. نسخه کش‌شده هم قبل از هر استفاده دوباره با هش چک می‌شود؛ کش خراب دور ریخته و دوباره دانلود می‌شود.
- مدل در IndexedDB همان مرورگر می‌ماند و دکمه «حذف مدل از گوشی» پاکش می‌کند.
- میکروفون استفاده نمی‌شود (`Permissions-Policy: microphone=()`).
- ورکر کلادفلر فقط فایل‌های استاتیک همین صفحه را سرو می‌کند؛ API، ذخیره‌سازی و لاگ داده کاربر ندارد.

## چطور کار می‌کند

موتور TinyASR (مدل فارسی `fa`) به‌صورت تک‌نخی در یک Web Worker اجرا می‌شود؛ بدون SharedArrayBuffer و بدون سرویس‌ورکر. فایل انتخابی یا بایت‌های ارسالی والد، داخل ماژول decode و به مونو 16kHz ری‌سمپل می‌شود و بعد به موتور داده می‌شود. سقف اندازه و مدت از `caps` والد می‌آید؛ اگر نیامد، پیش‌فرض امن ۵ دقیقه و ۱۰ مگابایت است.

دانلود اول: **39,353,354 بایت** (حدود ۳۷٫۵ مگابایت)، فقط یک بار.

## پروتکل embed

والد (فقط `https://app9237494860.tgcloud.ai`) iframe را با `/embed` باز می‌کند. ماژول فقط از همان مبدأ و فقط از `window.parent` پیام می‌گیرد و پاسخ‌ها را فقط به همان مبدأ می‌فرستد.

```text
والد  → { type:'jibi-voice:init', nonce, caps:{ fileMaxDurationSec, fileMaxBytes } }
ماژول → { type:'jibi-voice:ready', nonce, modelState }        // 'none' | 'ready' | 'downloading'
والد  → { type:'jibi-voice:transcribe-bytes', nonce, jobId, title,
          source? /* 'file' | 'voice' */, bytes:ArrayBuffer /* transfer */, maxDurationSec }
ماژول → { type:'jibi-voice:progress', nonce, jobId, ratio, stage }
          // stage: 'waiting-model' | 'downloading-model' | 'decoding' | 'transcribing' | 'done'
ماژول → { type:'jibi-voice:result', nonce, jobId, title, source?,
          rawText, cleanText, text /* = cleanText */,
          segments:[{ start, end, text /* خام */, cleanText /* تمیزِ ویرایش‌شده */ }] }
ماژول → { type:'jibi-voice:result-update', nonce, ...همان payload نتیجه }
          // بعد از هر ویرایش سگمنت یا تغییر نمای تمیز/خام داخل ماژول
ماژول → { type:'jibi-voice:error', nonce, jobId, code }
          // code: 'invalid_message' | 'too_large' | 'too_long' | 'empty_audio'
          //       | 'decode_failed' | 'transcribe_failed' | 'model_failed' | 'busy'
```

- انتخاب فایل داخل خود ماژول هم هست؛ نتیجه‌اش با `jobId` دارای پیشوند `file-` و `source:'file'` به والد برمی‌گردد. `source` فقط وقتی معلوم است در payload می‌آید (والد می‌تواند در `transcribe-bytes` بفرستد؛ مقدار نامعتبر نادیده گرفته می‌شود). متن کامل با زمان‌بندی بخش‌ها در خود ماژول دیده می‌شود، هم در حالت embed و هم standalone.
- نتیجه دو متن دارد: `rawText` دقیقاً همان خروجی موتور و `cleanText` نسخه پاک‌سازی‌شده محلی؛ `text` همیشه برابر `cleanText` است تا والد قدیمی نشکند. ویرایش کاربر و تغییر نمای تمیز/خام با `jibi-voice:result-update` و همان payload به والد می‌رسد.
- اگر کاری قبل از دانلود مدل برسد، رد نمی‌شود: نگه داشته می‌شود (`stage:'waiting-model'`) تا کاربر داخل iframe دانلود را تأیید کند، بعد ادامه پیدا می‌کند.
- کارها یکی‌یکی و به ترتیب اجرا می‌شوند. ارتفاع iframe را والد تعیین می‌کند؛ صفحه در عرض ۳۲۰ تا ۴۳۰ بدون اسکرول افقی جا می‌شود.

## پاک‌سازی متن (متن تمیز / متن خام)

پاک‌سازی کامل روی گوشی و با قواعد محافظه‌کارانه در `public/clean.js` انجام می‌شود؛ هیچ کلمه‌ای حدس زده یا حذف نمی‌شود (تکرار و مکث‌های گفتاری می‌مانند) و متن خام همیشه کنار متن تمیز هست و با یک لمس برمی‌گردد. کپی داخل ماژول پیش‌فرض متن تمیز است و دکمه کپی خام هم کنارش هست. در نمای متن تمیز هر سگمنت زیرنویس قبل از خروجی قابل ویرایش است؛ ویرایش کاربر عیناً روی متن تمیز همان سگمنت می‌نشیند (دوباره پاک‌سازی نمی‌شود تا کاربر بتواند نرمال‌سازی را هم برگرداند) و متن خام سگمنت دست‌نخورده می‌ماند.

قواعد، فقط جایی که قطعی است:

- فاصله و نشانه‌گذاری: فاصله قبل از ، ؛ . ؟ ! برداشته و بعدشان یک فاصله می‌آید؛ `,` و `;` و `?` در بافت فارسی به ، ؛ ؟ تبدیل می‌شوند؛ `...` می‌شود `…` و نشانه تکراری یکی می‌شود. نقطه پایانی فقط روی جمله کامل و روشن می‌آید (سؤال بدون ؟، تکه‌جمله و متن یک‌کلمه‌ای نقطه نمی‌گیرند) و روی هر سگمنت به‌تنهایی هرگز نقطه اختراع نمی‌شود.
- نیم‌فاصله: «می روم» ← «می‌روم»، «نمی دانم» ← «نمی‌دانم»، «کتاب ها/های» ← «کتاب‌ها/های»، «بزرگ ترین» ← «بزرگ‌ترین»، «خانه ی من» ← «خانه‌ی من». «تر» مقایسه‌ای دست نمی‌خورد چون خودش هم کلمه است («لباس تر است»). ي/ك عربی به ی/ک تبدیل می‌شود.
- پاراگراف: خط خالی متن خام حفظ می‌شود و مکث بلند بین سگمنت‌ها (۲٫۵ ثانیه، یا ۱٫۲ ثانیه بعد از پایان جمله) پاراگراف تازه می‌سازد؛ شکست دیگری اختراع نمی‌شود.
- عدد و مبلغ: رقم‌ها فارسی می‌شوند و جداکننده هزارگان ٬ فقط برای مبلغ و عددهای پنج‌رقمی به بالا می‌آید (سال جداکننده نمی‌گیرد، شماره تلفن و شناسه دست نمی‌خورد). مبلغ کلمه‌ای فقط در شکل ساده و قطعی عددی می‌شود: «پنج میلیون تومان» ← «۵ میلیون تومان»؛ مبلغ مرکب («بیست و پنج میلیون تومان») و غیرمبلغ («پنج میلیون نفر») کلمه‌ای می‌ماند.
- ساعت و تاریخ: «ساعت 9 و 30 دقیقه» ← «ساعت ۹:۳۰» و «1403/5/12» ← «۱۴۰۳/۰۵/۱۲»؛ اما ساعت کلمه‌ای («فردا ساعت نه و نیم یادم بنداز») و تاریخ مبهم («12/5») و ساعت/تاریخ نامعتبر دقیقاً همان‌طور که شناخته شده‌اند می‌مانند. ترتیب روز/ماه در تاریخ سال‌آخر حدس زده نمی‌شود.

## دارایی‌های پین‌شده

باینری مدل و wasm در این ریپو نیستند. مرورگر آن‌ها را مستقیم از بالادست می‌گیرد:

| فایل | منبع | اندازه (بایت) | SHA-256 |
|---|---|---:|---|
| `tinyasr.wasm` | GitHub `dkaraush/tinyasr` کامیت `39021c5372df3d311c9968583c60331e03ab097b`، مسیر `web/` | 885,977 | `feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7` |
| `silero_vad.onnx.gz` | Hugging Face `TelegramMessenger/TinyASR` ریویژن `7a22af6ecb5b28aab96afb92be6b528b079a4d7d`، مسیر `models/` | 1,936,861 | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` |
| `tinypar.tpar.gz` | همان ریویژن هاگینگ‌فیس | 714,826 | `cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50` |
| `fa.tzf.gz` | همان ریویژن هاگینگ‌فیس (مدل فارسی fa) | 35,815,690 | `88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f` |
| **مجموع دانلود اول** | | **39,353,354** | |

هر به‌روزرسانی فقط بعد از ممیزی دوباره بالادست و تعویض هم‌زمان URL + اندازه + هش انجام می‌شود؛ هیچ‌وقت «آخرین نسخه» شناور گرفته نمی‌شود.

### بازتولید wasm از سورس بالادست

wasm پین‌شده، بیلد آماده خود پروژه بالادست در همان کامیت است و با بیلد محلی ما تطبیق داده نشده است. برای بازتولید: ریپوی `dkaraush/tinyasr` را در کامیت `39021c5372df3d311c9968583c60331e03ab097b` بگیرید، زنجیره Rust و تارگت `wasm32-unknown-unknown` را نصب کنید و طبق دستور بیلد وب در README همان ریپو، کرت را برای وب بیلد کنید؛ خروجی را با هش جدول بالا مقایسه کنید. اگر هش فرق داشت، تا وقتی دلیلش روشن نشده (نسخه کامپایلر، فلگ‌ها) هش پین‌شده را عوض نکنید.

## بیلد، اجرا، تست، دیپلوی

```bash
node --test          # تست پروتکل، هدرها، بیلد و ثابت‌های امنیتی
node scripts/build.mjs     # ساخت dist/worker.js تک‌فایلی از public/ + src/worker.js
python3 scripts/deploy.py --dry-run   # بررسی dist و نمایش برنامه دیپلوی
python3 scripts/deploy.py  # آپلود ورکر jibi-voice-engine و فعال‌کردن subdomain
```

- اجرای محلی: هر سرور استاتیک روی `public/` کافی است (مثلاً `npx serve public`)؛ حالت embed با `embed.html` باز می‌شود ولی پیام فقط از مبدأ والد واقعی پذیرفته می‌شود.
- دیپلوی با الگوی کانکتور کلادفلر Muse انجام می‌شود: اعتبارنامه از Secure Vault با `dynamic_credentials` و provider `custom.cloudflare` می‌آید، فقط به `api.cloudflare.com` وصل می‌شود و هیچ سکرتی در فایل‌ها نیست. بیرون از آن محیط، `dist/worker.js` را با ابزار خودتان (مثلاً Wrangler) به‌عنوان یک ورکر تک‌فایلی آپلود کنید.
- هدرهای ورکر: CSP سخت‌گیرانه (`connect-src` فقط GitHub raw و Hugging Face و CDNهای LFS/Xet آن که لینک resolve به آن‌ها ریدایرکت می‌شود، از جمله `*.aws.cdn.hf.co`؛ `frame-ancestors` فقط `'self'` و مبدأ جیبی؛ `worker-src blob:` و `'wasm-unsafe-eval'` برای موتور)، `Referrer-Policy: no-referrer`، `X-Content-Type-Options: nosniff`، کش کوتاه HTML و کش بلند immutable برای دارایی نسخه‌دار (`?v=` با هش محتوا). مسیر ناشناخته 404 است.

## ساختار

```text
public/index.html   صفحه standalone
public/embed.html   همان صفحه با حالت embed
public/app.js       منطق صفحه و پروتکل postMessage
public/engine.js    چسب موتور TinyASR: دانلود پین‌شده، کش IndexedDB، ورکر
public/protocol.js  پروتکل خالص و قابل تست (ولیدیشن پیام، ساخت نتیجه)
public/clean.js     پاک‌سازی محافظه‌کارانه متن و حالت خام/تمیز (خالص و قابل تست)
public/style.css    رابط فارسی RTL مینیمال
src/worker.js       ورکر کلادفلر (سرو استاتیک + هدرها)
scripts/build.mjs   بیلد dist/worker.js تک‌فایلی
scripts/deploy.py   دیپلوی ورکر jibi-voice-engine
test/run.test.mjs        تست‌های Node (پروتکل، ورکر، بیلد)
test/clean.test.mjs      تست‌های پاک‌سازی متن و قرارداد payload
```

## انتساب

- **TinyASR** (موتور و مدل فارسی و tinypar): `dkaraush/tinyasr` و `TelegramMessenger/TinyASR` — GPL-3.0-or-later. پروتکل ورکر در `public/engine.js` از دموی وب بالادست اقتباس و به تبدیل فایل تک‌نخی محدود شده است (بدون میکروفون، بدون تشخیص زبان، بدون سرویس‌ورکر).
- **Silero VAD**: تیم Silero — MIT؛ داخل باندل مدل TinyASR آمده و از همان فایل پین‌شده دانلود می‌شود.
- جزئیات کامل در `NOTICE`.

---

# jibi-voice-engine (English)

A separate, open-source module that transcribes Persian audio/video files to text entirely on the user's phone. It was built for Jibi but stands alone: the rest of Jibi's source is not in this repository and is not published; only this module is released, under the GPL.

- Live: https://jibi-voice-engine.mahdiasadyan.workers.dev
- Embed: https://jibi-voice-engine.mahdiasadyan.workers.dev/embed
- License: GPL-3.0-or-later (full text in `LICENSE`, attribution in `NOTICE`)

## Privacy

- Audio and transcripts never leave the device; recognition runs as WebAssembly in the browser.
- No `initData`, token, or identifier ever reaches this module, and the module sends no data to any server.
- The only network traffic is the first-use download of four pinned engine/model files — only after user consent, only from the pinned sources below, each verified by size and SHA-256 before use. Cached copies are re-verified by hash before every use; a corrupt cache entry is evicted and re-downloaded.
- The model stays in the browser's IndexedDB; the "delete model" button removes it.
- No microphone is used (`Permissions-Policy: microphone=()`).
- The Cloudflare Worker only serves this page's static files: no API, no storage, no user-data logging.

## How it works

The TinyASR engine (Persian `fa` model) runs single-threaded in a Web Worker — no SharedArrayBuffer, no service worker. A picked file or bytes sent by the parent are decoded and resampled to mono 16 kHz inside the module, then handed to the engine. Size/duration caps come from the parent's `caps`; without them the safe default is 5 minutes / 10 MiB.

First download: **39,353,354 bytes** (~37.5 MiB), once.

## Embed protocol

The parent (only `https://app9237494860.tgcloud.ai`) opens `/embed` in an iframe. The module accepts messages only from that origin and only from `window.parent`, and replies only to that origin. Message shapes are listed in the Persian section above; in short: `jibi-voice:init` → `jibi-voice:ready`, then `jibi-voice:transcribe-bytes` (transferred `ArrayBuffer`, optional `source:'file'|'voice'`) → `jibi-voice:progress` / `jibi-voice:result` / `jibi-voice:error`, all carrying the parent's `nonce` and the job's `jobId`. The result payload is `{ jobId, title, source?, rawText, cleanText, text: cleanText, segments:[{start,end,text:raw,cleanText:editedClean}] }` (`source` only when known); every segment edit or clean/raw view change inside the module re-sends it as `jibi-voice:result-update` with the same payload and nonce. File picks inside the module report back with a `file-` prefixed `jobId` and `source:'file'`; the full timed transcript is shown inside the module in both embed and standalone mode. A job that arrives before the model is downloaded is held (`stage:'waiting-model'`) until the user consents to the download inside the iframe, then it continues. Jobs run one at a time, in order. The parent sets the iframe height; the page fits 320–430 px widths with no horizontal scroll.

## Transcript cleanup (clean / raw)

Cleanup is fully local and conservative (`public/clean.js`): no word is guessed or deleted, and the raw transcript always stays one tap away. Copy inside the module defaults to the clean text, with a raw-copy button beside it. In the clean view each subtitle segment is editable before export; the user's edit is stored verbatim on that segment's clean text (never re-cleaned, so a normalization can be undone by hand) while its raw text is untouched. Rules apply only where certain: punctuation spacing and Persian marks, ZWNJ for می/نمی, ها/های, ترین and ezafe ی after ه (comparative تر is left alone), paragraph breaks from raw blank lines or long pauses, Persian digits with ٬ separators only for money and 5+-digit numbers, word amounts digitized only in the simple «<number> <scale> تومان/ریال» shape («پنج میلیون تومان» → «۵ میلیون تومان»), numeric time/date normalization («ساعت 9 و 30 دقیقه» → «ساعت ۹:۳۰», `1403/5/12` → «۱۴۰۳/۰۵/۱۲») — while word-times («فردا ساعت نه و نیم یادم بنداز»), ambiguous dates (`12/5`) and invalid times/dates are left exactly as recognized.

## Pinned assets

Model/wasm binaries are not in this repository; the browser fetches them directly from upstream. The table in the Persian section lists each file's source, size, and SHA-256: `tinyasr.wasm` from GitHub `dkaraush/tinyasr` at commit `39021c5372df3d311c9968583c60331e03ab097b`, and `silero_vad.onnx.gz`, `tinypar.tpar.gz`, `fa.tzf.gz` from Hugging Face `TelegramMessenger/TinyASR` at revision `7a22af6ecb5b28aab96afb92be6b528b079a4d7d`. Any update requires re-auditing upstream and replacing URL + size + hash together; a floating "latest" is never fetched.

To reproduce the wasm from upstream source: check out `dkaraush/tinyasr` at the pinned commit, install Rust with the `wasm32-unknown-unknown` target, build the crate for the web following that repository's README, and compare against the pinned hash. The pinned wasm is upstream's own prebuilt file at that commit and has not been matched against a local rebuild; do not change the pinned hash until any difference is explained.

## Build, run, test, deploy

```bash
node --test          # protocol, headers, build, security invariants
node scripts/build.mjs     # single-file dist/worker.js from public/ + src/worker.js
python3 scripts/deploy.py --dry-run
python3 scripts/deploy.py  # upload Worker jibi-voice-engine, enable workers.dev subdomain
```

Locally, any static server over `public/` works. Deployment uses the Muse Cloudflare connector pattern: credentials come from the Secure Vault via `dynamic_credentials` (provider `custom.cloudflare`), only `api.cloudflare.com` is contacted, and no secret lives in any file. Outside that environment, upload `dist/worker.js` as a single-file Worker with your own tooling (e.g. Wrangler). Worker headers: strict CSP (`connect-src` only GitHub raw, Hugging Face, and its LFS/Xet CDN hosts that the resolve URL redirects to, including `*.aws.cdn.hf.co`; `frame-ancestors` only `'self'` and the Jibi origin; `worker-src blob:` and `'wasm-unsafe-eval'` for the engine), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, short HTML cache and long immutable cache for versioned assets (`?v=` content hash). Unknown paths return 404.

## Attribution

- **TinyASR** (engine, Persian model, tinypar): `dkaraush/tinyasr` and `TelegramMessenger/TinyASR` — GPL-3.0-or-later. The worker protocol in `public/engine.js` is adapted from the upstream web demo, reduced to single-threaded file transcription (no microphone, no language ID, no service worker).
- **Silero VAD**: Silero Team — MIT; shipped inside the TinyASR model bundle and downloaded as that pinned file.
- Full details in `NOTICE`.


## خطای دانلود مدل و کش

اگر دانلود مدل شکست بخورد، صفحه کد مرحله را نشان می‌دهد: `model_network_<asset>` برای شبکه/CSP/CORS، `model_http_<asset>_<status>` برای پاسخ خطای سرور، `model_integrity_<asset>_size|hash` برای فایل ناسالم، `model_unpack_<asset>` برای بازکردن gzip و `model_wasm_load` برای بارگذاری موتور. کد فقط مرحله و نام دارایی را دارد و URL امضاشده یا داده کاربر داخلش نیست. کش IndexedDB بهترین‌تلاش است: اگر ذخیره‌سازی iframe در وب‌ویو رد شود یا سهمیه پر باشد، مدل تأییدشده در همان نشست از حافظه کار می‌کند و فقط ماندگاری کش از دست می‌رود.

Model-download failures show a safe stage code (`model_network_<asset>`, `model_http_<asset>_<status>`, `model_integrity_<asset>_size|hash`, `model_unpack_<asset>`, `model_wasm_load`) with no signed URL or user data. The IndexedDB cache is best-effort: if third-party iframe storage is denied or over quota, the verified model still works from memory for the session and only persistence is lost.
