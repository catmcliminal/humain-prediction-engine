import { brand } from '../brand.config';
import { CALLSIGN_MAX } from '../shared/constants';
import { callsignOk, cleanCallsign } from '../shared/text';
import { JoinRejected, type Store } from '../data/store';
import { SHIP_COLORS, SHIP_COLOR_NAMES } from '../ui/sprites';
import { SFX } from '../ui/sound';
import { toast } from '../ui/toast';
import { $, esc, radioKeys } from '../ui/util';

/** The nickname form, used in the side panel and in the pop-up shown when a visitor first rates something. */
export function mountJoin(box: HTMLElement, store: Store, id: string, onDone?: () => void) {
  let color = SHIP_COLORS[0], busy = false;
  box.innerHTML = `
    <label class="field" for="${id}-name">ENTER NICKNAME</label>
    <input id="${id}-name" class="inp name-inp" maxlength="${CALLSIGN_MAX}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="PLAYER1" aria-describedby="${id}-err">
    <p id="${id}-err" class="err px" role="alert"></p>
    <span class="field ship-lbl" id="${id}-ship">PICK YOUR SHIP</span>
    <div class="swatches" role="radiogroup" aria-labelledby="${id}-ship">${SHIP_COLORS.map((c, i) =>
      `<button type="button" role="radio" aria-checked="${c === color}" style="--sw:${c}" data-c="${c}" class="${c === color ? 'on' : ''}" aria-label="${SHIP_COLOR_NAMES[i]}"></button>`).join('')}</div>
    <button type="button" class="big start" disabled></button>
    <p class="consent">${esc(brand.consentLine)}</p>`;

  const inp = $<HTMLInputElement>('input', box), btn = $<HTMLButtonElement>('.start', box), err = $('.err', box);
  const valid = () => callsignOk(cleanCallsign(inp.value));
  let label = '';
  const sync = () => {
    const over = store.frozen();
    const next = over ? 'GAME OVER' : '<span class="blink">PRESS START</span>';
    if (next !== label) { label = next; btn.innerHTML = next; }
    inp.disabled = over;
    btn.disabled = busy || over || !valid() || !store.canAct();
  };
  inp.addEventListener('input', () => { err.textContent = ''; sync(); });
  const sw = $('.swatches', box);
  radioKeys(sw);
  sw.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    color = b.dataset.c!;
    sw.querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    SFX.init(); SFX.blip();
  });
  const go = async () => {
    if (btn.disabled || store.frozen()) return;
    SFX.init(); SFX.start();
    busy = true; sync();
    try {
      await store.join(cleanCallsign(inp.value), color); // the player record arrives through the listener
      busy = false; onDone?.();
    } catch (e) {
      console.error(e);
      busy = false;
      if (e instanceof JoinRejected) { err.textContent = e.message; inp.focus(); } else toast('COULD NOT JOIN');
    }
    sync();
  };
  btn.addEventListener('click', go);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  sync();
  return { sync };
}
