import { brand } from '../brand.config';
import { config } from '../config';
import type { Store } from '../data/store';
import { ANSWER_WINDOW_MS, FEED_PAGE, LEVELS, POST_INTERVAL_MS, PREDICTION_MAX, RATINGS } from '../shared/constants';
import { loadFlagger } from '../shared/flags';
import { board, browse, deckCards, leader, mythBusters, phoneState, pointsFor, type BoardItem, SORTS, type SortKey } from '../shared/game';
import { cleanPrediction, predictionError } from '../shared/text';
import type { Answer, StateName, Vote } from '../shared/types';
import { verdictBuzz } from '../ui/juice';
import { SFX } from '../ui/sound';
import { levelColor, mothershipSvg, ship, sprite } from '../ui/sprites';
import { paint, paintList } from '../ui/paint';
import { announce, toast } from '../ui/toast';
import { $, esc, vibrate } from '../ui/util';
import { mountJoin } from './join';

/** Narrow screens show one panel at a time; wide screens show both. */
type Panel = 'predict' | 'browse';
const BROWSE_HASH = '#predictions';
const SORT_LABEL: Record<SortKey, string> = { new: 'NEWEST', wildest: 'WILDEST', likely: 'MOST LIKELY', torate: 'TO RATE', cyber: 'CYBERBONKERS', mine: 'MINE' };
const EMPTY: Record<SortKey, string> = {
  new: 'NO PREDICTIONS YET.', wildest: 'NO PREDICTIONS YET.', likely: 'NO PREDICTIONS YET.',
  torate: "YOU'VE RATED THEM ALL.", cyber: 'NOTHING TAGGED CYBERBONKERS YET.', mine: 'NOTHING FROM YOU YET.',
};
/** Pause after a rating before the next card slides in, so the choice is seen. */
const ADVANCE_MS = 700;

export function mountPhone(root: HTMLElement, store: Store) {
  const P = {
    built: false,
    panel: (location.hash === BROWSE_HASH ? 'browse' : 'predict') as Panel,
    sort: 'new' as SortKey, one: false, at: 0, busy: false, solo: null as string | null,
    /** The order on screen is fixed until the view changes, so cards never move under a thumb. */
    order: null as string[] | null, known: new Set<string>(),
    buzzed: new Set<string>(), limit: FEED_PAGE, lastState: '' as StateName | '',
    isFlagged: undefined as undefined | ((t: unknown) => boolean),
  };
  let sideJoin: ReturnType<typeof mountJoin> | null = null, popJoin: ReturnType<typeof mountJoin> | null = null;
  /** A rating a visitor tapped before choosing a nickname; it is sent once they have one. */
  let wanted: (() => void) | null = null;
  void loadFlagger().then((f) => { P.isFlagged = f; render(); });

  function connecting() {
    root.innerHTML = `<div class="view" style="padding-top:60px;text-align:center">
      <h1 class="logo">PREDICTION<span>ENGINE</span></h1>
      <p class="px blink" style="font-size:12px;margin-top:40px;color:var(--c)" role="status">CONNECTING...</p>
      <div id="retry"></div></div>`;
  }
  function connectFailed() {
    toast('COULD NOT CONNECT TO GAME SERVER', 4000);
    const r = root.querySelector('#retry');
    if (r && !r.firstChild) {
      r.innerHTML = '<button class="big" style="margin-top:30px" id="retryBtn">RETRY</button>';
      $('#retryBtn').addEventListener('click', () => location.reload());
    }
  }
  const connectTimer = setTimeout(() => { if (!store.ready) connectFailed(); }, config.connectTimeoutMs);

  const player = () => {
    const p = store.state.players[store.me];
    return p?.name && store.joinVerdict?.ok ? p : null;
  };

  function buildShell() {
    P.built = true;
    root.innerHTML = `
    <div class="topwrap">
      <div class="top">
        <button type="button" class="brandmark px" data-go="predict">PREDICTION <em>ENGINE</em></button>
        <span id="ph-name"></span><span class="score" id="ph-score" title="Quiz score"></span>
        <button id="sndBtn" aria-pressed="${SFX.on}">${SFX.on ? 'SND ON' : 'SND OFF'}</button>
      </div>
      <div id="recon" class="recon px" role="status" hidden>RECONNECTING</div>
    </div>
    <section class="view" id="v-main" hidden></section>
    <div class="layout" id="v-app">
      <aside class="side-panel" id="v-side">
        <div id="v-guest">
          <div class="intro">
            <div class="presents px">${esc(brand.presentsLine)}</div>
            <h1 class="logo">${esc(brand.title.first)}<span>${esc(brand.title.second)}</span></h1>
          </div>
          <div class="march" aria-hidden="true">${[1, 2, 3, 4, 5].map((l) => sprite(l, 4)).join('')}</div>
          <p class="blurb">2026 was the wildest year of AI developments and hype yet. But what lies ahead? Make your predictions for 2027.</p>
          <p class="blurb">Then vote on what you think is most likely to take place.</p>
          <button type="button" class="big skip" data-go="browse">SEE ALL 2027 PREDICTIONS</button>
          <div id="sidejoin"></div>
        </div>
        <div id="v-write" hidden>
          <label class="prefix" for="predInp" style="display:block">IN 2027...</label>
          <textarea id="predInp" class="inp" maxlength="${PREDICTION_MAX}" placeholder="I predict that..."></textarea>
          <div class="count" id="count">0/${PREDICTION_MAX}</div>
          <button class="big" id="fireBtn">FIRE</button>
          <button type="button" class="linkbtn px" id="fired" data-go="mine"></button>
          <button type="button" class="big skip" data-go="browse">SEE ALL 2027 PREDICTIONS</button>
        </div>
        <p class="over px" id="v-locked" hidden>LOCKED. SEE YOU IN 2027.</p>
      </aside>
      <section class="board" id="v-board" aria-label="Predictions">
        <p class="shiptext"><b class="px">MOTHERSHIP:</b> send the wildest predictions into orbit. Highest rated prediction wins.</p>
        <button type="button" class="spot" id="spot" hidden></button>
        <div class="toolbar">
          <div class="sorts" id="sorts" role="group" aria-label="Sort and filter">${SORTS.map((k) => `<button type="button" data-sort="${k}">${SORT_LABEL[k]}</button>`).join('')}</div>
          <div class="modes" id="modes" role="group" aria-label="Layout"><button type="button" data-one="">ALL</button><button type="button" data-one="1">ONE BY ONE</button></div>
        </div>
        <button class="chip px" id="newchip" hidden></button>
        <ul id="feed" class="plain feed"></ul>
        <div id="deck" hidden>
          <div id="deckcard"></div>
          <div class="deck-nav"><button type="button" class="big more" data-step="-1">BACK</button><span class="px" id="deckpos" role="status"></span><button type="button" class="big more" data-step="1">NEXT</button></div>
          <p class="deck-keys">Keyboard: arrows to move, 1 to 5 to rate, C for CYBERBONKERS.</p>
        </div>
        <p class="empty px" id="feedEmpty" hidden></p>
        <button class="big more" id="moreBtn" hidden>SHOW MORE</button>
      </section>
    </div>
    <nav class="tabs" id="tabs" aria-label="Game views">${(['predict', 'browse', 'mine'] as const).map((t) => `<button data-go="${t}">${t.toUpperCase()}</button>`).join('')}</nav>
    <dialog id="joinpop" aria-labelledby="joinpop-h">
      <button type="button" class="close px" id="popClose">CLOSE</button>
      <h2 class="px" id="joinpop-h">PICK A NICKNAME TO RATE</h2>
      <div id="popjoin"></div>
    </dialog>`;
    sideJoin = mountJoin($('#sidejoin'), store, 'side');
    popJoin = mountJoin($('#popjoin'), store, 'pop', () => {
      $<HTMLDialogElement>('#joinpop').close();
      const send = wanted; wanted = null; send?.(); render();
    });
    $('#popClose').addEventListener('click', () => $<HTMLDialogElement>('#joinpop').close());
    $<HTMLDialogElement>('#joinpop').addEventListener('close', () => { if (!player()) wanted = null; });
    $('#sndBtn').addEventListener('click', () => {
      SFX.setOn(!SFX.on); SFX.init();
      $('#sndBtn').textContent = SFX.on ? 'SND ON' : 'SND OFF';
      $('#sndBtn').setAttribute('aria-pressed', String(SFX.on));
    });
    $('#predInp').addEventListener('input', () => render());
    $('#fireBtn').addEventListener('click', fire);
    $('#newchip').addEventListener('click', () => { reorder(); render(); toBoardTop(); });
    $('#moreBtn').addEventListener('click', () => { P.limit += FEED_PAGE; render(); });
    $('#sorts').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-sort]');
      if (b) { P.sort = b.dataset.sort as SortKey; reorder(); render(); toBoardTop(); }
    });
    $('#modes').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-one]');
      if (b) { P.one = !!b.dataset.one; render(); }
    });
    $('#spot').addEventListener('click', () => {
      const id = $('#spot').dataset.id!;
      P.sort = 'wildest'; reorder(); P.one = true; render();
      P.at = Math.max(0, P.order?.indexOf(id) ?? 0); render();
    });
    let touch: { x: number; y: number } | null = null;
    $('#deck').addEventListener('touchstart', (e) => { touch = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
    $('#deck').addEventListener('touchend', (e) => {
      if (!touch) return;
      const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
      touch = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  function reorder() { P.order = null; P.limit = FEED_PAGE; P.at = 0; }
  const toBoardTop = () => scrollTo({ top: 0 });
  function step(by: number) {
    P.at = Math.min(Math.max(0, P.at + by), Math.max(0, (P.order?.length ?? 1) - 1));
    render();
  }

  /** Moves between writing and browsing. The address changes too, so Back works and the board can be linked to. */
  function go(to: Panel | 'mine') {
    const panel: Panel = to === 'predict' ? 'predict' : 'browse';
    if (to === 'mine') { P.sort = 'mine'; P.one = false; reorder(); } else if (to === 'browse' && P.sort === 'mine') { P.sort = 'new'; reorder(); }
    if (panel !== P.panel) {
      P.panel = panel;
      history.pushState(history.state, '', panel === 'browse' ? BROWSE_HASH : location.pathname + location.search);
    }
    render(); scrollTo({ top: 0 });
  }
  addEventListener('popstate', () => { P.panel = location.hash === BROWSE_HASH ? 'browse' : 'predict'; render(); });

  /** Runs a rating now, or asks a visitor for a nickname first. */
  function rate(send: () => void) {
    if (player()) { send(); return; }
    wanted = send;
    popJoin!.sync();
    $<HTMLDialogElement>('#joinpop').showModal();
  }
  function vote(id: string, v: Vote) {
    rate(() => {
      store.vote(id, v).catch((err) => { console.error(err); toast('RATING NOT COUNTED'); });
      const here = P.at;
      if (P.one && P.order?.[here] === id) setTimeout(() => { if (P.one && P.at === here) step(1); }, ADVANCE_MS);
    });
  }
  const tag = (id: string) => rate(() => { store.tag(id, !store.state.tags[id]?.[store.me]).catch((err) => { console.error(err); toast('TAG NOT COUNTED'); }); });

  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const nav = t.closest<HTMLButtonElement>('button[data-go]');
    if (nav) { go(nav.dataset.go as Panel | 'mine'); return; }
    const arrow = t.closest<HTMLButtonElement>('button[data-step]');
    if (arrow) { step(Number(arrow.dataset.step)); return; }
    const b = t.closest<HTMLButtonElement>('button[data-act]');
    if (!b || b.disabled) return;
    const { act, id = '', v = '' } = b.dataset;
    SFX.init();
    if (act === 'answer') {
      SFX.blip(); vibrate(20);
      if (store.state.cards[id]?.deck === 'arrival') P.solo = id;
      store.answer(id, v as Answer).catch((err) => { console.error(err); toast('TOO LATE, OR NOT SENT'); if (P.solo === id) P.solo = null; render(); });
    } else if (act === 'next') { P.solo = null; scrollTo({ top: 0 }); } else if (act === 'vote') {
      SFX.blip(); vote(id, Number(v) as Vote);
    } else if (act === 'tag') {
      SFX.blip(); tag(id);
    }
    render();
  });

  addEventListener('keydown', (e) => {
    if (!P.built || !P.one || root.hidden || e.metaKey || e.ctrlKey || e.altKey || $('#v-app').hidden) return;
    if ($<HTMLDialogElement>('#joinpop').open || (e.target as HTMLElement).closest('input, textarea')) return;
    const id = P.order?.[P.at], x = id ? store.state.preds[id] : undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); return; }
    if (!id || !x || x.pid === store.me || store.frozen() || !store.canAct()) return;
    if (/^[1-5]$/.test(e.key)) { SFX.init(); SFX.blip(); vote(id, Number(e.key) as Vote); render(); } else if (e.key.toLowerCase() === 'c') { tag(id); render(); }
  });

  async function fire() {
    const inp = $<HTMLTextAreaElement>('#predInp');
    const text = cleanPrediction(inp.value);
    const bad = predictionError(text);
    if (bad) { toast(bad); return; }
    if (P.busy || !store.canAct()) return;
    P.busy = true; inp.value = '';
    SFX.init(); SFX.start(); vibrate(30);
    try { await store.submit(text); toast('SENT. IT SHOWS ONCE APPROVED', 3000); } catch (err) {
      console.error(err); inp.value = text; toast('NOT SENT. WAIT A MOMENT AND TRY AGAIN', 3000);
    }
    P.busy = false; render();
  }

  /* ---------- quiz pieces ---------- */
  function myScore() {
    const s = store.state;
    let total = 0;
    for (const [id, a] of Object.entries(s.answers)) {
      const mine = a[store.me], key = s.keys[id], card = s.cards[id];
      if (mine && key && card) total += pointsFor((mine.a === 'real') === key.real, card.deck === 'arrival', mine.ts, s.opened[id]);
    }
    return total;
  }
  const secondsLeft = (id: string) => Math.max(0, Math.ceil(((store.state.opened[id] ?? 0) + ANSWER_WINDOW_MS - store.now()) / 1000));
  const answerButtons = (id: string, off: boolean) => `<div class="ab">${(['real', 'fake'] as Answer[]).map((v) =>
    `<button class="big ans ${v}" data-act="answer" data-id="${id}" data-v="${v}"${off || !store.canAct() ? ' disabled' : ''}>${v.toUpperCase()}</button>`).join('')}</div>`;

  const levelButtons = (id: string, mine: Vote | undefined, off: boolean) => `<p class="px lv-q">HOW WILD IS IT?</p><div class="lvs">${RATINGS.map((n) =>
    `<button class="lv${mine === n ? ' on' : ''}" style="--rc:${levelColor(n)}" aria-pressed="${mine === n}" data-act="vote" data-id="${esc(id)}" data-v="${n}" aria-label="${LEVELS[n - 1]}, ${n} of 5"${off ? ' disabled' : ''}>${sprite(n, 3)}<span>${LEVELS[n - 1]}</span></button>`).join('')}</div>`;

  function reveal(id: string) {
    const s = store.state, key = s.keys[id], mine = s.answers[id]?.[store.me];
    if (!key) return '<p class="px empty" role="status">CHECKING...</p>';
    const ok = mine && (mine.a === 'real') === key.real;
    const pts = mine ? pointsFor(!!ok, s.cards[id].deck === 'arrival', mine.ts, s.opened[id]) : 0;
    const vote = key.seed ? s.votes[key.seed]?.[store.me] : undefined;
    return `<div class="verdict ${key.real ? 'real' : 'fake'}"><b class="px">IT'S ${key.real ? 'REAL' : 'FAKE'}</b>
      <span class="px">${!mine ? 'NO ANSWER' : ok ? `YOU GOT IT +${pts}` : 'NOT THIS TIME'}</span></div>
      <p class="explain">${esc(key.explainer)}</p>
      ${key.source ? `<p class="src"><a href="${esc(key.source)}" target="_blank" rel="noopener">Read the source</a></p>` : ''}
      ${key.seed ? `<div class="follow"><p>Didn't happen in 2026. Will it take place in 2027?</p><p class="seedtext">${esc(key.seedText)}</p>
        ${levelButtons(key.seed, vote, false)}</div>` : ''}`;
  }
  /** Buzz once when the answer to a card on screen arrives. */
  function buzz(state: StateName) {
    const s = store.state;
    const id = state === 'ARRIVAL' ? P.solo : state === 'LIVE_QUIZ' && s.show.card && s.revealed[s.show.card] ? s.show.card : null;
    const mine = id ? s.answers[id]?.[store.me] : undefined, key = id ? s.keys[id] : undefined;
    if (!mine || !key || P.buzzed.has(`${id}:${mine.ts}`)) return;
    P.buzzed.add(`${id}:${mine.ts}`);
    verdictBuzz((mine.a === 'real') === key.real);
  }
  const holding = (title: string, line: string) => `<div class="hold"><h2 class="px">${title}</h2><p>${line}</p><p class="px big-score">${myScore()}</p><p class="px dimtxt">YOUR SCORE</p></div>`;

  function mainHtml(state: StateName) {
    const s = store.state;
    if (state === 'ARRIVAL') {
      const deck = deckCards(s, 'arrival');
      const card = (P.solo && deck.find((c) => c.id === P.solo)) || deck.find((c) => !s.answered[c.id]?.[store.me] && !s.revealed[c.id]);
      if (!card) return holding("YOU'RE IN", 'Watch the big screen. The live round starts soon.');
      const done = !!s.answered[card.id]?.[store.me];
      const n = deck.indexOf(deck.find((c) => c.id === card.id)!) + 1;
      return `<p class="sect">WARM UP ${n} OF ${deck.length}: REAL OR FAKE?</p><p class="headline">${esc(card.text)}</p>
        ${done ? `${reveal(card.id)}<button class="big" data-act="next" style="margin-top:20px">NEXT</button>` : answerButtons(card.id, false)}`;
    }
    if (state === 'PAUSED') return holding('BACK AT 5', 'Grab a drink.');
    if (state === 'LIVE_QUIZ') {
      const id = s.show.card;
      if (!id || !s.cards[id]) return holding('GET READY', 'Eyes on the big screen.');
      const mine = !!s.answered[id]?.[store.me], left = secondsLeft(id);
      let body: string;
      if (s.revealed[id]) body = reveal(id);
      else body = `${answerButtons(id, mine || left === 0)}<p class="px timer" role="timer">${mine ? 'LOCKED IN' : left ? `${left}s` : "TIME'S UP"}</p>`;
      return `<p class="sect">REAL OR FAKE?</p><p class="headline">${esc(s.cards[id].text)}</p>${body}`;
    }
    if (state === 'QUIZ_RESULTS') {
      const ranks = mythBusters(s, P.isFlagged);
      const i = ranks.findIndex((r) => r.pid === store.me);
      return `${holding(i >= 0 ? `YOU CAME #${i + 1}` : 'RESULTS', `Out of ${ranks.length} players.`)}${rankTable(ranks.slice(0, 5))}`;
    }
    return '';
  }
  const rankTable = (rows: ReturnType<typeof mythBusters>) => `<table class="hs"><tbody>${rows.map((r, i) =>
    `<tr class="${r.pid === store.me ? 'me' : ''}"><td class="r">${i + 1}</td><td style="color:${esc(r.color)}">${esc(r.name)}</td><td class="s">${r.points}</td></tr>`).join('')}</tbody></table>`;

  /* ---------- board ---------- */
  function cardHtml(x: BoardItem, frozen: boolean) {
    const mine = x.pid === store.me, my = store.state.votes[x.id]?.[store.me], tagged = !!store.state.tags[x.id]?.[store.me];
    const off = frozen || !store.canAct() ? ' disabled' : '';
    // The header shows the crowd's call: that level's alien, its name, and a five-step meter filled to the average.
    const meter = RATINGS.map((n) => `<i style="--rc:${levelColor(n)};--fill:${Math.round(100 * Math.min(1, Math.max(0, (x.avg ?? 0) - (n - 1))))}%"></i>`).join('');
    return `<article class="pred${x.level ? '' : ' unrated'}"${x.level ? ` style="--lc:${levelColor(x.level)}"` : ''}>
      <header class="pred-head">${sprite(x.level ?? 1, 6)}<div class="pred-call"><b class="px">${x.level ? LEVELS[x.level - 1] : 'UNRATED'}</b>
        <span>${x.level ? `${x.avg!.toFixed(1)} from ${x.total} rating${x.total === 1 ? '' : 's'}` : 'No ratings yet'}</span><div class="meter" aria-hidden="true">${meter}</div></div></header>
      <p class="pred-text">${esc(x.text)}</p>
      <p class="pred-by">${ship(esc(x.color), 2)}<span style="color:${esc(x.color)}">${esc(x.author)}</span>${x.cyber ? `<em class="px cybertxt">CYBERBONKERS ${x.cyber}</em>` : ''}</p>
      ${mine ? `<p class="px pred-mine">${x.pending ? 'WAITING FOR APPROVAL' : 'YOURS'}</p>` : frozen ? '' : `<div class="pred-act">${levelButtons(x.id, my, !!off)}
        <button class="cyb px${tagged ? ' on' : ''}" aria-pressed="${tagged}" data-act="tag" data-id="${esc(x.id)}"${off}>${sprite(6, 3)}CYBERBONKERS</button></div>`}</article>`;
  }

  function renderBoard(frozen: boolean) {
    const s = store.state;
    for (const b of $('#sorts').querySelectorAll<HTMLButtonElement>('button')) {
      const key = b.dataset.sort as SortKey;
      b.hidden = (key === 'mine' && !player()) || (key === 'torate' && frozen);
      b.classList.toggle('on', key === P.sort); b.setAttribute('aria-pressed', String(key === P.sort));
    }
    for (const b of $('#modes').querySelectorAll<HTMLButtonElement>('button')) {
      const on = !!b.dataset.one === P.one;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    }
    // Nothing is listed until the word filter has loaded.
    if (!P.isFlagged) return;
    const everything = board(s, P.isFlagged);
    const top = leader(everything);
    $('#spot').hidden = !top;
    // Smaller in one-by-one view, so the card and its buttons stay close to the top.
    $('#spot').classList.toggle('compact', P.one);
    if (top) {
      // A new leader flies in.
      if ($('#spot').dataset.id !== top.id) { const el = $('#spot'); el.classList.remove('fly'); void el.offsetWidth; el.classList.add('fly'); }
      $('#spot').dataset.id = top.id;
      paint($('#spot'), `${mothershipSvg(7)}<span><b class="px">WILDEST SO FAR</b><i>${esc(top.text)}</i><small><em style="color:${esc(top.color)}">${esc(top.author)}</em><em style="color:${levelColor(top.level!)}">${LEVELS[top.level! - 1]} ${top.avg!.toFixed(1)} · ${top.total} RATINGS</em></small></span>`);
    }
    const pool = P.sort === 'mine' ? board(s, P.isFlagged, store.me) : everything;
    const list = browse(pool, P.sort, store.me, (id) => !!s.votes[id]?.[store.me]);
    const byId = new Map(pool.map((x) => [x.id, x]));
    if (!P.order?.length || P.sort === 'mine') { P.order = list.map((x) => x.id); P.known = new Set(pool.map((x) => x.id)); }
    // Your own new prediction goes straight to the top; other people's wait behind the button.
    for (const x of list) if (x.pid === store.me && !P.known.has(x.id)) { P.order.unshift(x.id); P.known.add(x.id); }
    P.order = P.order.filter((id) => byId.has(id));
    const fresh = list.filter((x) => !P.known.has(x.id)).length;
    const vis = P.order.map((id) => byId.get(id)!);
    $('#newchip').hidden = !fresh;
    $('#newchip').textContent = `${fresh} NEW. TAP TO SHOW`;
    $('#feed').hidden = P.one;
    $('#deck').hidden = !P.one || !vis.length;
    if (P.one) {
      P.at = Math.min(P.at, Math.max(0, vis.length - 1));
      const x = vis[P.at];
      paint($('#deckcard'), x ? cardHtml(x, frozen) : '');
      $('#deckpos').textContent = vis.length ? `${P.at + 1} OF ${vis.length}` : '';
      const [back, next] = $('#deck').querySelectorAll<HTMLButtonElement>('button[data-step]');
      back.disabled = P.at === 0; next.disabled = P.at >= vis.length - 1;
    } else paintList($('#feed'), vis.slice(0, P.limit).map((x) => ({ id: x.id, html: cardHtml(x, frozen) })));
    $('#feedEmpty').hidden = vis.length > 0;
    $('#feedEmpty').textContent = EMPTY[P.sort];
    $('#moreBtn').hidden = P.one || vis.length <= P.limit;
  }

  function renderSide(frozen: boolean) {
    const s = store.state, me = player();
    $('#v-guest').hidden = !!me;
    $('#v-write').hidden = !me || frozen;
    $('#v-locked').hidden = !frozen;
    $('#sidejoin').hidden = frozen;
    if (!me) { sideJoin!.sync(); popJoin!.sync(); return; }
    const len = $<HTMLTextAreaElement>('#predInp').value.length;
    $('#count').textContent = `${len}/${PREDICTION_MAX}`;
    const wait = Math.ceil(((s.players[store.me]?.lastPost ?? 0) + POST_INTERVAL_MS - store.now()) / 1000);
    const btn = $<HTMLButtonElement>('#fireBtn');
    btn.disabled = P.busy || !store.canAct() || wait > 0 || len === 0;
    btn.textContent = wait > 0 ? `RELOADING... ${wait}s` : 'FIRE';
    const n = Object.values(s.preds).filter((p) => p.pid === store.me).length;
    $('#fired').textContent = n ? `SEE YOUR ${n} PREDICTION${n === 1 ? '' : 'S'}` : '';
  }

  function render() {
    if (!store.ready) { const r = root.querySelector<HTMLElement>('#recon'); if (r) r.hidden = store.connected; sideJoin?.sync(); popJoin?.sync(); return; }
    clearTimeout(connectTimer);
    if (!P.built) buildShell();
    const me = player();
    // Visitors can always look round; players follow the host only if they opened the room link.
    const state = phoneState(store.show(), !!me && store.inRoom());
    if (state !== P.lastState) { P.lastState = state; reorder(); scrollTo({ top: 0 }); announce(state.replace('_', ' ').toLowerCase()); }
    if (!me && P.sort === 'mine') { P.sort = 'new'; reorder(); }
    paint($('#ph-name'), me ? `${ship(esc(me.color), 2)} <b style="color:${esc(me.color)};font-weight:normal">${esc(me.name)}</b>` : '');
    $('#ph-score').textContent = me && myScore() ? `${myScore()}` : '';
    $('#recon').hidden = store.connected;
    const onBoard = state === 'PREDICT' || state === 'FROZEN';
    root.dataset.panel = onBoard ? P.panel : 'main';
    root.dataset.guest = me ? '' : '1';
    $('#v-main').hidden = onBoard;
    $('#v-app').hidden = !onBoard;
    $('#tabs').hidden = !onBoard;
    for (const b of $('#tabs').querySelectorAll<HTMLButtonElement>('button')) {
      const t = b.dataset.go!, on = t === 'predict' ? P.panel === 'predict' : P.panel === 'browse' && (t === 'mine') === (P.sort === 'mine');
      b.hidden = t === 'mine' && !me;
      b.classList.toggle('on', on); b.setAttribute('aria-current', String(on));
    }
    if (onBoard) { renderSide(state === 'FROZEN'); renderBoard(state === 'FROZEN'); } else paint($('#v-main'), mainHtml(state));
    buzz(state);
  }

  connecting();
  store.on(render);
  setInterval(() => { if (P.built) render(); }, 500);
  return { connectFailed };
}
