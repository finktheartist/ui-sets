// Builds library/components.json, the data behind library/index.html, from each set's registry.json.
// Reads the sets in sets.json from _sets/ID/ (symlinks, see the README). Run from the repo root: node tools/library.mjs
// Sizes from library/sizes.json (written by tools/library-shots.mjs) are merged in when present, and a card gets a
// loop when tools/library-loops.mjs has recorded one.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const KIND = {
  // what a control is for, which is how the library is filtered
  Buttons: ['button', 'launch', 'hoard', 'raven', 'plunger', 'drain', 'bumper', 'hold', 'copy', 'send', 'moth', 'dam', 'furnace', 'gate', 'reveal', 'refresh', 'archive', 'delete', 'publish', 'save', 'submit', 'expire', 'sort', 'transfer', 'approve'],
  Inputs: ['input', 'slider', 'dial', 'keep', 'stepper', 'signature', 'cd-dial', 'eq', 'dropzone', 'password', 'drop', 'volume', 'takes', 'trim', 'aperture', 'scrub', 'council', 'bread', 'pool', 'timer', 'music', 'stereo', 'rain', 'gallop', 'search', 'email', 'range', 'keypad', 'voice'],
  Selection: ['toggle', 'checkbox', 'radio', 'rating', 'lock', 'mode', 'checklist', 'targets', 'matrix', 'night', 'weather', 'door', 'sword', 'glass', 'bell', 'type', 'focus', 'ward', 'rally', 'switch', 'dark', 'snooze', 'dropdown', 'like'],
  Navigation: ['tabs', 'accordion'],
  Loading: ['progress', 'loading', 'round', 'sigil', 'meter', 'ring'],
  Feedback: ['toast', 'tooltip', 'alert', 'inbox'],
  Status: ['agent', 'sage', 'thinking', 'agent-status', 'eye', 'orb', 'chat'],
};
// the same name can be a different kind of thing in another set
const KIND_OF = { 'loud-ui/bell': 'Feedback', 'loud-ui/timer': 'Status' };
const kindOf = (name, id) => KIND_OF[id] || Object.keys(KIND).find((k) => KIND[k].includes(name)) || 'Other';
const PREFIX = { 'loud-ui': 'Loud UI: ', 'moveset-ui': 'Moveset UI: ', 'fishbowl-ui': 'Fishbowl UI: ', 'fellowship-ui': 'The Fellowship: ', 'kaiju-ui': 'Kaiju UI ', 'hangtag-ui': 'Hangtag ', 'aura-clash-ui': 'Aura Clash ', 'sakuga-vfx': 'Sakuga ', 'rubber-hose-ui': 'Rubber Hose ', 'cockpit-ui': 'Cockpit UI ', 'pinball-ui': 'Pinball UI ', 'zen-sand-ui': 'Zen Sand ', 'paradise-os-ui': 'Paradise OS ', 'fruit-studio-ui': 'Fruit Studio ' };

const sets = JSON.parse(readFileSync('sets.json', 'utf8')).sets.filter((s) => s.status === 'live');
const sizes = existsSync('library/sizes.json') ? JSON.parse(readFileSync('library/sizes.json', 'utf8')) : {};
const out = { sets: [], components: [] };

for (const s of sets) {
  const reg = JSON.parse(readFileSync(`_sets/${s.id}/registry.json`, 'utf8'));
  out.sets.push({ id: s.id, name: s.name, url: s.url, repo: s.repo, paper: s.paper, made: s.made, tagline: s.tagline });
  for (const it of reg.items) {
    const file = it.files[0].path, dir = file.slice(0, file.lastIndexOf('/') + 1);
    // The catalog lists individual controls. A registry can also ship a root bundle or sound assets.
    if (!dir || !file.endsWith('.js')) continue;
    const tag = (it.docs || it.description).match(/<([a-z]+(?:-[a-z]+)+)/)?.[1] || null;
    const title = it.title.startsWith(PREFIX[s.id] || '\0') ? it.title.slice(PREFIX[s.id].length) : it.title;
    const id = `${s.id}/${it.name}`;
    out.components.push({
      id, set: s.id, name: it.name, title: title[0].toUpperCase() + title.slice(1), kind: kindOf(it.name, id),
      description: it.description.replace(/\s*One file, no dependencies[^.]*\.?$/, '').replace(/\s*One file.*$/, ''),
      docs: (it.docs || '').replace(/\s*More: \S+\s*$/, ''), tag, file, demo: dir, script: it.files[0].target.replace(/^~\/public/, '').replace(/^~/, ''),
      ...((it.docs || '').includes('<script type="module">') ? { scriptType: 'module' } : {}),
      install: `npx shadcn add ${s.repo}/${it.name}`, size: sizes[id] || null,
      loop: existsSync(`library/loops/${s.id}--${it.name}.mp4`),
    });
  }
}
writeFileSync('library/components.json', JSON.stringify(out, null, 1) + '\n');
console.log(`${out.components.length} components from ${out.sets.length} sets`);
