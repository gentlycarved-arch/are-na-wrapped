// Are.na Wrapped: reads one person's public channels through the Are.na v3 API
// and turns the blocks they connected this year into a story.
(() => {
  const API = 'https://api.are.na/v3';
  const params = new URLSearchParams(location.search);
  const YEAR = Number(params.get('year')) || new Date().getFullYear();
  const $ = (id) => document.getElementById(id);
  $('year-label').textContent = YEAR;

  // ---------- small helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const plural = (n, one, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const longDate = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const clock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase().replace(' ', '');
  const hourName = (h) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : h < 12 ? `${h}am` : `${h - 12}pm`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tryStore = (fn) => { try { return fn(); } catch { return null; } };

  // ---------- the API, paced to Are.na's guest limit (30 a minute) ----------
  let waitUntil = 0;
  async function api(path, query = {}) {
    const url = new URL(API + path);
    Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
    for (let attempt = 0; attempt < 6; attempt++) {
      const now = Date.now();
      if (waitUntil > now) await countdown(waitUntil - now);
      const r = await fetch(url);
      const left = Number(r.headers.get('X-RateLimit-Remaining'));
      const reset = Number(r.headers.get('X-RateLimit-Reset'));
      if (r.status === 429) {
        const after = Number(r.headers.get('Retry-After')) || 20;
        waitUntil = Date.now() + after * 1000 + 300;
        continue;
      }
      if (!Number.isNaN(left) && left <= 1 && reset) waitUntil = Math.max(waitUntil, reset * 1000 + 400);
      if (r.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
      if (!r.ok) throw new Error(`Are.na answered ${r.status}`);
      return r.json();
    }
    throw new Error('Are.na kept saying slow down. Try again in a minute.');
  }
  async function countdown(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = Math.ceil((end - Date.now()) / 1000);
      $('load-wait').textContent = `Are.na lets guests ask 30 questions a minute. Waiting ${s}s.`;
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

  async function gather(slug) {
    const user = await api(`/users/${encodeURIComponent(slug)}`);
    const yearStart = new Date(YEAR, 0, 1).toISOString();
    const channels = [];
    await allPages(`/users/${encodeURIComponent(slug)}/contents`, { type: 'Channel' }, (list) => channels.push(...list));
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
      await allPages(`/channels/${ch.slug}/contents`, { user_id: user.id, sort: 'created_at_desc' }, (list) => {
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
      channels: channels.map((c) => ({ slug: c.slug, title: (c.title || c.slug).trim(), created: c.created_at, owner: c.owner?.slug, ownerName: c.owner?.name || c.owner?.slug, visibility: c.visibility })),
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
  const SOURCE_QUIP = {
    Instagram: (n) => `${fmt(n)} came from Instagram. It feeds you, you feed Are.na. The circle of life.`,
    Pinterest: (n) => `${fmt(n)} from Pinterest. We won't tell anyone.`,
    X: (n) => `${fmt(n)} rescued from X before they scrolled away forever.`,
    Tumblr: (n) => `${fmt(n)} from Tumblr. 2012 never really ended, did it.`,
    Google: (n) => `${fmt(n)} straight off Google. Image search is research.`,
    YouTube: (n) => `${fmt(n)} from YouTube. Watch later, connect now.`,
    'Are.na itself': (n) => `${fmt(n)} came from inside the house.`,
    Cosmos: (n) => `${fmt(n)} from Cosmos. Seeing other platforms, are we.`,
    Wikipedia: (n) => `${fmt(n)} from Wikipedia. A scholar.`,
    Reddit: (n) => `${fmt(n)} from Reddit. Someone had to.`,
  };

  // ---------- the year, worked out ----------
  // titles that are really filenames or image ids say nothing, so don't show them
  const fileish = (t) => !t || /\.(jpe?g|png|gif|webp|heic|avif|tiff?)\b|\?format=|^[\w.-]{14,}$|^(img|dsc|image|screen ?shot)[\s_-]?\d/i.test(t.trim()) || !/\s/.test(t.trim()) && /\d/.test(t);
  const shown = (t, max = 90) => (fileish(t) ? '' : t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t);
  const STOP = new Set('the and for with from that this your you are was were have has not but its into over than then them they their there what when where which who will just about more most some such only also very image images photo jpeg jpg png webp gif untitled copy final img dsc file screen shot pinterest instagram tumblr google html www http https com'.split(' '));

  function analyze(data) {
    const { user, channels } = data;
    const saves = data.saves.map((s) => ({ ...s, d: new Date(s.at) })).sort((a, b) => a.d - b.d);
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

    // streaks and silences
    let best = { len: 0 }, run = null, gap = { len: 0 };
    for (let i = 0; i < dayList.length; i++) {
      const d = fromKey(dayList[i]);
      const prev = i ? fromKey(dayList[i - 1]) : null;
      const diff = prev ? Math.round((d - prev) / 864e5) : null;
      if (diff === 1) run.len++, (run.to = d);
      else run = { len: 1, from: d, to: d };
      if (run.len > best.len) best = { ...run };
      if (diff && diff - 1 > gap.len) gap = { len: diff - 1, from: prev, to: d };
    }

    const words = count(
      saves.filter((s) => !fileish(s.title)).flatMap((s) => {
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
      daysSoFar: Math.max(1, Math.round((end - yearStartD) / 864e5)),
    };
  }

  // ---------- markup bits ----------
  function block(s, cap = true) {
    let inner;
    if (s.img) inner = `<img src="${esc(s.img)}" alt="${esc(shown(s.title))}" loading="lazy">`;
    else inner = `<span class="text">${esc(s.text || shown(s.title, 200) || s.host || s.type)}</span>`;
    const caption = cap ? `<div class="cap">${esc(shown(s.title, 60) || sourceName(s.host) || '')}&nbsp;</div>` : '';
    return `<div class="block"><div class="box">${inner}</div>${caption}</div>`;
  }
  const blocks = (list, cls = '', cap = true) => `<div class="blocks ${cls}">${list.map((s) => block(s, cap)).join('')}</div>`;
  const info = (rows, title) => `${title ? `<p class="sec">${title}</p>` : ''}<dl class="info">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const sec = (t) => `<p class="sec">${t}</p>`;
  function chanCard(c, n, note) {
    const pub = c.visibility === 'public';
    return `<a class="chan${pub ? ' pub' : ''}" href="https://www.are.na/${esc(c.owner || '')}/${esc(c.slug)}" target="_blank" rel="noopener">
      <span class="t">${esc(c.title)}</span>
      <span class="m"><b>by ${esc(c.ownerName || c.owner || '')}</b>${fmt(n)} ${n === 1 ? 'block' : 'blocks'} ${note}</span></a>`;
  }
  const avatar = (m) => `<span class="av">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : esc(m.initials || m.slug[0])}</span>`;
  const spread = (list, k) => { if (list.length <= k) return list; const step = list.length / k; return Array.from({ length: k }, (_, i) => list[Math.floor(i * step)]); };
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
    const add = (name, side, main = '') => out.push({ name, side, main });
    const ch = (slug) => a.chans[slug] || { slug, title: slug };
    const joined = new Date(user.created);

    add('Hello', `${sec(`${YEAR} on Are.na`)}<h2 class="head">${esc(firstName(user))}, you spent ${YEAR} connecting things.</h2>
      <p class="quip">We went through every public channel you touched and counted. Some of this will be flattering.</p>
      ${info([['Joined', `${MONTHS[joined.getMonth()]} ${joined.getFullYear()}`], ['Channels you\'re in', fmt(a.allChannels)], ['Touched this year', fmt(a.channelsRank.length)]], 'Info')}`,
      blocks(spread(a.saves.filter((s) => s.img), 9)));

    if (!N) {
      add('Hm', `${sec('Hm')}<h2 class="head">Not a single public block in ${YEAR}.</h2><p class="quip">Either it's all in private channels, or you had a very offline year. Both are fine. One is suspicious.</p>`);
      return out;
    }

    // total
    const every = a.hoursSoFar / N;
    const everyTxt = every < 1 ? `${Math.max(1, Math.round(every * 60))} minutes` : every < 48 ? `${Math.round(every * 10) / 10} hours` : `${Math.round(every / 24)} days`;
    const totalQuip = N < 60 ? 'Selective. Every one of these had to earn its place.'
      : N < 300 ? `About one every ${everyTxt}. A hobby, not a problem.`
      : N < 1200 ? `That's one every ${everyTxt}, sleep included.`
      : `One every ${everyTxt}. Are.na should be paying you rent.`;
    add('Blocks', `${sec('Blocks connected')}<p class="huge">${fmt(N)}</p><p class="quip">${totalQuip}</p>
      ${info([['Different blocks', fmt(a.blocks.size)], ['Channels', fmt(a.channelsRank.length)], ['Days you showed up', `${a.byDay.size} of ${a.daysSoFar}`], ['One every', everyTxt]])}`,
      `<div class="mosaic">${spread(a.saves.filter((s) => s.img), 24).map((s) => `<div><img src="${esc(s.img)}" alt="" loading="lazy"></div>`).join('')}</div>`);

    // first
    const first = a.saves[0];
    const dayN = Math.floor((first.d - new Date(YEAR, 0, 1)) / 864e5) + 1;
    const firstQuip = dayN === 1 && first.d.getHours() < 6 ? `At ${clock(first.d)} on New Year's. Before the fireworks smoke cleared.`
      : dayN === 1 ? `${clock(first.d)} on New Year's Day. You didn't even let the year load.`
      : dayN <= 7 ? `Day ${dayN}. Barely a pause.`
      : `It took you ${dayN} days to connect anything. Fashionably late.`;
    add('The first one', `${sec('The first one')}<h2 class="head">${esc(shown(first.title) || `A ${first.type.toLowerCase()} block`)}</h2><p class="quip">${firstQuip}</p>
      ${info([['Date', longDate(first.d)], ['Time', clock(first.d)], ['Into', esc(ch(first.ch).title)], first.host && ['From', esc(sourceName(first.host))]])}`,
      blocks([first], 'solo', false));

    // months
    const lastFull = a.monthDone ? a.lastMonth : a.lastMonth - 1;
    const span = a.months.slice(a.firstMonth, lastFull + 1);
    const avg = span.reduce((x, y) => x + y, 0) / Math.max(1, span.length);
    const top = a.months.indexOf(Math.max(...a.months));
    let low = a.firstMonth;
    for (let m = a.firstMonth; m <= lastFull; m++) if (a.months[m] < a.months[low]) low = m;
    const lowQuip = a.months[low] === 0 ? `${MONTHS[low]}: nothing. Not one block. We respect the silence.` : `${MONTHS[low]}: just ${a.months[low]}. Hopefully you were outside.`;
    add('Months', `${sec('Month by month')}<h2 class="head">${MONTHS[top]} was a lot.</h2>
      <p class="quip">${fmt(a.months[top])} blocks, ${Math.round((a.months[top] / avg) * 10) / 10}× your usual month. ${lowQuip}</p>
      ${info([['Busiest', `${MONTHS[top]}, ${fmt(a.months[top])}`], ['Quietest', `${MONTHS[low]}, ${fmt(a.months[low])}`], ['Usual month', `about ${Math.round(avg)}`]])}`,
      barChart(a.months, top, MONTHS.map((m) => m.slice(0, 3))));

    // biggest day
    const [bigKey, bigList] = [...a.byDay].sort((x, y) => y[1].length - x[1].length)[0];
    const bigD = fromKey(bigKey);
    const n = bigList.length;
    const bigQuip = n >= 40 ? 'Were you okay?' : n >= 20 ? 'Somebody found a rabbit hole and moved in.' : n >= 8 ? 'A big day, by your standards.' : 'Your biggest day. Restraint is a style.';
    const firstT = bigList[0].d, lastT = bigList[bigList.length - 1].d;
    const mins = Math.round((lastT - firstT) / 6e4);
    const fast = n > 4 && mins <= 120;
    add('Biggest day', `${sec(`Your biggest day`)}<h2 class="head">${DAYS[bigD.getDay()]}, ${longDate(bigD)}. ${fmt(n)} blocks in one day.</h2>
      <p class="quip">${bigQuip}${fast ? ` All of it in ${mins} minutes${firstT.getHours() < 5 ? ', on a school night' : ''}.` : ''}</p>
      ${info([['First', clock(firstT)], ['Last', clock(lastT)], ['Blocks', fmt(n)], ['Mostly into', esc(ch([...bigList.reduce((m, s) => m.set(s.ch, (m.get(s.ch) || 0) + 1), new Map())].sort((x, y) => y[1] - x[1])[0][0]).title)]])}`,
      blocks(spread(bigList, 12)));

    // hours
    const peak = a.hours.indexOf(Math.max(...a.hours));
    const night = a.hours.slice(0, 5).reduce((x, y) => x + y, 0);
    const nightP = pct(night, N);
    const early = pct(a.hours.slice(5, 9).reduce((x, y) => x + y, 0), N);
    const hourQuip = nightP >= 25 ? `${nightP}% of it happened between midnight and 5am. The best references are the ones that keep you up.`
      : peak >= 5 && peak < 9 ? 'Saving before most people have opened their eyes. Unwell, in a good way.'
      : peak >= 9 && peak < 17 ? 'Mostly during working hours. Your employer would like a word.'
      : peak >= 17 ? 'Evenings are for collecting. Dinner can wait.'
      : 'Late night, every night. Are.na is your nightcap.';
    add('Hours', `${sec('What time it was')}<h2 class="head">Your hour was ${hourName(peak)}.</h2><p class="quip">${hourQuip}</p>
      ${info([['In the ' + hourName(peak) + ' hour', fmt(a.hours[peak])], ['Midnight to 5am', `${nightP}%`], ['5am to 9am', `${early}%`]])}`,
      barChart(a.hours, peak, ['12am', '6am', 'noon', '6pm', '11pm'], true));

    // weekdays
    const wTop = a.weekdays.indexOf(Math.max(...a.weekdays));
    const wLow = a.weekdays.indexOf(Math.min(...a.weekdays));
    const weekendLow = wLow === 0 || wLow === 6;
    add('Weekdays', `${sec('Day of the week')}<h2 class="head">${DAYS[wTop]}s are for Are.na.</h2>
      <p class="quip">${fmt(a.weekdays[wTop])} blocks on ${DAYS[wTop]}s, ${fmt(a.weekdays[wLow])} on ${DAYS[wLow]}s. ${weekendLow ? 'Weekends are for living, apparently.' : `${DAYS[wLow]} is your day off. Nobody knows why.`}</p>
      ${info(DAYS.map((d, i) => [d, fmt(a.weekdays[i])]))}`,
      barChart(a.weekdays, wTop, DAYS.map((d) => d.slice(0, 3))));

    // calendar and streaks
    const gapTxt = a.gap.len >= 5 ? `The longest silence: ${longDate(new Date(a.gap.from.getTime() + 864e5))} to ${longDate(new Date(a.gap.to.getTime() - 864e5))}: ${a.gap.len} days of nothing. We hope it was a good trip.` : 'And you never went more than a few days without it.';
    add('Every day', `${sec('Every day of it')}<p class="huge">${a.best.len}</p>
      <p class="quip">${a.best.len === 1 ? 'day at a time. Never two in a row. Admirable restraint.' : `days in a row, ${longDate(a.best.from)} to ${longDate(a.best.to)}. ${a.best.len >= 14 ? 'That\'s a habit. Some would say a lifestyle.' : 'A good run.'}`}</p>
      <p class="quip">${gapTxt}</p>
      ${info([['Longest streak', `${a.best.len} ${a.best.len === 1 ? 'day' : 'days'}`], ['Longest silence', `${a.gap.len} days`], ['Days you showed up', fmt(a.byDay.size)]])}`,
      calendar(a));

    // channels
    const [topSlug, topN] = a.channelsRank[0];
    const share = pct(topN, N);
    const chQuip = share >= 50 ? `${share}% of everything went there. The other channels have noticed.`
      : share >= 25 ? `${share}% of your year. A clear favourite, but you share.`
      : `Only ${share}% went to the top one. Remarkably fair. Suspiciously fair.`;
    add('Channels', `${sec('Where it all went')}<h2 class="head">${esc(ch(topSlug).title)} got ${fmt(topN)}.</h2><p class="quip">${chQuip}</p>
      ${info(a.channelsRank.slice(0, 8).map(([s, v]) => [esc(ch(s).title), fmt(v)]))}`,
      `<div class="chans">${a.channelsRank.slice(0, 6).map(([s, v]) => chanCard(ch(s), v, `in ${YEAR}`)).join('')}</div>`);

    // new channels and lonely ones
    const lonely = a.channelsRank.filter(([, v]) => v === 1);
    const nc = a.newChannels.length;
    const ncQuip = nc === 0 ? 'No new channels at all. You know exactly where things go.'
      : nc === 1 ? `Just the one. A careful parent.`
      : nc >= 10 ? `A new one every ${Math.max(1, Math.round(a.daysSoFar / 7 / nc))} weeks. Commitment is optional.`
      : 'New ideas needed new homes.';
    const yearCount = Object.fromEntries(a.channelsRank);
    add('New channels', `${sec('New channels')}<p class="huge">${nc}</p><p class="quip">${nc === 1 ? 'new channel.' : 'new channels.'} ${ncQuip}</p>
      ${lonely.length ? `<p class="quip">${esc(ch(lonely[0][0]).title)} got exactly one block all year${lonely.length > 1 ? `, and so did ${lonely.length - 1} ${lonely.length - 1 === 1 ? 'other' : 'others'}` : ''}. ${lonely.length > 1 ? 'They are' : 'It is'} still waiting.</p>` : ''}
      ${nc ? info(a.newChannels.slice(0, 6).map((c) => { const d = new Date(c.created); return [esc(c.title), `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`]; }), 'Started') : ''}`,
      nc ? `<div class="chans">${a.newChannels.slice(0, 8).map((c) => chanCard(c, yearCount[c.slug] || 0, 'from you')).join('')}</div>` : '');

    // types
    const tm = Object.fromEntries(a.types);
    const imgP = pct(tm.Image || 0, N), linkP = pct(tm.Link || 0, N), embP = pct(tm.Embed || 0, N);
    const typeHead = imgP >= 80 ? `${imgP}% images.` : linkP >= 40 ? `${linkP}% links.` : embP >= 40 ? `${embP}% videos.` : 'A little bit of everything.';
    const typeQuip = imgP >= 80 ? 'You think in pictures. Words are for captions.'
      : linkP >= 40 ? 'You save the internet one tab at a time, so you can finally close them.'
      : embP >= 40 ? 'Are.na is your YouTube Watch Later now. It\'s nicer in here.'
      : (tm.Text || 0) >= N * 0.15 ? 'A lot of text blocks. You write things down. Rare.'
      : 'Images, links, files, notes. A balanced diet.';
    const names = { Image: 'Images', Link: 'Links', Text: 'Text', Attachment: 'Files', Embed: 'Embeds' };
    const sample = a.types.map(([t]) => a.saves.filter((s) => s.type === t).sort((x, y) => (y.img ? 1 : 0) - (x.img ? 1 : 0))[0]);
    add('Kinds', `${sec('What kind of things')}<h2 class="head">${typeHead}</h2><p class="quip">${typeQuip}</p>
      ${info(a.types.map(([t, v]) => [names[t] || t, fmt(v)]))}`,
      `<div class="blocks">${sample.map((s, i) => block({ ...s, title: '' }, false).replace('</div></div>', `</div><div class="cap">${names[a.types[i][0]] || a.types[i][0]}</div></div>`)).join('')}</div>`);

    // people
    const ownP = pct(a.own, N);
    const ownLine = ownP < 15 ? `Only ${fmt(a.own)} of your blocks were your own uploads. The rest you found. Curation is a craft.`
      : ownP > 70 ? `${ownP}% you added yourself. Mostly a maker, occasionally a borrower.`
      : `${fmt(a.own)} were yours, ${fmt(N - a.own)} you found on other people's channels.`;
    if (a.makers.length && a.makers[0][1] >= 3) {
      const [mSlug, mN] = a.makers[0];
      const m = a.makerInfo[mSlug];
      const theirs = a.saves.filter((s) => s.maker?.slug === mSlug && s.img);
      const mQuip = mN >= 25 ? 'At this point it\'s a collaboration. Maybe say hi.' : mN >= 10 ? 'You keep ending up in their channels. They know what they\'re doing.' : 'Your most borrowed-from. Good eye, both of you.';
      add('People', `${sec('Whose eye you trusted')}<h2 class="head">${plural(mN, 'block')} from ${esc(m.name || mSlug)}.</h2><p class="quip">${mQuip}</p><p class="quip">${ownLine}</p>
        <p class="sec" style="margin-top:18px">Most connected from</p><ul class="people">${a.makers.slice(0, 5).map(([s, v]) => `<li>${avatar(a.makerInfo[s])}<b>${esc(a.makerInfo[s].name || s)}</b><span>${fmt(v)}</span></li>`).join('')}</ul>`,
        theirs.length ? blocks(spread(theirs, 9)) : '');
    } else {
      add('People', `${sec('Whose blocks')}<h2 class="head">${ownP}% you added yourself.</h2><p class="quip">${ownP > 70 ? 'Mostly a maker, occasionally a borrower. You bring your own.' : ownLine}</p>
        ${info([['Your own', fmt(a.own)], ['Found elsewhere', fmt(N - a.own)], ['From different people', fmt(a.makers.length)]])}`,
        blocks(spread(a.saves.filter((s) => s.maker?.slug === user.slug), 9)));
    }

    // sources
    const src = a.sources.filter(([k]) => k);
    if (src.length) {
      const [sName, sN] = src[0];
      const quip = SOURCE_QUIP[sName] ? SOURCE_QUIP[sName](sN) : `${esc(sName)} gave you ${fmt(sN)}. You clearly know where to look.`;
      add('Sources', `${sec('Where you found it')}<h2 class="head">${esc(sName)}.</h2><p class="quip">${quip}</p>
        ${info([...src.slice(0, 6).map(([k, v]) => [esc(k), fmt(v)]), a.uploads && ['Your own files', fmt(a.uploads)]])}`,
        blocks(spread(a.saves.filter((s) => sourceName(s.host) === sName), 9)));
    }

    // the block that went everywhere
    const multi = [...a.blocks.values()].filter((b) => b.chans.size > 1).sort((x, y) => y.chans.size - x.chans.size);
    if (multi.length) {
      const b = multi[0];
      add('Couldn\'t decide', `${sec('Couldn\'t decide')}<h2 class="head">This one went into ${b.chans.size} channels.</h2>
        <p class="quip">${b.chans.size >= 4 ? 'You could not pick, so you did not.' : 'Some things belong in two places at once.'}</p>
        ${info([...[...b.chans].map((c) => [esc(ch(c).title), '']), ['Blocks in more than one', fmt(multi.length)]])}`,
        blocks([b], 'solo'));
    }

    // a word that kept coming back
    if (a.words.length && a.words[0][1] >= 3) {
      const [w, wn] = a.words[0];
      const withW = a.saves.filter((s) => s.title.toLowerCase().includes(w));
      add('A word', `${sec('A word that kept coming back')}<h2 class="head">“${esc(w)}”</h2><p class="quip">showed up in ${fmt(wn)} titles. Something's going on there.</p>
        ${info(a.words.slice(0, 6).map(([x, c]) => [esc(x), fmt(c)]), 'Most used in titles')}`,
        blocks(spread(withW, 9)));
    }

    // latest
    const last = a.saves[a.saves.length - 1];
    add('The latest', `${sec('The latest')}<h2 class="head">${esc(shown(last.title) || `A ${last.type.toLowerCase()} block`)}</h2>
      <p class="quip">${new Date().getFullYear() === YEAR ? 'Your most recent one. The year isn\'t over and neither are you.' : 'The last block of the year. A fitting send-off.'}</p>
      ${info([['Date', longDate(last.d)], ['Time', clock(last.d)], ['Into', esc(ch(last.ch).title)]])}`,
      blocks([last], 'solo', false));

    // summary
    const srcTop = src[0]?.[0];
    const mTop = a.makers[0] && a.makers[0][1] >= 3 ? a.makerInfo[a.makers[0][0]] : null;
    add('Your year', `${sec(`${esc(user.name || user.slug)} · ${YEAR}`)}<p class="huge">${fmt(N)}</p><p class="quip">blocks connected on Are.na in ${YEAR}.</p>
      ${info([['Top channel', esc(ch(topSlug).title)], ['Busiest month', MONTHS[top]], ['Biggest day', `${longDate(bigD)}, ${fmt(n)}`], ['Your hour', hourName(peak)], ['Longest streak', `${a.best.len} days`], srcTop && ['Top source', esc(srcTop)], mTop && ['Most connected from', esc(mTop.name || mTop.slug)]])}
      <div class="links"><a class="btn go" href="https://www.are.na/${esc(user.slug)}" target="_blank" rel="noopener" style="text-decoration:none">Open your Are.na</a><button class="btn" type="button" data-restart>See it again</button><button class="btn" type="button" data-other>Try another name</button></div>`,
      `<div class="mosaic">${spread(a.saves.filter((s) => s.img), 16).map((s) => `<div><img src="${esc(s.img)}" alt="" loading="lazy"></div>`).join('')}</div>`);
    return out;
  }

  // ---------- the story player ----------
  let idx = 0, list = [], who = null;
  function show(i) {
    idx = Math.max(0, Math.min(list.length - 1, i));
    [...$('cards').children].forEach((c, k) => c.classList.toggle('on', k === idx));
    [...$('progress').children].forEach((p, k) => p.classList.toggle('done', k <= idx));
    [...$('view').querySelectorAll('button')].forEach((b, k) => b.setAttribute('aria-current', k === idx));
    $('crumbs').innerHTML = `Are.na<i>/</i>${esc(who.name || who.slug)}<i>/</i>${YEAR}<i>/</i><b>${esc(list[idx].name)}</b>`;
    $('prev').disabled = idx === 0;
    $('next').disabled = idx === list.length - 1;
    window.scrollTo(0, 0);
  }
  function play(a) {
    who = a.user;
    list = cards(a);
    $('cards').innerHTML = list.map((c) => `<section class="card"><div class="side">${c.side}</div><div class="main">${c.main}</div></section>`).join('');
    $('progress').innerHTML = list.map(() => '<span></span>').join('');
    $('view').innerHTML = list.map((c, i) => `<li><button type="button" data-go="${i}">${esc(c.name)}</button></li>`).join('');
    $('start').hidden = true;
    $('story').hidden = false;
    show(0);
  }
  $('next').onclick = () => show(idx + 1);
  $('prev').onclick = () => show(idx - 1);
  $('close').onclick = () => reset();
  $('view').addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) show(Number(b.dataset.go)); });
  document.addEventListener('keydown', (e) => {
    if ($('story').hidden) return;
    if (e.key === 'ArrowRight') show(idx + 1);
    if (e.key === 'ArrowLeft') show(idx - 1);
    if (e.key === 'Escape') reset();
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
    if (e.target.closest('[data-restart]')) show(0);
    if (e.target.closest('[data-other]')) reset(true);
  });
  function reset(clear) {
    $('story').hidden = true;
    $('start').hidden = false;
    $('form').hidden = false;
    $('loading').hidden = true;
    $('ticker').innerHTML = '';
    if (clear) { $('slug').value = ''; history.replaceState(null, '', location.pathname); $('slug').focus(); }
  }

  // ---------- start ----------
  const cacheKey = (slug) => `arena-wrapped:v2:${slug}:${YEAR}`;
  function cleanSlug(v) {
    v = v.trim().replace(/^@/, '');
    const m = v.match(/are\.na\/([^/?#\s]+)/i);
    return (m ? m[1] : v).toLowerCase();
  }
  async function run(slug) {
    $('error').hidden = true;
    $('loading').hidden = false;
    $('form').querySelector('button').disabled = true;
    $('ticker').innerHTML = '';
    $('load-title').textContent = 'Finding your channels';
    $('load-detail').textContent = 'Starting';
    $('load-count').textContent = '0 blocks';
    $('load-fill').style.width = '0';
    const q = new URLSearchParams(location.search); q.set('u', slug);
    history.replaceState(null, '', `?${q}`);
    try {
      let data = tryStore(() => JSON.parse(localStorage.getItem(cacheKey(slug))));
      // keep a copy for six hours so a second look is instant
      if (!data || Date.now() - new Date(data.fetched) > 6 * 36e5) {
        data = await gather(slug);
        tryStore(() => localStorage.setItem(cacheKey(slug), JSON.stringify(data)));
      }
      play(analyze(data));
    } catch (e) {
      $('loading').hidden = true;
      $('error').hidden = false;
      $('error').textContent = e.status === 404 ? `There's no Are.na account called “${slug}”. Check the name in your profile link.` : `Something went wrong: ${e.message}`;
    } finally {
      $('form').querySelector('button').disabled = false;
    }
  }
  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const slug = cleanSlug($('slug').value);
    if (slug) run(slug);
  });
  const fromUrl = params.get('u');
  if (fromUrl) { $('slug').value = fromUrl; run(cleanSlug(fromUrl)); }
})();
