/*
 * jibi-voice-engine — page logic (standalone + embed).
 * GPL-3.0-or-later. See LICENSE and NOTICE.
 *
 * Embed contract (parent = Jibi mini app, own origin):
 *   parent -> { type:'jibi-voice:init', nonce, caps:{fileMaxDurationSec,fileMaxBytes} }
 *   module -> { type:'jibi-voice:ready', nonce, modelState }
 *   parent -> { type:'jibi-voice:transcribe-bytes', nonce, jobId, title,
 *               bytes:ArrayBuffer (transferred), maxDurationSec }
 *   module -> { type:'jibi-voice:progress', nonce, jobId, ratio, stage }
 *   module -> { type:'jibi-voice:result', nonce, jobId, title, segments, text }
 *   module -> { type:'jibi-voice:error', nonce, jobId, code }
 * File picks inside the module report back with a file- prefixed jobId.
 * Messages are accepted only from the parent origin and window.parent,
 * and replies go only to that origin. No initData or token is received
 * and no audio or text is sent to any server.
 */
(function () {
  'use strict';
  var P = window.JibiVoiceProtocol;
  var engine = window.JibiVoiceEngine;
  var mode = document.body.getAttribute('data-mode') === 'embed' ? 'embed' : 'standalone';

  var els = {};
  ['model-state', 'model-note', 'download-progress', 'download-bar',
   'download-btn', 'delete-btn', 'caps-note', 'file-label', 'file-input',
   'job-progress', 'job-bar', 'status', 'error', 'result-card',
   'result-summary', 'result-segments', 'result-text', 'copy-btn'
  ].forEach(function (id) { els[id] = document.getElementById(id); });

  var caps = P.sanitizeCaps(null);
  var parentNonce = null;
  var modelState = 'none'; // 'none' | 'ready' | 'downloading'
  var downloading = false;
  var activeJobs = 0;
  var fileCounter = 0;
  var lastResultText = '';
  var queue = Promise.resolve();
  var modelWaiters = []; // { resolve, reject } jobs held for consent

  var faNum = new Intl.NumberFormat('fa-IR');
  function faMB(bytes) {
    return faNum.format(Math.round((bytes / 1048576) * 10) / 10) + ' مگابایت';
  }
  function faMinutes(sec) {
    return faNum.format(Math.round(sec / 60)) + ' دقیقه';
  }
  function faClock(sec) {
    var s = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  var ERROR_FA = {
    invalid_message: 'درخواست نامعتبر بود.',
    too_large: 'این فایل از سقف اندازه بزرگ‌تر است.',
    too_long: 'این فایل از سقف مدت طولانی‌تر است.',
    empty_audio: 'فایل خالی است.',
    decode_failed: 'این فایل صوتی خوانده نشد؛ قالبش پشتیبانی نمی‌شود یا خراب است.',
    transcribe_failed: 'تبدیل به متن انجام نشد؛ یک بار دیگر تلاش کنید.',
    model_failed: 'دانلود یا بارگذاری مدل انجام نشد؛ اتصال را بررسی و دوباره تلاش کنید.',
    model_network: 'دانلود مدل در شبکه قطع شد؛ اتصال یا وی‌پی‌ان را بررسی و دوباره تلاش کنید.',
    model_http: 'سرور دانلود مدل پاسخ خطا داد؛ کمی بعد دوباره تلاش کنید.',
    model_integrity: 'فایل دانلودشده مدل سالم نبود و استفاده نشد؛ دوباره تلاش کنید.',
    model_unpack: 'بازکردن فایل مدل روی گوشی انجام نشد؛ دوباره تلاش کنید.',
    model_wasm_load: 'موتور تبدیل روی این گوشی بارگذاری نشد؛ دوباره تلاش کنید.',
    busy: 'یک تبدیل دیگر در حال انجام است.'
  };

  // Engine errors carry a safe stage code (model_network_vad,
  // model_integrity_model_hash, model_wasm_load...). The page shows
  // the exact code for diagnosis; the parent only gets the category.
  function modelErrorCode(err) {
    var msg = err && err.message ? String(err.message) : '';
    return /^model_[a-z0-9_]+$/.test(msg) ? msg : 'model_failed';
  }
  function modelErrorCategory(code) {
    if (code.indexOf('model_network') === 0) return 'model_network';
    if (code.indexOf('model_http') === 0) return 'model_http';
    if (code.indexOf('model_integrity') === 0) return 'model_integrity';
    if (code.indexOf('model_unpack') === 0) return 'model_unpack';
    if (code.indexOf('model_wasm') === 0) return 'model_wasm_load';
    return 'model_failed';
  }

  /* ---------------- UI helpers (textContent only) ---------------- */
  function setStatus(text) { els['status'].textContent = text || ''; }
  function setError(codeOrText) {
    if (!codeOrText) { els['error'].hidden = true; els['error'].textContent = ''; return; }
    if (/^model_[a-z0-9_]+$/.test(codeOrText)) {
      els['error'].textContent =
        (ERROR_FA[modelErrorCategory(codeOrText)] || ERROR_FA.model_failed) +
        ' (کد: ' + codeOrText + ')';
    } else {
      els['error'].textContent = ERROR_FA[codeOrText] || codeOrText;
    }
    els['error'].hidden = false;
  }
  function setBar(wrap, bar, ratio) {
    if (ratio === null) { wrap.hidden = true; bar.style.width = '0%'; return; }
    wrap.hidden = false;
    bar.style.width = Math.round(P.clampRatio(ratio) * 100) + '%';
  }
  function renderCaps() {
    els['caps-note'].textContent =
      'سقف هر فایل: ' + faMinutes(caps.fileMaxDurationSec) + ' و ' + faMB(caps.fileMaxBytes) + '.';
  }
  function renderModel() {
    var size = faMB(engine.modelInfo.sizeBytes);
    if (modelState === 'ready') {
      els['model-state'].textContent = 'آماده';
      els['model-note'].textContent = 'مدل فارسی روی گوشی آماده است؛ تبدیل بدون اینترنت انجام می‌شود.';
      els['download-btn'].hidden = true;
      els['delete-btn'].hidden = false;
    } else if (modelState === 'downloading') {
      els['model-state'].textContent = 'در حال دانلود';
      els['model-note'].textContent = 'مدل فقط همین یک بار دانلود می‌شود و روی گوشی می‌ماند.';
      els['download-btn'].hidden = true;
      els['delete-btn'].hidden = true;
    } else {
      els['model-state'].textContent = 'دانلود نشده';
      els['model-note'].textContent =
        'برای تبدیل، مدل فارسی یک بار دانلود می‌شود (' + size + ') و روی گوشی می‌ماند. صدای شما جایی فرستاده نمی‌شود.';
      els['download-btn'].textContent = 'دانلود مدل (' + size + ')';
      els['download-btn'].hidden = false;
      els['delete-btn'].hidden = true;
    }
    els['delete-btn'].disabled = downloading || activeJobs > 0;
  }
  function refreshModelState() {
    if (downloading) { modelState = 'downloading'; renderModel(); return Promise.resolve(modelState); }
    return engine.modelState().then(function (state) {
      modelState = state;
      renderModel();
      return state;
    });
  }
  function renderResult(job, result) {
    els['result-card'].hidden = false;
    lastResultText = result.text || '';
    var title = job.title ? '«' + job.title + '» ' : '';
    if (mode === 'embed') {
      var preview = lastResultText.slice(0, 120);
      els['result-summary'].textContent = title + 'متن آماده شد' +
        (preview ? ': ' + preview + (lastResultText.length > 120 ? '…' : '') : '.');
      els['result-segments'].textContent = '';
      els['result-text'].textContent = '';
      els['copy-btn'].hidden = true;
      return;
    }
    els['result-summary'].textContent = title +
      (result.segments.length ? faNum.format(result.segments.length) + ' بخش' : '');
    els['copy-btn'].hidden = !lastResultText;
    els['result-segments'].textContent = '';
    result.segments.forEach(function (seg) {
      var row = document.createElement('div');
      row.className = 'segment';
      var time = document.createElement('time');
      time.textContent = faClock(seg.start);
      var p = document.createElement('p');
      p.textContent = seg.text;
      row.appendChild(time);
      row.appendChild(p);
      els['result-segments'].appendChild(row);
    });
    els['result-text'].textContent = result.segments.length ? '' : lastResultText;
    if (!lastResultText) {
      els['result-text'].textContent = 'صدایی برای تبدیل پیدا نشد.';
    }
  }

  /* ---------------- parent messaging ---------------- */
  function postToParent(message) {
    if (mode !== 'embed' || !parentNonce) return;
    window.parent.postMessage(message, P.PARENT_ORIGIN);
  }
  function sendProgress(job, ratio, stage) {
    if (!job.fromParent && mode !== 'embed') return;
    postToParent(P.makeProgress(parentNonce, job.jobId, ratio, stage));
  }

  window.addEventListener('message', function (event) {
    if (mode !== 'embed') return;
    if (event.origin !== P.PARENT_ORIGIN) return;
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'jibi-voice:init') {
      var init = P.validateInit(data, event.origin);
      if (!init.ok) return;
      parentNonce = init.nonce;
      caps = init.caps;
      renderCaps();
      refreshModelState().then(function (state) {
        postToParent(P.makeReady(parentNonce, state));
      });
      return;
    }

    if (data.type === 'jibi-voice:transcribe-bytes') {
      // No init yet, or a stale/foreign nonce: stay silent.
      if (!parentNonce || data.nonce !== parentNonce) return;
      var v = P.validateTranscribe(data, event.origin, parentNonce, caps);
      if (!v.ok) {
        if (v.jobId) postToParent(P.makeError(parentNonce, v.jobId, v.code));
        return;
      }
      enqueue({
        jobId: v.jobId,
        title: v.title,
        bytes: v.bytes,
        maxDurationSec: v.maxDurationSec,
        fromParent: true
      });
    }
  });

  /* ---------------- model consent gate ---------------- */
  // A job that arrives before the model is downloaded is held here,
  // not failed: the download button is inside this page, and the job
  // continues as soon as the user consents and the download finishes.
  function waitForModel(job) {
    return engine.modelState().then(function (state) {
      if (state === 'ready' || downloading) {
        if (downloading) sendProgress(job, 0, 'downloading-model');
        return startDownload(job);
      }
      modelState = 'none';
      renderModel();
      sendProgress(job, 0, 'waiting-model');
      setStatus('برای ادامه، اول مدل را دانلود کنید.');
      return new Promise(function (resolve, reject) {
        modelWaiters.push({ resolve: resolve, reject: reject, job: job });
      });
    });
  }
  function startDownload(job) {
    if (!downloading) {
      downloading = true;
      modelState = 'downloading';
      renderModel();
      setBar(els['download-progress'], els['download-bar'], 0);
      engine.ensureModel(function (ratio) {
        setBar(els['download-progress'], els['download-bar'], ratio);
        modelWaiters.forEach(function (w) {
          sendProgress(w.job, ratio, 'downloading-model');
        });
        if (job) sendProgress(job, ratio, 'downloading-model');
      }).then(function () {
        downloading = false;
        modelState = 'ready';
        setBar(els['download-progress'], els['download-bar'], null);
        renderModel();
        var waiters = modelWaiters;
        modelWaiters = [];
        waiters.forEach(function (w) { w.resolve(); });
      }, function (err) {
        downloading = false;
        setBar(els['download-progress'], els['download-bar'], null);
        var code = modelErrorCode(err);
        var waiters = modelWaiters;
        modelWaiters = [];
        waiters.forEach(function (w) { w.reject(new Error(code)); });
        refreshModelState();
        setError(code);
      });
    }
    // ensureModel is idempotent while a download/load is in flight.
    return engine.ensureModel(function (ratio) {
      if (job) sendProgress(job, ratio, 'downloading-model');
    }).then(function () {
      modelState = 'ready';
      renderModel();
    }, function (err) {
      throw new Error(modelErrorCode(err));
    });
  }

  els['download-btn'].addEventListener('click', function () {
    setError(null);
    setStatus('در حال دانلود مدل…');
    startDownload(null).then(function () {
      setStatus(modelWaiters.length ? '' : 'مدل آماده است؛ فایل را انتخاب کنید.');
    }, function (err) {
      setStatus('');
      setError(modelErrorCode(err));
    });
  });
  els['delete-btn'].addEventListener('click', function () {
    if (downloading || activeJobs > 0) return;
    engine.deleteModel().then(function () {
      modelState = 'none';
      renderModel();
      setStatus('مدل از گوشی حذف شد.');
    }, function () {
      setError('حذف مدل انجام نشد.');
    });
  });
  els['copy-btn'].addEventListener('click', function () {
    if (!lastResultText) return;
    var done = function () { setStatus('متن کپی شد.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(lastResultText).then(done, function () {
        setError('کپی انجام نشد.');
      });
    } else {
      setError('کپی در این مرورگر پشتیبانی نمی‌شود.');
    }
  });

  /* ---------------- audio decode ---------------- */
  function decodeToPcm16k(arrayBuffer) {
    var AC = window.AudioContext || window.webkitAudioContext;
    var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AC || !OAC) return Promise.reject(new Error('decode_failed'));
    var ctx = new AC();
    return ctx.decodeAudioData(arrayBuffer.slice(0)).then(function (buf) {
      var duration = buf.duration;
      var frames = Math.max(1, Math.ceil(duration * 16000));
      var off = new OAC(1, frames, 16000);
      var src = off.createBufferSource();
      src.buffer = buf;
      src.connect(off.destination);
      src.start(0);
      return off.startRendering().then(function (rendered) {
        try { ctx.close(); } catch (e) { /* already closed */ }
        return { pcm: rendered.getChannelData(0), duration: duration };
      });
    }, function () {
      try { ctx.close(); } catch (e) { /* already closed */ }
      throw new Error('decode_failed');
    });
  }

  /* ---------------- job queue (one at a time) ---------------- */
  function enqueue(job) {
    if (activeJobs > 0) setStatus('در صف تبدیل…');
    activeJobs += 1;
    renderModel();
    queue = queue.then(function () { return runJob(job); }, function () { return runJob(job); });
    return queue;
  }
  function runJob(job) {
    setError(null);
    var label = job.title ? '«' + job.title + '»' : 'فایل';
    setStatus('در حال آماده‌سازی ' + label + '…');
    setBar(els['job-progress'], els['job-bar'], 0);
    return waitForModel(job).then(function () {
      setStatus('در حال خواندن صدای ' + label + '…');
      sendProgress(job, 0.02, 'decoding');
      var buffer = ArrayBuffer.isView(job.bytes)
        ? job.bytes.buffer.slice(job.bytes.byteOffset, job.bytes.byteOffset + job.bytes.byteLength)
        : job.bytes;
      return decodeToPcm16k(buffer);
    }).then(function (decoded) {
      if (decoded.duration > job.maxDurationSec) throw new Error('too_long');
      setStatus('در حال تبدیل ' + label + ' به متن…');
      sendProgress(job, 0.1, 'transcribing');
      setBar(els['job-progress'], els['job-bar'], 0.1);
      return engine.transcribe(decoded.pcm, function (ratio) {
        var mapped = 0.1 + 0.85 * P.clampRatio(ratio);
        setBar(els['job-progress'], els['job-bar'], mapped);
        sendProgress(job, mapped, 'transcribing');
      });
    }).then(function (result) {
      setBar(els['job-progress'], els['job-bar'], null);
      setStatus('متن ' + label + ' آماده شد.');
      renderResult(job, result);
      sendProgress(job, 1, 'done');
      postToParent(P.makeResult(parentNonce, job.jobId, job.title, result));
    }, function (err) {
      var raw = err && err.message ? String(err.message) : '';
      var isModel = /^model_[a-z0-9_]+$/.test(raw);
      var code = isModel ? modelErrorCategory(raw)
        : (ERROR_FA[raw] ? raw : 'transcribe_failed');
      setBar(els['job-progress'], els['job-bar'], null);
      setStatus('');
      setError(isModel ? raw : code);
      postToParent(P.makeError(parentNonce, job.jobId, code));
    }).then(function () {
      activeJobs = Math.max(0, activeJobs - 1);
      renderModel();
    });
  }

  /* ---------------- file pick (inside the module) ---------------- */
  els['file-input'].addEventListener('change', function () {
    var file = els['file-input'].files && els['file-input'].files[0];
    els['file-input'].value = '';
    if (!file) return;
    setError(null);
    if (file.size === 0) { setError('empty_audio'); return; }
    if (file.size > caps.fileMaxBytes) {
      setError('این فایل از سقف ' + faMB(caps.fileMaxBytes) + ' بزرگ‌تر است.');
      return;
    }
    fileCounter += 1;
    var randomPart = '';
    if (window.crypto && crypto.randomUUID) randomPart = crypto.randomUUID();
    var jobId = P.makeFileJobId(fileCounter, randomPart);
    file.arrayBuffer().then(function (bytes) {
      enqueue({
        jobId: jobId,
        title: file.name,
        bytes: bytes,
        maxDurationSec: caps.fileMaxDurationSec,
        fromParent: false
      });
    }, function () {
      setError('decode_failed');
      postToParent(P.makeError(parentNonce, jobId, 'decode_failed'));
    });
  });

  renderCaps();
  renderModel();
  refreshModelState();
})();
