(function () {
  const KEY = 'ebook2027.yt.url';
  const $ = id => document.getElementById(id);
  const get = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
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
  function play(text) {
    const v = embed(text.trim());
    if (!v) { toast('유튜브 영상 주소가 아니에요'); return; }
    const f = document.createElement('iframe');
    f.src = v.src;
    f.title = '유튜브 영상';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    $('ytBox').replaceChildren(f);
    $('ytOpen').href = v.url; $('ytOpen').hidden = false;
    try { localStorage.setItem(KEY, v.url); } catch (e) { }
  }
  function toggle() {
    window.ytOn = !window.ytOn;
    $('ytPane').hidden = !window.ytOn;
    $('ytGrip').hidden = !window.ytOn;
    document.body.classList.toggle('yt-on', window.ytOn);
    $('ytBtn').classList.toggle('on', window.ytOn);
    $('ytBtn').setAttribute('aria-pressed', String(window.ytOn));
    if (window.ytOn) { $('ytWarn').hidden = location.protocol !== 'file:'; $('ytUrl').value = get(); }
    else { $('ytBox').textContent = '영상 주소를 넣고 재생을 눌러 주세요'; $('ytOpen').hidden = true; }  /* 닫으면 소리도 끈다 */
    /* 영상 칸이 차지한 폭만큼 교재가 좁아졌으니 지금 폭에 맞는 쪽 수(1·2·3)로 맞춘다 */
    if (window.ebookSpreadSync) window.ebookSpreadSync(true);
    render();
  }
  $('ytBtn').onclick = toggle;
  /* 경계선 끌기: 영상 칸 25~60% */
  const WKEY = 'ebook2027.yt.width';
  const grip = $('ytGrip');
  let pct = 40;
  function setW(v) { pct = Math.min(60, Math.max(25, v)); document.documentElement.style.setProperty('--ytw', pct + 'vw'); }
  function done() {
    if (!grip.classList.contains('drag')) return;
    grip.classList.remove('drag'); document.body.classList.remove('yt-drag');
    try { localStorage.setItem(WKEY, pct); } catch (e) { }
    window.dispatchEvent(new Event('resize'));           /* 교재를 새 폭에 맞춰 다시 그린다 */
  }
  try { setW(parseFloat(localStorage.getItem(WKEY)) || 40); } catch (e) { setW(40); }
  grip.onpointerdown = e => { e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('drag'); document.body.classList.add('yt-drag'); };
  grip.onpointermove = e => { if (grip.classList.contains('drag')) setW((window.innerWidth - e.clientX) / window.innerWidth * 100); };
  grip.onpointerup = grip.onpointercancel = done;
  grip.ondblclick = () => { grip.classList.add('drag'); setW(40); done(); };
  $('ytForm').onsubmit = e => { e.preventDefault(); play($('ytUrl').value); };
})();