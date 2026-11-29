import { phoneState, seedDue, browse } from '../src/shared/game';
import { ROOM_MS, stillInRoom } from '../src/shared/room';
import { describe, expect, it } from 'vitest';
import { FREEZE_AT } from '../src/shared/constants';
import { leader, mostLikely, board, mythBusters, pointsFor, rising, stateAt, topCyber } from '../src/shared/game';
import { nameKey, callsignOk, cleanCallsign } from '../src/shared/text';
import { emptyState, type GameState } from '../src/shared/types';
import deck from '../content/deck.json';

const base = (): GameState => ({
  ...emptyState(),
  players: { a: { name: 'ANNA', color: '#39ff14' }, b: { name: 'BEN', color: '#39ff14' } },
  cards: { s: { text: 'solo', deck: 'arrival', order: 1 }, l: { text: 'live', deck: 'live', order: 1 } },
  keys: { s: { real: true, explainer: '' }, l: { real: false, explainer: '' } },
});

describe('state', () => {
  it('defaults to arrival and freezes at New Year whatever the host set', () => {
    const s = base();
    expect(stateAt(s, 0)).toBe('ARRIVAL');
    s.show = { name: 'PREDICT' };
    expect(stateAt(s, FREEZE_AT - 1)).toBe('PREDICT');
    expect(stateAt(s, FREEZE_AT)).toBe('FROZEN');
  });
});

describe('myth-buster scoring', () => {
  it('gives 100 for correct, plus up to 50 for speed in live rounds only', () => {
    expect(pointsFor(false, false, 0, 0)).toBe(0);
    expect(pointsFor(true, true, 99999, 1)).toBe(100);
    expect(pointsFor(true, false, 1000, 1000)).toBe(150);
    expect(pointsFor(true, false, 11000, 1000)).toBe(125);
    expect(pointsFor(true, false, 23000, 1000)).toBe(100);
  });
  it('counts only revealed cards', () => {
    const s = base();
    s.opened = { l: 1000 };
    s.answers = { s: { a: { a: 'real', ts: 5 } }, l: { b: { a: 'fake', ts: 1000 } } };
    expect(mythBusters(s).map((r) => r.points)).toEqual([0, 0]);
    s.revealed = { s: true, l: true };
    expect(mythBusters(s).map((r) => [r.name, r.points])).toEqual([['BEN', 150], ['ANNA', 100]]);
  });
});

describe('leader', () => {
  const item = (id: string, avg: number | null, total: number, ts = 1) => ({ id, avg, total, cyber: 0, ts }) as never;
  it('picks the wildest with enough ratings, then the one with more ratings', () => {
    expect(leader([item('a', 5, 1), item('b', null, 0)])).toBeUndefined();
    expect(leader([item('a', 3, 5), item('b', 4, 2)])).toMatchObject({ id: 'b' });
    expect(leader([item('a', 4, 2), item('b', 4, 3)])).toMatchObject({ id: 'b' });
  });
  it('lists the most certain first once three people have rated', () => {
    expect(mostLikely([item('a', 4, 3), item('b', 1.5, 3), item('c', 1, 2)]).map((x) => x.id)).toEqual(['b', 'a']);
  });
});

describe('board', () => {
  const s = base();
  s.preds = { p: { pid: 'a', text: 'one', ts: 10, room: true }, q: { pid: 'seed', seed: true, text: 'two', ts: 5 }, h: { pid: 'b', text: 'hidden', ts: 1 } };
  s.hidden = { h: true };
  s.votes = { q: { a: 5, b: 2, c: 4 } };
  s.tags = { p: { b: true } };
  it('averages ratings into a level, sets seed authorship and hides moderated items', () => {
    const items = board(s);
    expect(items.map((x) => x.id)).toEqual(['p', 'q']);
    expect(items[1]).toMatchObject({ author: 'humAIn', level: 4, total: 3 });
    expect(items[1].avg).toBeCloseTo(11 / 3);
    expect(items[0].level).toBeNull();
    expect(topCyber(items).map((x) => x.id)).toEqual(['p']);
    expect(rising(items, 60_000).length).toBe(2);
  });
});

describe('phone state', () => {
  it('follows the host in the room and stays on the board for the public', () => {
    for (const x of ['ARRIVAL', 'PAUSED', 'LIVE_QUIZ', 'QUIZ_RESULTS', 'PREDICT'] as const) {
      expect(phoneState(x, true)).toBe(x);
      expect(phoneState(x, false)).toBe('PREDICT');
    }
    expect(phoneState('FROZEN', false)).toBe('FROZEN');
  });
});

describe('seed predictions', () => {
  it('load for warm-up cards, and for the rest only after their reveal', () => {
    const s = base();
    s.cards = { a: { text: 'a', deck: 'arrival', order: 1 }, l: { text: 'l', deck: 'live', order: 1 }, x: { text: 'x', deck: 'reserve', order: 1 } };
    expect(['a', 'l', 'x'].map((c) => seedDue(s, c))).toEqual([true, false, false]);
    s.revealed = { l: true, x: true };
    expect(['l', 'x'].map((c) => seedDue(s, c))).toEqual([true, true]);
  });
});

describe('approval', () => {
  const s = base();
  s.preds = {
    room: { pid: 'a', text: 'from the room', ts: 3, room: true }, pub: { pid: 'b', text: 'from the public', ts: 2 },
    ok: { pid: 'b', text: 'approved public', ts: 1 }, no: { pid: 'b', text: 'hidden public', ts: 0 },
  };
  s.restored = { ok: true };
  s.hidden = { no: true };
  it('shows room predictions live and holds public ones until approved', () => {
    expect(board(s).map((x) => x.id)).toEqual(['room', 'ok']);
  });
  it('lets only the author see their own waiting prediction, marked as pending', () => {
    expect(board(s, undefined, 'b').filter((x) => x.pending).map((x) => x.id)).toEqual(['pub']);
    expect(board(s, undefined, 'a').map((x) => x.id)).toEqual(['room', 'ok']);
  });
  it('still holds a flagged room prediction', () => {
    expect(board(s, () => true).map((x) => x.id)).toEqual(['ok']);
  });
  it('keeps the room link in effect for the day only', () => {
    expect(stillInRoom(1000, 1000 + ROOM_MS - 1)).toBe(true);
    expect(stillInRoom(1000, 1000 + ROOM_MS)).toBe(false);
    expect(stillInRoom(0, 5)).toBe(false);
  });
});

describe('nicknames', () => {
  it('allow 2 to 20 characters and are unique without regard to case', () => {
    expect(callsignOk(cleanCallsign('x'.repeat(30)))).toBe(true);
    expect(cleanCallsign('x'.repeat(30))).toHaveLength(20);
    expect(nameKey('Bee.1')).toBe(nameKey('BEE.1'));
    expect(nameKey('A.B')).not.toMatch(/[.$#[\]/]/);
  });
});

describe('headline deck', () => {
  const entries = Object.entries(deck.key) as [string, { real: boolean; source?: string; seed?: string; seedText?: string; explainer: string }][];
  it('has the arrival, live and reserve cards with a source on every real one and a seed on every fake', () => {
    const decks = Object.values(deck.cards).map((c) => c.deck);
    expect([decks.filter((d) => d === 'arrival').length, decks.filter((d) => d === 'live').length, decks.filter((d) => d === 'reserve').length]).toEqual([3, 10, 13]);
    for (const [, k] of entries) {
      if (k.real) expect(k.source).toMatch(/^https:/);
      else expect(k.seed && k.seedText).toBeTruthy();
    }
    expect(Object.keys(deck.seedIds)).toHaveLength(13);
    for (const [seed, card] of Object.entries(deck.seedIds)) expect((deck.key as Record<string, { seed?: string }>)[card].seed).toBe(seed);
  });
  it('contains no em dashes', () => { expect(JSON.stringify(deck)).not.toContain('—'); });
});

describe('browsing views', () => {
  const item = (id: string, pid: string, ts: number, avg: number | null, total = avg === null ? 0 : 1, cyber = 0) =>
    ({ id, pid, ts, text: id, author: pid, color: '#00e5ff', avg, level: avg === null ? null : Math.round(avg), total, cyber, pending: false });
  const items = [item('a', 'me', 1, 2), item('b', 'x', 2, 5, 3, 1), item('c', 'y', 3, null), item('d', 'z', 4, 1, 2, 4)];
  const ids = (key: Parameters<typeof browse>[1], rated: string[] = []) => browse(items, key, 'me', (id) => rated.includes(id)).map((x) => x.id);

  it('sorts newest, wildest and most likely, with unrated last', () => {
    expect(ids('new')).toEqual(['d', 'c', 'b', 'a']);
    expect(ids('wildest')).toEqual(['b', 'a', 'd', 'c']);
    expect(ids('likely')).toEqual(['d', 'a', 'b', 'c']);
  });
  it('offers what is left to rate, least rated first, never your own', () => {
    expect(ids('torate')).toEqual(['c', 'd', 'b']);
    expect(ids('torate', ['c', 'b'])).toEqual(['d']);
  });
  it('filters to tagged and to your own', () => {
    expect(ids('cyber')).toEqual(['d', 'b']);
    expect(ids('mine')).toEqual(['a']);
  });
});
