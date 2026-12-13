/* 2027 전기기사 필기 치트키 · 전용 PC용 2쪽 펼침 전자책
   - 첫 화면 잠금 없음: 바로 서재가 열린다.
   - 유료 PDF는 공개 저장소에 올리지 않고, 이 PC 브라우저(IndexedDB 'ebook_pdf')에 한 번만 등록해 둔다.
   - 이론: 가로 2쪽 펼침(1쪽 보기 전환) · 인쇄 · 기출 743문제 회독 · 오답노트 · Firebase 동기화 */
'use strict';

const V = '20261213s';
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
  view: 'lib',          // lib | read | readq(이론 흐름 속 기출) | quiz | wrong | set
  page: 1,              // 이론 왼쪽 페이지
  part: null,           // 기출 PART 키 "subj#no"
  qRet: 1,              // readq에서 '이전'을 누르면 돌아갈 이론 쪽
  theme: 'paper',
  fontScale: 1,
  cycle: 1,
  filters: {},
  spread: 2,            // 1 | 2 | 3 (한 화면에 펼칠 쪽 수)
  zoom: 1,              // 1 = 화면맞춤
  lastQid: ''           // 마지막으로 보던·누른 문제 (이어보기)
};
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
/* ─────────────────────── 맨 우측 고정 목차(과목 → 치트키 쪽 이동) ─────────────────────── */
/* data.js의 subjects[].chapters[].keys (no·title·page)를 그대로 쓴다.
   치트키 하나가 차지하는 쪽 범위는 '다음 치트키 페이지 - 1' ~ '그 장의 끝'으로 잡아
   지금 보고 있는 쪽이 어느 치트키인지 정확히 짚는다. */
const TOC_SUBJ = DATA.subjects.map(s => {
  const chs = s.chapters.map(c => ({
    no: c.no, title: c.title, start: c.start, end: c.end,
    keys: c.keys.map((k, i) => ({
      no: k.no, title: k.title, page: k.page,
      end: Math.max(k.page, (c.keys[i + 1] ? c.keys[i + 1].page - 1 : c.end))
    }))
  }));
  return {
    key: s.key, name: s.name, chs,
    count: chs.reduce((a, c) => a + c.keys.length, 0),
    start: chs.length ? chs[0].start : 1,
    end: chs.length ? chs[chs.length - 1].end : 1
  };
});
let tocPick = null;       /* 직접 고른 과목(단일 아코디언). null이면 지금 보는 과목을 따라간다 */
let tocPanelOpen = true;  /* 오른쪽 목차 접기(×) */
let tocHereId = '';       /* 직전에 가운데로 맞춘 치트키 */
let ytTocOpen = true;     /* 유튜브 칸 아래 목차 접기(×) — 유튜브를 꺼도 이 선택은 따로 기억한다 */

function tocPanelFits() { return window.innerWidth > 1240; }

/* ─────────────────── 폭에 맞춰 자동 1쪽 / 2쪽 / 3쪽 ───────────────────
   유튜브 영상 칸을 넓히거나 창을 줄이면 교재 폭(#stage)이 좁아져 2·3쪽은 글씨가 너무 작아진다.
   - 2쪽 보기: #stage 760px 미만이면 1쪽으로 내린다.
   - 3쪽 보기: 1120px 미만이면 2쪽, 760px 미만이면 1쪽으로 한 단계씩 내린다.
   사용자가 직접 고른 쪽 수(prefSpread)는 그대로 기억해 두었다가, 폭이 다시 넓어지면 되살린다.
   (사용자가 '1쪽'을 직접 고르면 그 선택을 그대로 존중한다.) */
const SP_MIN2 = 760, SP_MIN3 = 1120;
let prefSpread = 2;       /* 사용자가 고른 쪽 수 1 | 2 | 3 */
function stageWidth() {
  const st = document.getElementById('stage');
  if (st && st.clientWidth) return Math.round(st.clientWidth);
  return Math.round(document.documentElement.clientWidth || window.innerWidth || 0);
}
function spreadFor(pref, w) {
  if (pref <= 1) return 1;
  if (pref === 3) return w >= SP_MIN3 ? 3 : (w >= SP_MIN2 ? 2 : 1);
  return w >= SP_MIN2 ? 2 : 1;
}
function paintSpreadSeg() {
  const seg = document.getElementById('spreadSeg');
  if (seg) {
    $$('#spreadSeg button').forEach(b => b.classList.toggle('on', parseInt(b.dataset.sp, 10) === S.spread));
    const auto = prefSpread !== S.spread;
    seg.classList.toggle('auto', auto);
    seg.title = auto ? `폭이 좁아 지금은 ${S.spread}쪽으로 보는 중 · 넓히면 ${prefSpread}쪽으로 돌아갑니다` : '';
  }
  /* 설정 화면의 '기본 쪽 보기'는 사용자가 고른 쪽 수를 보여 준다 */
  $$('#spSeg button').forEach(b => b.classList.toggle('on', parseInt(b.dataset.sp, 10) === prefSpread));
}
/* 지금 폭에 맞는 쪽 수로 맞춘다(바뀌면 true). notify=true면 토스트로 알린다 */
function syncSpread(notify) {
  const eff = spreadFor(prefSpread, stageWidth());
  if (eff === S.spread) { paintSpreadSeg(); return false; }
  const from = S.spread;
  S.spread = eff;
  paintSpreadSeg();
  if (notify) {
    if (eff < from) toast(`교재 폭이 좁아 ${eff}쪽으로 자동 전환했어요`);
    else toast(`폭이 넓어져 ${eff}쪽으로 돌아왔어요`);
  }
  return true;
}
window.ebookSpreadSync = syncSpread;   /* yt.js가 영상 칸을 열고 닫은 뒤 부른다 */
function tocSubjOfPage(n) {
  const info = PART_OF_PAGE[n];
  if (info) return info.subj;
  let best = null, bd = Infinity;
  TOC_SUBJ.forEach(s => {
    const d = n < s.start ? s.start - n : (n > s.end ? n - s.end : 0);
    if (d < bd) { bd = d; best = s.key; }
  });
  return best;
}
function tocActive(n) {
  if (n == null) return null;
  for (const s of TOC_SUBJ) {
    if (n < s.start || n > s.end) continue;
    for (const c of s.chs) {
      if (n < c.start || n > c.end) continue;
      const k = c.keys.find(x => n >= x.page && n <= x.end) || c.keys[0] || null;
      return { subj: s.key, key: k };
    }
    return { subj: s.key, key: null };
  }
  return null;
}
function tocOpenOf(sk, curSubj) {
  return tocPick ? tocPick.subj === sk : sk === curSubj;
}
/* 맨 오른쪽 목차 상단의 '현재 PART' 카드 — 지금 보는 쪽의 PART 이름과 기출 버튼 */
function curPartCard() {
  const info = PART_OF_PAGE[S.page] || PART_OF_PAGE[S.page + 1] || null;
  if (!info) {
    const pages = visiblePages().filter(n => !BOOK.pages || n <= BOOK.pages);
    const lbl = pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]}쪽` : `${pages[0] || S.page}쪽`;
    return `<div class="rtoc-cur plain">
      <div class="rc-k">치트키 27</div>
      <div class="rc-t">${lbl}</div>
      <div class="rc-m">표지·간지</div>
    </div>`;
  }
  const part = PART[`${info.subj}#${info.part}`];
  const n = part && part.questions ? part.questions.length : 0;
  const kn = part && part.keys ? part.keys.length : 0;
  return `<div class="rtoc-cur">
    <div class="rc-k">${escapeHtml(SUBJ_NAME[info.subj])} · Ch ${pad2(info.ch)}</div>
    <div class="rc-t">${escapeHtml(info.partTitle)}</div>
    <div class="rc-m">PART ${pad2(info.part)} · CheatKey ${kn}개${n ? '' : ' · 기출 없음'}</div>
    ${n ? `<button class="rc-go" data-quiz="${info.subj}#${info.part}">이 PART 기출 ${n}문제 →</button>` : ''}
  </div>`;
}

function viewRtoc() {
  const cur = tocActive(S.view === 'read' ? S.page : null);
  /* 표지·간지처럼 과목이 없는 쪽이면 가장 가까운 과목(보통 첫 과목)을 펼쳐 둔다 */
  const curSubj = cur ? cur.subj : (S.view === 'read' ? tocSubjOfPage(S.page) : null);
  const hereSubj = cur && cur.key ? cur.subj : null;
  const hereNo = cur && cur.key ? cur.key.no : null;
  /* 하나만 펼치는 아코디언: 책에서 다른 과목으로 넘어가면 그 과목을 다시 따라간다 */
  if (tocPick && tocPick.book !== curSubj) tocPick = null;
  const old = $('#rtocBody');
  const sc = old ? Math.round(old.scrollTop) : 0;
  const body = TOC_SUBJ.map(s => {
    const open = tocOpenOf(s.key, curSubj);
    const chs = s.chs.map(c => {
      const keys = c.keys.map(k => {
        const here = hereSubj === s.key && hereNo === k.no;
        return `<button class="rtoc-key${here ? ' here' : ''}" data-toc-page="${k.page}" data-toc-key="${s.key}#${k.no}" title="${escapeHtml(k.title)} · p.${k.page}쪽">
          <span class="no">${pad2(k.no)}</span><span class="tt">${escapeHtml(k.title)}</span><span class="pg">p.${k.page}</span>
        </button>`;
      }).join('');
      return `<div class="rtoc-chap">Ch ${pad2(c.no)} ${escapeHtml(c.title)}</div>${keys}`;
    }).join('');
    return `<div class="rtoc-subj${open ? ' open' : ''}">
      <button class="rtoc-subjbtn${s.key === curSubj ? ' on' : ''}" data-toc-subj="${s.key}" aria-expanded="${open ? 'true' : 'false'}">
        <span class="nm">${escapeHtml(s.name)}</span><span class="cnt">${s.count}</span><span class="chev" aria-hidden="true">›</span>
      </button>
      <div class="rtoc-keys">${chs}</div>
    </div>`;
  }).join('');
  return `<aside class="rtoc-panel" aria-label="전체 목차">
    <div class="rtoc-head"><b>목차</b><button class="rtoc-x" id="rtocClose" title="목차 접기" aria-label="목차 접기">✕</button></div>
    ${curPartCard()}
    <div class="rtoc-body" id="rtocBody" data-scroll="${sc}">${body}</div>
  </aside>`;
}
function scrollTocHere() {
  const body = $('#rtocBody');
  if (!body) return;
  const keep = parseFloat(body.dataset.scroll || '0') || 0;
  const here = body.querySelector('.rtoc-key.here');
  if (!here) { body.scrollTop = keep; return; }
  const id = here.dataset.tocKey || '';
  if (id && id === tocHereId) { body.scrollTop = keep; return; }
  tocHereId = id;
  /* 목차는 되도록 그 자리에 두고, 지금 치트키가 화면 밖일 때만 최소한으로 움직인다 */
  const hb = here.offsetTop, he = hb + here.offsetHeight, ch = body.clientHeight;
  let st = keep;
  if (hb < keep + 8) st = hb - 8;
  else if (he > keep + ch - 8) st = he - ch + 8;
  body.scrollTop = Math.max(0, st);
}

/* 영상 칸 아래 목차 — 유튜브가 켜져 있으면 오른쪽 고정 목차 대신 영상 밑에 같은 목차를 그린다 */
function syncYtToc() {
  const host = $('#ytToc'), sep = $('#ytSep');
  if (!host || !sep) return;
  const show = (S.view === 'read' || S.view === 'readq') && !!window.ytOn && ytTocOpen;
  if (!show) {
    if (host.firstChild) host.replaceChildren();
    host.hidden = true; sep.hidden = true;
    return;
  }
  host.innerHTML = viewRtoc();          /* #ytToc 안에 <aside class="rtoc-panel">를 그대로 넣는다 */
  host.hidden = false; sep.hidden = false;
}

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
  if (o.stars) for (const k in o.stars) {
    if (!o.stars[k]) { if (!(k in S.stars)) S.stars[k] = 0; }
    else if (S.stars[k] !== 0) S.stars[k] = 1;      /* 여기서 푼 별표(0)는 되살리지 않는다 */
  }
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
  /* 과년도 기출(회차 목록 cbt · 회차 풀이 ex)은 보던 회차를 ex 에 함께 적어 어느 기기에서든 이어 본다 */
  if (S.view === 'cbt' || S.view === 'ex') {
    const x = window.CBT ? CBT.snapshot() : null;
    if (!x) return null;
    return { view: S.view, page: S.page, unitId: '', ex: x.ex, qid: S.lastQid || '', cyc: S.cycle, spreadMode: prefSpread, updatedAt: Date.now() };
  }
  const o = { view: S.view === 'readq' ? 'quiz' : S.view, page: S.page, unitId: '', qid: S.lastQid || '', cyc: S.cycle, spreadMode: prefSpread, updatedAt: Date.now() };
  if (S.view === 'quiz' || S.view === 'readq') { o.unitId = S.part || ''; const p = PART[S.part]; if (p) o.page = S.view === 'readq' ? p.end : p.start; }
  return o;
}
const posSignature = o => [o.view, o.page, o.unitId, o.qid, o.cyc, o.ex || ''].join('|');

function schedulePosSave(delay) {
  if (S.view === 'set') return;
  if (posTimer) clearTimeout(posTimer);
  posTimer = setTimeout(posSave, delay == null ? 800 : delay);   /* 0.8초 디바운스 */
}
async function posSave() {
  posTimer = null;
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
  if (S.view !== 'quiz' && S.view !== 'readq' && S.view !== 'wrong' && S.view !== 'ex') return;
  const cards = $$('.qcard');
  if (!cards.length) return;
  const box = S.view === 'readq' ? $('#qinline') : null;
  const bar = $('#bar');
  const off = box ? box.getBoundingClientRect().top + 8 : (bar ? bar.getBoundingClientRect().height : 0) + 8;
  let pick = cards[0];
  for (const c of cards) { if (c.getBoundingClientRect().top - off <= 2) pick = c; else break; }
  const qid = pick.dataset.qid;
  if (qid && qid !== S.lastQid) { S.lastQid = qid; schedulePosSave(900); }
}
/* 서버(choi_ebook_pos)의 마지막 위치로 열기 — 시크릿 창은 항상 서버 우선 */
async function resumePosition() {
  const tick = navTick;
  const o = await posLoad();
  if (!o || navTick !== tick || S.view !== 'lib') return;
  const cyc = parseInt(o.cyc, 10);
  if (cyc >= 1 && cyc <= 5) S.cycle = cyc;
  posMuteUntil = Date.now() + 2000;
  if (o.view === 'read') {
    if (!BOOK.doc) { posSig = posSignature(posSnapshot()); return; }   /* PDF 등록 전이면 서재에 머문다 */
    const p = clamp(parseInt(o.page, 10) || 1, 1, BOOK.pages);
    const sp = parseInt(o.spreadMode, 10);
    if (sp >= 1 && sp <= 3) { prefSpread = sp; S.spread = sp; }   /* 고른 쪽 수를 복원하고, 폭에 안 맞으면 render가 다시 내린다 */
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
  if (o.view === 'cbt' || o.view === 'ex') {
    const r = window.CBT ? CBT.applyPos(o) : null;      /* ex 회차를 먼저 정한 뒤 화면을 그린다 */
    if (!r) return;
    S.view = o.view; S.lastQid = o.qid || '';
    posHoldUntil = Date.now() + 3000;
    render();
    posSig = posSignature(posSnapshot());
    if (o.qid) { setTimeout(() => scrollToQid(o.qid), 60); setTimeout(() => scrollToQid(o.qid), 400); setTimeout(() => scrollToQid(o.qid), 900); }
    toast(r.msg);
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

/* ─────────────────────── PDF: 이 PC에 한 번만 등록 ───────────────────────
   유료 교재 PDF는 공개 GitHub 저장소에 올리지 않는다. 아이패드·아이폰판과 같이
   이 PC 브라우저의 IndexedDB('ebook_pdf')에 파일을 한 번만 넣어 두고, 그 다음부터는
   비밀번호 없이 바로 연다. 파일은 이 기기 밖으로 나가지 않는다. */
const BOOK = { doc: null, pages: TOTAL_PAGES_DATA, w: 595, h: 842 };
const cache = new Map();      // key "n@px" -> canvas (메모리에만)
const CACHE_MAX = 8;
let drawToken = 0;

const DB = (() => {
  let dbp = null;
  const open = () => {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const rq = indexedDB.open('ebook_pdf', 1);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    return dbp;
  };
  const store = async (s, m) => (await open()).transaction(s, m).objectStore(s);
  const wrap = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return {
    get: async (s, k) => wrap((await store(s, 'readonly')).get(k)),
    put: async (s, v, k) => wrap((await store(s, 'readwrite')).put(v, k)),
    del: async (s, k) => wrap((await store(s, 'readwrite')).delete(k))
  };
})();

async function openPdfFromBuffer(buf) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
  const doc = await pdfjsLib.getDocument({ data: buf, isEvalSupported: false }).promise;
  const first = await doc.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  first.cleanup();
  return { doc, w: vp.width, h: vp.height };
}

function attachBook(doc, w, h) {
  BOOK.doc = doc;
  BOOK.pages = doc.numPages || TOTAL_PAGES_DATA;
  if (w > 0) BOOK.w = w;
  if (h > 0) BOOK.h = h;
  S.page = clamp(S.page, 1, BOOK.pages);
}

function wipePages() {
  drawToken++;
  cache.forEach(c => { try { c.width = 0; c.height = 0; } catch (e) { } });
  cache.clear();
}

/* 저장해 둔 PDF가 있으면 연다 (없으면 null) */
async function loadStoredBook() {
  try {
    const meta = await DB.get('meta', 'pdfmeta').catch(() => null);
    const buf = await DB.get('files', 'pdf').catch(() => null);
    if (!buf) return null;
    const t0 = performance.now();
    const { doc, w, h } = await openPdfFromBuffer(buf);
    attachBook(doc, w, h);
    console.log(`[ebook] pdf open · ${doc.numPages}쪽${meta && meta.name ? ' · ' + meta.name : ''} · ${((performance.now() - t0) / 1000).toFixed(1)}s`);
    return doc;
  } catch (e) {
    console.warn('stored pdf open fail', e);
    toast('저장된 PDF를 열지 못했어요. 다시 등록해 주세요');
    return null;
  }
}

/* PDF 파일 등록 — 이 PC 브라우저에만 저장한다 */
async function handleFile(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('PDF 파일이 아니에요'); return; }
  toast('PDF를 읽는 중…');
  try {
    const buf = await file.arrayBuffer();
    /* pdf.js는 넘긴 ArrayBuffer를 워커로 넘기며 비워 버리므로, 저장을 먼저 하고 연다 */
    await DB.put('files', buf, 'pdf');
    const { doc, w, h } = await openPdfFromBuffer(buf);
    await DB.put('meta', { name: file.name, pageCount: doc.numPages, ts: Date.now() }, 'pdfmeta');
    if (BOOK.doc && BOOK.doc !== doc) { try { BOOK.doc.destroy(); } catch (e) { } }
    wipePages();
    attachBook(doc, w, h);
    render();
    schedulePosSave();
    toast(`PDF 연결 완료 · ${doc.numPages}쪽`);
  } catch (e) {
    console.error(e);
    /* 열지 못한 파일은 저장하지 않는다 */
    try { await DB.del('files', 'pdf'); await DB.del('meta', 'pdfmeta'); } catch (_) { }
    toast('PDF를 열지 못했어요. 다른 파일로 다시 시도해 주세요');
  } finally {
    const inp = $('#pdfInput');
    if (inp) inp.value = '';
  }
}

/* Google Drive에 올려 둔 교재 PDF — 등록 전에도 바로 열어서 내려받을 수 있게 한다 */
const DRIVE_PDF_URL = 'https://drive.google.com/file/d/1BRb_8JqAX9-eKKRl1_i4zT16B_W3flpR/view?usp=drive_link';

/* ‘Google Drive에서 PDF 열기’ 링크 (새 탭) */
function driveOpenHtml() {
  return `<a class="drvlink" href="${DRIVE_PDF_URL}" target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7.9 10.2 12 14.3l4.1-4.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 17.6v1.2A1.2 1.2 0 0 0 6.2 20h11.6a1.2 1.2 0 0 0 1.2-1.2v-1.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <span>Google Drive에서 PDF 열기</span>
    </a>`;
}

/* PDF가 아직 없을 때 서재·이론 화면에 보여 주는 등록 안내 */
function pdfMissingCard(compact) {
  return `<div class="pdfmissing${compact ? ' compact' : ''}">
    <div class="pm-kick">치트키 27년 개정판 PDF</div>
    <h3 class="pm-title">PDF 파일 등록</h3>
    <p class="pm-body">가지고 계신 <b>전기기사_필기_치트키_27년개정_여백제거판.pdf</b>를 이 PC에서 <b>한 번만</b> 고르면 됩니다.
      파일은 이 PC 브라우저에만 저장되고 서버로 올라가지 않으며, 다음 접속부터는 비밀번호 없이 바로 2쪽 펼침으로 열립니다.</p>
    <ul class="pm-list">
      <li>서버 업로드 없음 — PDF는 <b>이 PC 안에만</b> 남습니다.</li>
      <li>등록은 한 번이면 되고, 설정에서 다른 파일로 다시 고를 수 있어요.</li>
      <li>브라우저 데이터를 지우면 다시 등록해야 합니다.</li>
    </ul>
    <div class="pm-drv">
      ${driveOpenHtml()}
      <p class="drvnote">Google Drive에서 PDF를 내려받은 뒤 아래 <b>PDF 파일 고르기</b>로 파일을 선택해 등록하세요.</p>
      <button class="btn primary" data-pdf-pick>PDF 파일 고르기</button>
    </div>
  </div>`;
}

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
  const out = [];
  for (let i = 0; i < S.spread; i++) out.push(S.page + i);
  return out;
}

async function paintSpread() {
  const tok = ++drawToken;
  const box = sheetAvail();
  const leaves = $$('#spread .leaf');
  if (!box || !leaves.length || !BOOK.doc) return;
  const pages = visiblePages();
  const gap = 14;
  const cols = clamp(S.spread, 1, 3);
  const wMax = Math.max(80, (box.w - gap * (cols - 1)) / cols);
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
  navTick++;
  closeDrawer();
  S.view = 'read';
  S.page = clamp(Math.round(n) || 1, 1, BOOK.pages);
  render();
  schedulePosSave();
}
function goPages(delta) {
  if (S.view === 'readq') {
    /* 책 속 기출: 다음 → part.end+1(다음 PART 이론), 이전 → 방금 보던 이론 펼침 */
    const p = PART[S.part];
    if (!p) return;
    openPage(delta > 0 ? p.end + 1 : (S.qRet || p.end));
    return;
  }
  if (S.view !== 'read') return;
  if (delta > 0) {
    /* PART 이론의 마지막 장에서 다음을 누르면 그 PART 기출이 책 안에 열린다 */
    const hit = partEndAtView();
    if (hit && openReadQuiz(hit.info.subj, hit.info.part, S.page)) return;
  }
  const step = clamp(S.spread, 1, 3);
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
  document.documentElement.classList.toggle('dark', S.theme === 'dark');
  document.documentElement.style.setProperty('--qfs', S.fontScale);
  syncSpread(false);            /* 폭이 좁으면 그리기 전에 1쪽(3쪽→2쪽)으로 내린다 */
  const stage = $('#stage');
  stage.className = 'view-' + S.view;
  if (S.view === 'lib') stage.innerHTML = viewLib();
  else if (S.view === 'read') stage.innerHTML = viewRead();
  else if (S.view === 'readq') stage.innerHTML = viewReadQ();
  else if (S.view === 'quiz') stage.innerHTML = viewQuizSec();
  else if (S.view === 'wrong') stage.innerHTML = viewWrong();
  else if (S.view === 'cbt') stage.innerHTML = CBT.viewRounds();
  else if (S.view === 'ex') stage.innerHTML = CBT.viewExam();
  else if (S.view === 'set') stage.innerHTML = viewSet();
  window.scrollTo(0, 0);
  afterRender();
  /* 다른 기기 위치로 연 직후 동기화 등으로 다시 그려질 때 그 자리를 지킨다 */
  if (posHoldUntil > Date.now() && S.lastQid && (S.view === 'quiz' || S.view === 'wrong' || S.view === 'ex')) {
    setTimeout(() => scrollToQid(S.lastQid), 80);
  }
}

function afterRender() {
  const bar = $('#barTitle'), bp = $('#barPg');
  const hb = $('#homeBtn'); if (hb) hb.classList.toggle('on', S.view === 'lib');
  const tb2 = $('#tocBtn'); if (tb2) tb2.classList.toggle('on', S.view === 'read' && (window.ytOn ? ytTocOpen : tocPanelOpen));
  const sb = $('#setBtnTop'); if (sb) sb.classList.toggle('on', S.view === 'set');
  const wb = $('#wrongBtn'); if (wb) wb.classList.toggle('on', S.view === 'wrong');
  const rt = $('#readTools'); if (rt) rt.hidden = S.view !== 'read';
  if (S.view === 'read') {
    const info = visiblePages().map(n => PART_OF_PAGE[n]).find(Boolean) || null;
    bar.textContent = info ? SUBJ_NAME[info.subj] : '치트키 27';
    if (bp) {
      bp.hidden = false;
      const pages = visiblePages().filter(n => n <= BOOK.pages);
      bp.textContent = pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]} / ${BOOK.pages}` : `${pages[0]} / ${BOOK.pages}`;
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
    paintSpreadSeg();
    const pv = $('#pzVal'); if (pv) pv.textContent = Math.round(S.zoom * 100) + '%';
    const pf = $('#pzFit'); if (pf) pf.disabled = Math.abs(S.zoom - 1) < 0.001;
    const sp = $('#sidePrev'), sn = $('#sideNext');
    if (sp) sp.disabled = S.page <= 1;
    if (sn) sn.disabled = S.page + clamp(S.spread, 1, 3) - 1 >= BOOK.pages;
    paintSpread();
  } else if (S.view === 'readq') {
    const p = S.part ? PART[S.part] : null;
    const sk = S.part ? S.part.split('#')[0] : '';
    bar.textContent = p ? `${SUBJ_NAME[sk] || ''} PART ${pad2(p.no)} 기출` : '기출';
    if (bp) bp.hidden = true;
    const sp = $('#sidePrev'), sn = $('#sideNext');
    if (sp) sp.disabled = false;
    if (sn) sn.disabled = !p || p.end + 1 > BOOK.pages;
    const qi = $('#qinline');
    if (qi) qi.onscroll = () => { clearTimeout(quizScrollTimer); quizScrollTimer = setTimeout(trackQuizPos, 220); };
    renderQuizList();
  } else if (S.view === 'quiz') {
    const p = S.part ? PART[S.part] : null;
    const sk = S.part ? S.part.split('#')[0] : '';
    bar.textContent = p ? `${SUBJ_NAME[sk] || ''} 기출` : '기출';
    if (bp) bp.hidden = true;
    renderQuizList();
  } else if (S.view === 'wrong') { bar.textContent = '오답노트'; if (bp) bp.hidden = true; }
  else if (S.view === 'cbt') { bar.textContent = '과년도 기출'; if (bp) bp.hidden = true; }
  else if (S.view === 'ex') { bar.textContent = CBT.examTitle(); if (bp) bp.hidden = true; }
  else if (S.view === 'set') { bar.textContent = '설정'; if (bp) bp.hidden = true; }
  else { bar.textContent = '전기기사 필기 치트키'; if (bp) bp.hidden = true; }
  syncYtToc();                       /* 유튜브 칸이 열려 있으면 영상 밑에 목차를 그린다 */
  if (window.ebookYtSync) window.ebookYtSync(false);   /* 과목·챕터에 맞는 강의로 자동 연동 */
  bindCommon();
  if (S.view === 'read') requestAnimationFrame(scrollTocHere);
  if (window.CBT) CBT.after();          /* 과년도 회차 풀이는 그릴 때 목록을 채운다 */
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
      <div class="lib-kick">2027 개정판 · 전기기사 필기 · PC 1·2·3쪽 보기</div>
      <h2 class="lib-title">치트키 전자책 + 회독 기출</h2>
      <p class="lib-sub">이론 ${BOOK.pages}쪽 · CheatKey ${STAT.keys}개 · 치트키 기출 ${o.total}문제</p>
      <div class="lib-stats">
        <div><b>${o.total}</b><span>치트키 기출</span></div>
        <div><b>${o.seen}</b><span>${S.cycle}싸이클 푼 문제</span></div>
        <div><b>${o.no + o.maybe}</b><span>다시 볼 문제</span></div>
        <div><b>${BOOK.pages}</b><span>이론 쪽수</span></div>
      </div>
      <div class="btnrow">
        <button class="btn primary" id="resumeBtn">1쪽부터 읽기</button>
        <button class="btn" id="tocBtn2">목차</button>
      </div>
    </div>
    ${BOOK.doc ? '' : pdfMissingCard()}
    ${window.CBT ? CBT.libSection() : ''}

    <div class="sec-h"><b>과목</b><span class="rule"></span><span class="subj-pct" id="syncState">${escapeHtml(syncLabel)}</span></div>
    <div class="lib-grid">${subs}</div>
  </div>`;
}

/* ── 이론(2쪽 펼침) ── */
function viewRead() {
  if (!BOOK.doc) return `<div class="pdfstage">${pdfMissingCard(true)}</div>`;
  const pages = visiblePages();
  return `<div class="reader${tocPanelOpen && !window.ytOn ? '' : ' no-toc'}">
    <div class="pagecol">
      <div class="sheet" id="sheet">
        <div class="spread" id="spread">
          <div class="leaf" data-slot="0"><canvas aria-label="${pages[0]}쪽"></canvas></div>
          <div class="leaf" data-slot="1" ${S.spread < 2 ? 'hidden' : ''}><canvas aria-label="${pages[1] || ''}쪽"></canvas></div>
          <div class="leaf" data-slot="2" ${S.spread < 3 ? 'hidden' : ''}><canvas aria-label="${pages[2] || ''}쪽"></canvas></div>
        </div>
      </div>
      <button class="sidenav prev" id="sidePrev" aria-label="이전 쪽">‹</button>
      <button class="sidenav next" id="sideNext" aria-label="다음 쪽">›</button>
    </div>
    ${tocPanelOpen && !window.ytOn ? viewRtoc() : ''}
  </div>`;
}

/* ── 이론 흐름 속 기출(readq) — 종이책처럼 PART 이론 마지막 장을 넘기면 책 안에 열린다 ── */
function openReadQuiz(sk, pn, retPage) {
  const key = `${sk}#${pn}`;
  const p = PART[key];
  if (!p || !p.questions.length) return false;
  navTick++;
  closeDrawer();
  S.qRet = clamp(retPage || p.end, 1, BOOK.pages);   /* '이전(‹)'은 방금 보던 펼침으로 되돌린다 */
  S.part = key;
  S.page = p.end;                                    /* 상단 바·목차가 이 PART를 가리키게 */
  S.view = 'readq';
  render();
  schedulePosSave();
  return true;
}
/* 지금 펼침 안에 끝나는(그리고 기출이 있는) PART — 가장 앞쪽 것 */
function partEndAtView() {
  for (const n of visiblePages()) {
    if (n > BOOK.pages) continue;
    const info = PART_OF_PAGE[n];
    if (!info) continue;
    const p = PART[`${info.subj}#${info.part}`];
    if (p && p.count > 0 && p.end === n) return { info, p, n };
  }
  return null;
}

/* 기출 카드 한 벌(상단 바·필터·싸이클) — 기출 화면·책 속 기출이 같은 것을 쓴다 */
function quizHeadHtml(key, p, opts) {
  const f = S.filters[key] || 'all';
  const counts = filterCounts(p);
  const chips = [
    ['all', '전체', counts.all],
    ['wrong', '✕·△ 다시 볼 문제', counts.wrong],
    ['todo', '이번 싸이클 미풀이', counts.todo]
  ].concat([0, 1, 2, 3, 4].map(i => ['c' + (i + 1), `${i + 1}싸이클 ✕·△`, counts.cyc[i]]))
    .map(([id, label, n]) => `<button class="fchip${f === id ? ' on' : ''}" data-f="${id}">${label}<span class="badge">${n}</span></button>`).join('');
  const cycSeg = [1, 2, 3, 4, 5].map(i => `<button data-cy="${i}" class="${S.cycle === i ? 'on' : ''}">${i}싸이클</button>`).join('');
  return { chips, cycSeg };
}

function viewReadQ() {
  const key = S.part;
  const p = key ? PART[key] : null;
  if (!p) return `<div class="quiz-sec"><div class="quiz-empty">PART를 찾지 못했어요. 목차에서 다시 골라 주세요.</div></div>`;
  const [sk] = key.split('#');
  const { chips, cycSeg } = quizHeadHtml(key, p);
  const n = p.questions.length;
  return `<div class="reader readq${tocPanelOpen && !window.ytOn ? '' : ' no-toc'}">
    <div class="pagecol">
      <div class="qinline" id="qinline">
        <div class="qi-hd">
          <span class="qi-k">기출</span>
          <h2 class="qi-t">${escapeHtml(SUBJ_NAME[sk] || '')} PART ${pad2(p.no)} · ${escapeHtml(p.title)} 기출 <span class="qi-c">(${n}문제)</span></h2>
          <button class="hbtn" data-page="${p.end}">‹ 이론 p.${p.end}</button>
        </div>
        <div class="qi-sub">${escapeHtml(SUBJ_NAME[sk] || '')} · ${escapeHtml(p.chTitle)} · ${escapeHtml(pLabel(p))} · 이론 ${p.start}–${p.end}쪽 바로 다음에 이어짐</div>
        <div class="qi-bar">
          <div class="cyclebar"><span class="cbl">학습 싸이클</span><span class="seg cycseg">${cycSeg}</span></div>
          <div class="filters" id="qFilters">${chips}</div>
        </div>
        ${CYC_LEGEND}
        <div id="qlist" class="qgrid"></div>
      </div>
      <button class="sidenav prev" id="sidePrev" aria-label="이전 · 이론 ${p.end}쪽">‹</button>
      <button class="sidenav next" id="sideNext" aria-label="다음 · ${p.end + 1}쪽">›</button>
    </div>
    ${tocPanelOpen && !window.ytOn ? viewRtoc() : ''}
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
  if (window.CBT && CBT.wrongScope() === 'cbt') return CBT.wrongView();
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
    <div class="quiz-hd"><span class="kh">오답</span><h2>오답노트</h2><span class="cnt">${picked.length + (window.CBT && CBT.wrongScope() === 'both' ? CBT.wrongTotal() : 0)}문제</span></div>
    <div class="quiz-sub">틀린 문제(✕)와 애매한 문제(△)를 함께 모아 이어서 풀 수 있어요.</div>
    ${window.CBT ? CBT.wrongTabs() : ''}
    <div class="filters">${chips}</div>
    ${CYC_LEGEND}
    ${body}
    ${window.CBT && CBT.wrongScope() === 'both' ? CBT.wrongBody() : ''}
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
        <button data-sp="1" class="${prefSpread === 1 ? 'on' : ''}">1쪽</button>
        <button data-sp="2" class="${prefSpread === 2 ? 'on' : ''}">2쪽 펼침</button>
        <button data-sp="3" class="${prefSpread === 3 ? 'on' : ''}">3쪽 펼침</button>
      </span></div>
    <div class="set-row"><b>회독 동기화</b><span class="subj-pct" id="setSync">${escapeHtml(syncLabel)}</span></div>
    <div class="set-row"><b>이론 PDF</b><span class="subj-pct" id="setPdf">${BOOK.doc ? `${BOOK.pages}쪽 · 이 PC에 저장됨` : '등록 안 됨'}</span></div>
    <div class="btnrow">
      <button class="btn" id="backBtn">← 돌아가기</button>
      <button class="btn primary" data-pdf-pick>${BOOK.doc ? 'PDF 다시 고르기' : 'PDF 파일 등록'}</button>
    </div>
    <div class="set-drv">
      ${driveOpenHtml()}
      <p class="drvnote">Google Drive에서 PDF를 내려받은 뒤 위 <b>${BOOK.doc ? 'PDF 다시 고르기' : 'PDF 파일 등록'}</b>으로 그 파일을 선택해 주세요.</p>
    </div>
    <p class="lib-sub" style="font-size:12.5px;margin-top:16px;line-height:1.7">
      회독 기록은 계정(choi_ebook)으로 아이폰·아이패드와 동기화되고, <b>PDF 파일은 이 PC 브라우저(IndexedDB)에만 저장</b>됩니다.<br>
      공개 저장소에는 PDF를 올리지 않으므로, 다른 PC에서 열려면 그 PC에서 한 번만 다시 골라 주세요.</p>
  </div>`;
}

/* ─────────────────────── 전체화면 ───────────────────────
   상단 바 오른쪽 ⛶ 버튼 · F 키. 사파리(webkit)·구형 Edge(ms) 접두어까지 같이 본다. */
function fsElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
}
function fsApi() {
  const d = document.documentElement;
  return {
    request: d.requestFullscreen || d.webkitRequestFullscreen || d.msRequestFullscreen || null,
    exit: document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen || null
  };
}
function fsSync() {
  const on = !!fsElement();
  const b = $('#fsBtn');
  if (!b) return;
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  const label = on ? '전체화면 종료' : '전체화면';
  b.title = label;
  b.setAttribute('aria-label', label);
  document.documentElement.classList.toggle('is-fs', on);
}
function fsRepaint() {
  /* 전체화면으로 창 크기가 바뀌면 지금 보는 쪽을 새 크기에 다시 맞춰 그린다 */
  setTimeout(() => {
    if (S.view !== 'read' || !BOOK.doc) return;
    if (syncSpread(false)) render(); else paintSpread();
  }, 160);
}
async function fsToggle() {
  const api = fsApi();
  try {
    if (fsElement()) {
      if (api.exit) await api.exit.call(document);
      return;
    }
    if (!api.request) { toast('이 브라우저는 전체화면을 지원하지 않아요'); return; }
    const r = api.request.call(document.documentElement, { navigationUI: 'hide' });
    if (r && typeof r.then === 'function') await r;
  } catch (e) {
    console.warn('fullscreen fail', e);
    toast('전체화면으로 바꾸지 못했어요 · 창 전체화면(F11)을 써 주세요');
  }
  fsSync();
  fsRepaint();
}

/* ─────────────────────── 이벤트 ─────────────────────── */
function bindCommon() {
  const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
  on('#resumeBtn', () => openPage(1));
  on('#tocBtn2', openDrawer);
  /* 맨 우측 목차: 과목명 펼치기/접기 · 치트키 → 그 쪽으로 이동 */
  $$('#rtocBody [data-toc-subj]').forEach(b => b.onclick = () => {
    const sk = b.dataset.tocSubj;
    const open = b.getAttribute('aria-expanded') !== 'true';   /* 지금 펼쳐진 과목을 다시 누르면 접기 */
    const cur = tocActive(S.view === 'read' ? S.page : null);
    tocPick = { book: cur ? cur.subj : null, subj: open ? sk : null };
    $$('#rtocBody .rtoc-subj').forEach(box => {
      const btn = box.querySelector('[data-toc-subj]');
      const on = !!tocPick.subj && !!btn && btn.dataset.tocSubj === tocPick.subj;
      box.classList.toggle('open', on);
      if (btn) btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    /* 펼친 과목 이름이 목차 맨 위에 오게 해서, 어느 과목을 보고 있는지 바로 보이게 한다 */
    const body = $('#rtocBody'), box = b.parentNode;
    if (body && box && tocPick.subj) {
      requestAnimationFrame(() => { if (tocPick && tocPick.subj === sk) body.scrollTop = Math.max(0, box.offsetTop - 2); });
    }
  });
  $$('#rtocBody [data-toc-page]').forEach(b => b.onclick = () => {
    openPage(parseInt(b.dataset.tocPage, 10));
    if (window.ebookYtForce) window.ebookYtForce();   /* 같은 치트키를 다시 눌러도 그 구간으로 */
  });
  on('#rtocClose', () => {
    if (window.ytOn) {                      /* 영상 밑 목차는 영상 칸만 접고, 교재 쪽 목차 상태는 그대로 둔다 */
      ytTocOpen = false;
      render();
      toast('영상 아래 목차를 접었어요 · 위 목차 버튼으로 다시 열 수 있어요');
      return;
    }
    tocPanelOpen = false;
    render();
    toast('오른쪽 목차를 접었어요 · 위 목차 버튼으로 다시 열 수 있어요');
  });
  on('#sidePrev', () => goPages(-1));
  on('#sideNext', () => goPages(1));
  on('#pzOut', () => setZoom(S.zoom / 1.15));
  on('#pzIn', () => setZoom(S.zoom * 1.15));
  on('#pzFit', () => setZoom(1));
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
    if (!b.dataset.cy) return;                      /* 과년도 기출 싸이클은 cbt.js가 맡는다 */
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
  prefSpread = n === 3 ? 3 : (n === 1 ? 1 : 2);   /* 사용자가 고른 쪽 수를 기억한다 */
  navTick++;
  const eff = spreadFor(prefSpread, stageWidth());
  S.spread = eff;
  paintSpreadSeg();
  if (eff !== prefSpread) toast(`교재 폭이 좁아 지금은 ${eff}쪽으로 보여요 · 창을 넓히거나 영상 칸을 줄이면 ${prefSpread}쪽으로 돌아갑니다`);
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
    holder.className = 'printsheet' + (pages.length === 1 ? ' single' : '') + (pages.length === 3 ? ' three' : '');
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
    styleEl.textContent = pages.length === 1 ? '@page{size:A4 portrait;margin:12mm}' : '@page{size:A4 landscape;margin:6mm}';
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

/* ───────────── 지금 보는 위치를 유튜브 칸에 알려 준다 ─────────────
   yt.js는 app.js의 상태(S)를 직접 볼 수 없으므로, 지금 보는 과목·장·치트키·PART를
   이름째로 내려 준다. 유튜브가 꺼져 있으면 yt.js가 아무것도 하지 않는다. */
window.ebookYtState = function () {
  if (S.view !== 'read' && S.view !== 'readq') return null;
  const page = S.page;
  const cur = tocActive(page);
  const subj = cur ? cur.subj : tocSubjOfPage(page);
  if (!subj) return null;
  const s = DATA.subjects.find(x => x.key === subj);
  const ch = s ? s.chapters.find(c => page >= c.start && page <= c.end) : null;
  const key = cur && cur.key ? cur.key : (ch ? ch.keys.find(k => page >= k.page) || null : null);
  const info = PART_OF_PAGE[page] || null;
  const part = info ? PART[`${info.subj}#${info.part}`] : null;
  const hold = S.view === 'readq';   /* 기출을 푸는 동안에는 보던 강의를 끊지 않는다 */
  return {
    subj, name: SUBJ_NAME[subj] || '',
    page, view: S.view, hold,
    ch: hold ? null : (ch ? ch.no : null), chTitle: ch ? ch.title : '',
    key: hold ? null : (key ? key.no : null), keyTitle: key ? key.title : '',
    part: info ? info.part : null, partTitle: part ? part.title : ''
  };
};
window.ebookYtForce = function () { if (window.ebookYtSync) window.ebookYtSync(true); };

/* ─────────────────────── 시작 ─────────────────────── */
S.q = {};
S.stars = {};

async function boot() {
  if (window.CBT) CBT.init({
    store: 'local',                               /* 전용 PC: 이 브라우저에도 저장해 인터넷 없이도 연다 */
    getCycle: () => S.cycle,
    setCycle: n => { S.cycle = n; },
    view: () => S.view,
    setView: v => { navTick++; closeDrawer(); S.view = v; render(); schedulePosSave(); },
    render: () => render(),
    saveState: () => { },
    toast: m => toast(m)
  });
  document.title = '전기기사 치트키 2027 · PC';
  $('#homeBtn').onclick = goHome;
  $('#tocBtn').onclick = () => {
    /* 유튜브 칸이 열려 있을 때는 영상 밑 목차를, 아니면 오른쪽 목차 패널을 접고 편다 */
    if (S.view === 'read' && (window.ytOn || tocPanelFits())) {
      if (window.ytOn) ytTocOpen = !ytTocOpen;
      else tocPanelOpen = !tocPanelOpen;
      render(); return;
    }
    openDrawer();
  };
  $('#wrongBtn').onclick = openWrong;
  $('#setBtnTop').onclick = openSet;
  $('#printBtn').onclick = printCurrent;
  const fsb = $('#fsBtn');
  if (fsb) { fsb.onclick = fsToggle; fsSync(); }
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

  /* PDF 등록: 숨은 파일 선택칸 + 화면의 [PDF 파일 고르기] 버튼 */
  const inp = $('#pdfInput');
  if (inp) inp.addEventListener('change', e => handleFile(e.target.files && e.target.files[0]));
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('[data-pdf-pick]') : null;
    if (!b) return;
    e.preventDefault();
    if (inp) inp.click();
  });

  document.addEventListener('keydown', e => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === 'Escape') { closeDrawer(); closeZoom(); return; }
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); fsToggle(); return; }
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); if ($('#drawer').hidden) openDrawer(); else closeDrawer(); return; }
    if ((S.view === 'read' || S.view === 'readq') && BOOK.doc) {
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
    rz = setTimeout(() => {
      if (S.view !== 'read' || !BOOK.doc) return;
      if (syncSpread(true)) render();          /* 폭이 기준을 넘나들면 쪽 수를 바꿔 다시 그린다 */
      else paintSpread();
    }, 140);
  });

  /* 전체화면 상태가 바뀌면(버튼·F키·Esc·브라우저 메뉴 어떤 경로든) 버튼 표시를 맞춘다 */
  ['fullscreenchange', 'webkitfullscreenchange', 'msfullscreenchange'].forEach(ev =>
    document.addEventListener(ev, () => { fsSync(); fsRepaint(); }));
  fsSync();

  /* 스크롤한 자리(문제 카드)를 서버 위치에 반영 */
  window.addEventListener('scroll', () => {
    clearTimeout(quizScrollTimer);
    quizScrollTimer = setTimeout(trackQuizPos, 220);
  }, { passive: true });

  /* 1) 서재를 먼저 그린다 (PDF 등록 전에도 바로 열린다) */
  render();
  /* 2) 이 PC에 저장해 둔 PDF가 있으면 곧바로 연다 */
  await loadStoredBook();
  render();
  /* 3) 회독 기록·보던 자리 동기화 */
  syncPull();
  resumePosition();     /* PDF를 아직 등록하지 않았어도 기출·과년도 기출 자리로는 이어서 연다(이론 쪽은 안에서 걸러진다) */
  clearInterval(boot._t);
  boot._t = setInterval(() => { if (document.visibilityState === 'visible') syncPull(); }, 60000);
}

document.addEventListener('DOMContentLoaded', boot);
