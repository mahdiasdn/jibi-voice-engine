/*
 * Node tests: conservative Persian cleanup (public/clean.js),
 * raw/clean result state, segment edits and the payload contract.
 * Run: node --test
 * GPL-3.0-or-later.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const C = require(join(root, 'public', 'clean.js'));
const seg = C.cleanSegmentText;
const full = C.cleanFullText;

/* ---------------- punctuation & spacing ---------------- */

test('punctuation: spacing, Persian marks, repeats, ellipsis', () => {
  assert.equal(seg('سلام , دنیا ! چطوری ؟'), 'سلام، دنیا! چطوری؟');
  assert.equal(seg('صبر کن!! واقعا؟؟'), 'صبر کن! واقعا؟');
  assert.equal(seg('خب ... بعدش چی شد'), 'خب… بعدش چی شد');
  assert.equal(seg('توجه:این مهم است;گوش کن'), 'توجه: این مهم است؛ گوش کن');
  assert.equal(seg('گفت ( سلام ) و رفت'), 'گفت (سلام) و رفت');
  assert.equal(seg('سلام    دنیا'), 'سلام دنیا');
  // Latin punctuation between Latin words is left alone.
  assert.equal(seg('hello, world; ok?'), 'hello, world; ok?');
});

test('letters: Arabic ي/ك become Persian ی/ک, tatweel dropped', () => {
  assert.equal(seg('يک کتاب خوب'), 'یک کتاب خوب');
  assert.equal(seg('سلامـــ دنیا'), 'سلام دنیا');
});

test('ZWNJ: می/نمی, ها/های, ترین, ezafe ی after ه', () => {
  assert.equal(seg('می روم و نمی دانم'), 'می‌روم و نمی‌دانم');
  assert.equal(seg('کتاب ها و کتاب های من'), 'کتاب‌ها و کتاب‌های من');
  assert.equal(seg('این ها مال آن ها است'), 'این‌ها مال آن‌ها است');
  assert.equal(seg('بزرگ ترین خانه ی شهر'), 'بزرگ‌ترین خانه‌ی شهر');
  assert.equal(seg('سال های 1400-1403'), 'سال‌های ۱۴۰۰-۱۴۰۳');
  // Already correct ZWNJ is preserved, spaces around it removed.
  assert.equal(seg('می‌ روم و کتاب‌ ها'), 'می‌روم و کتاب‌ها');
  // Comparative تر is also a word («لباس تر است»): not joined.
  assert.equal(seg('لباس تر است'), 'لباس تر است');
});

test('no word is guessed or deleted: fillers and repeats stay', () => {
  assert.equal(seg('من من رفتم اِ خب'), 'من من رفتم اِ خب');
  assert.equal(seg('اوهوم باشه باشه'), 'اوهوم باشه باشه');
});

/* ---------------- time / date / money / numbers ---------------- */

test('time: word-time is never broken, numeric time normalizes', () => {
  // The contract example: only a final '.' may be added by full text.
  assert.equal(seg('فردا ساعت نه و نیم یادم بنداز'),
    'فردا ساعت نه و نیم یادم بنداز');
  assert.equal(full('فردا ساعت نه و نیم یادم بنداز'),
    'فردا ساعت نه و نیم یادم بنداز.');
  assert.equal(seg('ساعت ۹ و نیم'), 'ساعت ۹ و نیم');
  assert.equal(seg('ساعت 9 و 30 دقیقه'), 'ساعت ۹:۳۰');
  assert.equal(seg('ساعت 9:30'), 'ساعت ۹:۳۰');
  assert.equal(seg('ساعت 21:45'), 'ساعت ۲۱:۴۵');
  assert.equal(seg('ساعت ۹ : ۳۰'), 'ساعت ۹:۳۰');
  // Invalid time is left exactly as recognized.
  assert.equal(seg('ساعت 25:70'), 'ساعت 25:70');
});

test('money: simple word amount becomes readable digits only when certain', () => {
  assert.equal(seg('پنج میلیون تومان دادم'), '۵ میلیون تومان دادم');
  assert.equal(seg('صد هزار تومان'), '۱۰۰ هزار تومان');
  assert.equal(seg('دو میلیارد ریال'), '۲ میلیارد ریال');
  // Compound amounts are not partially converted.
  assert.equal(seg('بیست و پنج میلیون تومان'), 'بیست و پنج میلیون تومان');
  assert.equal(seg('یک میلیون و پانصد هزار تومان'),
    'یک میلیون و پانصد هزار تومان');
  assert.equal(seg('دو هزار و پانصد تومان'), 'دو هزار و پانصد تومان');
  // Not money: no conversion.
  assert.equal(seg('پنج میلیون نفر آمدند'), 'پنج میلیون نفر آمدند');
  assert.equal(seg('سه تا سیب خریدم'), 'سه تا سیب خریدم');
  // Digit amounts get Persian digits and thousands separators.
  assert.equal(seg('قیمت 5000000 تومان است'), 'قیمت ۵٬۰۰۰٬۰۰۰ تومان است');
  assert.equal(seg('5000 تومان'), '۵٬۰۰۰ تومان');
  assert.equal(seg('5,000 تومان'), '۵٬۰۰۰ تومان');
});

test('numbers: Persian digits, separators only where certain', () => {
  assert.equal(seg('در سال 2024'), 'در سال ۲۰۲۴'); // year: no separator
  assert.equal(seg('جمعیت 85000 نفر'), 'جمعیت ۸۵٬۰۰۰ نفر');
  assert.equal(seg('50 درصد'), '۵۰ درصد');
  assert.equal(seg('نسخه 2.5'), 'نسخه ۲٫۵');
  assert.equal(seg('2,5 میلیون'), '۲٫۵ میلیون');
  assert.equal(seg('شماره 09123456789'), 'شماره ۰۹۱۲۳۴۵۶۷۸۹'); // phone
  // Identifiers and dotted runs are untouched.
  assert.equal(seg('iPhone 15 دارم'), 'iPhone 15 دارم');
  assert.equal(seg('آی پی 192.168.1.1 است'), 'آی پی 192.168.1.1 است');
  // Ambiguous comma (list vs decimal) is untouched.
  assert.equal(seg('لیست 2,5'), 'لیست 2,5');
});

test('dates: full numeric date normalizes, ambiguous stays exact', () => {
  assert.equal(seg('تاریخ 1403/5/12'), 'تاریخ ۱۴۰۳/۰۵/۱۲');
  assert.equal(seg('12 مرداد 1403'), '۱۲ مرداد ۱۴۰۳');
  assert.equal(seg('نسبت 12/5'), 'نسبت 12/5'); // fraction or date?
  assert.equal(seg('دوازده مرداد'), 'دوازده مرداد'); // word date
  assert.equal(seg('تاریخ 1403/13/40'), 'تاریخ 1403/13/40'); // invalid
  // Year-last: padding only, order never guessed.
  assert.equal(seg('5/12/1403'), '۰۵/۱۲/۱۴۰۳');
});

/* ---------------- paragraphs & final punctuation ---------------- */

test('full text: paragraphs kept, single breaks become spaces', () => {
  assert.equal(
    full('سلام دنیا\nاین ادامه است\n\nپاراگراف دوم اینجاست و تمام'),
    'سلام دنیا این ادامه است.\n\nپاراگراف دوم اینجاست و تمام.');
  assert.equal(full(''), '');
  assert.equal(full(null), '');
  assert.equal(seg(null), '');
});

test('final period only on a clear sentence', () => {
  assert.equal(full('فردا به بازار می روم'), 'فردا به بازار می‌روم.');
  assert.equal(full('سلام'), 'سلام'); // one word: no invented end
  assert.equal(full('آیا فردا می آیی'), 'آیا فردا می‌آیی'); // question
  assert.equal(full('رفتم به بازار و'), 'رفتم به بازار و'); // connector
  assert.equal(full('چطوری؟'), 'چطوری؟');
  // A segment (cue) never gains a final period.
  assert.equal(seg('فردا به بازار می روم'), 'فردا به بازار می‌روم');
});

/* ---------------- result state & payload ---------------- */

function sampleState(overrides = {}) {
  return C.createResultState({
    jobId: 'job-1',
    title: 'ویس تست',
    source: 'voice',
    rawText: 'سلام , دنیا\n\nمی روم خونه پنج میلیون تومان می دم',
    segments: [
      { start: 0, end: 2, text: 'سلام , دنیا' },
      { start: 4, end: 8, text: 'می روم خونه پنج میلیون تومان می دم' }
    ],
    ...overrides
  });
}

test('state: raw kept exact, clean derived, payload contract exact', () => {
  const state = sampleState();
  assert.equal(state.view, 'clean');
  assert.equal(state.rawText,
    'سلام , دنیا\n\nمی روم خونه پنج میلیون تومان می دم');
  const payload = C.buildPayload(state);
  assert.deepEqual(Object.keys(payload).sort(),
    ['cleanText', 'jobId', 'rawText', 'segments', 'source', 'text', 'title']);
  assert.equal(payload.jobId, 'job-1');
  assert.equal(payload.title, 'ویس تست');
  assert.equal(payload.source, 'voice');
  assert.equal(payload.rawText, state.rawText);
  assert.equal(payload.text, payload.cleanText);
  // Blank line in raw -> paragraph break in clean.
  assert.equal(payload.cleanText,
    'سلام، دنیا\n\nمی‌روم خونه ۵ میلیون تومان می‌دم.');
  assert.deepEqual(payload.segments, [
    { start: 0, end: 2, text: 'سلام , دنیا', cleanText: 'سلام، دنیا' },
    {
      start: 4, end: 8,
      text: 'می روم خونه پنج میلیون تومان می دم',
      cleanText: 'می‌روم خونه ۵ میلیون تومان می‌دم'
    }
  ]);
});

test('state: source omitted when unknown or invalid', () => {
  for (const source of [undefined, null, 'mic', 42]) {
    const payload = C.buildPayload(sampleState({ source }));
    assert.equal('source' in payload, false, String(source));
  }
  assert.equal(C.buildPayload(sampleState({ source: 'file' })).source, 'file');
});

test('edit: user edit lands on clean segment only, raw reversible', () => {
  const state = sampleState();
  // User even undoes a normalization by hand: stored verbatim.
  const edited = C.applySegmentEdit(state, 1,
    'می‌روم خانه، پنج میلیون تومان می‌دهم');
  assert.notEqual(edited, state);
  const payload = C.buildPayload(edited);
  assert.equal(payload.segments[1].cleanText,
    'می‌روم خانه، پنج میلیون تومان می‌دهم');
  assert.equal(payload.segments[1].text,
    'می روم خونه پنج میلیون تومان می دم'); // raw segment untouched
  assert.equal(payload.rawText, state.rawText); // raw text untouched
  assert.match(payload.cleanText, /پنج میلیون تومان/);
  // Original state is not mutated.
  assert.equal(C.buildPayload(state).segments[1].cleanText,
    'می‌روم خونه ۵ میلیون تومان می‌دم');
  // Raw copy after edits is still the exact original.
  assert.equal(C.copyTextFor(edited, 'raw'), state.rawText);
  assert.equal(C.copyTextFor(edited, 'clean'), payload.cleanText);
  // Clearing a segment empties only its clean side.
  const cleared = C.applySegmentEdit(edited, 0, '  ');
  assert.equal(C.buildPayload(cleared).segments[0].cleanText, '');
  assert.equal(C.buildPayload(cleared).segments[0].text, 'سلام , دنیا');
  // Bad index / same value: no-op.
  assert.equal(C.applySegmentEdit(state, 9, 'x'), state);
  assert.equal(C.applySegmentEdit(state, 0, 'سلام، دنیا'), state);
});

test('view: clean/raw toggle keeps both texts, copy follows kind', () => {
  const state = sampleState();
  const raw = C.setView(state, 'raw');
  assert.equal(raw.view, 'raw');
  assert.equal(C.copyTextFor(raw, 'raw'), state.rawText);
  assert.equal(C.copyTextFor(raw, 'clean'), C.getCleanText(state));
  // Payload text stays cleanText even in raw view (contract).
  assert.equal(C.buildPayload(raw).text, C.getCleanText(state));
  assert.equal(C.setView(raw, 'raw'), raw); // no-op
  assert.equal(C.setView(raw, 'bogus'), raw);
  assert.equal(C.setView(raw, 'clean').view, 'clean');
});

test('paragraphs from pauses: long gap breaks, short gap joins', () => {
  const joined = C.createResultState({
    jobId: 'j', title: '', rawText: 'بخش اول اینجاست بخش دوم اینجاست',
    segments: [
      { start: 0, end: 2, text: 'بخش اول اینجاست' },
      { start: 2.4, end: 4, text: 'بخش دوم اینجاست' }
    ]
  });
  assert.equal(C.getCleanText(joined),
    'بخش اول اینجاست بخش دوم اینجاست.');
  const split = C.createResultState({
    jobId: 'j', title: '', rawText: 'بخش اول اینجاست بخش دوم اینجاست',
    segments: [
      { start: 0, end: 2, text: 'بخش اول اینجاست' },
      { start: 6, end: 8, text: 'بخش دوم اینجاست' }
    ]
  });
  assert.equal(C.getCleanText(split),
    'بخش اول اینجاست.\n\nبخش دوم اینجاست.');
});

test('no segments: clean text from raw, empty result stays empty', () => {
  const state = C.createResultState({
    jobId: 'j', title: '', source: 'file',
    rawText: 'می روم خونه', segments: []
  });
  assert.equal(C.getCleanText(state), 'می‌روم خونه');
  assert.deepEqual(C.buildPayload(state).segments, []);
  const empty = C.createResultState({ jobId: 'j', rawText: '', segments: [] });
  assert.equal(C.getCleanText(empty), '');
  assert.equal(C.copyTextFor(empty, 'clean'), '');
});
