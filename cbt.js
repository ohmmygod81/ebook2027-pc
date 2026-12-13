/* 2027 전기기사 · PC 전자책 안의 📝 과년도 기출 (2019~2026 · 22회차 · 2,200문제)
   - 서재의 '📝 과년도 기출' → 회차 목록(회차별 푼 문제·정답률) → 회차 문제 풀이
   - 회독 1~5싸이클 ○·△·✕ · 보기 선택 · 정답/해설/꿀팁 · 별표 · 한 줄 메모
   - 기록은 Firebase choi_cbt.json 한 칸에만 저장한다 (choi_ebook.json 743문제는 건드리지 않음)
   - 이미지: https://ohmmygod81.github.io/workout/exam/cbt-img/ (exam 폐기 뒤에도 남기는 폴더)
   - PC: 문제 카드·회차 목록을 화면 폭에 맞춰 다단으로 놓는다(cbt.css).
     공용 PC는 init({ store: 'memory' })로 localStorage에 아무것도 남기지 않고, 잠글 때 wipe()로 메모리 기록도 지운다.
   데이터: cbt-data.js 의 window.CBT_INDEX · window.CBT_DATA */
window.CBT = (function () {
  'use strict';

  const CBURL = 'https://hoho-a270e-default-rtdb.firebaseio.com/ebook2027_sync_v1/choi_cbt.json';
  const LS = 'ebook2027.cbt.v1';
  let store = 'local';            /* 'local' = 이 기기에도 저장 · 'memory' = 저장하지 않음(공용 PC) */
  const IDX = (window.CBT_INDEX || []).slice();
  const DATA = window.CBT_DATA || {};
  const SUBJ = [
    { k: 1, n: '전기자기학' },
    { k: 2, n: '전력공학' },
    { k: 3, n: '전기기기' },
    { k: 4, n: '회로이론·제어' },
    { k: 5, n: '전기설비' }
  ];
  const CN = ['①', '②', '③', '④'];
  const NXT = { 0: 1, 1: 3, 3: 2, 2: 0 };
  const cycNext = v => (NXT[v] != null ? NXT[v] : 1);
  const cycMark = v => (v === 1 ? 'O' : v === 3 ? '△' : v === 2 ? '✕' : '');
  const cycWord = v => (v === 1 ? '맞춤' : v === 3 ? '애매' : v === 2 ? '틀림' : '미체크');
  const cycCls = v => (v === 3 ? 'maybe on' : v === 2 ? 'no on' : v ? 'on' : '');
  const needRev = v => v === 2 || v === 3;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = n => String(n).padStart(2, '0');
  const pad3 = n => String(n).padStart(3, '0');
  const CYC_LEGEND = '<div class="cyc-legend"><span class="lg">회독</span> <b class="m-ok">O</b> 맞춤 · <b class="m-mb">△</b> 애매 · <b class="m-no">✕</b> 틀림</div>';

  /* ── 상태 ── */
  const C = { ex: '', subj: 0, st: 'all', wf: 'wrong', scope: 'ck', q: {}, stars: {}, memo: {}, del: {} };
  let H = { getCycle: () => 1, setCycle: () => {}, render: () => {}, saveState: () => {}, toast: () => {} };
  let ready = false;
  let memoEdit = {};

  const key = (ex, no) => ex + '_' + no;
  const existsEx = id => !!DATA[id];
  const roundOf = id => IDX.find(e => e.id === id) || null;
  const labelOf = id => { const r = roundOf(id); return r ? r.label : id; };
  function questions(id) { const d = DATA[id]; if (!d) return []; return Array.isArray(d) ? d : (d.qs || []); }
  function subjK(q) {
    const m = String(q.subj == null ? '' : q.subj).match(/\d+/);
    return m ? +m[0] : 0;
  }
  const subjName = k => (SUBJ.find(s => s.k === k) || {}).n || '기타';

  function load() {
    if (store === 'memory') return;
    try {
      const o = JSON.parse(localStorage.getItem(LS) || 'null');
      if (!o) return;
      if (o.ex && existsEx(o.ex)) C.ex = o.ex;
      C.subj = parseInt(o.subj, 10) || 0;
      if (C.subj && !SUBJ.some(s => s.k === C.subj)) C.subj = 0;
      C.st = o.st || 'all';
      C.wf = o.wf || 'wrong';
      C.scope = o.scope || 'ck';
      C.q = o.q || {};
      C.stars = o.stars || {};
      C.memo = o.memo || {};
      C.del = o.del || {};
    } catch (e) { /* 저장값이 깨져도 빈 기록으로 시작 */ }
  }
  let saveTimer = 0, syncTimer = 0;
  function saveLocal() {
    if (store === 'memory') return;
    try {
      localStorage.setItem(LS, JSON.stringify({ ex: C.ex, subj: C.subj, st: C.st, wf: C.wf, scope: C.scope, q: C.q, stars: C.stars, memo: C.memo, del: C.del }));
    } catch (e) { /* 저장 공간 부족 — 기록만 포기하고 계속 */ }
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLocal, 150);
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncPut, 1400);
  }

  /* ── Firebase: choi_cbt.json (과년도 2,200문제 전용 칸) ── */
  function normRec(r) {
    if (!r || typeof r !== 'object') return null;
    if (!Array.isArray(r.c) || r.c.length !== 5) {
      const c = [0, 0, 0, 0, 0];
      if (Array.isArray(r.c)) r.c.forEach((v, i) => { if (i < 5) c[i] = v; });
      r.c = c;
    }
    if (!Array.isArray(r.sels) || r.sels.length !== 5) {
      const sels = [0, 0, 0, 0, 0];
      const old = parseInt(r.sel, 10) || 0;
      if (old > 0) { let idx = 0; for (let i = 0; i < 5; i++) if (r.c[i]) idx = i; sels[idx] = old; }
      r.sels = sels;
    }
    return r;
  }
  const blankRec = () => ({ c: [0, 0, 0, 0, 0], sels: [0, 0, 0, 0, 0], sel: 0, seen: 0 });
  const recOf = k => normRec(C.q[k]);

  /* 서버 기록 중 이 기기에 없는·더 새로운 것만 합친다 (다른 기기에서 푼 문제를 덮지 않게) */
  async function mergeFromServer() {
    const r = await fetch(CBURL, { cache: 'no-store' });
    if (!r.ok) return 0;
    const o = await r.json();
    if (!o) return 0;
    let n = 0;
    for (const k in (o.q || {})) {
      const b = o.q[k]; if (!b) continue;
      const a = C.q[k];
      if (!a || (b.ts || 0) > (a.ts || 0)) { C.q[k] = normRec(b); n++; }
    }
    for (const k in (o.del || {})) if ((o.del[k] || 0) > (C.del[k] || 0)) C.del[k] = o.del[k];
    for (const k in (o.stars || {})) {
      const b = o.stars[k]; if (!b) continue;
      const a = C.stars[k];
      const bt = typeof b === 'number' ? b : (b.ts || 1);
      const at = a ? (typeof a === 'number' ? a : (a.ts || 0)) : 0;
      if (!a || bt > at) { C.stars[k] = b; n++; }
    }
    for (const k in (o.memo || {})) {
      const b = o.memo[k]; if (!b) continue;
      const a = C.memo[k];
      const bt = (b && b.ts) || 0, at = (a && a.ts) || 0;
      if (a && memoEdit[k]) continue;          /* 지금 이 기기에서 쓰고 있는 메모는 건드리지 않는다 */
      if (!a || bt > at) { C.memo[k] = b; n++; }
    }
    /* 지운 뒤에 새로 만든 것이 아니면 다시 지운다 */
    for (const d in C.del) {
      const k = d.slice(2), map = d[0] === 's' ? C.stars : C.memo, v = map[k];
      if (!v || (d[0] === 'm' && memoEdit[k])) continue;
      if ((typeof v === 'number' ? v : (v.ts || 0)) <= C.del[d]) { delete map[k]; n++; }
    }
    return n;
  }
  async function syncPut() {
    try {
      await mergeFromServer();
      const r = await fetch(CBURL, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: C.q, stars: C.stars, memo: C.memo, del: C.del, at: Date.now() })
      });
      if (r.ok && H.onSync) H.onSync('과년도 기출 아이폰·아이패드 동기화됨');
    } catch (e) { /* offline — 다음 저장 때 다시 */ }
  }
  async function syncPull() {
    try {
      const n = await mergeFromServer();
      if (n) { saveLocal(); if (H.view && (H.view() === 'ex' || H.view() === 'wrong')) H.render(); }
    } catch (e) { /* offline */ }
  }

  /* ── 회독 기록 ── */
  function cycle() { return clampCycle(H.getCycle ? H.getCycle() : 1); }
  function clampCycle(n) { n = parseInt(n, 10) || 1; return n < 1 ? 1 : n > 5 ? 5 : n; }
  function statOf(k) {
    const r = recOf(k);
    if (!r) return { seen: 0, ok: 0, no: 0, maybe: 0, done: 0 };
    const ok = r.c.filter(v => v === 1).length, no = r.c.filter(v => v === 2).length, maybe = r.c.filter(v => v === 3).length;
    const picked = r.sels.some(v => v > 0) || parseInt(r.sel, 10) > 0;
    return { seen: (ok + no + maybe + (picked ? 1 : 0)) ? 1 : 0, ok, no, maybe, done: ok + no + maybe };
  }
  function roundStat(id) {
    const qs = questions(id);
    let seen = 0, ok = 0, no = 0, maybe = 0, done = 0;
    for (const q of qs) {
      const s = statOf(key(id, q.no));
      seen += s.seen; ok += s.ok; no += s.no; maybe += s.maybe; done += s.done;
    }
    return { total: qs.length, seen, ok, no, maybe, done, rate: (ok + no + maybe) ? Math.round(ok / (ok + no + maybe) * 100) : 0 };
  }
  function allStat() {
    let total = 0, seen = 0, ok = 0, no = 0, maybe = 0;
    for (const e of IDX) {
      const s = roundStat(e.id);
      total += s.total; seen += s.seen; ok += s.ok; no += s.no; maybe += s.maybe;
    }
    return { total, seen, ok, no, maybe, rate: (ok + no + maybe) ? Math.round(ok / (ok + no + maybe) * 100) : 0 };
  }
  const starOn = k => !!C.stars[k];
  const memoOf = k => { const m = C.memo[k]; return m == null ? '' : String(m.t == null ? m : m.t); };
  function starCount(id) { let n = 0; for (const q of questions(id)) if (starOn(key(id, q.no))) n++; return n; }
  function wrongCount(id) {
    let n = 0;
    for (const q of questions(id)) { const r = C.q[key(id, q.no)]; if (r && r.c.some(needRev)) n++; }
    return n;
  }

  /* ── 필터 ── */
  function passSubj(q) { return !C.subj || subjK(q) === C.subj; }
  function passSt(id, q) {
    const k = key(id, q.no), r = C.q[k];
    if (C.st === 'todo') return !r || !r.c[cycle() - 1];
    if (C.st === 'wrong') return !!r && r.c.some(needRev);
    if (C.st === 'star') return starOn(k);
    return true;
  }
  const shown = (id, q) => passSubj(q) && passSt(id, q);
  function subjCount(id, sk) {
    let n = 0;
    for (const q of questions(id)) if ((!sk || subjK(q) === sk) && passSt(id, q)) n++;
    return n;
  }
  function stCount(id, st) {
    let n = 0;
    for (const q of questions(id)) {
      if (!passSubj(q)) continue;
      const k = key(id, q.no), r = C.q[k];
      if (st === 'all') n++;
      else if (st === 'todo') { if (!r || !r.c[cycle() - 1]) n++; }
      else if (st === 'wrong') { if (r && r.c.some(needRev)) n++; }
      else if (st === 'star') { if (starOn(k)) n++; }
    }
    return n;
  }

  /* ── 화면: 서재 메뉴 ── */
  function libSection() {
    if (!IDX.length) return '';
    const a = allStat();
    const pct = a.total ? Math.round(a.seen / a.total * 100) : 0;
    return `<div class="sec-h cx-sech"><b>📝 과년도 기출</b><span class="rule"></span><span class="subj-pct">${a.seen}/${a.total}</span></div>
    <button class="subj-card cx-entry" data-cx-open="1" aria-label="과년도 기출 22회차 열기">
      <div class="subj-top">
        <span class="subj-no">📝</span>
        <span class="subj-name">과년도 기출</span>
        <span class="subj-pct">푼 ${a.seen}/${a.total}</span>
      </div>
      <div class="mini-bar"><i style="width:${pct}%"></i></div>
      <div class="subj-meta">
        <span>2019~2026 · 22회차 · ${a.total}문제</span>
        <span>${a.ok + a.no + a.maybe ? `정답률 ${a.rate}%` : '아직 안 풀었어요'}</span>
      </div>
    </button>
    <div class="cx-quick">
      <button class="fchip" data-cx-open="1" data-cx-quick="wrong">✕·△ 다시 볼 문제 <span class="badge">${wrongAll()}</span></button>
      <button class="fchip" data-cx-open="1" data-cx-quick="star">★ 별표 <span class="badge">${starAll()}</span></button>
    </div>`;
  }
  function wrongAll() { let n = 0; for (const e of IDX) n += wrongCount(e.id); return n; }
  function starAll() { let n = 0; for (const e of IDX) for (const q of questions(e.id)) if (starOn(key(e.id, q.no))) n++; return n; }

  /* ── 화면: 회차 목록 ── */
  function viewRounds() {
    if (!IDX.length) return `<div class="quiz-sec cxsec"><div class="quiz-empty">과년도 기출 데이터를 불러오지 못했어요. 새로고침해 주세요.</div></div>`;
    const a = allStat();
    const cards = IDX.map(e => {
      const s = roundStat(e.id);
      const pct = s.total ? Math.round(s.seen / s.total * 100) : 0;
      return `<button class="cx-round${s.seen ? ' has' : ''}" data-cx-round="${e.id}">
        <span class="cx-rtop"><b>${esc(e.label)}</b><span class="cx-rpct">${s.seen ? s.rate + '%' : '—'}</span></span>
        <span class="cx-rsub">푼 ${s.seen}/${s.total}${s.no ? ` · ✕${s.no}` : ''}${s.maybe ? ` · △${s.maybe}` : ''}</span>
        <span class="mini-bar"><i style="width:${pct}%"></i></span>
      </button>`;
    }).join('');
    return `<div class="quiz-sec cxsec">
      <div class="quiz-hd"><span class="kh">과년도</span><h2>과년도 기출</h2><span class="cnt">${IDX.length}회차 · ${a.total}문제</span></div>
      <div class="quiz-sub"><span>2019~2026년 ${IDX.length}회차 · 회차를 누르면 그 회차 문제를 풉니다</span></div>
      <div class="cx-stats">
        <div><b>${a.seen}</b><span>푼 문제</span></div>
        <div><b>${a.rate}%</b><span>정답률</span></div>
        <div><b>${a.no + a.maybe}</b><span>다시 볼 문제</span></div>
      </div>
      <div class="cx-grid">${cards}</div>
    </div>`;
  }

  /* ── 화면: 회차 풀이 ── */
  function examTitle() { return C.ex ? labelOf(C.ex) + ' 기출' : '과년도 기출'; }
  function viewExam() {
    if (!existsEx(C.ex)) return viewRounds();
    const id = C.ex, s = roundStat(id);
    const cycSeg = [1, 2, 3, 4, 5].map(i => `<button data-cx-cy="${i}" class="${cycle() === i ? 'on' : ''}">${i}싸이클</button>`).join('');
    const subjChips = [{ k: 0, n: '전체' }].concat(SUBJ).map(x =>
      `<button class="fchip${C.subj === x.k ? ' on' : ''}" data-cx-subj="${x.k}">${esc(x.n)}<span class="badge">${subjCount(id, x.k)}</span></button>`).join('');
    const stChips = [['all', '전체'], ['todo', '안 푼 문제'], ['wrong', '✕·△ 다시 볼 문제'], ['star', '★ 별표']].map(([k, n]) =>
      `<button class="fchip${C.st === k ? ' on' : ''}" data-cx-st="${k}">${n}<span class="badge">${stCount(id, k)}</span></button>`).join('');
    const i = IDX.findIndex(e => e.id === id);
    const prev = IDX[i + 1], next = IDX[i - 1];
    return `<div class="quiz-sec cxsec">
      <div class="quiz-hd">
        <span class="kh">과년도</span><h2>${esc(labelOf(id))}</h2><span class="cnt">${s.total}문제</span>
      </div>
      <div class="quiz-sub">
        <span id="cxSum">${sumText(s)}</span>
        <button class="hbtn" data-cx-close="1">회차 목록</button>
      </div>
      <div class="cx-fbar">
        <div class="cyclebar cx-cyclebar">
          <span class="cbl">학습 싸이클</span>
          <div class="seg cycseg cx-cycseg">${cycSeg}</div>
        </div>
        <div class="filters" id="cxSubj">${subjChips}</div>
        <div class="filters" id="cxStat">${stChips}</div>
      </div>
      ${CYC_LEGEND}
      <div id="cxlist" class="qgrid"></div>
      <div class="cx-nav">
        ${prev ? `<button class="btn sm" data-cx-round="${prev.id}">‹ ${esc(prev.label)}</button>` : '<span></span>'}
        <button class="btn sm" data-cx-close="1">회차 목록</button>
        ${next ? `<button class="btn sm" data-cx-round="${next.id}">${esc(next.label)} ›</button>` : '<span></span>'}
      </div>
    </div>`;
  }

  /* ── 문제 카드 ── */
  function card(idq, q) {
    const k = key(idq, q.no);
    const r = recOf(k) || blankRec();
    const cl = cycle() - 1;
    const sel = r.sels[cl] || 0, solved = sel > 0;
    const cyc = r.c.map((v, i) =>
      `<button type="button" data-cx-cyc="${i + 1}" class="${cycCls(v)}" aria-label="${i + 1}싸이클 ${cycWord(v)}">${cycMark(v)}</button>`).join('');
    const cycLabels = r.c.map((_, i) => `<span>${i + 1}싸이클</span>`).join('');
    const chs = q.ch.map((c, i) => {
      const n = i + 1, isSel = sel === n, isAns = q.ans === n;
      let cls = '';
      if (solved && isAns) cls = 'correct';
      else if (solved && isSel) cls = 'wrong';
      return `<li data-cx-ch="${n}" class="${cls}"><span class="no">${CN[i]}</span><span class="tx">${c}</span></li>`;
    }).join('');
    const num = pad3(q.no);
    const memo = memoOf(k);
    return `<article class="qcard cxq${solved ? ' answered' : ''}" id="q-${k}" data-qid="${k}" data-cx-card="${k}">
      <div class="qhead">
        <div class="qno">${num.slice(0, -1)}<em>${num.slice(-1)}</em></div>
        <div class="mid">
          <div class="src">${esc(labelOf(idq))} · ${esc(subjName(subjK(q)))}</div>
        </div>
        <div class="hd-check">
          <div class="lab">회독</div>
          <div class="cyc">${cyc}</div>
          <div class="cyc-labels">${cycLabels}</div>
        </div>
      </div>
      <div class="qtext">${q.q}</div>
      <ul class="chs">${chs}</ul>
      <div class="actrow">
        <button class="solbtn" data-cx-sol="1" aria-expanded="false"><span>풀이</span><span>▾</span></button>
        <button class="star${starOn(k) ? ' on' : ''}" data-cx-star="1" aria-label="별표">${starOn(k) ? '★' : '☆'}</button>
        ${solved ? `<span class="verdict ${sel === q.ans ? 'ok' : 'no'}">${sel === q.ans ? '정답' : '오답'}</span>` : ''}
      </div>
      <div class="qbody">
        <div class="sol" hidden>
          <div class="ansbar"><span class="al">정답</span><span class="an">${CN[q.ans - 1] || ''}</span></div>
          <div class="cx-exp">${q.e || ''}</div>
          ${q.tip ? `<div class="cx-tip"><b>꿀팁</b><span>${q.tip}</span></div>` : ''}
        </div>
        <div class="cx-memo">
          <span class="lb">메모</span>
          <input type="text" data-cx-memo="${k}" value="${esc(memo)}" placeholder="한 줄 메모 (선택)" maxlength="200" autocomplete="off" enterkeyhint="done">
        </div>
      </div>
    </article>`;
  }

  function renderList() {
    const box = document.getElementById('cxlist');
    if (!box) return;
    const id = C.ex;
    const qs = questions(id).filter(q => shown(id, q));
    if (!qs.length) {
      box.innerHTML = `<div class="quiz-empty">${C.st === 'all' && !C.subj ? '이 회차에는 문제가 없어요.' : '이 필터에 해당하는 문제가 없어요.'}</div>`;
      return;
    }
    box.innerHTML = qs.map(q => card(id, q)).join('');
  }

  /* 카드 한 장만 다시 그려 스크롤·펼친 풀이를 지킨다 */
  function refresh(cardEl, q, openSol) {
    const k = cardEl.dataset.cxCard;
    const r = recOf(k) || blankRec();
    const cl = cycle() - 1, sel = r.sels[cl] || 0, solved = sel > 0;
    cardEl.classList.toggle('answered', solved);
    cardEl.querySelectorAll('.chs li').forEach(li => {
      const n = parseInt(li.dataset.cxCh, 10);
      li.classList.toggle('correct', solved && n === q.ans);
      li.classList.toggle('wrong', solved && n === sel && n !== q.ans);
    });
    r.c.forEach((v, i) => {
      const b = cardEl.querySelectorAll('.cyc button')[i];
      if (!b) return;
      b.className = cycCls(v);
      b.textContent = cycMark(v);
      b.setAttribute('aria-label', `${i + 1}싸이클 ${cycWord(v)}`);
    });
    const act = cardEl.querySelector('.actrow');
    let vd = act.querySelector('.verdict');
    if (solved) {
      if (!vd) { vd = document.createElement('span'); act.appendChild(vd); }
      vd.className = 'verdict ' + (sel === q.ans ? 'ok' : 'no');
      vd.textContent = sel === q.ans ? '정답' : '오답';
    } else if (vd) vd.remove();
    if (openSol) {
      const box = cardEl.querySelector('.sol'), sb = cardEl.querySelector('.solbtn');
      if (box) box.hidden = false;
      if (sb) { sb.classList.add('on'); sb.setAttribute('aria-expanded', 'true'); const sp = sb.querySelector('span'); if (sp) sp.textContent = '풀이 접기'; }
    }
    const sbtn = cardEl.querySelector('.star');
    if (sbtn) { sbtn.classList.toggle('on', starOn(k)); sbtn.textContent = starOn(k) ? '★' : '☆'; }
    counts();
  }
  const sumText = s => `푼 ${s.seen}/${s.total} · 정답률 ${s.rate}% · ✕${s.no} △${s.maybe}`;
  function counts() {
    const id = C.ex;
    const sum = document.getElementById('cxSum');
    if (sum) sum.textContent = sumText(roundStat(id));
    document.querySelectorAll('#cxSubj [data-cx-subj]').forEach(b => {
      const bd = b.querySelector('.badge');
      if (bd) bd.textContent = subjCount(id, parseInt(b.dataset.cxSubj, 10) || 0);
    });
    document.querySelectorAll('#cxStat [data-cx-st]').forEach(b => {
      const bd = b.querySelector('.badge');
      if (bd) bd.textContent = stCount(id, b.dataset.cxSt);
    });
  }

  /* ── 오답노트: 치트키 / 과년도 / 함께 ── */
  const wrongScope = () => C.scope || 'ck';
  function wrongTabs() {
    const sc = wrongScope();
    return `<div class="cx-wtabs" role="group" aria-label="오답 범위">
      <button class="${sc === 'ck' ? 'on' : ''}" data-cx-ws="ck">전기치트키</button>
      <button class="${sc === 'cbt' ? 'on' : ''}" data-cx-ws="cbt">과년도 기출 <em>${IDX.length ? wrongAll() : 0}</em></button>
      <button class="${sc === 'both' ? 'on' : ''}" data-cx-ws="both">함께 보기</button>
    </div>`;
  }
  function pickWrong(st) {
    const out = [];
    for (const e of IDX) for (const q of questions(e.id)) {
      const k = key(e.id, q.no), r = C.q[k];
      if (st === 'star') { if (starOn(k)) out.push([e.id, q]); continue; }
      if (st === 'todo') { if (!r || !r.c[cycle() - 1]) out.push([e.id, q]); continue; }
      if (r && r.c.some(needRev)) out.push([e.id, q]);
    }
    return out;
  }
  function wrongBody() {
    if (!IDX.length) return '';
    const rows = pickWrong(C.wf);
    const chips = [['wrong', '✕·△ 다시 볼 문제'], ['todo', '안 푼 문제'], ['star', '★ 별표']].map(([k, n]) =>
      `<button class="fchip${C.wf === k ? ' on' : ''}" data-cx-wf="${k}">${n}<span class="badge">${pickWrong(k).length}</span></button>`).join('');
    let body = '';
    if (!rows.length) body = `<div class="quiz-empty">${C.wf === 'wrong' ? '과년도 기출에 아직 틀린·애매한 문제가 없어요.' : '해당하는 문제가 없어요.'}</div>`;
    else {
      let lastEx = null;
      for (const [id, q] of rows) {
        if (id !== lastEx) {
          body += `<div class="sec-h"><b>${esc(labelOf(id))}</b><span class="rule"></span><span class="subj-pct">${roundStat(id).total}</span></div>`;
          lastEx = id;
        }
        body += card(id, q);
      }
    }
    return `<div class="cx-wrong cxsec"><div class="filters" id="cxWf">${chips}</div>${CYC_LEGEND}${body}</div>`;
  }
  const wrongTotal = () => pickWrong(C.wf).length;
  function wrongView() {
    const rows = pickWrong(C.wf);
    return `<div class="quiz-sec cxsec">
      <div class="quiz-hd"><span class="kh">오답</span><h2>과년도 기출 오답</h2><span class="cnt">${rows.length}문제</span></div>
      <div class="quiz-sub"><span>22회차에서 틀린 문제(✕)와 애매한 문제(△)를 모았어요.</span></div>
      ${wrongTabs()}
      ${wrongBody()}
    </div>`;
  }

  /* ── 이동 ── */
  function setView(v) { if (H.setView) H.setView(v); else H.render(); }
  function openRounds() { setView('cbt'); }
  function openExam(id) {
    if (!existsEx(id)) return;
    C.ex = id;
    if (H.setView) H.setView('ex'); else H.render();
    setTimeout(() => { const c = document.getElementById('stage'); if (c) window.scrollTo(0, 0); }, 0);
  }

  /* ── 이어보기 (choi_ebook_pos.json) ── */
  function snapshot() {
    if (!existsEx(C.ex)) return null;
    return { ex: C.ex };
  }
  function canResume(v) {
    if (v === 'cbt') return IDX.length > 0 && existsEx(C.ex);
    if (v === 'ex') return IDX.length > 0 && existsEx(C.ex);
    return false;
  }
  function applyPos(o) {
    const id = o.ex;
    if (!id || !existsEx(id)) return null;
    C.ex = id;
    if (o.cxSubj != null) { const n = parseInt(o.cxSubj, 10) || 0; C.subj = SUBJ.some(s => s.k === n) ? n : 0; }
    if (o.cxSt) C.st = o.cxSt;
    saveLocal();
    if (o.view === 'cbt') return { msg: `${labelOf(id)}부터 이어서 봅니다` };
    return { msg: `${labelOf(id)}${o.qid ? ' 그 문제부터' : '부터'} 이어서 봅니다` };
  }

  /* ── 이벤트 (한 번만 붙이고 화면이 바뀌어도 그대로 쓴다) ── */
  function closest(el, sel) { return el && el.closest ? el.closest(sel) : null; }
  function bind() {
    document.addEventListener('click', ev => {
      const t = ev.target;
      if (!t || !t.closest) return;

      /* 서재 메뉴 · 회차 열기 */
      const op = closest(t, '[data-cx-open]');
      if (op) {
        ev.preventDefault();
        if (op.dataset.cxQuick === 'wrong') { C.scope = 'cbt'; C.wf = 'wrong'; saveLocal(); if (H.setView) H.setView('wrong'); else H.render(); }
        else if (op.dataset.cxQuick === 'star') { C.scope = 'cbt'; C.wf = 'star'; saveLocal(); if (H.setView) H.setView('wrong'); else H.render(); }
        else openRounds();
        return;
      }
      const rd = closest(t, '[data-cx-round]');
      if (rd) { ev.preventDefault(); openExam(rd.dataset.cxRound); return; }
      const cl = closest(t, '[data-cx-close]');
      if (cl) { ev.preventDefault(); openRounds(); return; }
      const ws = closest(t, '[data-cx-ws]');
      if (ws) { ev.preventDefault(); C.scope = ws.dataset.cxWs; saveLocal(); H.render(); return; }
      const wf = closest(t, '[data-cx-wf]');
      if (wf) {
        ev.preventDefault(); C.wf = wf.dataset.cxWf; saveLocal();
        if (wrongScope() === 'cbt') H.render();
        else {
          document.querySelectorAll('#cxWf .fchip').forEach(b => b.classList.toggle('on', b === wf));
          const wrap = document.querySelector('.cx-wrong');
          if (wrap) {
            const html = wrongBody();
            const tmp = document.createElement('div'); tmp.innerHTML = html;
            wrap.innerHTML = tmp.firstElementChild.innerHTML;
          }
        }
        return;
      }
      const sj = closest(t, '[data-cx-subj]');
      if (sj) {
        ev.preventDefault();
        C.subj = parseInt(sj.dataset.cxSubj, 10) || 0; saveLocal();
        document.querySelectorAll('#cxSubj .fchip').forEach(b => b.classList.toggle('on', b === sj));
        renderList(); counts(); return;
      }
      const stb = closest(t, '[data-cx-st]');
      if (stb) {
        ev.preventDefault();
        C.st = stb.dataset.cxSt; saveLocal();
        document.querySelectorAll('#cxStat .fchip').forEach(b => b.classList.toggle('on', b === stb));
        renderList(); counts(); return;
      }
      const cyb = closest(t, '[data-cx-cy]');
      if (cyb) {
        ev.preventDefault();
        H.setCycle(parseInt(cyb.dataset.cxCy, 10));
        document.querySelectorAll('.cx-cycseg button').forEach(b => b.classList.toggle('on', b === cyb));
        renderList(); counts();
        H.toast(`${cycle()}싸이클로 기록합니다`);
        return;
      }

      /* 카드 안 */
      const cardEl = closest(t, '[data-cx-card]');
      if (!cardEl) return;
      const k = cardEl.dataset.cxCard;
      const [id, noS] = k.split('_');
      const q = questions(id).find(x => String(x.no) === noS);
      if (!q) return;

      const chb = closest(t, '[data-cx-ch]');
      if (chb) {
        const pick = parseInt(chb.dataset.cxCh, 10);
        const r = C.q[k] || (C.q[k] = blankRec());
        normRec(r);
        const i = cycle() - 1;
        r.sels[i] = pick;
        r.c[i] = pick === q.ans ? 1 : 2;
        r.sel = pick; r.seen = 1; r.ts = Date.now();
        save();
        refresh(cardEl, q, true);
        return;
      }
      const cb = closest(t, '[data-cx-cyc]');
      if (cb) {
        ev.preventDefault();
        const i = parseInt(cb.dataset.cxCyc, 10) - 1;
        const r = C.q[k] || (C.q[k] = blankRec());
        normRec(r);
        r.c[i] = cycNext(r.c[i]);
        r.ts = Date.now();
        save();
        refresh(cardEl, q, false);
        return;
      }
      const sb = closest(t, '[data-cx-sol]');
      if (sb) {
        ev.preventDefault();
        const box = cardEl.querySelector('.sol');
        const open = box.hidden;
        box.hidden = !open;
        sb.classList.toggle('on', open);
        sb.setAttribute('aria-expanded', String(open));
        const sp = sb.querySelector('span'); if (sp) sp.textContent = open ? '풀이 접기' : '풀이';
        return;
      }
      const stb2 = closest(t, '[data-cx-star]');
      if (stb2) {
        ev.preventDefault();
        if (starOn(k)) { delete C.stars[k]; C.del['s:' + k] = Date.now(); }
        else { C.stars[k] = Date.now(); delete C.del['s:' + k]; }
        save();
        stb2.classList.toggle('on', starOn(k));
        stb2.textContent = starOn(k) ? '★' : '☆';
        return;
      }
    });

    /* 한 줄 메모 — 입력하는 동안 저장만 하고 화면은 다시 그리지 않는다 */
    document.addEventListener('input', ev => {
      const t = ev.target;
      if (!t || !t.dataset || !t.dataset.cxMemo) return;
      const k = t.dataset.cxMemo;
      const v = String(t.value || '').slice(0, 200);
      if (v) { C.memo[k] = { t: v, ts: Date.now() }; delete C.del['m:' + k]; }
      else { delete C.memo[k]; C.del['m:' + k] = Date.now(); }
      memoEdit[k] = Date.now();
      setTimeout(() => { delete memoEdit[k]; }, 4000);
      save();
    });
  }

  /* ── 시작 ── */
  function init(hooks) {
    if (ready) return;
    ready = true;
    H = Object.assign(H, hooks || {});
    if (H.store === 'memory') store = 'memory';
    load();
    bind();
    syncPull();
    setInterval(() => { if (document.visibilityState === 'visible') syncPull(); }, 120000);
  }
  function after() {
    if (H.view && H.view() === 'ex') renderList();
  }

  /* 잠글 때(공용 PC) — 메모리의 회독·별표·메모·보던 회차를 모두 지운다.
     서버(choi_cbt.json)에는 이미 저장돼 있으므로 다음에 풀면 그대로 이어진다. */
  function wipe() {
    C.ex = ''; C.subj = 0; C.st = 'all'; C.wf = 'wrong'; C.scope = 'ck';
    C.q = {}; C.stars = {}; C.memo = {}; C.del = {}; memoEdit = {};
    clearTimeout(saveTimer); clearTimeout(syncTimer);
    if (store !== 'memory') { try { localStorage.removeItem(LS); } catch (e) { } }
  }

  return {
    init, after, libSection, viewRounds, viewExam, examTitle,
    wrongScope, wrongTabs, wrongView, wrongBody, wrongTotal,
    snapshot, canResume, applyPos, openRounds, openExam, wipe,
    kind: 'cbt'
  };
})();
