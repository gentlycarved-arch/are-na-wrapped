// Are.na Wrapped: reads one person's public channels through the Are.na v3 API
// and turns the blocks they connected this year into a story.
(() => {
  const API = 'https://api.are.na/v3';
  const params = new URLSearchParams(location.search);
  const NOW_YEAR = new Date().getFullYear();
  const FIRST_YEAR = 2011; // Are.na's oldest channels start here
  let YEAR = Math.min(NOW_YEAR, Math.max(FIRST_YEAR, parseInt(params.get('year'), 10) || NOW_YEAR));
  const $ = (id) => document.getElementById(id);
  // the year in the title is a dropdown: pick any year back to the start of Are.na
  // before signing in we don't know when someone joined, so the year is plain text
  let minYear = null, isBusy = false;
  const yearOptions = () => Array.from({ length: NOW_YEAR - minYear + 1 }, (_, i) => NOW_YEAR - i)
    .map((y) => `<option value="${y}"${y === YEAR ? ' selected' : ''}>${y}</option>`).join('');
  const yearPicker = () => (minYear && minYear < NOW_YEAR
    ? `<select class="year-pick" aria-label="Year">${yearOptions()}</select>`
    : `<b>${YEAR}</b>`);
  const yearSlot = () => `<span class="year-slot">${yearPicker()}</span>`;
  $('year-label').outerHTML = yearSlot();
  function refreshYears() {
    document.querySelectorAll('.year-slot').forEach((el) => { el.innerHTML = yearPicker(); });
    document.querySelectorAll('.year-pick').forEach((el) => { el.disabled = isBusy; });
  }
  function setYear(y) {
    YEAR = Number(y);
    document.querySelectorAll('.year-pick').forEach((el) => { el.value = YEAR; });
    const q = new URLSearchParams(location.search);
    if (YEAR === NOW_YEAR) q.delete('year'); else q.set('year', YEAR);
    history.replaceState(null, '', q.toString() ? `?${q}` : location.pathname);
  }
  document.addEventListener('change', (e) => {
    if (!e.target.matches('.year-pick')) return;
    setYear(e.target.value);
    // already looking at someone's year: read the new one for them
    if (who && !$('story').hidden) run(who.slug);
  });

  // ---------- small helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const plural = (n, one, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // days since Jan 1 of the chosen year, by calendar date so clock changes don't shift it
  const dayIndex = (d) => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(YEAR, 0, 1)) / 864e5);
  const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const longDate = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const clock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase().replace(' ', '');
  const hourName = (h) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : h < 12 ? `${h}am` : `${h - 12}pm`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tryStore = (fn) => { try { return fn(); } catch { return null; } };

  // ---------- signing in with Are.na, for private channels ----------
  // OAuth with PKCE, read-only, no server: the token lives in this tab's sessionStorage and only ever goes to api.are.na.
  // Registered at are.na/oauth/applications with the redirect URI https://are-na-wrapped.com/ (so it only works on the live site).
  // A client id isn't secret; there is no client secret in here and none is needed.
  const CLIENT_ID = 'TXO-Xz3D-ECJCUcE4nRiT_dHAx9lACEp2wiVu1oTPGU';
  const REDIRECT = location.origin + location.pathname;
  let token = tryStore(() => sessionStorage.getItem('aw:token'));
  let me = tryStore(() => JSON.parse(sessionStorage.getItem('aw:me')));
  let authed = false; // true only while reading the signed-in person's own year
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function signIn() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem('aw:pkce', JSON.stringify({ verifier, state, year: YEAR }));
    location.href = `https://www.are.na/oauth/authorize?${new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', scope: 'read', state, code_challenge: challenge, code_challenge_method: 'S256' })}`;
  }
  async function finishSignIn(code, state) {
    const saved = tryStore(() => JSON.parse(sessionStorage.getItem('aw:pkce')));
    tryStore(() => sessionStorage.removeItem('aw:pkce'));
    history.replaceState(null, '', location.pathname);
    if (!saved || saved.state !== state) throw new Error('The sign-in didn\'t match up. Try again.');
    if (saved.year) setYear(saved.year);
    const r = await fetch(`${API}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT_ID, code, redirect_uri: REDIRECT, code_verifier: saved.verifier }),
    });
    if (!r.ok) throw new Error(`Are.na didn't accept the sign-in (${r.status}).`);
    token = (await r.json()).access_token;
    authed = true;
    const u = await api('/me');
    me = { slug: u.slug, name: u.name, joined: u.created_at };
    tryStore(() => { sessionStorage.setItem('aw:token', token); sessionStorage.setItem('aw:me', JSON.stringify(me)); });
  }
  function signOut() {
    tryStore(() => { Object.keys(sessionStorage).filter((k) => k.startsWith('aw:') || k.startsWith('arena-wrapped:')).forEach((k) => sessionStorage.removeItem(k)); });
    token = null; me = null; authed = false;
    showSignIn();
  }
  function showSignIn() {
    $('signin-btn').hidden = !!me;
    $('signed-in').hidden = !me;
    if (me) $('me-name').textContent = me.name || me.slug;
    minYear = me && me.joined ? Math.max(FIRST_YEAR, new Date(me.joined).getFullYear()) : null;
    if (minYear && YEAR < minYear) setYear(minYear);
    if (!me && YEAR !== NOW_YEAR) setYear(NOW_YEAR);
    refreshYears();
  }
  const busy = (on) => {
    isBusy = on;
    ['signin-btn', 'see-mine'].forEach((id) => { $(id).disabled = on; });
    document.querySelectorAll('.year-pick').forEach((el) => { el.disabled = on; });
  };

  // ---------- the API, paced to Are.na's guest limit (30 a minute) ----------
  let waitUntil = 0, rateLimit = 30;
  async function api(path, query = {}) {
    const url = new URL(API + path);
    Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
    for (let attempt = 0; attempt < 6; attempt++) {
      const now = Date.now();
      if (waitUntil > now) await countdown(waitUntil - now);
      let r;
      try { r = await fetch(url, authed && token ? { headers: { Authorization: `Bearer ${token}` } } : undefined); }
      catch { waitUntil = Date.now() + 5000 * (attempt + 1); continue; } // dropped connection, or a limit reply without CORS
      const left = Number(r.headers.get('X-RateLimit-Remaining'));
      rateLimit = Number(r.headers.get('X-RateLimit-Limit')) || rateLimit;
      const reset = Number(r.headers.get('X-RateLimit-Reset'));
      if (r.status === 429) {
        const after = Number(r.headers.get('Retry-After')) || 20;
        waitUntil = Date.now() + after * 1000 + 300;
        continue;
      }
      if (!Number.isNaN(left) && left <= 1 && reset) waitUntil = Math.max(waitUntil, reset * 1000 + 400);
      if (r.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
      if (r.status === 401 && authed) throw Object.assign(new Error('signed out'), { status: 401 });
      if (r.status >= 500 && attempt < 3) { waitUntil = Date.now() + 2000 * (attempt + 1); continue; }
      if (!r.ok) throw new Error(`Are.na answered ${r.status}`);
      return r.json();
    }
    throw new Error('Are.na kept saying slow down. Try again in a minute.');
  }
  async function countdown(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = Math.ceil((end - Date.now()) / 1000);
      $('load-wait').textContent = `Are.na asks us to take it slowly. Waiting ${s}s.`;
      await sleep(Math.min(1000, end - Date.now()));
    }
    $('load-wait').textContent = '';
  }
  async function allPages(path, query, onPage) {
    for (let page = 1; ; page++) {
      const r = await api(path, { ...query, per: 100, page });
      onPage(r.data || []);
      if (!r.meta?.has_more_pages) break;
    }
  }

  function compact(b, ch) {
    const img = b.image || {};
    let host = null;
    try { if (b.source?.url) host = new URL(b.source.url).hostname.replace(/^www\./, ''); } catch {}
    return {
      id: b.id,
      type: b.type,
      title: b.title || '',
      text: b.type === 'Text' ? (b.content?.plain || '').slice(0, 280) : '',
      img: img.small?.src || img.src || null,
      host,
      maker: b.user ? { slug: b.user.slug, name: b.user.name, avatar: b.user.avatar, initials: b.user.initials } : null,
      at: b.connection.connected_at,
      ch: ch.slug,
    };
  }

  async function gather(slug, myRun) {
    if (authed) {
      const mine = await api('/me'); // only answers when the sign-in is still good
      if (mine.slug !== slug) throw Object.assign(new Error('signed out'), { status: 401 });
      if (!me.joined) { me.joined = mine.created_at; tryStore(() => sessionStorage.setItem('aw:me', JSON.stringify(me))); showSignIn(); }
    }
    const user = await api(`/users/${encodeURIComponent(slug)}`);
    // the account didn't exist yet that year: nothing to read
    if (new Date(user.created_at).getFullYear() > YEAR) {
      return { user: { slug: user.slug, name: user.name, avatar: user.avatar, initials: user.initials, created: user.created_at, id: user.id }, channels: [], saves: [], fetched: new Date().toISOString() };
    }
    const yearStart = new Date(YEAR, 0, 1).toISOString();
    const channels = [];
    await allPages(`/users/${encodeURIComponent(slug)}/contents`, { type: 'Channel' }, (list) => channels.push(...list));
    // channels owned by your groups too: your profile list can miss ones another member started
    const groups = [];
    try { await allPages(`/users/${encodeURIComponent(slug)}/groups`, {}, (list) => groups.push(...list)); } catch {}
    const seen = new Set(channels.map((c) => c.slug));
    for (const g of groups) {
      $('load-title').textContent = g.name || g.slug;
      try {
        await allPages(`/groups/${encodeURIComponent(g.slug)}/contents`, { type: 'Channel' }, (list) => {
          for (const c of list) if (c.base_type === 'Channel' || c.type === 'Channel') if (!seen.has(c.slug)) { seen.add(c.slug); channels.push(c); }
        });
      } catch {}
    }
    // a channel untouched since before this year can't hold a block connected this year
    const live = channels.filter((c) => (c.updated_at || '') >= yearStart);
    const saves = [];
    let i = 0;
    for (const ch of live) {
      i++;
      $('load-title').textContent = ch.title || ch.slug;
      $('load-detail').textContent = `${i} of ${live.length} channels`;
      $('load-count').textContent = plural(saves.length, 'block');
      $('load-fill').style.width = `${pct(i - 1, live.length)}%`;
      if (runId !== myRun) throw Object.assign(new Error('superseded'), { stale: true });
      await allPages(`/channels/${encodeURIComponent(ch.slug)}/contents`, { user_id: user.id, sort: 'created_at_desc' }, (list) => {
        for (const b of list) {
          if (b.base_type !== 'Block' || !b.connection) continue;
          if (b.connection.connected_by?.id !== user.id) continue;
          if (new Date(b.connection.connected_at).getFullYear() !== YEAR) continue;
          const s = compact(b, ch);
          saves.push(s);
          if (s.img) tick(s);
        }
      });
    }
    $('load-fill').style.width = '100%';
    return {
      user: { slug: user.slug, name: user.name, avatar: user.avatar, initials: user.initials, created: user.created_at, id: user.id },
      channels: channels.map((c) => ({ slug: c.slug, title: (c.title || c.slug).trim(), created: c.created_at, owner: c.owner?.slug, ownerName: c.owner?.name || c.owner?.slug, ownerType: c.owner?.type, visibility: c.visibility })),
      saves,
      fetched: new Date().toISOString(),
    };
  }
  function tick(s) {
    const t = $('ticker');
    t.insertAdjacentHTML('afterbegin', block(s));
    while (t.children.length > 18) t.lastChild.remove();
  }

  // ---------- sources, named the way people say them ----------
  function sourceName(host) {
    if (!host) return null;
    if (/instagram|cdninstagram|fbcdn/.test(host)) return 'Instagram';
    if (/pinimg|pinterest/.test(host)) return 'Pinterest';
    if (/(^|\.)x\.com$|twitter|twimg/.test(host)) return 'X';
    if (/tumblr/.test(host)) return 'Tumblr';
    if (/youtube|youtu\.be|ytimg/.test(host)) return 'YouTube';
    if (/google|gstatic|ggpht/.test(host)) return 'Google';
    if (/cosmos\.so/.test(host)) return 'Cosmos';
    if (/savee/.test(host)) return 'Savee';
    if (/arena|are\.na/.test(host)) return 'Are.na itself';
    if (/substack/.test(host)) return 'Substack';
    if (/vimeo/.test(host)) return 'Vimeo';
    if (/reddit|redd\.it/.test(host)) return 'Reddit';
    if (/wikipedia|wikimedia/.test(host)) return 'Wikipedia';
    if (/flickr|staticflickr/.test(host)) return 'Flickr';
    if (/bandcamp|bcbits/.test(host)) return 'Bandcamp';
    if (/etsy|etsystatic/.test(host)) return 'Etsy';
    if (/spotify|scdn\.co/.test(host)) return 'Spotify';
    return host;
  }
  // ---------- the year, worked out ----------
  // titles that are really filenames or image ids say nothing, so don't show them
  const fileish = (t) => !t || /\.(jpe?g|png|gif|webp|heic|avif|tiff?)\b|\?format=|^[\w.-]{14,}$|^(img|dsc|image|screen ?shot)[\s_-]?\d/i.test(t.trim()) || !/\s/.test(t.trim()) && /\d/.test(t);
  const shown = (t, max = 90) => (fileish(t) ? '' : t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t);
  const STOP = new Set('the and for with from that this your you are was were have has not but its into over than then them they their there what when where which who will just about more most some such only also very image images photo jpeg jpg png webp gif untitled copy final img dsc file screen shot pinterest instagram tumblr google html www http https com'.split(' '));

  function analyze(data) {
    const { user, channels } = data;
    const privCh = new Set(channels.filter((c) => c.visibility === 'private').map((c) => c.slug));
    const saves = data.saves.map((s) => ({ ...s, d: new Date(s.at), priv: privCh.has(s.ch) })).sort((a, b) => a.d - b.d);
    const N = saves.length;
    const chTitle = Object.fromEntries(channels.map((c) => [c.slug, c.title]));
    const now = new Date();
    const yearEnd = new Date(YEAR + 1, 0, 1);
    const end = now < yearEnd ? now : yearEnd;
    const yearStartD = new Date(YEAR, 0, 1);
    const hoursSoFar = (end - yearStartD) / 36e5;
    const lastMonth = end.getFullYear() === YEAR ? end.getMonth() : 11;
    const monthDone = end.getFullYear() !== YEAR;
    const joined = new Date(user.created);
    const firstMonth = joined.getFullYear() === YEAR ? joined.getMonth() : 0;

    const blocks = new Map();
    for (const s of saves) {
      const b = blocks.get(s.id) || { ...s, chans: new Set() };
      b.chans.add(s.ch);
      blocks.set(s.id, b);
    }
    const count = (arr, key) => { const m = new Map(); arr.forEach((x) => { const k = key(x); if (k != null) m.set(k, (m.get(k) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1]); };

    const months = Array(12).fill(0); saves.forEach((s) => months[s.d.getMonth()]++);
    const hours = Array(24).fill(0); saves.forEach((s) => hours[s.d.getHours()]++);
    const weekdays = Array(7).fill(0); saves.forEach((s) => weekdays[s.d.getDay()]++);
    const byDay = new Map(); saves.forEach((s) => { const k = dayKey(s.d); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(s); });
    const dayList = [...byDay.keys()].sort();

    // streaks and silences, counted in calendar days
    const idxs = dayList.map((k) => dayIndex(fromKey(k)));
    const lastIdx = monthDone ? dayIndex(new Date(YEAR, 11, 31)) : dayIndex(end);
    let best = { len: 0 }, run = null;
    idxs.forEach((d, i) => {
      if (i && d - idxs[i - 1] === 1) { run.len++; run.to = d; } else run = { len: 1, from: d, to: d };
      if (run.len > best.len) best = { ...run };
    });
    // a silence is a stretch of days with nothing: before the first, between, and since the last
    const silences = [];
    if (idxs.length) {
      const from = joined.getFullYear() === YEAR ? Math.max(0, dayIndex(joined)) : 0; // not counted before they joined
      if (idxs[0] > from) silences.push({ from, to: idxs[0] - 1, edge: 'start' });
      idxs.forEach((d, i) => { if (i && d - idxs[i - 1] > 1) silences.push({ from: idxs[i - 1] + 1, to: d - 1 }); });
      if (lastIdx > idxs[idxs.length - 1]) silences.push({ from: idxs[idxs.length - 1] + 1, to: lastIdx, edge: monthDone ? 'end' : 'now' });
    }
    const gap = silences.map((g) => ({ ...g, len: g.to - g.from + 1 })).sort((x, y) => y.len - x.len)[0] || { len: 0 };
    const asDate = (i) => new Date(YEAR, 0, 1 + i);
    if (best.len) { best.from = asDate(best.from); best.to = asDate(best.to); }
    if (gap.len) { gap.fromD = asDate(gap.from); gap.toD = asDate(gap.to); }

    const words = count(
      saves.filter((s) => !s.priv && !fileish(s.title)).flatMap((s) => {
        const t = s.title.toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '');
        return [...new Set(t.split(/[^a-zà-ÿ']+/).filter((w) => w.length > 3 && !STOP.has(w) && !/\d/.test(w) && !/[bcdfghjklmnpqrstvwxz]{4,}/.test(w) && /[aeiouy]/.test(w)))];
      }),
      (w) => w,
    );

    return {
      user, N, saves, chTitle, hoursSoFar, lastMonth, monthDone, firstMonth, blocks,
      months, hours, weekdays, byDay, dayList, best, gap, words,
      channelsRank: count(saves, (s) => s.ch),
      types: count(saves, (s) => s.type),
      makers: count(saves.filter((s) => s.maker && s.maker.slug !== user.slug), (s) => s.maker.slug),
      makerInfo: Object.fromEntries(saves.filter((s) => s.maker).map((s) => [s.maker.slug, s.maker])),
      own: saves.filter((s) => s.maker?.slug === user.slug).length,
      sources: count(saves, (s) => sourceName(s.host)),
      uploads: saves.filter((s) => !s.host && s.type !== 'Text' && s.maker?.slug === user.slug).length,
      chans: Object.fromEntries(channels.map((c) => [c.slug, c])),
      allChannels: channels.length,
      newChannels: data.channels.filter((c) => c.owner === user.slug && new Date(c.created).getFullYear() === YEAR),
      daysSoFar: lastIdx + 1,
      joinedThisYear: joined.getFullYear() === YEAR,
    };
  }

  // ---------- markup bits ----------
  function block(s, cap = true) {
    let inner;
    if (s.img) inner = `<img crossorigin="anonymous" src="${esc(s.img)}" alt="${esc(shown(s.title))}" loading="lazy">`;
    else inner = `<span class="text">${esc(s.text || shown(s.title, 200) || s.host || s.type)}</span>`;
    const caption = cap ? `<div class="cap">${esc(shown(s.title, 60) || sourceName(s.host) || '')}&nbsp;</div>` : '';
    return `<div class="block"${privSlugs.has(s.ch) ? ' data-priv' : ''}><div class="box">${inner}</div>${caption}</div>`;
  }
  const blocks = (list, cls = '', cap = true) => `<div class="blocks ${cls}">${list.map((s) => block(s, cap)).join('')}</div>`;
  const info = (rows, title) => `${title ? `<p class="sec">${title}</p>` : ''}<dl class="info">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const sec = (t) => `<p class="sec">${t}</p>`;
  function chanCard(c, n, note) {
    const pub = c.visibility === 'public';
    // the title's link covers the whole card; someone else's name on it goes to their account
    const by = c.ownerType === 'User' && c.owner !== who?.slug ? userLink({ slug: c.owner, name: c.ownerName }) : esc(c.ownerName || c.owner || '');
    return `<div class="chan${pub ? ' pub' : ''}${c.visibility === 'private' ? ' priv' : ''}">
      <a class="t" href="https://www.are.na/${esc(c.owner || '')}/${esc(c.slug)}" target="_blank" rel="noopener">${esc(c.title)}</a>
      <span class="m"><b>by ${by}</b>${fmt(n)} ${n === 1 ? 'block' : 'blocks'} ${note}</span></div>`;
  }
  // anyone named links to their Are.na account
  const userUrl = (u) => `https://www.are.na/${encodeURIComponent(u.slug)}`;
  const userLink = (u) => `<a class="user" href="${userUrl(u)}" target="_blank" rel="noopener">${esc((u.name || u.slug).trim())}</a>`;
  const person = (u, note) => `<li><a class="user" href="${userUrl(u)}" target="_blank" rel="noopener">${avatar(u)}<b>${esc(u.name || u.slug)}</b></a><span>${note}</span></li>`;
  const avatar = (m) => `<span class="av">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : esc(m.initials || m.slug[0])}</span>`;
  const spread = (list, k) => { if (list.length <= k) return list; const step = list.length / k; return Array.from({ length: k }, (_, i) => list[Math.floor(i * step)]); };
  const aBlock = (b) => { const t = { Image: 'image', Link: 'link', Text: 'text', Attachment: 'file', Embed: 'video' }[b.type] || 'block'; return `${/^[aeiou]/.test(t) ? 'An' : 'A'} ${t} block`; };
  const firstName = (u) => (u.name || u.slug).split(' ')[0];
  const barChart = (vals, hi, axis, spreadAxis) => {
    const max = Math.max(1, ...vals);
    return `<div class="bars">${vals.map((v, i) => `<div class="${i === hi ? 'hi' : ''}" style="height:${pct(v, max)}%"></div>`).join('')}</div>
      <div class="axis${spreadAxis ? ' spread' : ''}">${axis.map((x) => `<span>${x}</span>`).join('')}</div>`;
  };
  function calendar(a) {
    const max = Math.max(...[...a.byDay.values()].map((l) => l.length));
    let html = '<div class="cal">';
    for (let m = 0; m < 12; m++) {
      const days = new Date(YEAR, m + 1, 0).getDate();
      html += `<div class="cal-row"><span>${MONTHS[m].slice(0, 3)}</span><div>`;
      for (let d = 1; d <= days; d++) {
        const n = a.byDay.get(dayKey(new Date(YEAR, m, d)))?.length || 0;
        const lvl = n === 0 ? '' : n >= max * 0.5 ? 'l3' : n >= 4 ? 'l2' : 'l1';
        html += `<i class="${lvl}" title="${MONTHS[m]} ${d}: ${n}"></i>`;
      }
      html += '</div></div>';
    }
    return html + '</div>';
  }

  // ---------- the cards: each has a name for the View list, a side and a main ----------
  function cards(a) {
    const { N, user } = a;
    const out = [];
    const add = (name, side, main = '', extra = {}) => out.push({ name, side, main, ...extra });
    const ch = (slug) => a.chans[slug] || { slug, title: slug };
    const joined = new Date(user.created);
    // Every line under a headline is a second fact from the person's own year. With no fact to give, there's no line.
    const T = (slug) => esc(ch(slug).title);
    const line = (t, share) => (t ? `<p class="quip"${share != null ? ` data-share="${share}"` : ''}>${t}</p>` : '');
    const topChan = (l) => { const m = new Map(); l.forEach((s) => m.set(s.ch, (m.get(s.ch) || 0) + 1)); const [slug, n] = [...m].sort((x, y) => y[1] - x[1])[0]; return { slug, n, of: m.size }; };
    const ord = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
    const lowerFirst = (t) => t[0].toLowerCase() + t.slice(1);
    // "All of them went into X." or "12 went into X."
    const wentInto = (l) => { const t = topChan(l); return l.length === 1 ? `It went into ${T(t.slug)}.` : t.of === 1 ? `All of them went into ${T(t.slug)}.` : `${fmt(t.n)} went into ${T(t.slug)}.`; };

    if (!N) {
      const before = joined.getFullYear() > YEAR;
      add('Hm', `${sec(`${YEAR} on Are.na`)}<h2 class="head">${before ? `You weren't on Are.na yet in ${YEAR}.` : `Not a single ${authed ? '' : 'public '}block in ${YEAR}.`}</h2>
        <p class="quip">${before ? `You joined in ${MONTHS[joined.getMonth()]} ${joined.getFullYear()}. Pick a later year up top.` : authed ? 'Nothing in any channel you\'re in, private ones included. Pick another year up top.' : 'Private channels aren\'t counted here. Pick another year up top.'}</p>`);
      return out;
    }
    add('Hello', `${sec(`${YEAR} on Are.na`)}<h2 class="head">${esc(firstName(user))}, you connected ${plural(N, 'block')} to ${plural(a.channelsRank.length, 'channel')} in ${YEAR}.</h2>
      <p class="quip">${authed ? 'Counted from every channel you\'re in, private ones included.' : 'Counted from every channel you\'re in that isn\'t private.'}</p>
      ${info([['Joined', `${MONTHS[joined.getMonth()]} ${joined.getFullYear()}`], ['Channels you\'re in', fmt(a.allChannels)], ['Touched this year', fmt(a.channelsRank.length)]], 'Info')}`,
      blocks(spread(a.saves.filter((s) => s.img), 9)));


    // total
    const every = a.hoursSoFar / N;
    const everyTxt = every < 1 ? plural(Math.max(1, Math.round(every * 60)), 'minute') : every < 48 ? plural(Math.round(every * 10) / 10, 'hour') : plural(Math.round(every / 24), 'day');
    const perDay = [...a.byDay.values()].map((l) => l.length).sort((x, y) => y - x);
    const totalQuip = perDay.length >= 20 ? `Your ten busiest days account for ${fmt(perDay.slice(0, 10).reduce((x, y) => x + y, 0))} of them.`
      : perDay.length >= 3 ? `Your busiest day accounts for ${fmt(perDay[0])} of them.` : '';
    add('Blocks', `${sec('Blocks connected')}<h2 class="head xl">${plural(N, 'block')} connected.</h2>${line(totalQuip)}
      ${info([['Different blocks', fmt(a.blocks.size)], ['Channels', fmt(a.channelsRank.length)], ['Days you connected a block', `${a.byDay.size} of ${a.daysSoFar}`], ['One every', everyTxt]])}`,
      `<div class="mosaic">${spread(a.saves.filter((s) => s.img), 24).map((s) => `<div${privSlugs.has(s.ch) ? ' data-priv' : ''}><img crossorigin="anonymous" src="${esc(s.img)}" alt="" loading="lazy"></div>`).join('')}</div>`);

    // first
    const first = a.saves[0];
    const second = a.saves[1];
    const wait = second && Math.round((second.d - first.d) / 6e4);
    const later = !second ? '' : wait < 1 ? ' The second came in the same minute.'
      : ` The second came ${wait < 120 ? plural(wait, 'minute') : wait < 2880 ? plural(Math.round(wait / 60), 'hour') : plural(dayIndex(second.d) - dayIndex(first.d), 'day')} later.`;
    const firstQuip = `${longDate(first.d)}, ${clock(first.d)}.${later}`;
    add('The first one', `${sec('The first one')}<h2 class="head"${first.priv ? ` data-share="${aBlock(first)}"` : ''}>${esc(shown(first.title) || aBlock(first))}</h2>${line(firstQuip)}
      ${info([['Date', longDate(first.d)], ['Time', clock(first.d)], ['Into', esc(ch(first.ch).title)], first.host && ['From', esc(sourceName(first.host))]])}`,
      blocks([first], 'solo', false));

    // months
    const lastFull = a.monthDone ? a.lastMonth : a.lastMonth - 1;
    const span = a.months.slice(a.firstMonth, lastFull + 1);
    const avg = span.reduce((x, y) => x + y, 0) / Math.max(1, span.length);
    const top = a.months.indexOf(Math.max(...a.months));
    let low = a.firstMonth;
    for (let m = a.firstMonth; m <= lastFull; m++) if (a.months[m] < a.months[low]) low = m;
    const compare = span.length >= 2 && avg > 0;
    const inTop = a.saves.filter((s) => s.d.getMonth() === top);
    // a channel they opened that month, if it took a real share of it
    const openedThen = a.newChannels.filter((c) => new Date(c.created).getMonth() === top)
      .map((c) => ({ c, n: inTop.filter((s) => s.ch === c.slug).length })).sort((x, y) => y.n - x.n)[0];
    const monthQuip = openedThen && openedThen.n >= 3 && openedThen.n >= inTop.length / 10 ? `${openedThen.n === inTop.length ? 'All of them' : fmt(openedThen.n)} went into ${esc(openedThen.c.title)}, which you opened on the ${ord(new Date(openedThen.c.created).getDate())}.` : wentInto(inTop);
    const stillGoing = !a.monthDone && top === a.lastMonth;
    add('Months', `${sec('Month by month')}<h2 class="head">${plural(a.months[top], 'block')} in ${MONTHS[top]}${stillGoing ? ' so far' : ''}.</h2>
      ${line(monthQuip)}
      ${info([['Busiest', `${MONTHS[top]}, ${fmt(a.months[top])}`], compare && low !== top && ['Quietest', `${MONTHS[low]}, ${fmt(a.months[low])}`], compare && ['Usual month', `about ${Math.round(avg)}`]])}`,
      barChart(a.months, top, MONTHS.map((m) => m.slice(0, 3))));

    // biggest day
    const [bigKey, bigList] = [...a.byDay].sort((x, y) => y[1].length - x[1].length)[0];
    const bigD = fromKey(bigKey);
    const n = bigList.length;
    const firstT = bigList[0].d, lastT = bigList[bigList.length - 1].d;
    const bigOpened = a.newChannels.map((c) => ({ c, at: new Date(c.created), n: bigList.filter((s) => s.ch === c.slug).length }))
      .filter((x) => x.n && dayKey(x.at) === bigKey && x.at - firstT <= 6e4).sort((x, y) => y.n - x.n)[0];
    const bigQuip = n > 1 && bigOpened && clock(bigOpened.at) !== clock(lastT) ? `You opened ${esc(bigOpened.c.title)} at ${clock(bigOpened.at)} and connected ${plural(n, 'block')} by ${clock(lastT)}.`
      : `${n === 1 || clock(firstT) === clock(lastT) ? `At ${clock(firstT)}.` : `From ${clock(firstT)} to ${clock(lastT)}.`} ${wentInto(bigList)}`;
    add('Biggest day', `${sec(`Your biggest day`)}<h2 class="head">${DAYS[bigD.getDay()]}, ${longDate(bigD)}. ${plural(n, 'block')} in one day.</h2>
      ${line(bigQuip)}
      ${info([['First', clock(firstT)], ['Last', clock(lastT)], ['Blocks', fmt(n)], ['Mostly into', esc(ch([...bigList.reduce((m, s) => m.set(s.ch, (m.get(s.ch) || 0) + 1), new Map())].sort((x, y) => y[1] - x[1])[0][0]).title)]])}`,
      blocks(spread(bigList, 12)));

    // hours
    const peak = a.hours.indexOf(Math.max(...a.hours));
    const night = a.hours.slice(0, 5).reduce((x, y) => x + y, 0);
    const nightP = pct(night, N);
    const early = pct(a.hours.slice(5, 9).reduce((x, y) => x + y, 0), N);
    // the quiet end of the day: the longest run of empty hours, or else the quietest three
    const at = (h) => a.hours[h % 24];
    let quiet = { len: 0 };
    for (let h = 0; h < 24; h++) { let k = 0; while (k < 24 && !at(h + k)) k++; if (k > quiet.len) quiet = { h, len: k, sum: 0 }; }
    if (!quiet.len) for (let h = 0; h < 24; h++) { const sum = at(h) + at(h + 1) + at(h + 2); if (!quiet.len || sum < quiet.sum) quiet = { h, len: 3, sum }; }
    const hourQuip = `${plural(a.hours[peak], 'block')} between ${hourName(peak)} and ${hourName((peak + 1) % 24)}.${N >= 20 ? ` Between ${hourName(quiet.h)} and ${hourName((quiet.h + quiet.len) % 24)}: ${quiet.sum ? fmt(quiet.sum) : 'none'}, all year.` : ''}`;
    add('Hours', `${sec('What time it was')}<h2 class="head">Your hour was ${hourName(peak)}.</h2>${line(hourQuip)}
      ${info([['In the ' + hourName(peak) + ' hour', fmt(a.hours[peak])], ['Midnight to 5am', `${nightP}%`], ['5am to 9am', `${early}%`]])}`,
      barChart(a.hours, peak, ['12am', '6am', 'noon', '6pm', '11pm'], true));

    // weekdays
    const wTop = a.weekdays.indexOf(Math.max(...a.weekdays));
    const wLow = a.weekdays.indexOf(Math.min(...a.weekdays));
    // how many of each weekday there were to connect on
    const fromDay = a.joinedThisYear ? Math.max(0, dayIndex(joined)) : 0;
    const ofDay = Array(7).fill(0);
    for (let i = fromDay; i < a.daysSoFar; i++) ofDay[new Date(YEAR, 0, 1 + i).getDay()]++;
    const rate = (d) => Math.round(a.weekdays[d] / Math.max(1, ofDay[d]));
    const weekQuip = a.weekdays[wTop] === a.weekdays[wLow] ? ''
      : ofDay[wTop] >= 4 && rate(wTop) >= 2 && rate(wLow) < rate(wTop)
        ? `About ${rate(wTop)} every ${DAYS[wTop]}. ${rate(wLow) >= 1 ? `About ${rate(wLow)} every ${DAYS[wLow]}.` : `On ${DAYS[wLow]}s, ${a.weekdays[wLow] ? fmt(a.weekdays[wLow]) : 'none'} all year.`}`
        : a.weekdays.filter((v) => v === a.weekdays[wLow]).length > 1 ? '' // a tie for fewest
        : `${DAYS[wLow]}s got the fewest: ${a.weekdays[wLow] ? fmt(a.weekdays[wLow]) : 'none'}.`;
    add('Weekdays', `${sec('Day of the week')}<h2 class="head">${plural(a.weekdays[wTop], 'block')} on ${DAYS[wTop]}s.</h2>
      ${line(weekQuip)}
      ${info(DAYS.map((d, i) => [d, fmt(a.weekdays[i])]))}`,
      barChart(a.weekdays, wTop, DAYS.map((d) => d.slice(0, 3))));

    // calendar and streaks
    const g = a.gap;
    const dayAfter = (d, k) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + k);
    let gapTxt;
    if (!g.len) gapTxt = 'You connected something every single day.';
    else if (g.edge === 'start') gapTxt = `Nothing until ${longDate(dayAfter(g.toD, 1))}.`;
    else if (g.edge === 'now') gapTxt = `Nothing since ${longDate(dayAfter(g.fromD, -1))}.`;
    else if (g.edge === 'end') gapTxt = `Nothing after ${longDate(dayAfter(g.fromD, -1))}.`;
    else {
      const back = a.byDay.get(dayKey(dayAfter(g.toD, 1)))[0];
      const when = g.len === 1 ? `Your longest break was one day, ${longDate(g.fromD)}.` : `Nothing from ${longDate(g.fromD)} to ${longDate(g.toD)}.`;
      const what = !back.priv && shown(back.title, 60);
      gapTxt = `${when} You came back with ${what ? `“${esc(what)}”` : `${lowerFirst(aBlock(back))} for ${T(back.ch)}`}.`;
    }
    const inRun = a.best.len > 1 ? a.saves.filter((s) => s.d >= a.best.from && s.d < dayAfter(a.best.to, 1)).length : 0;
    add('Every day', `${sec('Every day of it')}<h2 class="head xl">${a.best.len === 1 ? 'Never two days in a row.' : `${a.best.len} days in a row.`}</h2>
      ${line(a.best.len > 1 && `${longDate(a.best.from)} to ${longDate(a.best.to)}. ${plural(inRun, 'block')} in those ${a.best.len} days.`)}
      ${line(gapTxt)}
      ${info([['Longest streak', `${a.best.len} ${a.best.len === 1 ? 'day' : 'days'}`], ['Longest silence', plural(a.gap.len, 'day')], ['Days you connected a block', fmt(a.byDay.size)]])}`,
      calendar(a));

    // channels
    const [topSlug, topN] = a.channelsRank[0];
    const others = a.channelsRank.length - 1;
    const chQuip = !others ? 'Every block went into the same channel.'
      : others === 1 ? `The other ${fmt(N - topN)} went into ${T(a.channelsRank[1][0])}.`
      : topN > N - topN ? `More than your other ${others} channels combined.`
      : `${T(a.channelsRank[1][0])} came next with ${fmt(a.channelsRank[1][1])}.`;
    add('Channels', `${sec('Where it all went')}<h2 class="head"${ch(topSlug).visibility === 'private' ? ` data-share="A private channel got ${fmt(topN)}."` : ''}>${esc(ch(topSlug).title)} got ${fmt(topN)}.</h2>${line(chQuip)}
      ${info(a.channelsRank.slice(0, 8).map(([s, v]) => [esc(ch(s).title), fmt(v)]))}`,
      `<div class="chans">${a.channelsRank.slice(0, 6).map(([s, v]) => chanCard(ch(s), v, `in ${YEAR}`)).join('')}</div>`);

    // new channels and lonely ones
    const lonely = a.channelsRank.filter(([, v]) => v === 1);
    const nc = a.newChannels.length;
    const yearCount = Object.fromEntries(a.channelsRank);
    // filled in one sitting and left for a month or more; the longest left first
    const oneDay = a.newChannels.map((c) => ({ c, l: a.saves.filter((s) => s.ch === c.slug) }))
      .filter(({ l }) => l.length >= 5 && dayKey(l[0].d) === dayKey(l[l.length - 1].d) && a.daysSoFar - 1 - dayIndex(l[0].d) >= 30)
      .sort((x, y) => x.l[0].d - y.l[0].d)[0];
    const fullest = a.newChannels.slice().sort((x, y) => (yearCount[y.slug] || 0) - (yearCount[x.slug] || 0))[0];
    const fullN = fullest ? yearCount[fullest.slug] || 0 : 0;
    const ncQuip = oneDay ? `You filled ${esc(oneDay.c.title)} with ${fmt(oneDay.l.length)} blocks on ${longDate(oneDay.l[0].d)} and ${a.monthDone ? 'didn\'t add to it again that year' : 'haven\'t added to it since'}.`
      : nc === 1 ? `You opened ${esc(fullest.title)} on ${longDate(new Date(fullest.created))}${fullN ? ` and gave it ${plural(fullN, 'block')}` : ''}.`
      : fullN && a.newChannels.filter((c) => (yearCount[c.slug] || 0) === fullN).length === 1 ? `${esc(fullest.title)} got the most, ${plural(fullN, 'block')}.` : '';
    add('New channels', `${sec('New channels')}<h2 class="head xl">${nc ? `${plural(nc, 'new channel')}.` : 'No new channels.'}</h2>${line(ncQuip)}
      ${lonely.length ? `<p class="quip">${esc(ch(lonely[0][0]).title)} got exactly one block all year${lonely.length > 1 ? `, and so did ${lonely.length - 1} ${lonely.length - 1 === 1 ? 'other' : 'others'}` : ''}.</p>` : ''}
      ${nc ? info(a.newChannels.slice(0, 6).map((c) => { const d = new Date(c.created); return [esc(c.title), `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`]; }), 'Started') : ''}`,
      nc ? `<div class="chans">${a.newChannels.slice(0, 8).map((c) => chanCard(c, yearCount[c.slug] || 0, 'from you')).join('')}</div>` : '');

    // types
    const tm = Object.fromEntries(a.types);
    const imgP = pct(tm.Image || 0, N), linkP = pct(tm.Link || 0, N), embP = pct(tm.Embed || 0, N);
    const one = { Image: 'image', Link: 'link', Text: 'text block', Attachment: 'file', Embed: 'video' };
    const kind = (t, v) => plural(v, one[t] || 'other block');
    const [k1, k2] = a.types;
    const typeHead = imgP >= 80 ? `${imgP}% images.` : linkP >= 40 ? `${linkP}% links.` : embP >= 40 ? `${embP}% videos.`
      : k2 ? `${kind(...k1)}, ${kind(...k2)}.` : `${kind(...k1)}.`;
    // the rarer kind, and where it ended up
    const rare = a.types.slice(1).find(([t]) => t === 'Text') || (a.types.length > 1 ? a.types[a.types.length - 1] : null);
    let typeQuip = '';
    if (rare) {
      const rl = a.saves.filter((s) => s.type === rare[0]), rt = topChan(rl);
      typeQuip = `${kind(...k1)} and ${kind(...rare)}. ${rl.length === 1 ? `It's in ${T(rt.slug)}.` : rt.of === 1 ? `All ${fmt(rl.length)} are in ${T(rt.slug)}.` : rt.n > 1 ? `${fmt(rt.n)} of the ${fmt(rl.length)} are in ${T(rt.slug)}.` : ''}`;
    }
    const names = { Image: 'Images', Link: 'Links', Text: 'Text', Attachment: 'Files', Embed: 'Embeds' };
    const sample = a.types.map(([t]) => a.saves.filter((s) => s.type === t).sort((x, y) => (y.img ? 1 : 0) - (x.img ? 1 : 0))[0]);
    add('Kinds', `${sec('What kind of things')}<h2 class="head">${typeHead}</h2>${line(typeQuip)}
      ${info(a.types.map(([t, v]) => [esc(names[t] || t), fmt(v)]))}`,
      `<div class="blocks">${sample.map((s, i) => block({ ...s, title: '' }, false).replace('</div></div>', `</div><div class="cap">${esc(names[a.types[i][0]] || a.types[i][0])}</div></div>`)).join('')}</div>`);

    // colour: filled in by findColours() while you read
    add('Your colours', `${sec('Your year in colour')}<h2 class="head">Reading your colours…</h2>
      <p class="quip">Up to 12 images from each month.</p>
      <p class="lede" id="colour-progress"></p>`, '', { colour: true, wait: true });

    // people
    const ownP = pct(a.own, N);
    const ownLine = !a.own ? 'None were your own uploads.' : a.own === N ? 'All of them were your own uploads.'
      : `${fmt(a.own)} of your blocks were your own uploads. The other ${fmt(N - a.own)} you found on Are.na.`;
    if (a.makers.length && a.makers[0][1] >= 3) {
      const [mSlug, mN] = a.makers[0];
      const m = a.makerInfo[mSlug];
      const theirs = a.saves.filter((s) => s.maker?.slug === mSlug && s.img);
      const fromThem = a.saves.filter((s) => s.maker?.slug === mSlug);
      const mDays = new Set(fromThem.map((s) => dayKey(s.d))).size;
      const mWhen = mDays === 1 ? `on one day, ${longDate(fromThem[0].d)}` : `on ${mDays} different days, starting ${longDate(fromThem[0].d)}`;
      const mName = (m.name || mSlug).trim();
      const mHidden = fromThem.every((s) => s.priv); // only in private channels: no name on a share
      add('People', `${sec('Whose eye you trusted')}<h2 class="head"${a.saves.some((s) => s.maker?.slug === mSlug && !s.priv) ? '' : ` data-share="${plural(mN, 'block')} from one person."`}>${plural(mN, 'block')} from ${userLink(m)}.</h2>${line(`You connected ${userLink(m)}${/s$/i.test(mName) ? '\'' : '\'s'} blocks ${mWhen}.`, mHidden ? `Connected ${mWhen}.` : null)}${line(ownLine)}
        <p class="sec" style="margin-top:18px">Most connected from</p><ul class="people">${a.makers.slice(0, 5).map(([s, v]) => person(a.makerInfo[s], fmt(v))).join('')}</ul>`,
        theirs.length ? blocks(spread(theirs, 9)) : '');
    } else {
      add('People', `${sec('Whose blocks')}<h2 class="head">${ownP}% you added yourself.</h2>${line(ownLine)}
        ${info([['Your own', fmt(a.own)], ['Found elsewhere', fmt(N - a.own)], ['From different people', fmt(a.makers.length)]])}`,
        blocks(spread(a.saves.filter((s) => s.maker?.slug === user.slug), 9)));
    }

    // sources
    const src = a.sources.filter(([k]) => k);
    if (src.length) {
      const [sName, sN] = src[0];
      const fromSrc = a.saves.filter((s) => sourceName(s.host) === sName);
      const quip = `${plural(sN, 'block')} from ${esc(sName)}. ${wentInto(fromSrc)}`;
      add('Sources', `${sec('Where you found it')}<h2 class="head">${esc(sName)}.</h2>${line(quip)}
        ${info([...src.slice(0, 6).map(([k, v]) => [esc(k), fmt(v)]), a.uploads && ['Your own files', fmt(a.uploads)]])}`,
        blocks(spread(a.saves.filter((s) => sourceName(s.host) === sName), 9)));
    }

    // the block that went everywhere
    const multi = [...a.blocks.values()].filter((b) => b.chans.size > 1).sort((x, y) => y.chans.size - x.chans.size);
    if (multi.length) {
      const b = multi[0];
      const puts = a.saves.filter((s) => s.id === b.id);
      const p0 = puts[0].d, p1 = puts[puts.length - 1].d;
      const into = [...b.chans].map(T);
      const intoTxt = into.length > 3 ? `${into.slice(0, 2).join(', ')} and ${into.length - 2} others` : `${into.slice(0, -1).join(', ')} and ${into[into.length - 1]}`;
      const both = into.length === 2 ? 'both' : 'all';
      const apart = dayKey(p0) !== dayKey(p1);
      const multiWhen = apart ? `The first on ${longDate(p0)}, the last on ${longDate(p1)}.`
        : `${both} ${clock(p0) === clock(p1) ? `at ${clock(p0)} ` : ''}on ${longDate(p0)}.`;
      const multiQuip = `${intoTxt}${apart ? '.' : ','} ${multiWhen}`;
      const multiShare = [...b.chans].some((c) => privSlugs.has(c)) ? multiWhen[0].toUpperCase() + multiWhen.slice(1) : null; // skip the names if one is private
      add('Couldn\'t decide', `${sec('Couldn\'t decide')}<h2 class="head">This one went into ${b.chans.size} channels.</h2>
        ${line(multiQuip, multiShare)}
        ${info([...[...b.chans].map((c) => [esc(ch(c).title), '']), ['Blocks in more than one', fmt(multi.length)]])}`,
        blocks([b], 'solo'));
    }

    // a word that kept coming back
    if (a.words.length && a.words[0][1] >= 3) {
      const [w, wn] = a.words[0];
      const withW = a.saves.filter((s) => !s.priv && !fileish(s.title) && s.title.toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '').split(/[^a-zà-ÿ']+/).includes(w));
      const wt = topChan(withW);
      add('A word', `${sec('A word that kept coming back')}<h2 class="head">“${esc(w)}”</h2>${line(`In ${fmt(wn)} titles. ${wt.of === 1 ? `All of them are in ${T(wt.slug)}.` : wt.n > 1 ? `${fmt(wt.n)} of them are in ${T(wt.slug)}.` : ''}`)}
        ${info(a.words.slice(0, 6).map(([x, c]) => [esc(x), fmt(c)]), 'Most used in titles')}`,
        blocks(spread(withW, 9)));
    }

    // latest
    const last = a.saves[a.saves.length - 1];
    add('The latest', `${sec('The latest')}<h2 class="head"${last.priv ? ` data-share="${aBlock(last)}"` : ''}>${esc(shown(last.title) || aBlock(last))}</h2>
      ${line(`${longDate(last.d)}, ${clock(last.d)}, into ${T(last.ch)}.`)}
      ${info([['Date', longDate(last.d)], ['Time', clock(last.d)], ['Into', esc(ch(last.ch).title)]])}`,
      blocks([last], 'solo', false));

    // twin: starts as a placeholder; findTwin() fills it in while you read
    add('Your twin', `${sec('Your Are.na twin')}<h2 class="head">Looking for your twin…</h2>
      <p class="quip">Checking who else saved the same things as you. Keep reading, this chapter fills itself in.</p>
      <p class="lede" id="twin-progress"></p>`, '', { twin: true, wait: true });

    // who saved you: counted during the twin search, from your own uploads
    add('Who saved you', `${sec('Who saved you')}<h2 class="head">Counting who saved your blocks…</h2>
      <p class="quip">This fills in with your twin.</p>`, '', { savedyou: true, wait: true });

    // summary
    const srcTop = src[0]?.[0];
    const ends = (s) => { const t = !s.priv && shown(s.title, 50); return t ? `“${esc(t)}”` : `${lowerFirst(aBlock(s))} in ${T(s.ch)}`; };
    const mTop = a.makers[0] && a.makers[0][1] >= 3 ? a.makerInfo[a.makers[0][0]] : null;
    add('Your year', `${sec(`${esc(user.name || user.slug)} · ${YEAR}`)}<h2 class="head xl">${plural(N, 'block')} in ${YEAR}.</h2>${line(dayKey(first.d) !== dayKey(last.d) && `From ${ends(first)} on ${longDate(first.d)} to ${ends(last)} on ${longDate(last.d)}.`)}
      ${info([['Top channel', esc(ch(topSlug).title)], ['Busiest month', MONTHS[top]], ['Biggest day', `${longDate(bigD)}, ${fmt(n)}`], ['Your hour', hourName(peak)], ['Longest streak', plural(a.best.len, 'day')], srcTop && ['Top source', esc(srcTop)], mTop && ['Most connected from', userLink(mTop)]])}
      <div class="links"><a class="btn go" href="https://www.are.na/${esc(user.slug)}" target="_blank" rel="noopener" style="text-decoration:none">Open your Are.na</a><button class="btn" type="button" data-share>Share this</button></div>`,
      `<div class="mosaic">${spread(a.saves.filter((s) => s.img), 16).map((s) => `<div${privSlugs.has(s.ch) ? ' data-priv' : ''}><img crossorigin="anonymous" src="${esc(s.img)}" alt="" loading="lazy"></div>`).join('')}</div>`);
    return out;
  }

  // ---------- the story player ----------
  let idx = 0, list = [], who = null;
  function show(i) {
    idx = Math.max(0, Math.min(list.length - 1, i));
    [...$('cards').children].forEach((c, k) => c.classList.toggle('on', k === idx));
    [...$('progress').children].forEach((p, k) => p.classList.toggle('done', k <= idx));
    [...$('view').querySelectorAll('button')].forEach((b, k) => b.setAttribute('aria-current', k === idx));
    $('crumbs').innerHTML = `Are.na<i>/</i>${esc(who.name || who.slug)}<i>/</i>${yearSlot()}<i>/</i><b>${esc(list[idx].name)}</b>`;
    $('prev').disabled = idx === 0;
    $('next').disabled = idx === list.length - 1;
    window.scrollTo(0, 0);
    fitOne();
  }
  // headings marked .one shrink until they sit on one line; past 18px they may wrap
  function fitOne() {
    document.querySelectorAll('.card.on .head.one').forEach((h) => {
      h.style.fontSize = ''; h.style.whiteSpace = '';
      if (!h.clientWidth) return; // not laid out yet
      let fs = parseFloat(getComputedStyle(h).fontSize);
      while (h.scrollWidth > h.clientWidth + 1 && fs > 18) { fs -= 1; h.style.fontSize = `${fs}px`; }
      if (h.scrollWidth > h.clientWidth + 1) h.style.whiteSpace = 'normal';
    });
  }
  addEventListener('resize', fitOne);
  let privSlugs = new Set(), privTitles = [];
  function play(a) {
    who = a.user;
    const priv = Object.values(a.chans).filter((c) => c.visibility === 'private');
    privSlugs = new Set(priv.map((c) => c.slug));
    privTitles = priv.map((c) => c.title).filter(Boolean).sort((x, y) => y.length - x.length);
    list = cards(a);
    $('cards').innerHTML = list.map((c) => `<section class="card"${c.twin ? ' data-twin' : ''}${c.colour ? ' data-colour' : ''}${c.savedyou ? ' data-savedyou' : ''}${c.wait ? ' data-wait' : ''}><div class="side">${c.side}</div><div class="main">${c.main}</div></section>`).join('');
    $('progress').innerHTML = list.map(() => '<span></span>').join('');
    $('view').innerHTML = list.map((c, i) => `<li><button type="button" data-go="${i}">${esc(c.name)}</button></li>`).join('');
    $('start').hidden = true;
    $('story').hidden = false;
    show(0);
    if (a.N) { findTwin(a); findColours(a); }
  }

  // ---------- your year in colour ----------
  // Up to 12 public images a month, each shrunk to 32px; the most common colour that isn't
  // a white or black background is that image's colour. Images come from Are.na's image server,
  // which doesn't count toward the API limit.
  let colourRun = 0;
  async function dominant(src) {
    const im = await loadImg(src);
    if (!im) return null;
    try {
      const cv = document.createElement('canvas'); cv.width = 32; cv.height = 32;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(im, 0, 0, 32, 32);
      const px = cx.getImageData(0, 0, 32, 32).data;
      const buckets = new Map();
      const add = (r, g, b) => { const k = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4); const e = buckets.get(k) || [0, 0, 0, 0]; e[0] += r; e[1] += g; e[2] += b; e[3]++; buckets.set(k, e); };
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 128) continue;
        const mx = Math.max(px[i], px[i + 1], px[i + 2]), mn = Math.min(px[i], px[i + 1], px[i + 2]);
        const l = (mx + mn) / 510;
        if (l > 0.9 || l < 0.05) continue; // paper and ink backgrounds
        add(px[i], px[i + 1], px[i + 2]);
      }
      if (!buckets.size) return null;
      const ranked = [...buckets.values()].sort((x, y) => y[3] - x[3]);
      const avg = (e) => [e[0] / e[3], e[1] / e[3], e[2] / e[3]].map(Math.round);
      const kept = ranked.reduce((n, e) => n + e[3], 0);
      // an image's colour is its main real colour, if that covers at least an eighth of it; otherwise its main tone
      const colourful = ranked.find((e) => hsl(avg(e))[1] >= 0.18 && e[3] >= kept / 8);
      return avg(colourful || ranked[0]);
    } catch { return null; }
  }
  function hsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    return [h, s, l];
  }
  function colourName(rgb) {
    const [h, s, l] = hsl(rgb);
    if (l > 0.88) return 'off-white';
    if (l < 0.13) return 'black';
    if (s < 0.12) return l > 0.65 ? 'pale grey' : l > 0.35 ? 'grey' : 'charcoal';
    if (s < 0.3) {
      if (h < 50 || h >= 330) return l > 0.6 ? 'beige' : 'taupe';
      if (h < 70) return 'khaki';
      if (h < 170) return 'sage';
      if (h < 250) return 'slate blue';
      return 'mauve';
    }
    if (h < 15 || h >= 345) return l < 0.35 ? 'oxblood' : l > 0.72 ? 'pink' : 'red';
    if (h < 40) return l < 0.4 ? 'rust' : l > 0.72 ? 'peach' : 'orange';
    if (h < 65) return l < 0.45 ? 'ochre' : 'yellow';
    if (h < 160) return l < 0.35 ? 'forest green' : 'green';
    if (h < 195) return 'teal';
    if (h < 250) return l < 0.35 ? 'navy' : l > 0.72 ? 'sky blue' : 'blue';
    if (h < 290) return 'purple';
    return l > 0.65 ? 'pink' : 'magenta';
  }
  async function findColours(a) {
    const my = ++colourRun;
    const key = `arena-wrapped:colour:v2:${a.user.slug}:${YEAR}`;
    const cached = tryStore(() => JSON.parse(sessionStorage.getItem(key)));
    if (cached) return renderColours(a, cached);
    const byMonth = Array.from({ length: 12 }, () => []);
    a.saves.filter((s) => s.img && !s.priv).forEach((s) => byMonth[s.d.getMonth()].push(s));
    const picks = byMonth.map((l) => spread(l, 12));
    const total = picks.reduce((n, l) => n + l.length, 0);
    let done = 0;
    const months = [];
    for (const list of picks) {
      const row = [];
      for (let i = 0; i < list.length; i += 6) {
        if (my !== colourRun) return;
        const got = await Promise.all(list.slice(i, i + 6).map((s) => dominant(s.img)));
        got.forEach((c) => { if (c) row.push(c); });
        done += Math.min(6, list.length - i);
        const p = document.getElementById('colour-progress');
        if (p) p.textContent = `${fmt(done)} of ${fmt(total)} images read.`;
      }
      months.push(row);
    }
    if (my !== colourRun) return;
    tryStore(() => sessionStorage.setItem(key, JSON.stringify(months)));
    renderColours(a, months);
  }
  function renderColours(a, months) {
    const el = document.querySelector('[data-colour]');
    if (!el) return;
    const count = (list) => { const m = new Map(); list.forEach((c) => { const n = colourName(c); m.set(n, (m.get(n) || 0) + 1); }); return [...m].sort((x, y) => y[1] - x[1]); };
    const all = months.flat();
    if (!all.length) {
      el.querySelector('.side').innerHTML = `${sec('Your year in colour')}<h2 class="head">No colours to read.</h2><p class="quip">None of your images outside private channels could be read for a colour this year.</p>`;
      el.removeAttribute('data-wait');
      return;
    }
    const NEUTRAL = new Set(['off-white', 'pale grey', 'grey', 'charcoal', 'black']);
    const ranked = count(all);
    const yearTop = ranked[0][0];
    const yearColour = ranked.find(([n]) => !NEUTRAL.has(n))?.[0];
    const monthTops = months.map((row) => (row.length ? count(row)[0][0] : null));
    // no tie for first that month, so "more than any other" is true
    const leads = (m) => { const c = count(months[m]); return c.length < 2 || c[0][1] > c[1][1]; };
    // a month worth pointing out went an actual colour, different from the year's
    const vivid = monthTops.map((n, m) => ({ n, m })).find((x) => x.n && x.n !== yearTop && x.n !== yearColour && !NEUTRAL.has(x.n) && months[x.m].length >= 4 && leads(x.m));
    const led = monthTops.filter((n, m) => n === yearTop && leads(m)).length, read = monthTops.filter(Boolean).length;
    const quip = vivid ? `In ${MONTHS[vivid.m]}, ${vivid.n} came up more than any other colour.`
      : led && read > 1 ? `${yearTop[0].toUpperCase() + yearTop.slice(1)} came up most in ${led} of ${read} months.` : '';
    const sorted = months.map((row) => row.slice().sort((x, y) => hsl(x)[0] - hsl(y)[0] || hsl(x)[2] - hsl(y)[2]));
    const headline = NEUTRAL.has(yearTop)
      ? (yearColour ? `Your ${YEAR} was mostly ${yearTop}, with a lot of ${yearColour}.` : `Your ${YEAR} was mostly ${yearTop}.`)
      : `Your ${YEAR} was mostly ${yearTop}.`;
    el.querySelector('.side').innerHTML = `${sec('Your year in colour')}<h2 class="head xl">${headline}</h2>
      ${quip ? `<p class="quip">${quip}</p>` : ''}
      ${info(monthTops.map((n, m) => n && [MONTHS[m], n]).filter(Boolean).slice(0, 12))}`;
    el.querySelector('.main').innerHTML = `<div class="palette">${sorted.map((row, m) => `<div class="pal-row"><span>${MONTHS[m].slice(0, 3)}</span><div>${row.map((c) => `<i style="background:rgb(${c.join(',')})"></i>`).join('')}</div></div>`).join('')}</div>`;
    el.removeAttribute('data-wait');
  }

  // ---------- your Are.na twin ----------
  // The person who, on their own, saved the most of the same blocks you did this year.
  // For a sample of your blocks we ask Are.na which public channels each one sits in, tally the
  // channel owners (not you, not whoever uploaded it), then weigh by how many channels each keeps,
  // so the twin is the person most like you rather than the person who saves the most.
  let twinRun = 0;
  async function findTwin(a) {
    const my = ++twinRun;
    const key = `arena-wrapped:twin:v5:${a.user.slug}:${YEAR}`;
    const cached = tryStore(() => JSON.parse(sessionStorage.getItem(key)));
    if (cached) { renderTwin(a, cached); renderSavedYou(a, cached); return; }
    const all = [...a.blocks.values()].filter((b) => !b.priv);
    const found = all.filter((b) => b.maker && b.maker.slug !== a.user.slug);
    const own = all.filter((b) => b.maker?.slug === a.user.slug);
    // check the sign-in and learn this account's limit first (guest 30, free 120 a minute)
    const ended = () => {
      const el = document.querySelector('[data-twin] .side');
      if (el) el.innerHTML = `${sec('Your Are.na twin')}<h2 class="head">Your sign-in ended.</h2><p class="quip">Sign in again and we'll finish finding your twin.</p>`;
      const sv = document.querySelector('[data-savedyou] .side');
      if (sv) sv.innerHTML = `${sec('Who saved you')}<h2 class="head">Your sign-in ended.</h2><p class="quip">Sign in again to see who saved your blocks.</p>`;
    };
    if (authed) { try { await api('/me'); } catch (e) { if (e.status === 401) return ended(); } }
    if (my !== twinRun) return;
    // the same for every account, sized to a free account (120 a minute): 300 blocks, or all of them if fewer
    const want = Math.min(all.length, 300);
    const nOwn = Math.min(own.length, 70); // your own uploads: for the twin, and for who saved you
    const sample = [...spread(found, want - nOwn), ...spread(own, nOwn)];
    const tally = new Map(), savers = new Map(), savedCount = new Map();
    let ownChecked = 0;
    let done = 0, next = 0, stop = false;
    const started = Date.now();
    const leaders = () => [...tally.values()].sort((x, y) => y.ids.size - x.ids.size);
    async function lookup(b) {
      const r = await api(`/blocks/${b.id}/connections`, { per: 100 });
      const mineUpload = b.maker?.slug === a.user.slug;
      if (mineUpload) ownChecked++;
      for (const c of r.data || []) {
        const o = c.owner;
        if (mineUpload && o && o.type === 'User' && o.slug !== a.user.slug && c.visibility === 'public') {
          const s = savers.get(o.slug) || { user: { slug: o.slug, name: o.name || o.slug, avatar: o.avatar, initials: o.initials }, ids: new Set(), chans: {} };
          s.ids.add(b.id);
          const t2 = (c.title || c.slug || '').trim();
          s.chans[t2] = (s.chans[t2] || 0) + 1;
          savers.set(o.slug, s);
          savedCount.set(b.id, (savedCount.get(b.id) || 0) + 1);
        }
        if (!o || o.type !== 'User' || o.slug === a.user.slug || o.slug === b.maker?.slug) continue;
        if (c.visibility !== 'public') continue;
        const t = tally.get(o.slug) || { user: { slug: o.slug, name: o.name || o.slug, avatar: o.avatar, initials: o.initials }, ids: new Set(), chans: {} };
        t.ids.add(b.id);
        const title = (c.title || c.slug || '').trim();
        t.chans[title] = (t.chans[title] || 0) + 1;
        tally.set(o.slug, t);
      }
    }
    function progress() {
      const p = document.getElementById('twin-progress');
      if (!p) return;
      // time left from the pace so far
      const mins = Math.ceil(((Date.now() - started) / done) * (sample.length - done) / 60000);
      const lead = leaders()[0];
      p.innerHTML = `${fmt(done)} of ${fmt(sample.length)} blocks checked${mins > 1 ? `, about ${mins} minutes left` : ''}.`
        + (lead && lead.ids.size >= 2 ? ` In the lead so far: ${userLink(lead.user)}, ${lead.ids.size} shared.` : '');
    }
    async function worker() {
      while (!stop && next < sample.length) {
        if (my !== twinRun) { stop = true; return; }
        const b = sample[next++];
        try { await lookup(b); } catch (e) { if (e.status === 401) { stop = true; ended(); return; } }
        done++;
        progress();
        // stop early once someone is clearly ahead: at least 6 shared and twice the runner-up
        if (done >= 150 && done % 10 === 0) {
          const [first, second] = leaders();
          if (first && first.ids.size >= 6 && first.ids.size >= 2 * (second?.ids.size || 0)) stop = true;
        }
      }
    }
    // two lookups at once fits a free account's limit; a guest gets one
    const lanes = rateLimit >= 120 ? 2 : 1;
    await Promise.all(Array.from({ length: lanes }, worker));
    if (my !== twinRun) return;
    const cands = [...tally.values()].filter((t) => t.ids.size >= 2).sort((x, y) => y.ids.size - x.ids.size).slice(0, 8);
    const pg = document.getElementById('twin-progress');
    if (pg) pg.textContent = `${fmt(done)} checked. Weighing up the closest ${cands.length} matches…`;
    for (const t of cands) {
      if (my !== twinRun) return;
      try { const u = await api(`/users/${encodeURIComponent(t.user.slug)}`); t.channels = u.counts?.channels || 0; } catch { t.channels = 0; }
      t.score = t.ids.size / Math.log2(t.channels + 4);
    }
    if (my !== twinRun) return;
    cands.sort((x, y) => y.score - x.score);
    const result = {
      ownChecked,
      savedBy: [...savers.values()].sort((x, y) => y.ids.size - x.ids.size).slice(0, 5).map((s) => ({
        user: s.user, ids: [...s.ids], topChan: Object.entries(s.chans).sort((x, y) => y[1] - x[1])[0]?.[0] || '',
      })),
      saverCount: savers.size,
      mostSaved: [...savedCount].sort((x, y) => y[1] - x[1]).slice(0, 9),
      checked: done,
      list: cands.slice(0, 3).map((t) => ({
        user: t.user, ids: [...t.ids], channels: t.channels,
        topN: Math.max(0, ...Object.values(t.chans)),
        topChan: Object.entries(t.chans).sort((x, y) => y[1] - x[1])[0]?.[0] || '',
      })),
    };
    tryStore(() => sessionStorage.setItem(key, JSON.stringify(result)));
    renderTwin(a, result);
    renderSavedYou(a, result);
  }
  function renderSavedYou(a, res) {
    const el = document.querySelector('[data-savedyou]');
    if (!el || !res.savedBy) return;
    const top = res.savedBy[0];
    let side, main = '';
    if (!res.ownChecked) {
      side = `${sec('Who saved you')}<h2 class="head">No uploads of your own this year.</h2>
        <p class="quip">This counts blocks you added yourself, outside private channels.</p>`;
    } else if (!top) {
      side = `${sec('Who saved you')}<h2 class="head">We didn't find your blocks elsewhere.</h2>
        <p class="quip">${res.ownChecked === 1 ? 'The one upload we checked isn\'t' : `None of the ${fmt(res.ownChecked)} uploads we checked are`} in anyone else's public channel.</p>`;
    } else {
      const most = res.mostSaved.map(([id, n]) => ({ b: a.blocks.get(id), n })).filter((x) => x.b);
      side = `${sec('Who saved you')}<h2 class="head xl">${plural(res.saverCount, 'person', 'people')} saved your blocks.</h2>
        <p class="quip">${userLink(top.user)} took ${plural(top.ids.length, 'block')} of yours${top.topChan ? `, into ${esc(top.topChan)}` : ''}.</p>
        ${most[0] && most[0].n > 1 ? `<p class="quip">Your most saved went into ${plural(most[0].n, 'other channel')}.</p>` : ''}
        <p class="sec" style="margin-top:18px">Saved the most</p><ul class="people">${res.savedBy.map((x) => person(x.user, fmt(x.ids.length))).join('')}</ul>
        ${info([['Your uploads checked', fmt(res.ownChecked)], ['Saved by', plural(res.saverCount, 'person', 'people')]])}`;
      main = blocks(most.map((x) => x.b));
    }
    el.querySelector('.side').innerHTML = side;
    el.querySelector('.main').innerHTML = main;
    el.removeAttribute('data-wait');
  }
  function renderTwin(a, res) {
    const el = document.querySelector('[data-twin]');
    if (!el) return;
    const t = res.list[0];
    let side, main = '';
    if (!t) {
      side = `${sec('Your Are.na twin')}<h2 class="head">No twin this year.</h2>
        <p class="quip">Nobody else saved more than one of the ${fmt(res.checked)} blocks we checked.</p>
        ${info([['Blocks checked', fmt(res.checked)]])}`;
    } else {
      const n = t.ids.length;
      const shared = t.ids.map((id) => a.blocks.get(id)).filter(Boolean);
      const theirs = t.topChan ? ` ${t.topN >= n ? 'Theirs are' : `${fmt(t.topN)} of theirs ${t.topN === 1 ? 'is' : 'are'}`} in ${t.topChan}.` : '';
      const rest = res.list.slice(1);
      const nm = t.user.name.trim();
      const said = /[.!?]$/.test(nm) ? nm : `${nm}.`;
      el.dataset.shareLabel = 'Are.na twin';
      el.dataset.sharePost = `My Are.na twin is ${said}`;
      el.dataset.shareCaption = `${plural(n, 'block')} we both saved`;
      side = `${sec('Your Are.na twin')}<h2 class="head one" data-share="${esc(`My Are.na twin is ${said}`)}">Your Are.na twin is ${userLink(t.user)}${said === nm ? '' : '.'}</h2>
        <p class="quip" data-share="${esc(`We both saved the same ${plural(n, 'block')}.${theirs}`)}">You both saved the same ${plural(n, 'block')}.${esc(theirs)}</p>
        ${rest.length ? `<p class="sec" style="margin-top:18px">Also close</p><ul class="people">${rest.map((x) => person(x.user, `${fmt(x.ids.length)} shared`)).join('')}</ul>` : ''}
        ${info([['Shared blocks', fmt(n)], ['Their channels', fmt(t.channels)], ['Blocks checked', `${fmt(res.checked)} of ${fmt(a.blocks.size)}`]])}
        <div class="links"><a class="btn" href="https://www.are.na/${esc(t.user.slug)}" target="_blank" rel="noopener">See their Are.na</a></div>`;
      main = shared.length ? blocks(spread(shared, 9)) : '';
    }
    el.querySelector('.side').innerHTML = side;
    el.querySelector('.main').innerHTML = main;
    el.dataset.twinDone = '1';
    fitOne();
    el.removeAttribute('data-wait');
  }
  $('next').onclick = () => show(idx + 1);
  $('prev').onclick = () => show(idx - 1);
  $('close').onclick = () => reset();
  $('view').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) show(Number(b.dataset.go)); });
  document.addEventListener('keydown', (e) => {
    if ($('story').hidden || e.target.closest('select, input, textarea')) return;
    if (!$('share').hidden && e.key !== 'Escape') return;
    if (e.key === 'ArrowRight') show(idx + 1);
    if (e.key === 'ArrowLeft') show(idx - 1);
    if (e.key === 'Escape') { if (!$('share').hidden) $('share').hidden = true; else reset(); }
  });
  // swipe on phones
  let touch = null;
  $('cards').addEventListener('touchstart', (e) => { touch = e.touches[0]; }, { passive: true });
  $('cards').addEventListener('touchend', (e) => {
    if (!touch) return;
    const t = e.changedTouches[0], dx = t.clientX - touch.clientX, dy = t.clientY - touch.clientY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) show(idx + (dx < 0 ? 1 : -1));
    touch = null;
  });
  $('cards').addEventListener('click', (e) => {
    if (e.target.closest('button[data-share]')) openShare();
  });
  function reset(clear) {
    twinRun++; colourRun++;
    $('story').hidden = true;
    $('start').hidden = false;
    $('loading').hidden = true;
    $('ticker').innerHTML = '';
  }

  // ---------- share: draw the chapter on screen as a square image ----------
  const SITE = 'https://are-na-wrapped.com';
  const C = { bg: '#fff', text: '#333', muted: '#696969', rule: '#ededed', border: '#dedede', green: '#238020', greenBorder: '#b4d6b3', bar: '#dedede', hi: '#333', tile: '#f4f4f4' };
  const loadImg = (src) => new Promise((res) => {
    if (!src) return res(null);
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
  function wrapLines(ctx, text, maxW, maxLines) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width <= maxW || !line) line = t;
      else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
    // don't leave one word alone on the last line: bring the word before it down too
    const n = lines.length;
    if (n > 1 && !/\s/.test(lines[n - 1])) {
      const prev = lines[n - 2].split(' ');
      if (prev.length > 2) {
        const moved = prev.pop();
        const joined = `${moved} ${lines[n - 1]}`;
        if (ctx.measureText(joined).width <= maxW) { lines[n - 2] = prev.join(' '); lines[n - 1] = joined; }
      }
    }
    if (lines.length > maxLines) {
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (last && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      lines[maxLines - 1] = last.trimEnd() + '…';
    }
    return lines;
  }
  function fitText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    while (text && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
    return text + '…';
  }
  // anything named after a private channel says "a private channel" instead
  // a safety net under data-share: whole-word private channel names become "a private channel"
  const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function redact(t) {
    let out = String(t || '');
    for (const title of privTitles) out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${reEsc(title)}(?=$|[^\\p{L}\\p{N}])`, 'gu'), '$1a private channel');
    return out.replace(/^a private channel/, 'A private channel');
  }
  // what a share says for an element: its data-share stand-in if it names something private
  const shareOf = (el) => redact(el ? (el.dataset.share ?? el.textContent.trim()) : '');
  const font = (px, bold) => `${bold ? 'bold ' : ''}${px}px Arial, Helvetica, sans-serif`;

  // Square and crop-safe: X shows a single square whole, and crops several images to roughly 7:8 to 8:7,
  // so everything sits inside a wide margin and stacks top to bottom.
  // The card is drawn, then set smaller in the middle of a white square so there's room all around.
  // sizes: square for X; 4:5 is Instagram's tallest feed post (shown uncropped, and every slide
  // in a carousel must match); 9:16 for stories. The card sits in the middle with white around it.
  const FORMATS = {
    x: { W: 1200, H: 1200, zoom: 0.74, name: 'square' },
    post: { W: 1080, H: 1350, zoom: 0.86, name: 'instagram-post' },
    story: { W: 1080, H: 1920, zoom: 0.9, name: 'instagram-story' },
  };
  let shareFormat = 'x', drawIdx = 0, usedImgs = new Set();
  async function drawShare(card, fmt = shareFormat) {
    const f = FORMATS[fmt];
    const inner = await drawCard(card);
    const w = Math.round(f.W * f.zoom);
    const cv = document.createElement('canvas');
    cv.width = f.W; cv.height = f.H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, f.W, f.H);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(inner, (f.W - w) / 2, (f.H - w) / 2, w, w);
    return cv;
  }
  async function drawCard(card) {
    const W = 1200, H = 1200, P = 110, TW = W - P * 2;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    const side = card.querySelector('.side'), main = card.querySelector('.main');
    const q = (sel) => shareOf(side.querySelector(sel));
    const hasPic = main && main.querySelector('.palette, .bars, .cal, .chan, .block:not([data-priv]) img, .mosaic > div:not([data-priv]) img');

    // top: Are.na / Name / Year, like the page
    ctx.font = font(32, true);
    let x = P;
    const top = P + 20;
    ['Are.na', who.name || who.slug, `${YEAR}`].forEach((t, i, arr) => {
      const last = i === arr.length - 1;
      ctx.fillStyle = last ? C.text : C.muted;
      const ft = fitText(ctx, t, last ? W - P - x : 520);
      ctx.fillText(ft, x, top); x += ctx.measureText(ft).width;
      if (!last) { ctx.fillStyle = C.muted; ctx.fillText(' / ', x, top); x += ctx.measureText(' / ').width; }
    });

    // label with its rule
    let y = top + 84;
    ctx.fillStyle = C.muted; ctx.font = font(30); ctx.fillText(fitText(ctx, card.dataset.shareLabel || q('.sec'), TW), P, y);
    ctx.fillStyle = C.rule; ctx.fillRect(P, y + 18, TW, 2);
    y += 18;

    // the headline, then one witty line
    const head = q('.head');
    const hc = side.querySelector('.head')?.classList;
    const xl = hc?.contains('xl'), one = hc?.contains('one');
    if (head) {
      // big headings shrink to sit on one line (down to 58px, or 36px for .one); only longer ones wrap
      let hs = xl ? 96 : one ? 72 : 66;
      const min = one ? 36 : 58;
      ctx.font = font(hs, true);
      if (xl || one) { while (hs > min && ctx.measureText(head).width > TW) { hs -= 2; ctx.font = font(hs, true); } }
      const lh = Math.round(hs * 1.08);
      ctx.fillStyle = C.text;
      y += xl ? 22 : 14;
      wrapLines(ctx, head, TW, 3).forEach((l) => { y += lh; ctx.fillText(l, P, y); });
    }
    const quip = shareOf(side.querySelector('.quip'));
    ctx.fillStyle = C.text; ctx.font = font(40);
    y += 30;
    wrapLines(ctx, quip, TW, hasPic ? 2 : 4).forEach((l) => { y += 52; ctx.fillText(l, P, y); });

    // one picture below, centred, filling what's left above the footer
    const foot = H - P;
    const picTop = y + 50, picH = foot - 60 - picTop;
    if (card.dataset.shareCaption && picH > 140) await drawShared(ctx, main, card.dataset.shareCaption, P, picTop, TW, picH);
    else if (hasPic && picH > 140) await drawVisual(ctx, main, side, P, picTop, TW, picH);

    // bottom
    ctx.font = font(28); ctx.fillStyle = C.muted;
    ctx.fillText(`are.na/${who.slug}`, P, foot);
    ctx.textAlign = 'right'; ctx.fillStyle = C.text; ctx.font = font(28, true);
    ctx.fillText('are-na-wrapped.com', W - P, foot); ctx.textAlign = 'left';
    return cv;
  }

  // up to six shared blocks in a row or two, the caption under them
  async function drawShared(ctx, main, caption, x, y, w, h) {
    const els = [...main.querySelectorAll('.block:not([data-priv])')].filter((el) => el.querySelector('img')).slice(0, 6);
    const n = els.length;
    if (n) {
      const cols = n <= 3 ? n : 3, rows = Math.ceil(n / cols), g = 22, capH = 52;
      const s = Math.min((w - g * (cols - 1)) / cols, (h - capH - g * (rows - 1)) / rows);
      const ox = x + (w - (s * cols + g * (cols - 1))) / 2;
      const imgs = await Promise.all(els.map((el) => loadImg(el.querySelector('img').src)));
      imgs.forEach((im, i) => {
        const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols);
        const rx = ox + ((cols - inRow) * (s + g)) / 2; // a shorter last row sits in the middle
        const cx = rx + (i % cols) * (s + g), cy = y + row * (s + g);
        if (!im) { ctx.fillStyle = C.tile; ctx.fillRect(cx, cy, s, s); return; }
        const k = Math.min(s / im.naturalWidth, s / im.naturalHeight);
        const dw = im.naturalWidth * k, dh = im.naturalHeight * k;
        ctx.drawImage(im, cx + (s - dw) / 2, cy + (s - dh) / 2, dw, dh);
      });
      y += rows * s + (rows - 1) * g + 40;
    }
    ctx.fillStyle = C.muted; ctx.font = font(26); ctx.textAlign = 'center';
    ctx.fillText(caption, x + w / 2, y); ctx.textAlign = 'left';
  }
  async function drawVisual(ctx, main, side, x, y, w, h) {
    const bars = main.querySelector('.bars');
    if (bars) {
      const vals = [...bars.children].map((d) => ({ v: parseFloat(d.style.height) || 0, hi: d.classList.contains('hi') }));
      const axis = [...main.querySelectorAll('.axis span')].map((s) => s.textContent);
      const gap = vals.length > 12 ? 6 : 10, bw = (w - gap * (vals.length - 1)) / vals.length, bh = h - 50;
      vals.forEach((b, i) => {
        const hh = Math.max(2, (bh * b.v) / 100);
        ctx.fillStyle = b.hi ? C.hi : C.bar;
        ctx.fillRect(x + i * (bw + gap), y + bh - hh, bw, hh);
      });
      ctx.fillStyle = C.muted; ctx.font = font(24); ctx.textAlign = 'center';
      if (axis.length === vals.length) axis.forEach((t, i) => ctx.fillText(ctx.measureText(t).width > bw + gap - 4 ? t[0] : t, x + i * (bw + gap) + bw / 2, y + bh + 40));
      else axis.forEach((t, i) => ctx.fillText(t, x + (w * i) / (axis.length - 1) + (i === 0 ? 30 : i === axis.length - 1 ? -30 : 0), y + bh + 40));
      ctx.textAlign = 'left';
      return;
    }
    const pal = main.querySelector('.palette');
    if (pal) {
      const rows = [...pal.querySelectorAll('.pal-row')];
      const most = Math.max(1, ...rows.map((r) => r.querySelectorAll('i').length));
      const lab = 64, g = 6, cell = Math.min((w - lab - g * (most - 1)) / most, (h - g * 11) / 12);
      const oy = y + (h - (cell * 12 + g * 11)) / 2;
      rows.forEach((r, ri) => {
        const ry = oy + ri * (cell + g);
        ctx.fillStyle = C.muted; ctx.font = font(22); ctx.fillText(r.querySelector('span').textContent, x, ry + cell * 0.78);
        [...r.querySelectorAll('i')].forEach((sw, si) => { ctx.fillStyle = sw.style.background; ctx.fillRect(x + lab + si * (cell + g), ry, cell, cell); });
      });
      return;
    }
    const cal = main.querySelector('.cal');
    if (cal) {
      const rows = [...cal.querySelectorAll('.cal-row')];
      const lab = 60, g = 4, cell = Math.min((w - lab - g * 30) / 31, (h - g * 11) / 12);
      const oy = y + (h - (cell * 12 + g * 11)) / 2;
      rows.forEach((r, ri) => {
        const ry = oy + ri * (cell + g);
        ctx.fillStyle = C.muted; ctx.font = font(22); ctx.fillText(r.querySelector('span').textContent, x, ry + cell * 0.8);
        [...r.querySelectorAll('i')].forEach((c, ci) => {
          ctx.fillStyle = c.classList.contains('l3') ? C.hi : c.classList.contains('l2') ? C.muted : c.classList.contains('l1') ? C.bar : C.rule;
          ctx.fillRect(x + lab + ci * (cell + g), ry, cell, cell);
        });
      });
      return;
    }
    const chans = [...main.querySelectorAll('.chan')].slice(0, 1);
    if (chans.length) {
      const cols = chans.length === 1 ? 1 : 2, rows = Math.ceil(chans.length / cols), g = 24;
      const s = Math.min((w - g * (cols - 1)) / cols, (h - g * (rows - 1)) / rows);
      const ox = x + (w - (s * cols + g * (cols - 1))) / 2;
      chans.forEach((c, i) => {
        const cx = ox + (i % cols) * (s + g), cy = y + Math.floor(i / cols) * (s + g);
        const pub = c.classList.contains('pub');
        ctx.strokeStyle = pub ? C.greenBorder : C.border; ctx.lineWidth = 3;
        ctx.strokeRect(cx + 1.5, cy + 1.5, s - 3, s - 3);
        ctx.fillStyle = pub ? C.green : C.text; ctx.textAlign = 'center';
        ctx.font = font(44);
        const tl = wrapLines(ctx, c.classList.contains('priv') ? 'A private channel' : c.querySelector('.t').textContent, s - 60, 2);
        const meta = c.querySelector('.m');
        const by = pub || !c.classList.contains('priv') ? meta.querySelector('b')?.textContent || '' : '';
        const rest = meta.textContent.replace(meta.querySelector('b')?.textContent || '', '').trim();
        let ty = cy + s / 2 - (tl.length * 52) / 2 - 20;
        tl.forEach((l) => { ty += 52; ctx.fillText(l, cx + s / 2, ty); });
        ctx.font = font(26, true); ctx.fillText(fitText(ctx, by, s - 40), cx + s / 2, ty + 46);
        ctx.font = font(26); ctx.fillText(fitText(ctx, rest, s - 40), cx + s / 2, ty + 80);
        ctx.textAlign = 'left';
      });
      return;
    }
    const imgs = [...main.querySelectorAll('.block:not([data-priv]), .mosaic > div:not([data-priv])')].filter((el) => el.querySelector('img'));
    // start somewhere different per chapter, and in a Save all, skip pictures already used on another slide
    let pick = [];
    for (let k = 0; k < imgs.length; k++) {
      const el = imgs[(drawIdx * 7 + k) % imgs.length];
      const src = el.querySelector('img')?.src;
      if (!usedImgs.has(src)) { pick = [el]; usedImgs.add(src); break; }
    }
    if (!pick.length && imgs.length) pick = [imgs[(drawIdx * 7) % imgs.length]];
    if (pick.length) {
      const n = pick.length, cols = n === 1 ? 1 : n <= 2 ? 2 : 3, rows = Math.ceil(n / cols), g = 28, capH = n === 1 ? 0 : 40;
      const s = Math.min((w - g * (cols - 1)) / cols, (h - (g + capH) * (rows - 1) - capH) / rows);
      const ox = x + (w - (s * cols + g * (cols - 1))) / 2;
      const loaded = await Promise.all(pick.map((el) => loadImg(el.querySelector('img')?.src)));
      pick.forEach((el, i) => {
        const cx = ox + (i % cols) * (s + g), cy = y + Math.floor(i / cols) * (s + g + capH);
        const im = loaded[i];
        if (im) {
          const r = Math.min(s / im.naturalWidth, s / im.naturalHeight);
          const dw = im.naturalWidth * r, dh = im.naturalHeight * r;
          ctx.drawImage(im, cx + (s - dw) / 2, cy + (s - dh) / 2, dw, dh);
        } else {
          ctx.strokeStyle = C.border; ctx.lineWidth = 2; ctx.strokeRect(cx + 1, cy + 1, s - 2, s - 2);
          ctx.fillStyle = C.text; ctx.font = font(26);
          wrapLines(ctx, el.textContent.trim(), s - 36, Math.floor((s - 36) / 34)).forEach((l, k) => ctx.fillText(l, cx + 18, cy + 46 + k * 34));
        }
        const cap = el.querySelector('.cap')?.textContent.replace(/ /g, '').trim();
        if (cap && capH) {
          ctx.fillStyle = C.muted; ctx.font = font(22); ctx.textAlign = 'center';
          ctx.fillText(fitText(ctx, cap, s), cx + s / 2, cy + s + 30); ctx.textAlign = 'left';
        }
      });
      return;
    }
    const rows = [...side.querySelectorAll('.info div')].slice(0, Math.floor(h / 64));
    ctx.font = font(30);
    rows.forEach((r, i) => {
      const ry = y + i * 64;
      ctx.fillStyle = C.muted; ctx.textAlign = 'left'; ctx.fillText(r.querySelector('dt').textContent, x, ry + 40);
      ctx.fillStyle = C.text; ctx.font = font(30, true); ctx.textAlign = 'right'; ctx.fillText(r.querySelector('dd').textContent, x + w, ry + 40);
      ctx.font = font(30); ctx.textAlign = 'left';
      ctx.fillStyle = C.rule; ctx.fillRect(x, ry + 62, w, 2);
    });
  }

  // the share sheet
  let shareBlob = null;
  const shareLink = () => SITE + '/';
  const shareText = () => {
    const card = $('cards').children[idx];
    if (card.dataset.sharePost) return `${card.dataset.sharePost} My ${YEAR} on Are.na.`;
    const line = shareOf(card.querySelector('.head')) || `${shareOf(card.querySelector('.huge'))} ${shareOf(card.querySelector('.quip'))}`;
    const said = line.trim();
    return `${said}${/[.!?…”"]$/.test(said) ? '' : '.'} My ${YEAR} on Are.na.`;
  };
  let shareGen = 0, shareUrl = null;
  async function openShare() {
    const gen = ++shareGen;
    const sheet = $('share');
    sheet.hidden = false;
    $('share-status').textContent = 'Making the image';
    $('share-preview').removeAttribute('src');
    try {
      drawIdx = idx;
      usedImgs = new Set();
      $('share-preview').style.aspectRatio = `${FORMATS[shareFormat].W} / ${FORMATS[shareFormat].H}`;
      const cv = await drawShare($('cards').children[idx]);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
      if (gen !== shareGen) return; // a newer share was asked for meanwhile
      shareBlob = blob;
      if (shareUrl) URL.revokeObjectURL(shareUrl);
      shareUrl = URL.createObjectURL(shareBlob);
      $('share-preview').src = shareUrl;
      $('share-status').textContent = '';
    } catch (e) {
      if (gen !== shareGen) return;
      shareBlob = null;
      $('share-status').textContent = `Couldn't make the image: ${e.message}`;
    }
    const file = shareBlob && new File([shareBlob], fileName(), { type: 'image/png' });
    $('share-native').hidden = !(file && navigator.canShare && navigator.canShare({ files: [file] }));
    $('share-copy').hidden = !(shareBlob && window.ClipboardItem && navigator.clipboard?.write);
    $('share-x').href = `https://x.com/intent/post?text=${encodeURIComponent(shareText())}&url=${encodeURIComponent(shareLink())}`;
  }
  const slugify = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const fileName = () => `are-na-wrapped-${YEAR}-${who.slug}-${slugify(list[idx].name)}-${FORMATS[shareFormat].name}.png`;
  // pick a size
  $('share-sizes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fmt]');
    if (!b || b.dataset.fmt === shareFormat) return;
    shareFormat = b.dataset.fmt;
    [...$('share-sizes').children].forEach((x) => x.setAttribute('aria-pressed', x === b));
    openShare();
  });
  // every chapter at the chosen size, numbered in order, in one zip
  $('share-all').onclick = async () => {
    const btn = $('share-all');
    btn.disabled = true;
    const files = [];
    const cards = [...$('cards').children];
    usedImgs = new Set();
    try {
      // chapters about one particular block claim theirs before the rest choose
      const firstOnes = cards.map((c, i) => i).filter((i) => ['The first one', 'The latest'].includes(list[i].name));
      for (const i of firstOnes) { drawIdx = i; await drawCard(cards[i]); }
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        if (c.hasAttribute('data-wait')) continue; // still being worked out (twin, colours, who saved you)
        $('share-status').textContent = `Making ${i + 1} of ${cards.length}…`;
        drawIdx = i;
        const cv = await drawShare(c);
        const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
        files.push({ name: `${String(files.length + 1).padStart(2, '0')}-${slugify(list[i].name)}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const zip = makeZip(files);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zip);
      a.download = `are-na-wrapped-${YEAR}-${who.slug}-${FORMATS[shareFormat].name}.zip`;
      document.body.append(a); a.click(); a.remove();
      const twinLeft = cards.some((c) => c.hasAttribute('data-wait') && (c.querySelector('#twin-progress') || c.querySelector('#colour-progress')));
      // (an ended sign-in leaves the twin out without that note)
      $('share-status').textContent = `Saved ${files.length} images.${twinLeft ? ' A few chapters are still being worked out, so they aren\'t in there yet.' : ''}`;
    } catch (e) {
      $('share-status').textContent = `Couldn't save them all: ${e.message}`;
    } finally {
      btn.disabled = false;
      drawIdx = idx;
    }
  };
  // a plain (stored) zip: the PNGs are already compressed
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (d) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function makeZip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
      h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true);
      parts.push(new Uint8Array(h.buffer), name, f.data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
      c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + size;
    }
    const cdSize = central.reduce((s, p) => s + p.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }
  $('share-open').onclick = openShare;
  $('share-close').onclick = () => { $('share').hidden = true; };
  $('share').addEventListener('click', (e) => { if (e.target === $('share')) $('share').hidden = true; });
  $('share-native').onclick = async () => {
    try { await navigator.share({ files: [new File([shareBlob], fileName(), { type: 'image/png' })], text: shareText(), url: shareLink() }); } catch {}
  };
  $('share-save').onclick = () => {
    if (!shareBlob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(shareBlob); a.download = fileName();
    document.body.append(a); a.click(); a.remove();
  };
  $('share-copy').onclick = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': shareBlob })]); $('share-status').textContent = 'Image copied. Paste it into a post.'; }
    catch { $('share-status').textContent = 'Your browser wouldn\'t copy the image. Save it instead.'; }
  };
  $('share-link').onclick = async () => {
    try { await navigator.clipboard.writeText(shareLink()); $('share-status').textContent = 'Link copied.'; }
    catch { $('share-status').textContent = shareLink(); }
  };

  // ---------- start ----------
  const cacheKey = (slug) => `arena-wrapped:v3${authed ? 'p' : ''}:${slug}:${YEAR}`;
  function cleanSlug(v) {
    v = v.trim().replace(/^@/, '');
    const m = v.match(/are\.na\/([^/?#\s]+)/i);
    return (m ? m[1] : v).toLowerCase();
  }
  let runId = 0;
  async function run(slug) {
    const myRun = ++runId;
    twinRun++; colourRun++;
    $('story').hidden = true;
    $('start').hidden = false;
    authed = !!(token && me && me.slug === slug);
    const store = authed ? sessionStorage : localStorage;
    $('error').hidden = true;
    $('loading').hidden = false;
    busy(true);
    $('ticker').innerHTML = '';
    $('load-title').textContent = 'Finding your channels';
    $('load-detail').textContent = 'Starting';
    $('load-count').textContent = '0 blocks';
    $('load-fill').style.width = '0';
    history.replaceState(null, '', YEAR !== NOW_YEAR ? `?year=${YEAR}` : location.pathname);
    try {
      let data = tryStore(() => JSON.parse(store.getItem(cacheKey(slug))));
      // keep a copy for six hours so a second look is instant
      if (!data || Date.now() - new Date(data.fetched) > 6 * 36e5) {
        data = await gather(slug, myRun);
        if (myRun !== runId) return;
        tryStore(() => store.setItem(cacheKey(slug), JSON.stringify(data)));
      }
      if (myRun !== runId) return;
      play(analyze(data));
    } catch (e) {
      if (e.stale || myRun !== runId) return;
      if (e.status === 401) {
        // the sign-in was revoked or ran out: forget it and ask again
        signOut();
        $('loading').hidden = true;
        $('error').hidden = false;
        $('error').textContent = 'Your Are.na sign-in ended. Sign in again to see your year.';
        return;
      }
      $('loading').hidden = true;
      $('error').hidden = false;
      $('error').textContent = e.status === 404 ? `There's no Are.na account called “${slug}”. Check the name in your profile link.` : `Something went wrong: ${e.message}`;
    } finally {
      if (myRun === runId) {
        busy(false);
      }
    }
  }
  $('see-mine').onclick = () => { if (me) run(me.slug); };
  $('signin-btn').onclick = () => signIn();
  $('signout').onclick = () => signOut();
  showSignIn();
  if (params.get('error') && params.get('state')) {
    tryStore(() => sessionStorage.removeItem('aw:pkce'));
    history.replaceState(null, '', location.pathname);
    $('error').hidden = false;
    $('error').textContent = params.get('error') === 'access_denied' ? 'No problem. Sign in whenever you like.' : 'Are.na couldn\'t sign you in. Try again in a moment.';
  } else if (params.get('code') && CLIENT_ID) {
    finishSignIn(params.get('code'), params.get('state'))
      .then(() => { showSignIn(); run(me.slug); })
      .catch((e) => { $('error').hidden = false; $('error').textContent = e.message; showSignIn(); });
  } else if (me && token) run(me.slug); // still signed in from earlier in this tab
  // for testing on this computer only: ?guest=username reads someone's public year without signing in
  else if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && params.get('guest')) run(params.get('guest').toLowerCase());
})();
