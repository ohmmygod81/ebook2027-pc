/* 2027 전기기사 필기 치트키 · PC용 2쪽 펼침 전자책
   - 첫 화면 비밀번호 → 분할 암호문(book.part*) 내려받기 → 브라우저 메모리에서만 복호화
   - PDF 바이트·페이지 그림은 메모리에만 둔다. 잠그기를 누르면 모두 지운다.
   - 이론: 가로 2쪽 펼침(1쪽 보기 전환) · 기출 743문제 회독 · 오답노트 · Firebase 동기화 */
'use strict';

const V = '20261213c';
/* 책 원본(31MB)은 내용이 그대로라 따로 잡아 둔 버전을 쓴다 — 앱만 고칠 때마다 다시 받지 않도록 */
const BOOKV = '20261213a';
const BOOK_PARTS = ['book.part1', 'book.part2'];
const BOOK_BYTES = 31182706;
const SYURL = 'https://hoho-a270e-default-rtdb.firebaseio.com/ebook2027_sync_v1/choi_ebook.json';
/* 마지막 학습 위치 전용 칸 — 아이폰·아이패드·PC가 같은 칸을 함께 쓴다.
   책 내용·비밀번호는 절대 저장하지 않고 { view, page, unitId, qid, cyc, updatedAt }만 둔다 */
const POSURL = 'https://hoho-a270e-default-rtdb.firebaseio.com/ebook2027_sync_v1/choi_ebook_pos.json';

/* 회독 칸 값: 0 = 미체크 · 1 = O(맞춤) · 3 = △(애매) · 2 = ✕(틀림) */
const CYC_NEXT = { 0: 1, 1: 3, 3: 2, 2: 0 };
const cycNext = v => (CYC_NEXT[v] != null ? CYC_NEXT[v] : 1);
const cycMark = v => (v === 1 ? 'O' : v === 3 ? '△' : v === 2 ? '✕' : '');
const cycWord = v => (v === 1 ? '맞춤' : v === 3 ? '애매' : v === 2 ? '틀림' : '미체크');
const cycCls = v => (v === 3 ? 'maybe on' : v === 2 ? 'no on' : v ? 'on' : '');
const needReview = v => v === 2 || v === 3;
const CYC_LEGEND = '<div class="cyc-legend"><span class="lg">회독</span> <b class="m-ok">O</b> 맞춤 · <b class="m-mb">△</b> 애매 · <b class="m-no">✕</b> 틀림</div>';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pad2 = n => String(n).padStart(2, '0');
const pad3 = n => String(n).padStart(3, '0');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const escapeHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───────────────────────── 상태 ───────────────────────── */
const S = {
  view: 'lib',          // lib | read | quiz | wrong | set
  page: 1,              // 이론 왼쪽 페이지
  part: null,           // 기출 PART 키 "subj#no"
  theme: 'paper',
  fontScale: 1,
  cycle: 1,
  filters: {},
  spread: 2,            // 1 | 2
  zoom: 1,              // 1 = 화면맞춤
  lastQid: ''           // 마지막으로 보던·누른 문제 (이어보기)
};
let unlocked = false;
let syncTimer = null;
let syncLabel = '동기화 대기';

/* ─────────────────────── 데이터 인덱스 ─────────────────────── */
const DATA = window.EBOOK;
const SUBJ_NAME = {};
const PART_OF_PAGE = {};
const PART = {};
const QALL = [];
const QID = new Map();
const STAT = { questions: 0, keys: 0 };
const SUBJ_KEYS = {};

DATA.subjects.forEach(s => {
  SUBJ_NAME[s.key] = s.name;
  SUBJ_KEYS[s.key] = s.chapters.reduce((a, c) => a + c.keys.length, 0);
  STAT.keys += SUBJ_KEYS[s.key];
  s.parts.forEach(p => {
    PART[`${s.key}#${p.no}`] = p;
    STAT.questions += p.count;
    p.questions.forEach(q => { q._subj = s.key; q._partNo = p.no; q._ch = p.ch; QALL.push(q); QID.set(q.id, q); });
    for (let pg = p.start; pg <= p.end; pg++) PART_OF_PAGE[pg] = { subj: s.key, part: p.no, ch: p.ch, chTitle: p.chTitle, partTitle: p.title };
  });
});
const TOTAL_PAGES_DATA = Math.max(...Object.keys(PART_OF_PAGE).map(Number), 1);

function blankRec() { return { c: [0, 0, 0, 0, 0], sels: [0, 0, 0, 0, 0], sel: 0, seen: 0 }; }
function normRec(r) {
  if (!r) return null;
  if (!Array.isArray(r.c) || r.c.length !== 5) {
    const c = [0, 0, 0, 0, 0];
    if (Array.isArray(r.c)) r.c.forEach((v, i) => { if (i < 5) c[i] = v; });
    r.c = c;
  }
  if (!Array.isArray(r.sels) || r.sels.length !== 5) {
    const sels = [0, 0, 0, 0, 0];
    const old = parseInt(r.sel, 10) || 0;
    if (old > 0) {
      let idx = 0;
      for (let i = 0; i < 5; i++) if (r.c[i]) idx = i;
      sels[idx] = old;
    }
    r.sels = sels;
  }
  return r;
}

function qStat(q) {
  const r = normRec(S.q && S.q[q.id]);
  if (!r) return { seen: 0, ok: 0, no: 0, maybe: 0, c: [0, 0, 0, 0, 0] };
  const cl = S.cycle - 1;
  const seen = (r.c[cl] > 0 || (r.sels && r.sels[cl] > 0)) ? 1 : 0;
  return { seen, ok: r.c.filter(v => v === 1).length, no: r.c.filter(v => v === 2).length,
    maybe: r.c.filter(v => v === 3).length, c: r.c };
}
function partStat(sk, pn) {
  const p = PART[`${sk}#${pn}`];
  let seen = 0, no = 0, maybe = 0;
  p.questions.forEach(q => { const s = qStat(q); if (s.seen) seen++; if (s.no) no++; if (s.maybe) maybe++; });
  return { total: p.questions.length, seen, no, maybe };
}
function subjStat(sk) {
  const s = DATA.subjects.find(x => x.key === sk);
  let t = 0, seen = 0, no = 0, maybe = 0;
  s.parts.forEach(p => { const st = partStat(sk, p.no); t += st.total; seen += st.seen; no += st.no; maybe += st.maybe; });
  return { total: t, seen, no, maybe, pct: t ? Math.round(seen / t * 100) : 0 };
}
function overall() {
  let t = 0, seen = 0, no = 0, maybe = 0;
  DATA.subjects.forEach(s => { const st = subjStat(s.key); t += st.total; seen += st.seen; no += st.no; maybe += st.maybe; });
  return { total: t, seen, no, maybe };
}

/* ─────────────────────── Firebase 동기화 ─────────────────────── */
function scheduleSync() { if (syncTimer) clearTimeout(syncTimer); syncTimer = setTimeout(syncPut, 1200); }
async function syncPut() {
  if (!unlocked) return;
  try {
    /* 보내기 전에 서버 값을 먼저 읽어 더 새로운 기록(다른 기기에서 방금 푼 것)을 합친다 */
    await mergeFromServer();
    const r = await fetch(SYURL, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: S.q, stars: S.stars, cycle: S.cycle, at: Date.now() })
    });
    syncLabel = r.ok ? '동기화됨' : '이 PC에만 저장';
    paintSyncLabel();
  } catch (e) { syncLabel = '오프라인'; paintSyncLabel(); }
}
/* 서버(choi_ebook)에서 더 새로운 회독 기록만 이 PC로 합친다 */
async function mergeFromServer() {
  const r = await fetch(SYURL, { cache: 'no-store' });
  if (!r.ok) return 0;
  const o = await r.json(); if (!o) return 0;
  let merged = 0;
  for (const id in (o.q || {})) {
    const a = S.q[id], b = o.q[id];
    if (!b) continue;
    if (!a || (b.ts || 0) > (a.ts || 0)) { S.q[id] = normRec(b); merged++; }
  }
  if (o.stars) for (const k in o.stars) if (o.stars[k]) S.stars[k] = 1;
  return merged;
}
async function syncPull() {
  try {
    const merged = await mergeFromServer();
    syncLabel = '동기화됨';
    paintSyncLabel();
    if (merged && (S.view === 'quiz' || S.view === 'wrong' || S.view === 'lib')) render();
  } catch (e) { syncLabel = '오프라인'; paintSyncLabel(); }
}
function paintSyncLabel() {
  const a = $('#syncState'); if (a) a.textContent = syncLabel;
  const b = $('#setSync'); if (b) b.textContent = syncLabel;
}

/* ─── 마지막 학습 위치 기억 & 이어보기 (공용 Firebase 칸) ───
   이론 쪽 / 기출 PART / 오답노트 중 어디를 보던 중이었는지를 아이폰·아이패드와 같은 칸(choi_ebook_pos)에 적는다.
   시크릿 창은 localStorage가 창을 닫으면 사라지므로 서버에만 남긴다.
   저장 값은 위치뿐이고, 잠그면 이 PC에는 아무 흔적도 남기지 않는다. */
let posTimer = null;
let posSig = '';            /* 서버에 마지막으로 올린 위치 서명 */
let posMuteUntil = 0;       /* 서버 위치를 받아 연 직후에는 되쓰지 않는다 */
let posHoldUntil = 0;       /* 복원 직후 잠깐은 다시 그려도 그 자리를 지킨다 */
let navTick = 0;

function posSnapshot() {
  if (S.view === 'set') return null;
  const o = { view: S.view, page: S.page, unitId: '', qid: S.lastQid || '', cyc: S.cycle, spreadMode: S.spread, updatedAt: Date.now() };
  if (S.view === 'quiz') { o.unitId = S.part || ''; const p = PART[S.part]; if (p) o.page = p.start; }
  return o;
}
const posSignature = o => [o.view, o.page, o.unitId, o.qid, o.cyc].join('|');

function schedulePosSave(delay) {
  if (!unlocked || S.view === 'set') return;
  if (posTimer) clearTimeout(posTimer);
  posTimer = setTimeout(posSave, delay == null ? 800 : delay);   /* 0.8초 디바운스 */
}
async function posSave() {
  posTimer = null;
  if (!unlocked) return;
  const o = posSnapshot();
  if (!o) return;
  const sig = posSignature(o);
  if (sig === posSig) return;                                  /* 서버와 같은 자리면 쓰지 않는다 */
  if (Date.now() < posMuteUntil) {                             /* 방금 받은 위치를 되쓰던 중이면 조금 뒤에 */
    posTimer = setTimeout(posSave, posMuteUntil - Date.now() + 60);
    return;
  }
  posSig = sig;
  try {
    await fetch(POSURL, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(o)
    });
  } catch (e) { posSig = ''; /* 위치 저장 실패는 읽기를 막지 않는다 */ }
}
async function posLoad() {
  try {
    const r = await fetch(POSURL, { cache: 'no-store' });
    if (!r.ok) return null;
    const o = await r.json();
    if (!o || !o.view) return null;
    return o;
  } catch (e) { return null; }
}
/* 기출·오답노트에서 그 문제 카드 위로 */
function scrollToQid(qid) {
  const el = qid ? document.getElementById('q-' + qid) : null;
  if (!el) return false;
  const bar = $('#bar');
  const off = (bar ? bar.getBoundingClientRect().height : 0) + 6;   /* 상단 바 바로 아래 = '지금 보는 문제' 기준선 */
  const top = el.getBoundingClientRect().top + (window.scrollY || 0);
  window.scrollTo(0, Math.max(0, Math.round(top - off)));
  return true;
}
/* 문제를 누르거나 풀이·회독·별표를 다룰 때 그 문제를 위치로 */
function markQuizPos(qid) {
  if (qid) S.lastQid = qid;
  schedulePosSave(600);
}
/* 스크롤로 지나간 마지막 문제 카드를 위치로 (기출·오답노트) */
let quizScrollTimer = null;
function trackQuizPos() {
  if (!unlocked || (S.view !== 'quiz' && S.view !== 'wrong')) return;
  const cards = $$('.qcard');
  if (!cards.length) return;
  const bar = $('#bar');
  const off = (bar ? bar.getBoundingClientRect().height : 0) + 8;
  let pick = cards[0];
  for (const c of cards) { if (c.getBoundingClientRect().top - off <= 2) pick = c; else break; }
  const qid = pick.dataset.qid;
  if (qid && qid !== S.lastQid) { S.lastQid = qid; schedulePosSave(900); }
}
/* 서버(choi_ebook_pos)의 마지막 위치로 열기 — 시크릿 창은 항상 서버 우선 */
async function resumePosition() {
  const tick = navTick;
  const o = await posLoad();
  if (!o || !unlocked || navTick !== tick || S.view !== 'lib') return;
  const cyc = parseInt(o.cyc, 10);
  if (cyc >= 1 && cyc <= 5) S.cycle = cyc;
  posMuteUntil = Date.now() + 2000;
  if (o.view === 'read') {
    const p = clamp(parseInt(o.page, 10) || 1, 1, BOOK.pages);
    const sp = parseInt(o.spreadMode, 10);
    if (sp === 1 || sp === 2) S.spread = sp;
    S.page = p; S.view = 'read';
    posHoldUntil = Date.now() + 3000;
    render();
    posSig = posSignature(posSnapshot());
    toast(`${p}쪽부터 이어서 봅니다`);
    return;
  }
  if (o.view === 'quiz') {
    const key = String(o.unitId || '');
    const p = PART[key];
    if (!p) return;
    S.part = key; S.view = 'quiz'; S.lastQid = o.qid || '';
    posHoldUntil = Date.now() + 3000;
    render();
    const sk = key.split('#')[0];
    posSig = posSignature(posSnapshot());
    /* 카드가 늦게 자리 잡는 경우를 위해 한 번 더 맞춘다 */
    if (o.qid) { setTimeout(() => scrollToQid(o.qid), 60); setTimeout(() => scrollToQid(o.qid), 400); setTimeout(() => scrollToQid(o.qid), 900); }
    toast(`${SUBJ_NAME[sk] || ''} PART ${pad2(p.no)} 기출부터 이어서 봅니다`);
    return;
  }
  if (o.view === 'wrong') {
    S.view = 'wrong'; S.lastQid = o.qid || '';
    posHoldUntil = Date.now() + 3000;
    render();
    posSig = posSignature(posSnapshot());
    if (o.qid) { setTimeout(() => scrollToQid(o.qid), 60); setTimeout(() => scrollToQid(o.qid), 400); setTimeout(() => scrollToQid(o.qid), 900); }
    toast('오답노트부터 이어서 봅니다');
    return;
  }
  posSig = posSignature(posSnapshot());
}

/* ─────────────────────── PDF: 받기 · 복호화 ─────────────────────── */
const BOOK = { doc: null, pages: 0, w: 595, h: 842 };
const cache = new Map();      // key "n@px" -> canvas (메모리에만)
const CACHE_MAX = 8;
let drawToken = 0;

function setGateMsg(msg, ok) {
  const el = $('#gateMsg');
  if (!el) return;
  el.textContent = msg || '';
  el.classList.toggle('ok', !!ok);
}

/* ── 404 위장 잠금 화면 ──
   첫 화면은 입력칸이 없는 평범한 404 페이지다. 404 숫자를 더블클릭하면 그 아래에
   비밀번호 칸이 조용히 나타나고, Esc 또는 다시 더블클릭하면 숨겨진다. */
let nfOpen = false;
function gateOpenField() {
  const box = $('#nfUnlock'), pw = $('#pw');
  if (!box) return;
  nfOpen = true;
  box.hidden = false;
  setGateMsg('');
  if (pw) { pw.value = ''; try { pw.focus({ preventScroll: true }); } catch (e) { pw.focus(); } }
}
function gateCloseField() {
  const box = $('#nfUnlock'), pw = $('#pw');
  nfOpen = false;
  if (box) box.hidden = true;
  if (pw) { pw.value = ''; pw.blur(); }
  setGateMsg('');
}
function gateToggleField() { if (nfOpen) gateCloseField(); else gateOpenField(); }

function setProgress(pct, text) {
  const box = $('#gateProg'), fill = $('#gpFill'), tx = $('#gpText');
  if (!box) return;
  if (pct == null && text == null) { box.hidden = true; return; }
  box.hidden = false;
  if (pct != null) fill.style.width = clamp(pct, 0, 100).toFixed(1) + '%';
  if (text != null) tx.textContent = text;
}
function gateBusy(on) {
  const btn = $('#openBtn'), pw = $('#pw');
  if (btn) { btn.disabled = on; btn.textContent = on ? '확인 중…' : '확인'; }
  if (pw) pw.disabled = on;
}

async function fetchBook() {
  const loaded = new Array(BOOK_PARTS.length).fill(0);
  const totals = new Array(BOOK_PARTS.length).fill(0);
  const report = () => {
    const got = loaded.reduce((a, b) => a + b, 0);
    const tot = totals.reduce((a, b) => a + b, 0) || BOOK_BYTES;
    setProgress(got / tot * 100, `불러오는 중… ${Math.round(got / tot * 100)}%  (${(got / 1048576).toFixed(1)}MB / ${(tot / 1048576).toFixed(1)}MB)`);
  };
  report();
  const chunks = await Promise.all(BOOK_PARTS.map(async (name, i) => {
    const res = await fetch(`${name}?v=${BOOKV}`, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`문서를 불러오지 못했어요 (${name}: HTTP ${res.status})`);
    const len = Number(res.headers.get('content-length')) || 0;
    totals[i] = len;
    if (!res.body || !res.body.getReader) {
      const buf = new Uint8Array(await res.arrayBuffer());
      loaded[i] = buf.length; totals[i] = buf.length || 1; report();
      return buf;
    }
    const reader = res.body.getReader();
    const parts = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded[i] += value.length;
      if (!totals[i]) totals[i] = Math.max(loaded[i], BOOK_BYTES * (i + 1) / BOOK_PARTS.length);
      report();
    }
    if (!totals[i]) totals[i] = loaded[i] || 1;
    const out = new Uint8Array(loaded[i]);
    let off = 0;
    for (const p of parts) { out.set(p, off); off += p.length; }
    return out;
  }));
  let total = 0;
  for (const c of chunks) total += c.length;
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.length; }
  return all;
}

function parseEnc(buf) {
  if (buf.length < 41) throw new Error('문서가 손상되었어요');
  const magic = String.fromCharCode.apply(null, buf.subarray(0, 8));
  if (magic !== 'EBOOKENC') throw new Error('문서 형식이 맞지 않아요');
  const iters = (buf[8] * 16777216) + (buf[9] * 65536) + (buf[10] * 256) + buf[11];
  if (!iters || iters > 5000000) throw new Error('문서 형식이 맞지 않아요');
  return { iters, salt: buf.subarray(12, 28), iv: buf.subarray(28, 40), ct: buf.subarray(40) };
}
async function deriveKey(pw, salt, iters) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: iters, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
}

async function unlock(pw) {
  if (!pw) { $('#pw').focus(); return false; }
  gateBusy(true);
  setGateMsg('');
  setProgress(0, '불러오는 중… 0%');
  const t0 = performance.now();
  try {
    const enc = await fetchBook();
    const pkt = parseEnc(enc);
    setProgress(100, '확인하는 중…');
    const key = await deriveKey(pw, pkt.salt, pkt.iters);
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: pkt.iv }, key, pkt.ct);
    } catch (e) {
      setProgress(null, null);
      setGateMsg('코드를 확인해 주세요');
      gateBusy(false);
      $('#pw').select();
      return false;
    }
    setProgress(100, '여는 중…');
    const bytes = new Uint8Array(plain);
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
    const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    BOOK.w = vp.width; BOOK.h = vp.height;
    first.cleanup();
    BOOK.doc = doc; BOOK.pages = doc.numPages;
    console.log(`[ebook] unlock ok · ${doc.numPages}쪽 · ${((performance.now() - t0) / 1000).toFixed(1)}s`);
    setProgress(null, null);
    gateBusy(false);
    enterApp();
    return true;
  } catch (e) {
    console.warn('unlock fail', e);
    setProgress(null, null);
    setGateMsg(e && e.message ? e.message : '열지 못했어요. 다시 시도해 주세요.');
    gateBusy(false);
    return false;
  }
}

function enterApp() {
  unlocked = true;
  startIdleWatch();          // 잠금을 풀면 무조작 타이머 시작
  gateCloseField();
  $('#gate').hidden = true;
  $('#bar').hidden = false;
  document.title = '검색';
  S.page = clamp(S.page, 1, BOOK.pages);
  S.view = 'lib';
  S.lastQid = '';
  posSig = '';
  document.documentElement.classList.toggle('dark', S.theme === 'dark');
  render();
  syncPull();
  resumePosition();          // 서버에 기억해 둔 마지막 쪽으로 이어보기
  clearInterval(enterApp._t);
  enterApp._t = setInterval(() => { if (unlocked && document.visibilityState === 'visible') syncPull(); }, 60000);
}

/* ─────────────────────── 메모리 지우기(잠그기) ─────────────────────── */
function wipeMemory() {
  drawToken++;
  cache.forEach(c => { try { c.width = 0; c.height = 0; } catch (e) { } });
  cache.clear();
  try { if (BOOK.doc) BOOK.doc.destroy(); } catch (e) { }
  BOOK.doc = null; BOOK.pages = 0;
}

function lockNow(reason) {
  if (!unlocked) return;
  unlocked = false;
  stopIdleWatch();           // 잠금 화면으로 돌아가면 무조작 타이머 정지
  clearInterval(enterApp._t);
  if (syncTimer) clearTimeout(syncTimer);
  if (posTimer) { clearTimeout(posTimer); posTimer = null; }
  const rt = $('#readTools'); if (rt) rt.hidden = true;
  closeDrawer();
  wipeMemory();
  /* 화면에 남은 캔버스·미리보기·기록까지 지운다 */
  const st = $('#stage'); if (st) st.innerHTML = '';
  const bar = $('#bar'); if (bar) bar.hidden = true;
  S.q = {}; S.stars = {}; S.part = null; S.page = 1; S.filters = {}; S.cycle = 1; S.lastQid = '';
  S.view = 'lib';
  document.documentElement.classList.remove('dark');   // 잠금 화면은 항상 평범한 흰 404 페이지
  $('#gate').hidden = false;
  document.title = '404 Not Found';
  $('#nfUnlock').hidden = true;
  nfOpen = false;
  setGateMsg('');
  setProgress(null, null);
  gateBusy(false);
  console.log('[ebook] locked · memory cleared' + (reason === 'auto' ? ' (idle 10min)' : ''));
}

/* ─────────────────── 10분 무조작 자동 잠금 ─────────────────── */
/* 잠금을 푼 뒤 10분 동안 마우스·터치·키보드·스크롤 움직임이 없으면 잠그기(lockNow)를 스스로 실행한다.
   - 이벤트는 초당 1회만 타이머를 다시 걸도록 스로틀링한다(움직임 자체는 매번 기록).
   - 브라우저가 백그라운드 탭의 setTimeout을 늦추므로 실제 시각(lastActiveAt)으로 다시 판정하고,
     탭이 다시 보일 때도 지난 시간을 확인해 10분이 넘었으면 바로 잠근다. */
const IDLE_LOCK_MS = 600000;
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'];
let lastActiveAt = 0;
let idleTimer = null;
let idleArmedAt = 0;

function armIdleTimer(ms) {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  idleArmedAt = Date.now();
  idleTimer = setTimeout(idleCheck, Math.max(500, ms == null ? IDLE_LOCK_MS : ms));
}
function idleCheck() {
  idleTimer = null;
  if (!unlocked) return;
  const idle = Date.now() - lastActiveAt;
  if (idle >= IDLE_LOCK_MS) { lockNow('auto'); return; }
  armIdleTimer(IDLE_LOCK_MS - idle);
}
function startIdleWatch() {
  lastActiveAt = Date.now();
  armIdleTimer();
}
function stopIdleWatch() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
}
function noteActivity() {
  if (!unlocked) return;
  const now = Date.now();
  lastActiveAt = now;
  if (idleTimer && now - idleArmedAt < 1000) return;   // 잦은 mousemove·scroll로 타이머를 계속 새로 걸지 않는다
  armIdleTimer();
}
function idleRecheck() { stopIdleWatch(); idleCheck(); }

/* ─────────────────────── 페이지 그리기 ─────────────────────── */
function cacheKey(n, pxw) { return n + '@' + Math.round(pxw); }

async function pageCanvas(n, pxw) {
  const key = cacheKey(n, pxw);
  if (cache.has(key)) {
    const c = cache.get(key);
    cache.delete(key); cache.set(key, c);      // 최근 사용으로 올림
    return c;
  }
  if (!BOOK.doc) throw new Error('no doc');
  const page = await BOOK.doc.getPage(n);
  const v1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: pxw / v1.width });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(vp.width));
  c.height = Math.max(1, Math.round(vp.height));
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp, intent: 'display' }).promise;
  page.cleanup();
  cache.set(key, c);
  while (cache.size > CACHE_MAX) {
    const k = cache.keys().next().value;
    const d = cache.get(k);
    try { d.width = 0; d.height = 0; } catch (e) { }
    cache.delete(k);
  }
  return c;
}

function sheetAvail() {
  const sheet = $('#sheet');
  if (!sheet) return null;
  const cs = getComputedStyle(sheet);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  return {
    w: Math.max(120, sheet.clientWidth - padX),
    h: Math.max(160, sheet.clientHeight - padY)
  };
}

function visiblePages() {
  return S.spread === 2 ? [S.page, S.page + 1] : [S.page];
}

async function paintSpread() {
  const tok = ++drawToken;
  const box = sheetAvail();
  const leaves = $$('#spread .leaf');
  if (!box || !leaves.length || !BOOK.doc) return;
  const pages = visiblePages();
  const gap = 14;
  const cols = S.spread;
  const wMax = cols === 2 ? Math.max(80, (box.w - gap) / 2) : box.w;
  const fit = Math.min(wMax / BOOK.w, box.h / BOOK.h);
  const scale = fit * S.zoom;
  const cssW = Math.max(60, Math.round(BOOK.w * scale));
  const cssH = Math.max(80, Math.round(BOOK.h * scale));
  const dpr = Math.min(2.5, Math.max(1.5, window.devicePixelRatio || 1));

  leaves.forEach((leaf, i) => {
    const n = pages[i];
    const show = n != null && n <= BOOK.pages;
    leaf.hidden = !show;
    if (!show) return;
    leaf.style.width = cssW + 'px';
    leaf.style.height = cssH + 'px';
    const cv = leaf.querySelector('canvas');
    if (cv) {
      cv.style.width = cssW + 'px';
      cv.style.height = cssH + 'px';
      const bw = Math.round(cssW * dpr), bh = Math.round(cssH * dpr);
      if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
      leaf.classList.add('loading');
    }
  });

  for (let i = 0; i < pages.length; i++) {
    const n = pages[i];
    if (n == null || n > BOOK.pages) continue;
    const leaf = leaves[i];
    const cv = leaf && leaf.querySelector('canvas');
    if (!cv) continue;
    try {
      const src = await pageCanvas(n, cssW * dpr);
      if (tok !== drawToken) return;
      const ctx = cv.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(src, 0, 0, cv.width, cv.height);
      leaf.classList.remove('loading');
    } catch (e) {
      if (tok === drawToken) console.warn('render fail', n, e);
    }
  }
  if (tok !== drawToken) return;
  /* 다음·이전 펼침을 미리 그려 두면 넘김이 빠르다 */
  const ahead = pages.map(p => p + cols).concat(pages.map(p => p - cols));
  setTimeout(() => {
    if (tok !== drawToken || !BOOK.doc) return;
    ahead.forEach(n => { if (n >= 1 && n <= BOOK.pages) pageCanvas(n, cssW * dpr).catch(() => { }); });
  }, 450);
}

/* ─────────────────────── 이동 ─────────────────────── */
function openPage(n) {
  if (!BOOK.doc) return;
  navTick++;
  closeDrawer();
  S.view = 'read';
  S.page = clamp(Math.round(n) || 1, 1, BOOK.pages);
  render();
  schedulePosSave();
}
function goPages(delta) {
  if (S.view !== 'read') return;
  const step = S.spread === 2 ? 2 : 1;
  const next = clamp(S.page + delta * step, 1, BOOK.pages);
  if (next === S.page) return;
  navTick++;
  S.page = next;
  render();
  schedulePosSave();
}
function openQuiz(sk, pn) {
  navTick++;
  closeDrawer();
  S.part = `${sk}#${pn}`;
  S.lastQid = '';
  S.view = 'quiz';
  render();
  schedulePosSave();
}
function openWrong() { navTick++; closeDrawer(); S.lastQid = ''; S.view = 'wrong'; render(); schedulePosSave(); }
function openSet() { navTick++; closeDrawer(); S.view = 'set'; render(); }
function goHome() { navTick++; closeDrawer(); S.view = 'lib'; render(); schedulePosSave(); }

/* ─────────────────────── 렌더 ─────────────────────── */
function render() {
  if (!unlocked) return;
  document.documentElement.classList.toggle('dark', S.theme === 'dark');
  document.documentElement.style.setProperty('--qfs', S.fontScale);
  const stage = $('#stage');
  stage.className = 'view-' + S.view;
  if (S.view === 'lib') stage.innerHTML = viewLib();
  else if (S.view === 'read') stage.innerHTML = viewRead();
  else if (S.view === 'quiz') stage.innerHTML = viewQuizSec();
  else if (S.view === 'wrong') stage.innerHTML = viewWrong();
  else if (S.view === 'set') stage.innerHTML = viewSet();
  window.scrollTo(0, 0);
  afterRender();
  /* 다른 기기 위치로 연 직후 동기화 등으로 다시 그려질 때 그 자리를 지킨다 */
  if (posHoldUntil > Date.now() && S.lastQid && (S.view === 'quiz' || S.view === 'wrong')) {
    setTimeout(() => scrollToQid(S.lastQid), 80);
  }
}

function afterRender() {
  const bar = $('#barTitle'), bp = $('#barPg');
  const hb = $('#homeBtn'); if (hb) hb.classList.toggle('on', S.view === 'lib');
  const sb = $('#setBtnTop'); if (sb) sb.classList.toggle('on', S.view === 'set');
  const wb = $('#wrongBtn'); if (wb) wb.classList.toggle('on', S.view === 'wrong');
  const rt = $('#readTools'); if (rt) rt.hidden = S.view !== 'read';
  if (S.view === 'read') {
    const info = PART_OF_PAGE[S.page] || PART_OF_PAGE[S.page + 1];
    bar.textContent = info ? SUBJ_NAME[info.subj] : '치트키 27';
    if (bp) {
      bp.hidden = false;
      const pages = visiblePages().filter(n => n <= BOOK.pages);
      bp.textContent = pages.length > 1 ? `${pages[0]}–${pages[1]} / ${BOOK.pages}` : `${pages[0]} / ${BOOK.pages}`;
    }
    /* 한 줄 상단 바의 이론 도구 상태 맞추기 */
    const part = info ? PART[`${info.subj}#${info.part}`] : null;
    const bq = $('#barQuiz');
    if (bq) {
      if (part && part.questions.length) {
        bq.hidden = false;
        bq.dataset.quiz = `${info.subj}#${info.part}`;
        bq.innerHTML = `이 PART 기출 <b>${part.questions.length}</b> →`;
      } else { bq.hidden = true; bq.dataset.quiz = ''; }
    }
    $$('#spreadSeg button').forEach(b => b.classList.toggle('on', parseInt(b.dataset.sp, 10) === S.spread));
    const pv = $('#pzVal'); if (pv) pv.textContent = Math.round(S.zoom * 100) + '%';
    const pf = $('#pzFit'); if (pf) pf.disabled = Math.abs(S.zoom - 1) < 0.001;
    const sp = $('#sidePrev'), sn = $('#sideNext');
    if (sp) sp.disabled = S.page <= 1;
    if (sn) sn.disabled = S.page >= BOOK.pages;
    paintSpread();
  } else if (S.view === 'quiz') {
    const p = S.part ? PART[S.part] : null;
    const sk = S.part ? S.part.split('#')[0] : '';
    bar.textContent = p ? `${SUBJ_NAME[sk] || ''} 기출` : '기출';
    if (bp) bp.hidden = true;
    renderQuizList();
  } else if (S.view === 'wrong') { bar.textContent = '오답노트'; if (bp) bp.hidden = true; }
  else if (S.view === 'set') { bar.textContent = '설정'; if (bp) bp.hidden = true; }
  else { bar.textContent = '전기기사 필기 치트키'; if (bp) bp.hidden = true; }
  bindCommon();
}

/* ── 서재 ── */
function viewLib() {
  const o = overall();
  const subs = DATA.subjects.map((s, si) => {
    const st = subjStat(s.key);
    const keys = SUBJ_KEYS[s.key] || 0;
    return `<button class="subj-card" data-subj="${s.key}">
      <div class="subj-top">
        <span class="subj-no">0${si + 1}</span>
        <span class="subj-name">${escapeHtml(s.name)}</span>
        <span class="subj-pct">${st.seen}/${st.total}${st.no ? ` · ✕${st.no}` : ''}${st.maybe ? ` · △${st.maybe}` : ''}</span>
      </div>
      <div class="mini-bar"><i style="width:${st.pct}%"></i></div>
      <div class="subj-pct" style="margin-top:8px">CheatKey ${keys} · 기출 ${st.total}문제</div>
    </button>`;
  }).join('');
  return `<div class="lib">
    <div class="lib-hero">
      <div class="lib-kick">2027 개정판 · 전기기사 필기 · PC 2쪽 보기</div>
      <h2 class="lib-title">치트키 전자책 + 회독 기출</h2>
      <p class="lib-sub">이론 ${BOOK.pages}쪽 · CheatKey ${STAT.keys}개 · 기출 ${o.total}문제</p>
      <div class="lib-stats">
        <div><b>${o.total}</b><span>기출 문제</span></div>
        <div><b>${o.seen}</b><span>${S.cycle}싸이클 푼 문제</span></div>
        <div><b>${o.no + o.maybe}</b><span>다시 볼 문제</span></div>
        <div><b>${BOOK.pages}</b><span>이론 쪽수</span></div>
      </div>
      <div class="btnrow">
        <button class="btn primary" id="resumeBtn">1쪽부터 읽기</button>
        <button class="btn" id="tocBtn2">목차</button>
        <button class="btn ghost" id="lockBtn2">잠그기</button>
      </div>
    </div>
    <div class="sec-h"><b>과목</b><span class="rule"></span><span class="subj-pct" id="syncState">${escapeHtml(syncLabel)}</span></div>
    <div class="lib-grid">${subs}</div>
  </div>`;
}

/* ── 이론(2쪽 펼침) ── */
function viewRead() {
  const pages = visiblePages();
  const info = PART_OF_PAGE[S.page] || PART_OF_PAGE[S.page + 1] || null;
  const part = info ? PART[`${info.subj}#${info.part}`] : null;
  const rail = part ? `<aside class="prail" aria-label="이 페이지 정보">
      <div class="rk">${escapeHtml(SUBJ_NAME[info.subj])} · Ch ${pad2(info.ch)}</div>
      <h3>${escapeHtml(info.partTitle)}</h3>
      <div class="rm">${escapeHtml(info.chTitle)}</div>
      <div class="rh">CheatKey</div>
      ${part.keys && part.keys.length
        ? `<ol>${part.keys.map(k => `<li><span class="kn">${pad2(k.no)}</span><span>${escapeHtml(k.title)}</span></li>`).join('')}</ol>`
        : '<div class="rm">이 쪽은 CheatKey 본문이에요.</div>'}
      ${part.questions.length ? `<button class="btn primary sm rgo" data-quiz="${info.subj}#${info.part}">이 PART 기출 ${part.questions.length}문제 →</button>` : ''}
      <div class="rnav">
        <button class="btn sm" id="railPrev">‹ 앞</button>
        <button class="btn sm" id="railNext">뒤 ›</button>
      </div>
      <button class="btn ghost sm rtoc" id="railToc">목차 열기</button>
    </aside>` : `<aside class="prail"><div class="rk">치트키 27</div><h3>${S.page}–${Math.min(S.page + 1, BOOK.pages)}쪽</h3><div class="rm">표지·간지처럼 PART 정보가 없는 쪽이에요.</div><button class="btn ghost sm rtoc" id="railToc2">목차 열기</button></aside>`;
  return `<div class="reader">
    <div class="pagecol">
      <div class="sheet" id="sheet">
        <div class="spread" id="spread">
          <div class="leaf" data-slot="0"><canvas aria-label="${pages[0]}쪽"></canvas></div>
          <div class="leaf" data-slot="1" ${S.spread === 1 ? 'hidden' : ''}><canvas aria-label="${pages[1] || ''}쪽"></canvas></div>
        </div>
      </div>
      <button class="sidenav prev" id="sidePrev" aria-label="이전 쪽">‹</button>
      <button class="sidenav next" id="sideNext" aria-label="다음 쪽">›</button>
    </div>
    ${rail}
  </div>`;
}

/* ── 기출 ── */
function partKey() { return S.part; }
function viewQuizSec() {
  const key = partKey();
  const p = key ? PART[key] : null;
  if (!p) return `<div class="quiz-sec"><div class="quiz-empty">PART를 찾지 못했어요. 목차에서 다시 골라 주세요.</div></div>`;
  const [sk, pn] = key.split('#');
  const sp = DATA.subjects.find(x => x.key === sk);
  const f = S.filters[key] || 'all';
  const counts = filterCounts(p);
  const chips = [
    ['all', '전체', counts.all],
    ['wrong', '✕·△ 다시 볼 문제', counts.wrong],
    ['todo', '이번 싸이클 미풀이', counts.todo]
  ].concat([0, 1, 2, 3, 4].map(i => ['c' + (i + 1), `${i + 1}싸이클 ✕·△`, counts.cyc[i]]))
    .map(([id, label, n]) => `<button class="fchip${f === id ? ' on' : ''}" data-f="${id}">${label}<span class="badge">${n}</span></button>`).join('');
  const cycSeg = [1, 2, 3, 4, 5].map(i => `<button data-cy="${i}" class="${S.cycle === i ? 'on' : ''}">${i}싸이클</button>`).join('');
  return `<div class="quiz-sec">
    <div class="qtop">
      <div class="quiz-hd">
        <span class="kh">기출</span>
        <h2>PART ${pad2(p.no)} · ${escapeHtml(p.title)}</h2>
        <span class="cnt">${p.questions.length}문제</span>
      </div>
      <div class="quiz-sub">
        ${escapeHtml(sp.name)} · ${escapeHtml(p.chTitle)} · ${escapeHtml(pLabel(p))}
        <button class="hbtn" data-page="${p.start}">이론 보기 p.${p.start}</button>
      </div>
    </div>
    <div class="qbar">
      <div class="cyclebar">
        <span class="cbl">학습 싸이클</span>
        <span class="seg cycseg">${cycSeg}</span>
      </div>
      <div class="filters" id="qFilters">${chips}</div>
    </div>
    ${CYC_LEGEND}
    <div id="qlist" class="qgrid"></div>
  </div>`;
}
function pLabel(p) {
  if (!p.keys || !p.keys.length) return '이론';
  if (p.keys.length === 1) return `CheatKey ${p.keys[0].no} ${p.keys[0].title}`;
  const a = p.keys[0].no, b = p.keys[p.keys.length - 1].no;
  return `CheatKey ${a}–${b}`;
}
function filterCounts(p) {
  const cl = S.cycle - 1;
  const c = { all: p.questions.length, wrong: 0, todo: 0, cyc: [0, 0, 0, 0, 0] };
  p.questions.forEach(q => {
    const r = normRec(S.q[q.id]);
    if (!r) { c.todo++; return; }
    if (r.c.some(needReview)) c.wrong++;
    if (!r.c[cl]) c.todo++;
    r.c.forEach((v, i) => { if (needReview(v)) c.cyc[i]++; });
  });
  return c;
}
function matchFilter(q, f) {
  const r = S.q[q.id];
  const cl = S.cycle - 1;
  if (f === 'all') return true;
  if (f === 'todo') return !r || !r.c[cl];
  if (f === 'wrong') return !!r && r.c.some(needReview);
  if (f.charAt(0) === 'c') return !!r && needReview(r.c[parseInt(f.slice(1), 10) - 1]);
  return true;
}

function qCard(q, idx, opts) {
  const cl = S.cycle - 1;
  const r = normRec(S.q[q.id]) || blankRec();
  const curSel = r.sels[cl] || 0;
  const curSolved = curSel > 0;
  const num = pad3(idx + 1);
  const cyc = r.c.map((v, i) =>
    `<button data-cyc="${i + 1}" class="${cycCls(v)}" aria-label="${i + 1}싸이클 ${cycWord(v)}">${cycMark(v)}</button>`).join('');
  const cycLabels = r.c.map((_, i) => `<span>${i + 1}싸이클</span>`).join('');
  const choices = q.choices.map((c, i) => {
    const isSel = curSel === i + 1, isAns = q.ans === i + 1;
    let cls = '';
    if (curSolved && isAns) cls = 'correct';
    else if (curSolved && isSel) cls = 'wrong';
    return `<li data-ch="${i + 1}" class="${cls}"><span class="no">${'①②③④'[i]}</span><span class="tx">${c}</span></li>`;
  }).join('');
  const sol = q.sol || {};
  const steps = (sol.steps || []).map(st => `<div class="step">${st}</div>`).join('');
  const point = (sol.point || []).map(x => `<div class="point">${x}</div>`).join('');
  const vid = q.video || sol.video;
  const verdict = !curSolved ? '' : `<span class="verdict ${curSel === q.ans ? 'ok' : 'no'}">${curSel === q.ans ? '정답' : '오답'}</span>`;
  const dv = opts && opts.derived ? `<div class="qtagline">${escapeHtml(SUBJ_NAME[q._subj])} · PART ${pad2(q._partNo)} · ${escapeHtml(q.partTitle)}</div>` : '';
  const part = PART[`${q._subj}#${q._partNo}`];
  return `<article class="qcard${curSolved ? ' answered' : ''}" id="q-${q.id}" data-qid="${q.id}" data-part="${q._subj}#${q._partNo}">
    <div class="qhead">
      <div class="qno">${num.slice(0, -1)}<em>${num.slice(-1)}</em></div>
      <div class="mid">
        <div class="src">${escapeHtml(q.tag || '')}</div>
        ${dv}
      </div>
      <div class="hd-check">
        <div class="lab">회독</div>
        <div class="cyc">${cyc}</div>
        <div class="cyc-labels">${cycLabels}</div>
      </div>
    </div>
    <div class="qtext">${q.q}</div>
    ${q.fig ? '<figure class="figwrap">' + q.fig + '</figure>' : ''}
    <ul class="chs">${choices}</ul>
    <div class="actrow">
      <button class="hintbtn hbtn" data-hint="1" aria-expanded="false" style="margin-left:0">접근법</button>
      <button class="solbtn" data-sol="1" aria-expanded="false"><span>풀이</span><span>▾</span></button>
      ${vid ? `<a class="vbtn" href="${vid}" target="_blank" rel="noopener">▶ 영상</a>` : ''}
      <button class="star${S.stars[q.id] ? ' on' : ''}" data-star="1" aria-label="별표">${S.stars[q.id] ? '★' : '☆'}</button>
      ${verdict}
    </div>
    <div class="qbody">
      <div class="approach" hidden>
        <span class="lb">접근법</span>
        <span><b>${escapeHtml(q.tag || '')}</b> — ${q.approach || '관련 공식을 떠올린 뒤 보기를 비교해 보세요.'}</span>
      </div>
      <div class="sol" hidden>
        <div class="ansbar"><span class="al">정답</span><span class="an">${'①②③④'[q.ans - 1] || ''}</span><span class="av">${sol.ans || ''}</span></div>
        ${steps}
        ${point}
        ${vid ? `<a class="vlink" href="${vid}" target="_blank" rel="noopener">▶ 영상 해설 바로가기</a>` : ''}
      </div>
    </div>
    <div class="qfoot">
      <button class="hbtn" data-page="${part.start}" style="margin-left:0">이론 ${part.start}쪽</button>
      <button class="hbtn" data-quiz="${q._subj}#${q._partNo}">이 PART 기출 전체</button>
    </div>
  </article>`;
}

function renderQuizList() {
  const list = $('#qlist');
  if (!list) return;
  const p = PART[S.part];
  if (!p) return;
  const f = S.filters[S.part] || 'all';
  const qs = p.questions.filter(q => matchFilter(q, f));
  if (!qs.length) {
    list.innerHTML = `<div class="quiz-empty">${f === 'all' ? '이 PART에는 기출이 없어요.' : '이 필터에 해당하는 문제가 없어요.'}</div>`;
    return;
  }
  list.innerHTML = qs.map(q => qCard(q, p.questions.indexOf(q))).join('');
  bindCards();
}

/* ── 오답노트 ── */
function viewWrong() {
  const f = S.filters['__wrong'] || 'wrong';
  const cyc = f.charAt(0) === 'c' ? parseInt(f.slice(1), 10) : 0;
  const picked = QALL.filter(q => {
    const r = S.q[q.id];
    if (f === 'todo') return !r || !r.c[S.cycle - 1];
    if (f === 'all') return true;
    if (cyc) return r && needReview(r.c[cyc - 1]);
    return r && r.c.some(needReview);
  });
  const chips = [['wrong', '✕·△ 모두'], ['todo', '이번 싸이클 미풀이']]
    .concat([0, 1, 2, 3, 4].map(i => ['c' + (i + 1), `${i + 1}싸이클 ✕·△`]))
    .map(([id, label]) => `<button class="fchip${f === id ? ' on' : ''}" data-wf="${id}">${label}</button>`).join('');
  let body = '';
  if (!picked.length) {
    body = `<div class="quiz-empty">${f === 'wrong' ? '아직 틀린·애매한 문제가 없어요.' : '모두 풀었어요.'}</div>`;
  } else {
    DATA.subjects.forEach(s => {
      const rows = picked.filter(q => q._subj === s.key);
      if (!rows.length) return;
      body += `<div class="sec-h"><b>${escapeHtml(s.name)}</b><span class="rule"></span><span class="subj-pct">${rows.length}</span></div>`;
      s.parts.forEach(p => {
        const qs = rows.filter(q => q._partNo === p.no);
        if (!qs.length) return;
        body += `<div class="pbar"><span>PART ${pad2(p.no)}</span> ${escapeHtml(p.title)}<em>${qs.length}</em></div>`;
        body += `<div class="qgrid">${qs.map(q => qCard(q, p.questions.indexOf(q), { derived: true })).join('')}</div>`;
      });
    });
  }
  return `<div class="quiz-sec">
    <div class="quiz-hd"><span class="kh">오답</span><h2>오답노트</h2><span class="cnt">${picked.length}문제</span></div>
    <div class="quiz-sub">틀린 문제(✕)와 애매한 문제(△)를 함께 모아 이어서 풀 수 있어요.</div>
    <div class="filters">${chips}</div>
    ${CYC_LEGEND}
    ${body}
  </div>`;
}

/* ── 설정 ── */
function viewSet() {
  const t = S.theme === 'dark' ? 'dark' : 'paper';
  return `<div class="sheet-card">
    <div class="quiz-hd"><span class="kh">설정</span><h2>읽기 설정</h2></div>
    <div class="set-row"><b>화면</b>
      <span class="seg" id="themeSeg">
        <button data-t="paper" class="${t === 'paper' ? 'on' : ''}">밝게</button>
        <button data-t="dark" class="${t === 'dark' ? 'on' : ''}">어둡게</button>
      </span></div>
    <div class="set-row"><b>기출 글씨</b>
      <span class="seg" id="fsSeg">
        <button data-f="1" class="${S.fontScale == 1 ? 'on' : ''}">보통</button>
        <button data-f="1.08" class="${S.fontScale == 1.08 ? 'on' : ''}">크게</button>
        <button data-f="1.16" class="${S.fontScale == 1.16 ? 'on' : ''}">아주 크게</button>
      </span></div>
    <div class="set-row"><b>기본 쪽 보기</b>
      <span class="seg" id="spSeg">
        <button data-sp="1" class="${S.spread === 1 ? 'on' : ''}">1쪽</button>
        <button data-sp="2" class="${S.spread === 2 ? 'on' : ''}">2쪽 펼침</button>
      </span></div>
    <div class="set-row"><b>회독 동기화</b><span class="subj-pct" id="setSync">${escapeHtml(syncLabel)}</span></div>
    <div class="set-row"><b>이론 쪽수</b><span class="subj-pct">${BOOK.pages}쪽 · 메모리에만 있음</span></div>
    <div class="btnrow">
      <button class="btn" id="backBtn">← 돌아가기</button>
      <button class="btn primary" id="lockBtn3">잠그기</button>
    </div>
    <p class="lib-sub" style="font-size:12.5px;margin-top:16px;line-height:1.7">
      회독 기록만 계정(choi_ebook)에 동기화되고, <b>책과 페이지 그림은 이 PC에 저장되지 않습니다.</b><br>
      잠그기를 누르면 메모리의 책·그림·기록이 모두 지워지고 비밀번호 화면으로 돌아갑니다.</p>
  </div>`;
}

/* ─────────────────────── 이벤트 ─────────────────────── */
function bindCommon() {
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on('#resumeBtn', () => openPage(1));
  on('#tocBtn2', openDrawer);
  on('#railPrev', () => goPages(-1));
  on('#railNext', () => goPages(1));
  on('#railToc', openDrawer);
  on('#railToc2', openDrawer);
  on('#sidePrev', () => goPages(-1));
  on('#sideNext', () => goPages(1));
  on('#pzOut', () => setZoom(S.zoom / 1.15));
  on('#pzIn', () => setZoom(S.zoom * 1.15));
  on('#pzFit', () => setZoom(1));
  on('#lockBtn2', lockNow);
  on('#lockBtn3', lockNow);
  on('#backBtn', () => { S.view = 'lib'; render(); });
  $$('#spreadSeg button').forEach(b => b.onclick = () => setSpread(parseInt(b.dataset.sp, 10)));
  $$('#spSeg button').forEach(b => b.onclick = () => { setSpread(parseInt(b.dataset.sp, 10)); render(); });
  $$('#themeSeg button').forEach(b => b.onclick = () => { S.theme = b.dataset.t; document.documentElement.classList.toggle('dark', S.theme === 'dark'); render(); });
  $$('#fsSeg button').forEach(b => b.onclick = () => { S.fontScale = parseFloat(b.dataset.f); render(); });
  $$('[data-subj]').forEach(b => b.onclick = () => {
    const s = DATA.subjects.find(x => x.key === b.dataset.subj);
    const p = s.parts.find(x => x.count) || s.parts[0];
    openPage(p.start);
  });
  $$('.cyclebar .seg button').forEach(b => b.onclick = () => {
    S.cycle = parseInt(b.dataset.cy, 10);
    $$('.cyclebar .seg button').forEach(x => x.classList.toggle('on', x === b));
    refreshFilterCounts();
    if (S.view === 'wrong') render();
    else if (S.view === 'quiz') renderQuizList();
    toast(`${S.cycle}싸이클로 기록합니다`);
  });
  $$('#qFilters .fchip').forEach(b => b.onclick = () => {
    S.filters[S.part] = b.dataset.f;
    $$('#qFilters .fchip').forEach(x => x.classList.toggle('on', x === b));
    renderQuizList();
  });
  $$('[data-wf]').forEach(b => b.onclick = () => { S.filters['__wrong'] = b.dataset.wf; render(); });
  $$('[data-page]').forEach(b => b.onclick = () => openPage(parseInt(b.dataset.page, 10)));
  $$('[data-quiz]').forEach(b => b.onclick = () => {
    const [sk, pn] = b.dataset.quiz.split('#');
    openQuiz(sk, parseInt(pn, 10));
  });
  if (S.view === 'quiz' || S.view === 'wrong') bindCards();
}

function bindCards() {
  $$('[data-page]').forEach(b => b.onclick = () => openPage(parseInt(b.dataset.page, 10)));
  $$('[data-quiz]').forEach(b => b.onclick = () => {
    const [sk, pn] = b.dataset.quiz.split('#');
    openQuiz(sk, parseInt(pn, 10));
  });
  $$('.qcard').forEach(card => {
    const id = card.dataset.qid;
    const q = QID.get(id);
    if (!q) return;
    $$('.chs li', card).forEach(li => li.onclick = () => {
      const pick = parseInt(li.dataset.ch, 10);
      const r = S.q[id] || (S.q[id] = blankRec());
      normRec(r);
      const cl = S.cycle - 1;
      const ok = pick === q.ans;
      r.sels[cl] = pick;
      r.c[cl] = ok ? 1 : 2;
      r.sel = pick; r.seen = 1; r.ts = Date.now();
      markQuizPos(id);
      scheduleSync();
      refreshCard(card, q);
    });
    $$('.cyc button', card).forEach(b => b.onclick = ev => {
      ev.stopPropagation();
      const i = parseInt(b.dataset.cyc, 10) - 1;
      const r = S.q[id] || (S.q[id] = blankRec());
      normRec(r);
      r.c[i] = cycNext(r.c[i]);
      r.ts = Date.now();
      markQuizPos(id);
      scheduleSync();
      refreshCyc(card, r, i);
      refreshFilterCounts();
    });
    const hb = $('.hintbtn', card);
    if (hb) hb.onclick = () => {
      markQuizPos(id);
      const box = $('.approach', card);
      const open = box.hidden;
      box.hidden = !open;
      hb.classList.toggle('on', open);
      hb.setAttribute('aria-expanded', String(open));
    };
    const sb = $('.solbtn', card);
    if (sb) sb.onclick = () => {
      markQuizPos(id);
      const box = $('.sol', card);
      const open = box.hidden;
      box.hidden = !open;
      sb.setAttribute('aria-expanded', String(open));
      sb.classList.toggle('on', open);
      $('span', sb).textContent = open ? '풀이 접기' : '풀이';
    };
    const fw = $('.figwrap', card);
    if (fw) fw.onclick = () => openZoom(fw.innerHTML);
    const st = $('.star', card);
    if (st) st.onclick = () => {
      markQuizPos(id);
      S.stars[id] = S.stars[id] ? 0 : 1;
      st.classList.toggle('on', !!S.stars[id]);
      st.textContent = S.stars[id] ? '★' : '☆';
      scheduleSync();
      toast(S.stars[id] ? '별표 했어요' : '별표를 풀었어요');
    };
  });
}
function refreshCyc(card, r, i) {
  const b = $$('.cyc button', card)[i];
  if (!b) return;
  const v = r.c[i];
  b.className = cycCls(v);
  b.textContent = cycMark(v);
  b.setAttribute('aria-label', `${i + 1}싸이클 ${cycWord(v)}`);
}
function refreshCard(card, q) {
  const cl = S.cycle - 1;
  const r = normRec(S.q[q.id]);
  const curSel = (r.sels && r.sels[cl]) || 0;
  $$('.chs li', card).forEach(li => {
    const n = parseInt(li.dataset.ch, 10);
    li.classList.toggle('correct', curSel > 0 && n === q.ans);
    li.classList.toggle('wrong', curSel > 0 && n === curSel && n !== q.ans);
  });
  const box = $('.sol', card);
  if (box) box.hidden = false;
  const sb = $('.solbtn', card);
  if (sb) { sb.setAttribute('aria-expanded', 'true'); sb.classList.add('on'); const sp = $('span', sb); if (sp) sp.textContent = '풀이 접기'; }
  card.classList.toggle('answered', curSel > 0);
  const act = $('.actrow', card);
  let v = $('.verdict', card);
  if (!v && act) { v = document.createElement('span'); v.className = 'verdict'; act.appendChild(v); }
  if (v) {
    v.className = 'verdict ' + (curSel === q.ans ? 'ok' : 'no');
    v.textContent = curSel === q.ans ? '정답' : '오답';
  }
  r.c.forEach((_, i) => refreshCyc(card, r, i));
  refreshFilterCounts();
}
function refreshFilterCounts() {
  const p = PART[S.part];
  if (!p) return;
  const c = filterCounts(p);
  const nums = { all: c.all, wrong: c.wrong, todo: c.todo, c1: c.cyc[0], c2: c.cyc[1], c3: c.cyc[2], c4: c.cyc[3], c5: c.cyc[4] };
  $$('#qFilters .fchip').forEach(b => { const bd = $('.badge', b); if (bd) bd.textContent = nums[b.dataset.f] != null ? nums[b.dataset.f] : 0; });
}

/* ── 확대 / 축소 ── */
function setZoom(z) {
  S.zoom = clamp(Math.round(z * 100) / 100, 0.5, 4);
  const val = $('#pzVal');
  if (val) val.textContent = Math.round(S.zoom * 100) + '%';
  const fit = $('#pzFit'); if (fit) fit.disabled = Math.abs(S.zoom - 1) < 0.001;
  paintSpread();
}
function setSpread(n) {
  S.spread = n === 1 ? 1 : 2;
  navTick++;
  $$('#spreadSeg button').forEach(b => b.classList.toggle('on', parseInt(b.dataset.sp, 10) === S.spread));
  if (S.view === 'read') { S.page = clamp(S.page, 1, BOOK.pages); render(); schedulePosSave(); }
}

/* ─────────────── 지금 보는 이론 쪽 인쇄 ───────────────
   화면 캔버스는 건드리지 않고, 인쇄용 고해상도(폭 1600px) 사본을 따로 그려 용지에만 올린다.
   상단 바·레일·화살표는 @media print에서 숨겨지고 페이지 그림만 남는다. */
let printing = false;
async function printCurrent() {
  if (printing) return;
  if (!BOOK.doc || S.view !== 'read') { toast('이론 화면에서 인쇄할 수 있어요'); return; }
  printing = true;
  const pb = $('#printBtn'); if (pb) pb.disabled = true;
  let holder = null, styleEl = null;
  const clean = () => {
    if (holder) {
      $$('canvas', holder).forEach(c => { try { c.width = 0; c.height = 0; } catch (e) { } });
      holder.remove();
    }
    if (styleEl) styleEl.remove();
    document.body.classList.remove('printing');
    const b = $('#printBtn'); if (b) b.disabled = false;
    holder = null; styleEl = null; printing = false;
  };
  try {
    const pages = visiblePages().filter(n => n <= BOOK.pages);
    holder = document.createElement('div');
    holder.className = 'printsheet' + (pages.length === 1 ? ' single' : '');
    holder.setAttribute('aria-hidden', 'true');
    const row = document.createElement('div');
    row.className = 'psrow';
    for (const n of pages) {
      const src = await pageCanvas(n, 1600);
      const c = document.createElement('canvas');
      c.width = src.width; c.height = src.height;
      c.getContext('2d', { alpha: false }).drawImage(src, 0, 0);
      row.appendChild(c);
    }
    holder.appendChild(row);
    document.body.appendChild(holder);
    styleEl = document.createElement('style');
    styleEl.id = 'printPageSize';
    styleEl.textContent = pages.length === 1 ? '@page{size:A4 portrait;margin:12mm}' : '@page{size:A4 landscape;margin:8mm}';
    document.head.appendChild(styleEl);
    document.body.classList.add('printing');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.addEventListener('afterprint', clean, { once: true });
    setTimeout(clean, 6000);
    window.print();
  } catch (e) {
    console.warn('print fail', e);
    clean();
    toast('인쇄를 준비하지 못했어요');
  }
}

/* ── 목차 서랍 ── */
function openDrawer() {
  $('#drawer').hidden = false;
  const herePage = S.view === 'read' ? S.page : null;
  const hereQuiz = S.part;
  $('#drBody').innerHTML = DATA.subjects.map(s => {
    const st = subjStat(s.key);
    let lastCh = null;
    const rows = s.parts.map(p => {
      let h = '';
      if (p.ch !== lastCh) { h = `<div class="dr-chap">Ch ${pad2(p.ch)} ${escapeHtml(p.chTitle)}</div>`; lastCh = p.ch; }
      const ps = partStat(s.key, p.no);
      const here = (herePage && herePage >= p.start && herePage <= p.end) || (S.view === 'quiz' && hereQuiz === `${s.key}#${p.no}`);
      return `${h}<div class="row${here ? ' here' : ''}">
        <span class="cno">${pad2(p.no)}</span>
        <span class="ct">${escapeHtml(p.title)}</span>
        <span class="cp">p.${p.start}</span>
        <button data-go-page="${p.start}">이론</button>
        ${p.questions.length ? `<button class="q" data-go-quiz="${s.key}#${p.no}">기출 ${ps.seen}/${ps.total}</button>` : ''}
      </div>`;
    }).join('');
    return `<div class="dr-subj"><button data-go-page="${s.parts[0].start}">
      ${escapeHtml(s.name)}<span class="pct">${st.seen}/${st.total}</span></button>
      <div class="dr-ch">${rows}</div></div>`;
  }).join('');
  $$('#drBody [data-go-page]').forEach(b => b.onclick = () => openPage(parseInt(b.dataset.goPage, 10)));
  $$('#drBody [data-go-quiz]').forEach(b => b.onclick = () => {
    const [sk, pn] = b.dataset.goQuiz.split('#');
    openQuiz(sk, parseInt(pn, 10));
  });
}
function closeDrawer() { const d = $('#drawer'); if (d) d.hidden = true; }

/* ── 그림 확대 ── */
function openZoom(html) {
  closeZoom();
  const d = document.createElement('div');
  d.className = 'zoom';
  d.id = 'zoom';
  d.style.cssText = 'position:fixed;inset:0;z-index:90;background:rgba(20,14,12,.72);display:grid;place-items:center;padding:24px;cursor:zoom-out';
  d.innerHTML = `<div style="background:#fff;border-radius:14px;padding:18px;max-width:min(1100px,92vw);max-height:88vh;overflow:auto">${html}</div>`;
  document.body.appendChild(d);
  d.onclick = closeZoom;
}
function closeZoom() { const z = $('#zoom'); if (z) z.remove(); }

let toastTimer = null;
function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

/* ─────────────────────── 시작 ─────────────────────── */
S.q = {};
S.stars = {};

function boot() {
  $('#bar').hidden = true;
  const form = $('#gateForm');
  if (form) form.addEventListener('submit', e => {
    e.preventDefault();
    const pw = $('#pw').value;
    unlock(pw);
  });
  /* 404 숫자 더블클릭 → 숨은 비밀번호 칸, 돌아가기 → 구글 */
  const num = $('#nfNum');
  if (num) num.addEventListener('dblclick', gateToggleField);
  const back = $('#nfBack');
  if (back) back.onclick = () => { window.location.href = 'https://www.google.com'; };
  $('#homeBtn').onclick = goHome;
  $('#tocBtn').onclick = openDrawer;
  $('#wrongBtn').onclick = openWrong;
  $('#setBtnTop').onclick = openSet;
  $('#lockBtn').onclick = lockNow;
  $('#printBtn').onclick = printCurrent;
  $('#barQuiz').onclick = () => {
    const d = $('#barQuiz').dataset.quiz;
    if (!d) return;
    const [sk, pn] = d.split('#');
    openQuiz(sk, parseInt(pn, 10));
  };
  $$('#spreadSeg button').forEach(b => b.onclick = () => setSpread(parseInt(b.dataset.sp, 10)));
  $('#pzOut').onclick = () => setZoom(S.zoom / 1.15);
  $('#pzIn').onclick = () => setZoom(S.zoom * 1.15);
  $('#pzFit').onclick = () => setZoom(1);
  $('#drClose').onclick = closeDrawer;
  $$('#drawer [data-close]').forEach(el => el.onclick = closeDrawer);

  /* 무조작 감지: 어디서든(캡처 단계) 움직임을 세고, 탭이 다시 보이면 지난 시간을 확인한다 */
  ACTIVITY_EVENTS.forEach(ev => document.addEventListener(ev, noteActivity, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', () => {
    if (!unlocked || document.visibilityState !== 'visible') return;
    idleRecheck();
  });

  document.addEventListener('keydown', e => {
    /* 잠금 화면에서는 Esc 로 숨은 비밀번호 칸을 닫는다 */
    if (!$('#gate').hidden) {
      if (e.key === 'Escape') { if (nfOpen) { e.preventDefault(); gateCloseField(); } }
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'Escape') { closeDrawer(); closeZoom(); return; }
    if (!unlocked) return;
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); if ($('#drawer').hidden) openDrawer(); else closeDrawer(); return; }
    if (S.view === 'read') {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); goPages(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goPages(-1); }
      else if (e.key === 'Home') { e.preventDefault(); openPage(1); }
      else if (e.key === 'End') { e.preventDefault(); openPage(BOOK.pages); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(S.zoom * 1.15); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); setZoom(S.zoom / 1.15); }
      else if (e.key === '0') { e.preventDefault(); setZoom(1); }
    }
  });

  let rz = null;
  window.addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => { if (unlocked && S.view === 'read') paintSpread(); }, 140);
  });

  /* 스크롤한 자리(문제 카드)를 서버 위치에 반영 */
  window.addEventListener('scroll', () => {
    clearTimeout(quizScrollTimer);
    quizScrollTimer = setTimeout(trackQuizPos, 220);
  }, { passive: true });
}

document.addEventListener('DOMContentLoaded', boot);
