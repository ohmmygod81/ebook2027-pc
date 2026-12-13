/* 유튜브 같이 보기 — 오른쪽 영상 칸
   ① 과목·장·치트키·PART에 맞는 2027 개정판 강의로 **자동 연동**(yt-map.js의 영상 ID·시작 초)
   ② 영상 위 `직접 입력` 토글로 원하는 유튜브 주소를 직접 붙여넣어 재생
   - 같은 영상·같은 구간에 머무는 동안(책 1~2장 넘김)은 iframe을 다시 만들지 않는다.
   - 장/치트키가 바뀌거나 목차에서 치트키를 직접 누를 때만 그 시작 시간으로 옮긴다. */
(function () {
  const KEY = 'ebook2027.yt.url';
  const MODE_KEY = 'ebook2027.yt.mode';
  const WKEY = 'ebook2027.yt.width';
  const $ = id => document.getElementById(id);
  const MAP = window.YTMAP || {};
  const pad2 = n => String(n).padStart(2, '0');

  const get = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };

  /* ── 주소 해석 ── */
  function embed(text) {
    let u;
    try { u = new URL(/^https?:/i.test(text) ? text : 'https://' + text); } catch (e) { return null; }
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = '';
    if (host === 'youtu.be') id = u.pathname.slice(1);
    else if (host === 'youtube.com') id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/) || [])[1] || '';
    else return null;
    if (id === 'videoseries') id = '';
    const list = u.searchParams.get('list');
    if (!/^[\w-]{11}$/.test(id)) id = '';
    if (!id && !list) return null;
    const q = new URLSearchParams();
    if (list) q.set('list', list);
    const t = String(u.searchParams.get('t') || u.searchParams.get('start') || '').match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    if (t) { const sec = (+t[1] || 0) * 3600 + (+t[2] || 0) * 60 + (+t[3] || 0); if (sec) q.set('start', sec); }
    return { src: 'https://www.youtube.com/embed/' + (id || 'videoseries') + '?' + q, url: u.href };
  }

  /* ── 영상 넣기 ── */
  let shownSrc = '';                     /* 지금 iframe에 걸려 있는 주소(같으면 다시 만들지 않는다) */
  function mount(src, url, force) {
    if (src === shownSrc && !force) return false;
    const f = document.createElement('iframe');
    f.src = src;
    f.title = '유튜브 영상';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    $('ytBox').replaceChildren(f);
    shownSrc = src;
    const link = $('ytOpen');
    link.href = url; link.hidden = false;
    return true;
  }
  function play(text) {
    const v = embed(String(text || '').trim());
    if (!v) { toast('유튜브 영상 주소가 아니에요'); return; }
    setMode('manual', true);
    mount(v.src + (v.src.indexOf('?') < 0 ? '?' : '&') + 'autoplay=1', v.url, true);
    save(KEY, v.url);
    $('ytUrl').value = v.url;
  }

  /* ── 자동 연동 ── */
  let mode = 'auto';
  try { mode = localStorage.getItem(MODE_KEY) === 'manual' ? 'manual' : 'auto'; } catch (e) { }
  let autoLabel = '';

  function setLabel(txt, hint) {
    const el = $('ytAuto');
    if (!el) return;
    el.textContent = txt;
    el.title = hint || txt;
    el.classList.toggle('idle', !txt || txt.indexOf('⚡') !== 0);
  }

  function state() { try { return window.ebookYtState ? window.ebookYtState() : null; } catch (e) { return null; } }

  /* 지금 보는 위치 → { vid, sec, label } */
  function target(st) {
    if (!st || !st.subj || !MAP[st.subj]) return null;
    const m = MAP[st.subj];
    const pick = (obj, k) => (obj && k != null && obj[String(k)] != null ? obj[String(k)] : null);
    let sec = null, what = '';
    let k = pick(m.keys, st.key);
    if (k != null) { sec = k; what = st.keyTitle ? `CheatKey ${pad2(st.key)} ${st.keyTitle}` : `CheatKey ${pad2(st.key)}`; }
    if (sec == null) {
      k = pick(m.parts, st.part);
      if (k != null) { sec = k; what = st.partTitle ? `PART ${pad2(st.part)} ${st.partTitle}` : `PART ${pad2(st.part)}`; }
    }
    if (sec == null) {
      k = pick(m.chs, st.ch);
      if (k != null) { sec = k; what = st.chTitle ? `Ch ${pad2(st.ch)} ${st.chTitle}` : `Ch ${pad2(st.ch)}`; }
    }
    if (sec == null) {                      /* 표지·간지 — 그 과목 첫 강의부터 */
      const all = Object.values(m.parts || {});
      if (!all.length) return null;
      sec = Math.min.apply(null, all);
      what = '강의 처음';
    }
    return { vid: m.vid, sec, label: `${m.name} · ${what}` };
  }

  function sync(force) {
    if (!window.ytOn) return;
    if (mode === 'manual') return;
    const st = state();
    /* 책 속 기출을 푸는 동안에는 보던 강의를 그대로 둔다(문제 풀다 영상이 끊기지 않게) */
    if (st && st.hold && !force && shownSrc) {
      autoLabel = `${st.name} PART ${pad2(st.part || 0)} 기출${st.partTitle ? ' · ' + st.partTitle : ''}`;
      setLabel('⚡ 자동 연동 · ' + autoLabel, '기출을 푸는 동안에는 보던 강의가 그대로 이어집니다');
      return;
    }
    const t = target(st);
    if (!t) { setLabel('⚡ 자동 연동 · 목차에서 과목·치트키를 고르면 그 강의로 이동합니다'); return; }
    const src = `https://www.youtube.com/embed/${t.vid}?start=${t.sec}&autoplay=1`;
    autoLabel = t.label;
    setLabel('⚡ 자동 연동 · ' + t.label, '지금 보는 과목·치트키의 강의 구간으로 계속 자동 이동합니다');
    if (!force && src === shownSrc) return;      /* 같은 구간이면 재생을 끊지 않는다 */
    mount(src, `https://www.youtube.com/watch?v=${t.vid}&t=${t.sec}s`, force);
  }
  window.ebookYtSync = sync;

  /* ── 자동 / 직접 입력 ── */
  function paintMode() {
    const form = $('ytForm'), b = $('ytModeBtn');
    if (form) form.hidden = mode !== 'manual';
    if (b) {
      b.textContent = mode === 'manual' ? '자동 연동' : '직접 입력';
      b.title = mode === 'manual' ? '보고 있는 과목·치트키 강의로 자동 연동' : '유튜브 주소를 직접 붙여넣어 재생';
      b.setAttribute('aria-pressed', mode === 'manual' ? 'true' : 'false');
      b.classList.toggle('on', mode === 'manual');
    }
    if (mode === 'auto') setLabel(autoLabel ? '⚡ 자동 연동 · ' + autoLabel : '⚡ 자동 연동');
    else setLabel('✎ 직접 입력 · 주소를 붙여넣고 재생을 누르세요');
  }
  function setMode(m, quiet) {
    mode = m === 'manual' ? 'manual' : 'auto';
    save(MODE_KEY, mode);
    paintMode();
    if (mode === 'auto') {
      shownSrc = '';                       /* 자동으로 되돌릴 때는 그 구간부터 다시 */
      if (!quiet) sync(true);
    } else if (!quiet) {
      const inp = $('ytUrl');
      if (inp) { inp.value = get(); inp.focus(); inp.select(); }
    }
  }

  /* ── 칸 열기 / 닫기 ── */
  function toggle() {
    window.ytOn = !window.ytOn;
    $('ytPane').hidden = !window.ytOn;
    $('ytGrip').hidden = !window.ytOn;
    document.body.classList.toggle('yt-on', window.ytOn);
    $('ytBtn').classList.toggle('on', window.ytOn);
    $('ytBtn').setAttribute('aria-pressed', String(window.ytOn));
    if (window.ytOn) {
      $('ytWarn').hidden = location.protocol !== 'file:';
      $('ytUrl').value = get();
      paintMode();
      sync(true);
    } else {
      /* 닫으면 소리도 끈다 */
      shownSrc = '';
      $('ytBox').textContent = mode === 'manual' ? '주소를 붙여넣고 재생을 눌러 주세요' : '과목·치트키를 고르면 그 강의가 열립니다';
      $('ytOpen').hidden = true;
    }
    /* 영상 칸이 차지한 폭만큼 교재가 좁아졌으니 지금 폭에 맞는 쪽 수(1·2·3)로 맞춘다 */
    if (window.ebookSpreadSync) window.ebookSpreadSync(true);
    render();
  }
  $('ytBtn').onclick = toggle;

  /* ── 경계선 끌기: 영상 칸 25~60% ── */
  const grip = $('ytGrip');
  let pct = 40;
  function setW(v) { pct = Math.min(60, Math.max(25, v)); document.documentElement.style.setProperty('--ytw', pct + 'vw'); }
  function done() {
    if (!grip.classList.contains('drag')) return;
    grip.classList.remove('drag'); document.body.classList.remove('yt-drag');
    save(WKEY, pct);
    window.dispatchEvent(new Event('resize'));           /* 교재를 새 폭에 맞춰 다시 그린다 */
  }
  try { setW(parseFloat(localStorage.getItem(WKEY)) || 40); } catch (e) { setW(40); }
  grip.onpointerdown = e => { e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('drag'); document.body.classList.add('yt-drag'); };
  grip.onpointermove = e => { if (grip.classList.contains('drag')) setW((window.innerWidth - e.clientX) / window.innerWidth * 100); };
  grip.onpointerup = grip.onpointercancel = done;
  grip.ondblclick = () => { grip.classList.add('drag'); setW(40); done(); };

  $('ytForm').onsubmit = e => { e.preventDefault(); play($('ytUrl').value); };
  $('ytModeBtn').onclick = () => setMode(mode === 'auto' ? 'manual' : 'auto');
  paintMode();
})();
