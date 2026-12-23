// Records a short loop of every control being used, for its card in the library: the card plays it on its own and the
// still is the poster. Each control is driven the way a person would use it (a click, a drag, typing, a hold) on its demo
// page, recorded at 2x with the browser's screencast, cropped like the still (sizes.json) and encoded as a small mp4.
// Writes library/loops/SET--NAME.mp4. Needs a server on the repo root, playwright-core and ffmpeg:
//   BASE=http://127.0.0.1:8104/ PW=/path/to/playwright-core node tools/library-loops.mjs [filter]
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW || 'playwright-core');
const BASE = process.env.BASE || 'http://127.0.0.1:8104/';
const only = process.argv[2]; // a filter on the id, or --missing for the controls with no loop yet
const data = JSON.parse(readFileSync('library/components.json', 'utf8'));
mkdirSync('library/loops', { recursive: true });

// helpers for the scripts below; `p` is the page, selectors pierce the controls' shadow roots
const wait = (p, ms) => p.waitForTimeout(ms);
const click = async (p, sel, n = 0) => { await p.locator(sel).nth(n).click({ force: true }); };
const hover = async (p, sel) => { await p.locator(sel).first().hover({ force: true }); };
const center = async (p, sel, n = 0) => { const b = await p.locator(sel).nth(n).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b]; };
async function moveTo(p, sel, n = 0, steps = 12) { const [x, y] = await center(p, sel, n); await p.mouse.move(x, y, { steps }); return [x, y]; }
async function press(p, sel, ms, n = 0) { await moveTo(p, sel, n); await p.mouse.down(); await wait(p, ms); await p.mouse.up(); }
async function drag(p, sel, from, to, ms, n = 0) { // from/to are fractions across the element
  const [, , b] = await center(p, sel, n), y = b.y + b.height / 2, x0 = b.x + b.width * from, x1 = b.x + b.width * to;
  await p.mouse.move(x0, y, { steps: 8 }); await p.mouse.down();
  const steps = Math.max(4, Math.round(ms / 16)); for (let i = 1; i <= steps; i++) { await p.mouse.move(x0 + (x1 - x0) * i / steps, y); await wait(p, ms / steps); }
  await p.mouse.up();
}
async function type(p, sel, text, gap = 110) { await click(p, sel); await p.keyboard.type(text, { delay: gap }); }
async function keys(p, sel, key, n, gap) { await p.locator(sel).first().focus(); for (let i = 0; i < n; i++) { await p.keyboard.press(key); await wait(p, gap); } }
const call = (p, js, arg) => p.evaluate(js, arg);
async function sweep(p, at, a, z, ms) { // move along at(v) -> [x, y] as v goes from a to z, in ms by the clock (a heavy page cannot stretch it)
  for (const t0 = Date.now(); ;) { const u = Math.min(1, (Date.now() - t0) / ms); await p.mouse.move(...at(a + (z - a) * u)); if (u === 1) break; await wait(p, 12); }
}
const rest = async (p) => { const v = p.viewportSize(); await p.mouse.move(v.width - 4, v.height - 4, { steps: 6 }); }; // the pointer leaves the control, so the loop does not end on a hover state
async function taps(p, sel, order, gap, tail = gap) { for (const [k, n] of order.entries()) { await click(p, sel, n); if (k < order.length - 1) await wait(p, gap); } await rest(p); await wait(p, tail); } // click each in turn
// Press one of the control's buttons and slide off it before letting go. Nothing is clicked, but the mouse has now focused
// something, as it has in any real session, so a drag that follows does not draw the keyboard focus ring round its track.
// For a control whose scene keeps burning for longer than a loop lasts: play the cycle twice and keep the second pass, so the
// smoke one pass leaves behind is there at both ends of the loop and it does not vanish at the seam.
const twice = (cycle) => async (p) => { await cycle(p); const t = Date.now() / 1000; await cycle(p); return t; };
async function prime(p, sel) { const [x, y] = await center(p, sel); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(8, 8); await p.mouse.up(); }
async function feed(p, js, ms) { // drive a progress control from 0 to 1 over ms, through its own set()
  const steps = Math.round(ms / 50); for (let i = 0; i <= steps; i++) { await p.evaluate(([j, v]) => new Function('v', j)(v), [js, i / steps]); await wait(p, 50); }
}

// The Fellowship's mechanisms read the pointer in their own stage units (420 by 228, origin in the middle): this gives the
// page point for a stage point, so a drag can follow a wheel or a rail exactly.
async function stage(p, tag) {
  const b = await p.evaluate((t) => { const el = document.querySelector(t), c = (el.shadowRoot || el).querySelector('canvas').getBoundingClientRect(); return [c.left, c.top, c.width, c.height]; }, tag);
  return (x, y) => [b[0] + (x + 210) / 420 * b[2], b[1] + (y + 114) / 228 * b[3]];
}
async function path(p, at, stops, ms = 900, hold = 350) { // press at the first stop, travel through the rest, let go
  await p.mouse.move(...at(stops[0]), { steps: 8 }); await p.mouse.down();
  for (let i = 1; i < stops.length; i++) { await sweep(p, at, stops[i - 1], stops[i], ms * Math.max(0.5, Math.abs(stops[i] - stops[i - 1]))); await wait(p, hold); }
  await p.mouse.up();
}

// what each control's loop does, after a short beat at rest
const PLAY = {
  // Loud UI: the word lands, stays long enough to be read, and is thrown off. Each loop ends as it began.
  'loud-ui/slider': async (p) => { await drag(p, 'loud-slider .hit', 0.42, 1.04, 260); await wait(p, 1500); await drag(p, 'loud-slider .hit', 0.97, 0.42, 700); await rest(p); await wait(p, 1300); },
  'loud-ui/button': async (p) => { await click(p, 'loud-button button'); await wait(p, 1500); await press(p, 'loud-button button', 1100); await rest(p); await wait(p, 2100); },
  'loud-ui/toggle': async (p) => { await click(p, 'loud-toggle button'); await rest(p); await wait(p, 1500); await click(p, 'loud-toggle button'); await rest(p); await wait(p, 1500); },
  'loud-ui/checkbox': async (p) => { await click(p, 'loud-checkbox button'); await rest(p); await wait(p, 1300); await click(p, 'loud-checkbox button'); await rest(p); await wait(p, 1300); },
  'loud-ui/input': async (p) => { await type(p, 'loud-input input', 'on my way', 105); await wait(p, 350); await p.keyboard.press('Enter'); await wait(p, 1900); await call(p, () => document.activeElement?.blur()); await rest(p); await wait(p, 300); },
  'loud-ui/progress': async (p) => { await click(p, '.go'); await rest(p); await wait(p, 8200); },
  'loud-ui/inbox': async (p) => { for (let i = 0; i < 3; i++) { await click(p, 'loud-inbox .ar:visible'); await wait(p, 750); } await rest(p); await wait(p, 2700); await click(p, 'loud-inbox .undo'); await wait(p, 250); for (let i = 0; i < 2; i++) { if (await p.locator('loud-inbox .undo').isVisible()) await click(p, 'loud-inbox .undo'); await wait(p, 250); } await rest(p); await wait(p, 900); },
  'loud-ui/toast': async (p) => { await click(p, '.go'); await rest(p); await wait(p, 4600); },
  'loud-ui/orb': async (p) => { for (const [k, ms] of [['working', 1900], ['talking', 2000], ['done', 2300], ['error', 2200], ['thinking', 1900]]) { await click(p, `.pick [data-k=${k}]`); await wait(p, ms); } await rest(p); },
  'loud-ui/range': async (p) => { const b = await p.locator('loud-range .hit').boundingBox(), at = (f) => [b.x + 14 + f * (b.width - 28), b.y + b.height / 2]; await p.mouse.move(...at(0.8), { steps: 6 }); await p.mouse.down(); await sweep(p, at, 0.8, 1, 260); await wait(p, 500); await sweep(p, at, 1, 0.45, 420); await wait(p, 450); await sweep(p, at, 0.45, 0.8, 320); await p.mouse.up(); await rest(p); await wait(p, 1500); },
  'loud-ui/approve': async (p) => { await drag(p, 'loud-approve .hit', 0.08, 1.02, 900); await rest(p); await wait(p, 2300); await click(p, '.go'); await rest(p); await wait(p, 1500); },
  'loud-ui/tabs': async (p) => { for (const n of [2, 1, 0]) { await click(p, 'loud-tabs button', n); await wait(p, 1150); } await rest(p); await wait(p, 500); },
  'loud-ui/stepper': async (p) => { for (const s of ['.p', '.p', '.m', '.m']) { await click(p, `loud-stepper ${s}`); await wait(p, 750); } await rest(p); await wait(p, 700); },
  'loud-ui/rating': async (p) => { await click(p, 'loud-rating input', 2); await wait(p, 1400); await click(p, 'loud-rating input', 4); await rest(p); await wait(p, 2200); await call(p, () => { document.querySelector('loud-rating').value = 0; }); await wait(p, 1300); },
  'loud-ui/like': async (p) => { await click(p, 'loud-like button'); await rest(p); await wait(p, 1900); await click(p, 'loud-like button'); await rest(p); await wait(p, 1700); },
  'loud-ui/dropdown': async (p) => { await click(p, 'loud-dropdown button'); await wait(p, 900); await moveTo(p, 'loud-dropdown li', 2); await wait(p, 350); await click(p, 'loud-dropdown li', 2); await rest(p); await wait(p, 1200); await click(p, 'loud-dropdown button'); await wait(p, 700); await click(p, 'loud-dropdown li', 0); await rest(p); await wait(p, 1400); },
  'loud-ui/dial': async (p) => { const [x, y] = await center(p, 'loud-dial .hit'), at = (k) => { const a = (-225 + 270 * k) * Math.PI / 180; return [x + Math.cos(a) * 44, y + Math.sin(a) * 44]; }; await p.mouse.move(...at(0.7), { steps: 6 }); await p.mouse.down(); await sweep(p, at, 0.7, 1, 500); await wait(p, 600); await sweep(p, at, 1, 0, 1100); await wait(p, 1000); await sweep(p, at, 0, 0.7, 800); await p.mouse.up(); await rest(p); await wait(p, 900); },
  'loud-ui/voice': async (p) => { await call(p, () => document.querySelector('loud-voice').setAttribute('demo', '')); await click(p, 'loud-voice button'); await rest(p); await wait(p, 6200); await click(p, 'loud-voice button'); await rest(p); await wait(p, 1500); },
  'loud-ui/chat': async (p) => { await type(p, 'loud-chat input', 'Ship it on Friday', 60); await wait(p, 250); await p.keyboard.press('Enter'); await wait(p, 5600); await call(p, () => document.activeElement?.blur()); await rest(p); await wait(p, 500); },
  'loud-ui/delete': async (p) => { await click(p, 'loud-delete .del'); await wait(p, 1300); await click(p, 'loud-delete .yes'); await rest(p); await wait(p, 2100); await click(p, 'loud-delete .undo'); await rest(p); await wait(p, 1500); },
  'loud-ui/drop': async (p) => { for (const n of [0, 2]) { await moveTo(p, '.files button', n); await p.mouse.down(); await moveTo(p, 'loud-drop', 0, 22); await p.mouse.up(); await wait(p, n ? 2600 : 1100); } await rest(p); await wait(p, 300); },
  'loud-ui/timer': async (p) => { await call(p, () => { const t = document.querySelector('loud-timer'); t.setAttribute('seconds', '6'); }); await wait(p, 200); const t = Date.now() / 1000; await click(p, 'loud-timer .go'); await rest(p); await wait(p, 7900); await click(p, 'loud-timer .go'); await wait(p, 900); await rest(p); await wait(p, 700); return t; },
  'loud-ui/keypad': async (p) => { for (const code of ['2468', '2580']) { for (const n of code) { await click(p, `loud-keypad [data-n="${n}"]`); await wait(p, 190); } await wait(p, 2100); } await click(p, '.go'); await rest(p); await wait(p, 900); },
  'loud-ui/bell': async (p) => { await click(p, '[data-n="1"]'); await wait(p, 900); await click(p, '[data-n="10"]'); await wait(p, 3300); await click(p, 'loud-bell button'); await rest(p); await wait(p, 1900); },

  // Moveset UI: each control does its job as a special move. Each loop ends in the state it began in, once the text bar has gone.
  'moveset-ui/delete': async (p) => { await click(p, 'moveset-delete #del'); await rest(p); await wait(p, 4000); await click(p, 'moveset-delete #undo'); await rest(p); await wait(p, 4600); await click(p, 'moveset-delete #list button', 2); await rest(p); await wait(p, 400); },
  'moveset-ui/toggle': async (p) => { await click(p, 'moveset-toggle #tog'); await rest(p); await wait(p, 3600); await click(p, 'moveset-toggle #tog'); await rest(p); await wait(p, 4400); },
  'moveset-ui/refresh': async (p) => { await click(p, 'moveset-refresh #go'); await rest(p); await wait(p, 8000); },
  'moveset-ui/publish': async (p) => { await press(p, 'moveset-publish #go', 1900); await rest(p); await wait(p, 3600); await click(p, 'moveset-publish #undo'); await rest(p); await wait(p, 4200); },
  'moveset-ui/email': async (p) => { for (const i of [1, 4, 0]) { await click(p, 'moveset-email #keys button', i); await wait(p, 1000); } await rest(p); await wait(p, 3600); },
  'moveset-ui/save': async (p) => { const row = (i) => click(p, 'moveset-save #list button', i); await row(1); await wait(p, 1300); for (let i = 0; i < 3; i++) { await click(p, 'moveset-save #save'); await wait(p, 550); } await wait(p, 900); await row(3); await wait(p, 1500); await click(p, 'moveset-save #save'); await rest(p); await wait(p, 5200); },
  'moveset-ui/volume': async (p) => { const b = await p.locator('moveset-volume #sl').boundingBox(), at = (f) => [b.x + 33 + f * (b.width - 66), b.y + b.height / 2]; await p.mouse.move(...at(0.3), { steps: 8 }); await p.mouse.down(); await sweep(p, at, 0.3, 0.88, 620); await p.mouse.up(); await wait(p, 2300); await p.mouse.down(); await sweep(p, at, 0.88, 0.3, 900); await p.mouse.up(); await rest(p); await wait(p, 4400); },
  'moveset-ui/submit': async (p) => { await click(p, 'moveset-submit #go'); await rest(p); await wait(p, 3000); await click(p, 'moveset-submit #list button', 0); await wait(p, 700); await click(p, 'moveset-submit #list button', 1); await wait(p, 1500); await click(p, 'moveset-submit #go'); await rest(p); await wait(p, 5600); },
  'moveset-ui/expire': async (p) => { await click(p, 'moveset-expire #go'); await rest(p); await wait(p, 3300); await click(p, 'moveset-expire #go'); await rest(p); await wait(p, 4200); },
  'moveset-ui/password': async (p) => { await click(p, 'moveset-password #go'); await wait(p, 2300); await type(p, 'moveset-password #pw', 'Lamp-47x', 170); await wait(p, 900); await click(p, 'moveset-password #go'); await rest(p); await wait(p, 5000); await call(p, () => { document.querySelector('moveset-password').value = 'moss'; }); await wait(p, 900); },
  'moveset-ui/sort': async (p) => { await click(p, 'moveset-sort #go'); await rest(p); await wait(p, 2800); await click(p, 'moveset-sort #go'); await rest(p); await wait(p, 5200); },
  'moveset-ui/transfer': async (p) => { await click(p, 'moveset-transfer #go'); await rest(p); await wait(p, 3800); await click(p, 'moveset-transfer #undo'); await rest(p); await wait(p, 4600); },
  'moveset-ui/snooze': async (p) => { await click(p, 'moveset-snooze #stops button', 2); await rest(p); await wait(p, 3800); await click(p, 'moveset-snooze #stops button', 0); await rest(p); await wait(p, 5200); },
  'moveset-ui/dark': async (p) => { await click(p, 'moveset-dark #sw'); await rest(p); await wait(p, 3200); await click(p, 'moveset-dark #sw'); await rest(p); await wait(p, 4600); },

  // Fishbowl UI: glass tanks with live fish. Each ends in the state it began in, except the progress bowl, which ends full.
  // The switch works the lights on its own page, which in a card is a whole tile flashing dark, so here it is a plain switch.
  'fishbowl-ui/switch': async (p) => { await call(p, () => document.querySelector('fishbowl-switch').removeAttribute('lights')); await click(p, 'fishbowl-switch button'); await rest(p); await wait(p, 2200); await click(p, 'fishbowl-switch button'); await rest(p); await wait(p, 2200); },
  'fishbowl-ui/stepper': async (p) => { for (let i = 0; i < 2; i++) { await click(p, 'fishbowl-stepper button', 1); await wait(p, 1300); } await wait(p, 700); for (let i = 0; i < 2; i++) { await click(p, 'fishbowl-stepper button', 0); await wait(p, 1700); } await rest(p); await wait(p, 600); },
  'fishbowl-ui/slider': async (p) => { await drag(p, 'fishbowl-slider input', .64, .95, 1100); await wait(p, 700); await drag(p, 'fishbowl-slider input', .95, .15, 1500); await wait(p, 900); await drag(p, 'fishbowl-slider input', .15, .64, 1100); await rest(p); await wait(p, 900); },
  'fishbowl-ui/search': async (p) => { await type(p, 'fishbowl-search input', 'goldfish food', 130); await wait(p, 700); await p.keyboard.press('Enter'); await wait(p, 2300); await p.keyboard.press('Control+a'); await p.keyboard.press('Backspace'); await p.mouse.click(8, 8); await rest(p); await wait(p, 1000); },
  'fishbowl-ui/tabs': async (p) => { await taps(p, 'fishbowl-tabs [role=tab]', [1, 2, 0], 2000); },
  'fishbowl-ui/checkbox': async (p) => { await taps(p, 'fishbowl-checkbox input', [1, 2], 1500, 1900); await taps(p, 'fishbowl-checkbox input', [1, 2], 1000, 1900); },
  'fishbowl-ui/button': async (p) => { await click(p, 'fishbowl-button button'); await rest(p); await wait(p, 5200); },
  'fishbowl-ui/progress': async (p) => { await feed(p, "document.querySelector('fishbowl-progress').value = v * 100", 4600); await wait(p, 2200); },
  'fishbowl-ui/delete': async (p) => { await press(p, 'fishbowl-delete .main', 1700); await rest(p); await wait(p, 2600); },

  // The Fellowship: film props worked with the mouse; each loop ends in the state it began in
  'fellowship-ui/council': async (p) => { // three pledges, then the table is cleared
    const [x, y] = await center(p, 'fellowship-council'); await p.mouse.move(x, y, { steps: 8 });
    for (let i = 0; i < 3; i++) { await p.mouse.down(); await p.mouse.up(); await wait(p, 2100); }
    await rest(p); await call(p, () => document.querySelector('fellowship-council').reset()); await wait(p, 1300);
  },
  'fellowship-ui/eye': async (p) => { const [x, y] = await center(p, 'fellowship-eye'); await p.mouse.move(x, y, { steps: 8 }); for (let i = 0; i < 9; i++) { await p.mouse.down(); await p.mouse.up(); await wait(p, i === 8 ? 900 : 800); } await rest(p); await wait(p, 400); },
  'fellowship-ui/ring': async (p) => { // one pass from empty to closed; the kept part starts at empty
    await call(p, () => { const r = document.querySelector('fellowship-ring'); r.setAttribute('duration', '3.6'); r.value = 0; }); await wait(p, 500);
    const t = Date.now() / 1000; await wait(p, 350); await click(p, 'fellowship-ring button'); await rest(p); await wait(p, 5400); return t;
  },
  'fellowship-ui/gate': async (p) => { await press(p, 'fellowship-gate button', 1450); await rest(p); await wait(p, 2600); await click(p, 'fellowship-gate button'); await rest(p); await wait(p, 2200); },
  'fellowship-ui/door': async (p) => { await click(p, 'fellowship-door button'); await rest(p); await wait(p, 1900); await click(p, 'fellowship-door button'); await rest(p); await wait(p, 1900); },
  'fellowship-ui/sword': async (p) => { await click(p, 'fellowship-sword button'); await rest(p); await wait(p, 2600); await click(p, 'fellowship-sword button'); await rest(p); await wait(p, 2000); },
  'fellowship-ui/glass': async (p) => { // it turns the whole page to day; in a card that is a pale box flashing in a dark grid, so here the page stays as it was
    await p.addStyleTag({ content: ':root.day { --ground: #0f1113 !important; --ink: #f7e6cb !important; --gold: #dfbd84 !important; --fine: #cebea7 !important; --rule: #504633 !important; --faint: #39352e !important; color-scheme: dark !important }' });
    await click(p, 'fellowship-glass button'); await rest(p); await wait(p, 2600); await click(p, 'fellowship-glass button'); await rest(p); await wait(p, 2000);
  },
  'fellowship-ui/bread': async (p) => { await taps(p, 'fellowship-bread button', [1, 3, 0, 0, 3, 1], 900, 1200); },
  'fellowship-ui/pool': async (p) => { const [, , b] = await center(p, 'fellowship-pool button'), at = (f) => [b.x + b.width * f, b.y + b.height / 2]; await path(p, at, [0.5, 0.86, 0.14, 0.5], 1700, 450); await rest(p); await wait(p, 500); },
  'fellowship-ui/moth': async (p) => { await press(p, 'fellowship-moth button', 1150); await rest(p); await wait(p, 2400); await click(p, 'fellowship-moth button'); await rest(p); await wait(p, 1900); },
  'fellowship-ui/dam': async (p) => { // pull the ring up and let go, watch it break, then Undo
    const [, , b] = await center(p, 'fellowship-dam button'), at = (f) => [b.x + b.width / 2, b.y + b.height * f];
    await path(p, at, [0.2, -0.25], 900, 250); await rest(p); await wait(p, 3200); await click(p, 'fellowship-dam .undo'); await rest(p); await wait(p, 2400);
  },
  'fellowship-ui/bell': async (p) => { await click(p, 'fellowship-bell button'); await rest(p); await wait(p, 1500); await click(p, 'fellowship-bell button'); await rest(p); await wait(p, 2300); },
  'fellowship-ui/reveal': async (p) => { await press(p, 'fellowship-reveal button', 1900); await rest(p); await wait(p, 1300); },
  'fellowship-ui/type': async (p) => { await taps(p, 'fellowship-type button', [2, 0, 1], 1200); },
  'fellowship-ui/refresh': async (p) => { await click(p, 'fellowship-refresh button'); await rest(p); await wait(p, 3600); },
  'fellowship-ui/timer': async (p) => { const st = await stage(p, 'fellowship-timer'), at = (a) => st(72 * Math.sin(a * 2 * Math.PI), -72 * Math.cos(a * 2 * Math.PI)); await path(p, at, [5 / 12, 10 / 12, 2 / 12, 5 / 12], 2600, 400); await rest(p); await wait(p, 500); },
  'fellowship-ui/music': async (p) => { const st = await stage(p, 'fellowship-music'), at = (v) => st((v / 30 - 0.5) * 264, 0); await path(p, at, [12, 25, 4, 12], 90, 400); await rest(p); await wait(p, 500); },
  'fellowship-ui/stereo': async (p) => { const st = await stage(p, 'fellowship-stereo'), at = (x) => st(x, 0); await path(p, at, [0, 92, -92, 0], 9, 500); await rest(p); await wait(p, 500); },
  'fellowship-ui/rain': async (p) => { // raise the sluice, drop it, and put it back where it was
    const v = await call(p, () => Number(document.querySelector('fellowship-rain').value) / 100), st = await stage(p, 'fellowship-rain'), at = (f) => st(0, 52 - 96 * f);
    await path(p, at, [v, 0.96, 0.08, v], 1500, 700); await rest(p); await wait(p, 500);
  },
  'fellowship-ui/send': async (p) => { const [, , b] = await center(p, 'fellowship-send button'); await p.mouse.move(b.x + b.width * 0.14, b.y + b.height / 2, { steps: 8 }); await p.mouse.down(); await p.mouse.up(); await rest(p); await wait(p, 4800); }, // the beacons burn down by themselves
  'fellowship-ui/focus': async (p) => { await click(p, 'fellowship-focus button'); await rest(p); await wait(p, 2000); await click(p, 'fellowship-focus button'); await rest(p); await wait(p, 1500); },
  'fellowship-ui/lock': async (p) => { await click(p, 'fellowship-lock button'); await rest(p); await wait(p, 1700); await click(p, 'fellowship-lock button'); await rest(p); await wait(p, 1600); },
  'fellowship-ui/archive': async (p) => { await drag(p, 'fellowship-archive button', 0.18, 0.9, 800); await rest(p); await wait(p, 1700); await click(p, 'fellowship-archive button'); await rest(p); await wait(p, 1800); },
  'fellowship-ui/ward': async (p) => { await click(p, 'fellowship-ward button'); await rest(p); await wait(p, 2200); await click(p, 'fellowship-ward button'); await rest(p); await wait(p, 1700); },
  'fellowship-ui/gallop': async (p) => { // along the rail: flat out, down to a walk, and back to where it was
    const v = await call(p, () => Number(document.querySelector('fellowship-gallop').value) / 6), st = await stage(p, 'fellowship-gallop'), at = (f) => st((f - 0.5) * 219, 73);
    await path(p, at, [v, 1, 0, v], 1300, 1300); await rest(p); await wait(p, 600);
  },
  'fellowship-ui/furnace': async (p) => { await press(p, 'fellowship-furnace button', 1500); await rest(p); await wait(p, 2800); await click(p, 'fellowship-furnace button'); await rest(p); await wait(p, 1600); },
  'fellowship-ui/rally': async (p) => { await click(p, 'fellowship-rally button'); await rest(p); await wait(p, 3800); await click(p, 'fellowship-rally button'); await rest(p); await wait(p, 2400); },

  // Kaiju UI: miniature monster scenes, worked with the mouse and the keyboard; each loop ends in the state it began in,
  // and the ones that leave a town burning are made with twice()
  'kaiju-ui/password': async (p) => { await type(p, 'kaiju-password input', 'harbor-Crab#42', 170); await wait(p, 2300); await p.keyboard.press('Control+a'); await p.keyboard.press('Backspace'); await p.mouse.click(8, 8); await rest(p); await wait(p, 1700); },
  'kaiju-ui/accordion': async (p) => { await taps(p, 'kaiju-accordion button', [0, 2, 1], 1900); },
  'kaiju-ui/progress': async (p) => { // drag the level down the tower, all the way up, and back to where it was
    const b = await p.locator('kaiju-progress').boundingBox(), at = (v) => [b.x + b.width * 0.3, b.y + b.height * (603 - 5.67 * v) / 640];
    await prime(p, 'kaiju-progress .start'); await p.mouse.move(...at(35), { steps: 8 }); await p.mouse.down();
    await sweep(p, at, 35, 6, 700); await wait(p, 250); await sweep(p, at, 6, 100, 2600); await wait(p, 1500); await sweep(p, at, 100, 35, 900); await p.mouse.up(); await rest(p); await wait(p, 500);
  },
  'kaiju-ui/drop': async (p) => { // drag the red car along the tongue into the mouth and let go
    const [x0, y0] = await center(p, 'kaiju-drop .haul'), e = await p.locator('kaiju-drop').boundingBox(), x1 = e.x + e.width * 0.59, y1 = e.y + e.height * 0.71;
    await p.mouse.move(x0, y0, { steps: 8 }); await p.mouse.down(); await sweep(p, (u) => [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u], 0, 1, 1500); await wait(p, 450); await p.mouse.up(); await rest(p); await wait(p, 3000);
  },
  'kaiju-ui/checklist': async (p) => { await taps(p, 'kaiju-checklist label', [1, 2], 1500, 2000); await taps(p, 'kaiju-checklist label', [1, 2], 1100, 1400); },
  'kaiju-ui/radio': async (p) => { await taps(p, 'kaiju-radio label', [2, 0, 1], 1900); },
  'kaiju-ui/send': async (p) => { await press(p, 'kaiju-send button', 2000); await wait(p, 300); await rest(p); await wait(p, 3000); },
  'kaiju-ui/agent': twice(async (p) => { for (const [s, ms] of [['thinking', 1400], ['working', 1500], ['writing', 1500], ['done', 1500], ['idle', 1200]]) { await p.locator('kaiju-agent select').selectOption(s); await wait(p, ms); } }),
  'kaiju-ui/volume': twice(async (p) => { // one long drag: up to full, down low, and back
    const b = await p.locator('kaiju-volume input').boundingBox(), at = (f) => [b.x + b.width * f, b.y + b.height / 2];
    await p.mouse.move(...at(0.62), { steps: 8 }); await p.mouse.down(); await sweep(p, at, 0.62, 0.97, 900); await wait(p, 1100); await sweep(p, at, 0.97, 0.2, 1200); await wait(p, 800); await sweep(p, at, 0.2, 0.62, 800); await p.mouse.up(); await rest(p); await wait(p, 900);
  }),
  'kaiju-ui/rating': twice(async (p) => { await taps(p, 'kaiju-rating label', [4, 1, 2], 1800); }),
  'kaiju-ui/night': twice(async (p) => { await taps(p, 'kaiju-night button', [0, 0], 2600, 2800); }),
  'kaiju-ui/takes': twice(async (p) => { await taps(p, 'kaiju-takes .more', [0, 0], 1250, 900); await taps(p, 'kaiju-takes .less', [0, 0], 1250); }),
  'kaiju-ui/trim': async (p) => { // pull the start handle in, then the end handle, and put both back
    const b = await p.locator('kaiju-trim .strip').boundingBox(), at = (v) => [b.x + b.width * (v / 30 * 328 + 12) / 352, b.y + b.height / 2];
    const pull = async (a, z, ms) => { await p.mouse.move(...at(a), { steps: 8 }); await p.mouse.down(); await sweep(p, at, a, z, ms); await p.mouse.up(); };
    await pull(6, 13, 800); await wait(p, 800); await pull(24, 17, 800); await wait(p, 900); await pull(13, 6, 650); await wait(p, 350); await pull(17, 24, 650); await rest(p); await wait(p, 900);
  },
  'kaiju-ui/aperture': async (p) => { // turn the dial seven stops round the plaza (it starts on the tenth of 22), then back
    const b = await p.locator('kaiju-aperture .dial').boundingBox(), at = (i) => { const a = (i * 15 - 157.5) * Math.PI / 180; return [b.x + b.width / 2 + b.width * 0.36 * Math.sin(a), b.y + b.height / 2 - b.width * 0.36 * Math.cos(a)]; };
    await prime(p, 'kaiju-aperture .keys button'); await p.mouse.move(...at(9), { steps: 8 }); await p.mouse.down(); await sweep(p, at, 9, 16, 2600); await wait(p, 1400); await sweep(p, at, 16, 9, 1400); await p.mouse.up(); await rest(p); await wait(p, 900);
  },
  'kaiju-ui/weather': twice(async (p) => { await taps(p, 'kaiju-weather label', [2, 0, 1], 2000); }),
  'kaiju-ui/scrub': twice(async (p) => { // take the train by its playhead: up the line, back down it, and home (the track is 14.25 s long)
    const r = await p.locator('kaiju-scrub .rail').boundingBox(), i = await p.locator('kaiju-scrub input').boundingBox(), at = (s) => [r.x + r.width * s / 14.25, i.y + i.height * 0.6];
    await prime(p, 'kaiju-scrub .go'); await p.mouse.move(...at(7.6), { steps: 8 }); await p.mouse.down(); await sweep(p, at, 7.6, 13, 1500); await wait(p, 400); await sweep(p, at, 13, 1.5, 2200); await wait(p, 400); await sweep(p, at, 1.5, 7.6, 1200); await p.mouse.up(); await rest(p); await wait(p, 900);
  }),
  'hangtag-ui/button': async (p) => { await click(p, 'hangtag-button'); await wait(p, 3000); },
  'hangtag-ui/toggle': async (p) => { await click(p, 'hangtag-toggle'); await wait(p, 1500); await click(p, 'hangtag-toggle'); await wait(p, 1200); },
  'hangtag-ui/slider': async (p) => { await drag(p, 'hangtag-slider', 0.68, 0.96, 750); await wait(p, 900); await drag(p, 'hangtag-slider', 0.96, 0.3, 650); await wait(p, 900); },
  'hangtag-ui/checkbox': async (p) => { await click(p, 'hangtag-checkbox'); await wait(p, 1400); await click(p, 'hangtag-checkbox'); await wait(p, 1000); },
  'hangtag-ui/input': async (p) => { await click(p, 'hangtag-input', 0); await p.keyboard.press('Control+a'); await p.keyboard.type('Lab 02', { delay: 130 }); await p.keyboard.press('Enter'); await wait(p, 1700); },
  'hangtag-ui/tabs': async (p) => { // pull the third tag down past its cord lock and let go, then tap the first
    const b = await p.locator('hangtag-tabs').first().boundingBox(), x = b.x + b.width * 0.765, y = b.y + b.height * 0.6;
    await p.mouse.move(x, y, { steps: 8 }); await p.mouse.down();
    for (let i = 1; i <= 24; i++) { await p.mouse.move(x + i * 0.1, y + b.height * 0.28 * (1 - (1 - i / 24) ** 2)); await wait(p, 18); }
    await wait(p, 120); await p.mouse.up(); await wait(p, 1500);
    await p.mouse.click(b.x + b.width * 0.235, b.y + b.height * 0.6); await wait(p, 1400);
  },
  'hangtag-ui/progress': async (p) => { await click(p, '#run'); await wait(p, 7600); },
  'hangtag-ui/toast': async (p) => { await click(p, '#show'); await wait(p, 2800); },
  'aura-clash-ui/button': async (p) => { await press(p, '.unleash', 1000); await wait(p, 1700); },
  'aura-clash-ui/slider': async (p) => { await drag(p, 'input[type=range]', 0.5, 1, 650); await wait(p, 1400); await drag(p, 'input[type=range]', 0.98, 0.5, 550); await wait(p, 850); },
  'aura-clash-ui/meter': async (p) => { await click(p, '[data-lv="1"]'); await wait(p, 850); await click(p, '[data-lv="3"]'); await wait(p, 2100); },
  'aura-clash-ui/checkbox': async (p) => { await click(p, '.parry-row'); await wait(p, 1100); await click(p, '.parry-row', 1); await wait(p, 1400); },
  'aura-clash-ui/toggle': async (p) => { await click(p, '.tp'); await wait(p, 1600); await click(p, '.tp'); await wait(p, 1300); },
  'aura-clash-ui/tabs': async (p) => { await click(p, '#tab-2'); await wait(p, 1100); await click(p, '#tab-3'); await wait(p, 1200); },
  'aura-clash-ui/input': async (p) => { await type(p, 'aura-input input', 'Overdrive', 130); await p.keyboard.press('Enter'); await wait(p, 1650); },
  'aura-clash-ui/radio': async (p) => { await click(p, 'label[data-el=Flame]'); await wait(p, 1200); await click(p, 'label[data-el=Gale]'); await wait(p, 1400); },
  'aura-clash-ui/hold': async (p) => { await press(p, '.seal-btn', 3600); await wait(p, 1300); },
  'aura-clash-ui/toast': async (p) => { await click(p, '.nm-send'); await wait(p, 1800); await click(p, 'aura-toast .x'); await wait(p, 1600); },
  'aura-clash-ui/dropzone': async (p) => { await click(p, '[data-dz="demo"]'); await wait(p, 6100); },
  'aura-clash-ui/copy': async (p) => { await click(p, '.copy-btn'); await wait(p, 2400); },
  // Fruit Studio UI: swipe-driven porcelain fruit controls
  'fruit-studio-ui/toggle': async (p) => {
    const [, , b] = await center(p, 'fruit-toggle');
    const slash = async (x0, y0, x1, y1, ms = 240) => {
      await p.mouse.move(b.x + b.width * x0, b.y + b.height * y0, { steps: 6 }); await p.mouse.down();
      const s = 12; for (let i = 1; i <= s; i++) { await p.mouse.move(b.x + b.width * (x0 + (x1 - x0) * i / s), b.y + b.height * (y0 + (y1 - y0) * i / s)); await wait(p, ms / s); }
      await p.mouse.up();
    };
    await slash(0.28, 0.22, 0.50, 0.78); await wait(p, 1100);
    await slash(0.58, 0.78, 0.62, 0.16); await wait(p, 1500);
  },
  'fruit-studio-ui/stepper': async (p) => {
    const [, , b] = await center(p, 'fruit-stepper');
    await p.mouse.move(b.x + b.width * 0.14, b.y + b.height * 0.56, { steps: 6 }); await p.mouse.down();
    for (let i = 1; i <= 18; i++) { const u = i / 18; await p.mouse.move(b.x + b.width * (0.14 + u * 0.74), b.y + b.height * (0.56 - Math.sin(u * Math.PI * 2) * 0.08)); await wait(p, 24); }
    await p.mouse.up(); await wait(p, 1600);
  },
  'fruit-studio-ui/button': async (p) => {
    const [cx, cy] = await center(p, 'fruit-button');
    await p.mouse.move(cx, cy, { steps: 8 }); await p.mouse.down(); await wait(p, 1150); await p.mouse.up(); await wait(p, 1600);
  },
  'fruit-studio-ui/matrix': async (p) => {
    const [, , b] = await center(p, 'fruit-matrix');
    const pts = [[0.22, 0.70], [0.34, 0.36], [0.50, 0.66], [0.52, 0.36], [0.72, 0.40]];
    await p.mouse.move(b.x + b.width * pts[0][0], b.y + b.height * pts[0][1], { steps: 6 }); await p.mouse.down();
    for (let j = 1; j < pts.length; j++) {
      const [x0, y0] = pts[j - 1], [x1, y1] = pts[j];
      for (let i = 1; i <= 8; i++) { await p.mouse.move(b.x + b.width * (x0 + (x1 - x0) * i / 8), b.y + b.height * (y0 + (y1 - y0) * i / 8)); await wait(p, 22); }
    }
    await p.mouse.up(); await wait(p, 1600);
  },
  // Paradise OS UI: canvas controls; points are taken from each control's own parts
  'paradise-os-ui/cd-dial': async (p) => { // click the hub, then turn the disc a track at a time
    const b = await p.locator('paradise-cd-dial .stage').boundingBox(), cx = b.x + 124, cy = b.y + 126;
    await p.mouse.move(cx, cy, { steps: 10 }); await p.mouse.down(); await wait(p, 90); await p.mouse.up(); await wait(p, 1200);
    let a = Math.PI * 0.75; await p.mouse.move(cx + 62 * Math.cos(a), cy + 62 * Math.sin(a), { steps: 10 }); await p.mouse.down();
    for (let k = 0; k < 3; k++) { for (let i = 0; i < 20; i++) { a += (Math.PI * 0.36) / 20; await p.mouse.move(cx + 62 * Math.cos(a), cy + 62 * Math.sin(a)); await wait(p, 22); } await wait(p, 650); }
    await p.mouse.up(); await wait(p, 1200);
  },
  'paradise-os-ui/eq': async (p) => { // paint a smile across the seven slots
    const b = await p.locator('paradise-eq .deck').boundingBox(), v = [0.8, 0.6, 0.42, 0.32, 0.42, 0.6, 0.8], X = [0.122, 0.248, 0.375, 0.501, 0.627, 0.753, 0.880];
    const pt = (i) => [b.x - 24 + 34 + X[i] * 424, b.y - 22 + 30 + (0.16 + (1 - v[i]) * 0.67) * 214];
    await p.mouse.move(...pt(0), { steps: 8 }); await p.mouse.down();
    for (let i = 1; i < 7; i++) { const [x0, y0] = pt(i - 1), [x1, y1] = pt(i); for (let k = 1; k <= 10; k++) { await p.mouse.move(x0 + (x1 - x0) * k / 10, y0 + (y1 - y0) * k / 10); await wait(p, 20); } }
    await p.mouse.up(); await wait(p, 1600);
  },
  'paradise-os-ui/slider': async (p) => { await drag(p, 'paradise-pool-slider .track', 0.6, 0.27, 1300); await wait(p, 700); await drag(p, 'paradise-pool-slider .track', 0.27, 0.8, 1400); await wait(p, 1400); },
  'paradise-os-ui/toggle': async (p) => { await click(p, 'paradise-toggle .wrap'); await wait(p, 1700); await click(p, 'paradise-toggle .wrap'); await wait(p, 1700); },
  'paradise-os-ui/button': async (p) => { await click(p, 'paradise-cascade-button button'); await wait(p, 1500); await press(p, 'paradise-cascade-button button', 1300); await wait(p, 2200); },
  'paradise-os-ui/tabs': async (p) => { await click(p, 'paradise-crt-tabs .rig', 2); await wait(p, 1800); await click(p, 'paradise-crt-tabs .rig', 0); await wait(p, 1800); },
  'paradise-os-ui/agent-status': async (p) => { for (const s of ['searching', 'writing', 'done']) { await call(p, (st) => { document.getElementById('el').state = st; }, s); await wait(p, 1700); } },
  'zen-sand-ui/slider': async (p) => { await drag(p, 'sand-slider', 0.42, 0.88, 1300); await wait(p, 700); await drag(p, 'sand-slider', 0.88, 0.3, 1100); await wait(p, 900); },
  'zen-sand-ui/toggle': async (p) => { await click(p, 'sand-toggle'); await wait(p, 2200); await click(p, 'sand-toggle'); await wait(p, 2000); },
  'zen-sand-ui/signature': async (p) => { // a loopy signature, written with the mouse
    const [, , b] = await center(p, 'sand-signature'); const pt = (u) => { const a = u * 5.2 * Math.PI; return [b.x + b.width * (0.17 + u * 0.56 - 0.075 * Math.sin(a)), b.y + b.height * (0.5 - 0.16 * Math.cos(a) + 0.04 * u)]; };
    let [x, y] = pt(0); await p.mouse.move(x, y, { steps: 8 }); await p.mouse.down();
    for (let i = 1; i <= 90; i++) { [x, y] = pt(i / 90); await p.mouse.move(x, y); await wait(p, 18); }
    await p.mouse.up(); await wait(p, 1500); },
  'zen-sand-ui/thinking': async (p) => { await wait(p, 4500); await click(p, '#states [data-s=searching]'); await wait(p, 5000); },
  'pinball-ui/toggle': async (p) => { await click(p, 'pinball-toggle >> button'); await wait(p, 1700); await click(p, 'pinball-toggle >> button'); await wait(p, 1700); },
  'pinball-ui/slider': async (p) => { await drag(p, 'pinball-slider >> [role=slider]', 0.4, 0.95, 900); await wait(p, 900); await drag(p, 'pinball-slider >> [role=slider]', 0.95, 0.2, 900); await wait(p, 900); },
  'pinball-ui/plunger': async (p) => { await drag(p, 'pinball-plunger >> button', 0.82, 1.25, 500); await wait(p, 100); await call(p, () => document.querySelector('pinball-plunger').fire()); await wait(p, 2200); },
  'pinball-ui/stepper': async (p) => { for (let i = 0; i < 4; i++) { await click(p, 'pinball-stepper >> .plus'); await wait(p, 380); } await click(p, 'pinball-stepper >> .minus'); await wait(p, 1400); },
  'pinball-ui/targets': async (p) => { for (const i of [1, 3]) { await click(p, 'pinball-targets >> [role=checkbox]', i); await wait(p, 900); } await wait(p, 1400); },
  'pinball-ui/drain': async (p) => { await click(p, 'pinball-drain >> .chute'); await wait(p, 1500); await click(p, 'pinball-drain >> .shoot'); await wait(p, 1800); },
  'pinball-ui/bumper': async (p) => { await click(p, 'pinball-bumpers >> [role=button]'); await wait(p, 500); await click(p, 'pinball-bumpers >> [role=button]'); await wait(p, 2600); },
  'cockpit-ui/launch': async (p) => { await click(p, 'cockpit-launch >> [role=switch]'); await wait(p, 700); await press(p, 'cockpit-launch >> button:not([role])', 3600); await wait(p, 2600); },
  'cockpit-ui/dial': async (p) => { await keys(p, 'cockpit-dial >> [role=slider]', 'ArrowUp', 82, 50); await wait(p, 3000); },
  'cockpit-ui/checklist': async (p) => { for (let i = 0; i < 4; i++) { await click(p, 'cockpit-checklist >> [role=checkbox]', i); await wait(p, 650); } await wait(p, 2400); },
  'cockpit-ui/lock': async (p) => { await click(p, 'cockpit-lock >> [role=switch]'); await wait(p, 4200); },
  'cockpit-ui/mode': async (p) => { for (const i of [1, 2, 3]) { await click(p, 'cockpit-mode >> [role=radio]', i); await wait(p, 1500); } },
  'cockpit-ui/alert': async (p) => { await call(p, () => document.querySelector('cockpit-alert').show('caution', 'Coolant pressure low')); await wait(p, 1800); await call(p, () => document.querySelector('cockpit-alert').show('warning', 'Hull breach, deck three')); await wait(p, 2600); },
  'cockpit-ui/tabs': async (p) => { await click(p, 'cockpit-tabs >> [role=tab]', 1); await wait(p, 1500); await click(p, 'cockpit-tabs >> [role=tab]', 2); await wait(p, 3200); },
  'cockpit-ui/agent': async (p) => { for (const [s, t] of [['thinking', 'planning the fix'], ['working', 'reading 12 files'], ['done', 'all tests pass']]) { await call(p, ([s, t]) => document.querySelector('cockpit-agent').set(s, t), [s, t]); await wait(p, 1700); } },
  'cockpit-ui/loading': async (p) => { await call(p, () => { const e = document.querySelector('cockpit-loading'); e.reset(); e.run?.(); }); await wait(p, 5200); },
  'cockpit-ui/stepper': async (p) => { for (let i = 0; i < 6; i++) { await click(p, 'cockpit-stepper >> button', 1); await wait(p, 320); } await wait(p, 1600); },
  'cockpit-ui/input': async (p) => { await type(p, 'cockpit-input >> input', 'AKIRA-7', 150); await wait(p, 300); await p.keyboard.press('Enter'); await wait(p, 2200); },

  'rubber-hose-ui/button': async (p) => { await moveTo(p, 'hose-button'); await click(p, 'hose-button >> button'); await wait(p, 3000); },
  'rubber-hose-ui/toggle': async (p) => { await click(p, 'hose-toggle >> button'); await wait(p, 2200); await click(p, 'hose-toggle >> button'); await wait(p, 1500); },
  'rubber-hose-ui/slider': async (p) => { await drag(p, 'hose-slider >> input', .35, .95, 700); await wait(p, 900); await drag(p, 'hose-slider >> input', .95, .3, 900); await wait(p, 1200); },
  'rubber-hose-ui/checkbox': async (p) => { await click(p, 'hose-checkbox >> input'); await wait(p, 2200); await click(p, 'hose-checkbox >> input'); await wait(p, 1400); },
  'rubber-hose-ui/radio': async (p) => { await click(p, 'hose-radio >> input', 1); await wait(p, 1800); await click(p, 'hose-radio >> input', 0); await wait(p, 1500); },
  'rubber-hose-ui/input': async (p) => { await type(p, 'hose-input >> input', 'Hello there!', 140); await wait(p, 1400); },
  'rubber-hose-ui/tabs': async (p) => { await click(p, 'hose-tabs >> [role=tab]', 1); await wait(p, 1700); await click(p, 'hose-tabs >> [role=tab]', 2); await wait(p, 1700); await click(p, 'hose-tabs >> [role=tab]', 0); await wait(p, 1200); },
  'rubber-hose-ui/progress': async (p) => { await feed(p, "document.querySelector('hose-progress').set(v)", 3600); await wait(p, 2200); },
  'rubber-hose-ui/rating': async (p) => { await click(p, 'hose-rating >> [role=radio]', 4); await wait(p, 2600); },
  'rubber-hose-ui/toast': async (p) => { await click(p, 'button#go, main button:not([aria-label])'); await wait(p, 3600); },
  'rubber-hose-ui/tooltip': async (p) => { await hover(p, 'hose-tooltip >> button'); await wait(p, 2600); await p.mouse.move(20, 20, { steps: 6 }); await wait(p, 900); },

  'sakuga-vfx/button': async (p) => { await moveTo(p, 'sakuga-button >> button'); await click(p, 'sakuga-button >> button'); await wait(p, 2300); },
  'sakuga-vfx/toggle': async (p) => { await click(p, 'sakuga-toggle >> button'); await wait(p, 1800); await click(p, 'sakuga-toggle >> button'); await wait(p, 1500); },
  'sakuga-vfx/slider': async (p) => { await drag(p, 'sakuga-slider >> input', .3, .95, 380); await wait(p, 1300); await drag(p, 'sakuga-slider >> input', .95, .3, 600); await wait(p, 1200); },
  'sakuga-vfx/checkbox': async (p) => { await click(p, 'sakuga-checkbox'); await wait(p, 1900); await click(p, 'sakuga-checkbox'); await wait(p, 1200); },
  'sakuga-vfx/radio': async (p) => { const [, , b] = await center(p, 'sakuga-radio'); await p.mouse.move(b.x + 12, b.y + b.height * .78, { steps: 10 }); await p.mouse.down(); await p.mouse.up(); await wait(p, 1800); },
  'sakuga-vfx/input': async (p) => { await type(p, 'sakuga-input >> input', 'Hello there', 150); await wait(p, 1200); },
  'sakuga-vfx/tabs': async (p) => { await click(p, 'sakuga-tabs >> [role=tab]', 1); await wait(p, 1300); await click(p, 'sakuga-tabs >> [role=tab]', 2); await wait(p, 1300); await click(p, 'sakuga-tabs >> [role=tab]', 0); await wait(p, 1200); },
  'sakuga-vfx/progress': async (p) => { await call(p, () => document.querySelector('sakuga-progress').reset()); await feed(p, "document.querySelector('sakuga-progress').set(v)", 3400); await wait(p, 2000); },
  'sakuga-vfx/rating': async (p) => { await click(p, 'sakuga-rating >> [role=radio]', 4); await wait(p, 2400); },
  'sakuga-vfx/toast': async (p) => { const [x, y] = await center(p, '#go'); await p.mouse.move(x, y, { steps: 10 }); await p.mouse.down(); await p.mouse.up(); await wait(p, 3800); },
  'sakuga-vfx/tooltip': async (p) => { await hover(p, 'sakuga-tooltip >> button'); await wait(p, 2200); await p.mouse.move(20, 20, { steps: 6 }); await wait(p, 900); },

  'pixel-worlds/sage': async (p) => { await wait(p, 6500); },
  'pixel-worlds/hoard': async (p) => { await press(p, 'hoard-button >> button', 3200); await wait(p, 2400); },
  'pixel-worlds/raven': async (p) => { await click(p, 'raven-send >> button'); await wait(p, 5200); },
  'pixel-worlds/round': async (p) => { await call(p, () => window.round?.demo?.()); await wait(p, 6500); },
  'pixel-worlds/keep': async (p) => { await type(p, 'keep-field >> input', 'Tr0ub4dor&3 horse', 150); await wait(p, 1800); },
  'pixel-worlds/sigil': async (p) => { await wait(p, 6000); },
};

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', args: ['--force-device-scale-factor=2', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] }); // CHROME_ARGS='--ignore-gpu-blocklist --enable-gpu' draws WebGL on the graphics card
for (const c of data.components) {
  if (only === '--missing' ? existsSync(`library/loops/${c.set}--${c.name}.mp4`) : only && !c.id.includes(only)) continue;
  if (!PLAY[c.id]) { console.log('no script for', c.id); continue; }
  const { w, h, box } = c.size;
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto(`${BASE}_sets/${c.set}/${c.demo}?embed=1`, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await page.mouse.move(w - 4, h - 4);
  // The Fellowship's encounters focus themselves in code when pressed, which on a fresh page draws the keyboard ring for a mouse press
  // too. Nobody mid-session sees that, so the loops are recorded without it.
  if (c.set === 'fellowship-ui') await page.addStyleTag({ content: 'button:focus-visible { outline: none !important }' });
  // record: the screencast sends a frame whenever the page changes; each frame is held until the next one
  const cdp = await page.context().newCDPSession(page), frames = [];
  cdp.on('Page.screencastFrame', async (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: w * 2, maxHeight: h * 2, everyNthFrame: 1 });
  await page.waitForTimeout(600);
  let from; try { from = await PLAY[c.id](page); } catch (e) { console.log(c.id, 'FAILED:', e.message.split('\n')[0]); await page.close(); continue; }
  const tEnd = Date.now() / 1000;
  await cdp.send('Page.stopScreencast');
  if (from) { const k = frames.findIndex((f) => f.t >= from); if (k > 0) frames.splice(0, k); } // a script made with twice() returns when its second pass began: only that pass is kept
  await page.close();
  if (frames.length < 2) { console.log(c.id, 'no frames'); continue; }
  const dir = join(tmpdir(), `loop-${c.set}-${c.name}`); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
  let list = '';
  frames.forEach((f, i) => {
    writeFileSync(join(dir, `${i}.jpg`), Buffer.from(f.data, 'base64'));
    const next = frames[i + 1]?.t ?? Math.max(f.t + 0.04, tEnd);
    list += `file '${i}.jpg'\nduration ${Math.max(0.001, next - f.t).toFixed(4)}\n`;
  });
  list += `file '${frames.length - 1}.jpg'\n`;
  writeFileSync(join(dir, 'list.txt'), list);
  // crop like the still, cap the width at 720, even sizes for h264
  const fw = +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', join(dir, '0.jpg')]).toString().trim();
  const k = fw / w; // the screencast's own scale, 2 when it honours the device pixel ratio
  const [x, y, cw, ch] = box.map((v) => Math.floor(v * k / 2) * 2), out = `library/loops/${c.set}--${c.name}.mp4`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'),
    '-vf', `crop=${cw}:${ch}:${x}:${y},scale='min(720,iw)':-2:flags=lanczos:in_range=full:out_range=tv:out_color_matrix=bt601,fps=30,format=yuv420p`,
    // tagged with the matrix it was made with so browsers show the page's colours exactly and the clip sits on its card without a seam
    '-colorspace', 'smpte170m', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-color_range', 'tv',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-movflags', '+faststart', '-an', out]);
  rmSync(dir, { recursive: true, force: true });
  const kb = Math.round(readFileSync(out).length / 1024);
  console.log(c.id, `${k}x, ${frames.length} frames, ${(tEnd - frames[0].t).toFixed(1)}s, ${kb} KB`);
}
await browser.close();
