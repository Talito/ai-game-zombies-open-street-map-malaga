// Cuts, levels and compresses the recordings in sounds/. Needs ffmpeg.
//   node tools/sound/build.mjs <folder with the unpacked packs, one folder per opengameart.org page name> [output folder]
// Every source is CC0; CREDITS.md lists them. Clips come out mono, with the silence before the sound removed and peaks at the same level.
import {execFileSync as run, spawnSync} from 'node:child_process';
import {readdirSync, statSync, mkdirSync, rmSync, existsSync} from 'node:fs';
import {join, basename} from 'node:path';
const src = process.argv[2], out = process.argv[3] || 'sounds';
if (!src) { console.error('usage: build.mjs <source folder> [output folder]'); process.exit(1); }
const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const all = walk(src);
const find = (pack, name) => { const f = all.find(p => p.includes('/' + pack + '/') && basename(p).replace(/\.(mp3\.flac|[a-z0-9]+)$/i, '') === name); if (!f) throw new Error('missing ' + pack + '/' + name); return f; };
const n2 = (p, l) => l.map(i => p + String(i).padStart(2, '0'));
// where each bang in a recording of several starts
function onsets(f, gap = .5, thr = .35) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], {maxBuffer: 1 << 28}).stdout, a = new Int16Array(r.buffer, r.byteOffset, r.length >> 1);
  let max = 0; for (const v of a) max = Math.max(max, Math.abs(v)); const o = []; for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > max * thr && (!o.length || i / 8000 - o.at(-1) > gap)) o.push(i / 8000); return o; }
const Z = 'zombies-sound-pack', B = '75-cc0-breaking-falling-hit-sfx', M = '100-cc0-metal-and-wood-sfx', H = '37-hitspunches', C = '80-cc0-creature-sfx', F = 'fantozzis-footsteps-grasssand-stone';
const shots = (p, n, len, count) => { const f = find(p, n); return onsets(f).slice(0, count).map(t => ({f, at: Math.max(0, t - .012), len})); };
const clips = (p, l, o = {}) => l.map(n => ({f: find(p, n), ...o}));
const SET = {
  pistol: shots('gunshot-sounds', 'cz', 1.1, 4), shotgun: [{f: find('gunshot-sounds', 'shotty'), at: .125, len: .57}], rifle: shots('gunshot-sounds', 'sks', .95, 3),
  reload: clips('handgun-reload-sound-effect', ['reload'], {len: 1.3}), empty: clips('gun-reload-lock-or-click-sound', ['gun_reload_lock_or_click_sound']),
  groan: [...clips(Z, [1, 9, 15, 16, 17, 18, 19, 20, 21].map(i => 'zombie-' + i)), ...[[.2, 2.9], [3.7, 2.4], [6.7, 2.3]].map(([at, len]) => ({f: find('zombie-moans', 'darsycho__zombie-moans_0'), at, len}))],
  attack: clips(Z, [2, 4, 8, 10, 12, 23].map(i => 'zombie-' + i)),
  scream: clips('girly-scream', ['wscream_2_0']), hurt: clips(C, n2('hurt_', [2, 3, 4, 5])),
  hit: clips(H, n2('hit', [1, 4, 9, 12, 25, 32]), {len: .6}), thump: clips(B, n2('bfh1_hit_', [2, 4, 8, 12])),
  glass: [...clips(B, n2('bfh1_glass_breaking_', [1, 3, 4, 6])), ...clips('glass-break', ['glass_breaking'])],
  boom: clips('25-cc0-bang-firework-sfx', n2('cannon_', [1, 2])), rumble: clips('muffled-distant-explosion', ['NenadSimic - Muffled Distant Explosion'], {len: 3.2}),
  stone: clips(F, ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'].map(n => 'Fantozzi-Stone' + n)), grass: clips(F, ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'].map(n => 'Fantozzi-Sand' + n)),
  clank: [...clips(B, n2('bfh1_metal_falling_', [1, 2])), ...clips(B, n2('bfh1_metal_hit_', [2, 3]))], sheet: clips(M, n2('metal_sheet_', [1, 2, 3, 6])),
  wood: clips(M, n2('wood_falling_', [1, 2, 5, 6])), crack: [...clips(M, n2('wood_breaking_', [1, 2])), ...clips(B, n2('bfh1_wood_breaking_', [3, 4]))],
  door: clips(M, ['metal_close_01']), keys: clips(M, n2('keys_', [1, 4])), start: clips('car-engine-start-01', ['generic_car_startengine']),
  siren: [{f: find('sirens-and-alarm-noise', 'siren_0'), at: 26.2, len: 4}],
  gull: clips('solo-seagull-sound-effects', ['Seagull Ambient 1', 'Seagull Ambient 2', 'Seagull Ambient 5', 'Seagull Big Ambient 2']),
  wave: clips('beach-ocean-waves', [1, 2, 3, 4].map(i => `wave_0${i}_cc0-18363__jasinski__alkaibeach`), {wave: 1}),
  engine: clips('racing-car-engine-sound-loops', ['loop_0'], {loop: 1}), crowd: clips('crowd-shoutingspeaking-ambience', ['crowd_shouting_0'], {loop: 1, low: 1}),
};
if (existsSync(out)) rmSync(out, {recursive: true}); mkdirSync(out, {recursive: true});
let bytes = 0, n = 0;
for (const [name, list] of Object.entries(SET)) list.forEach((c, i) => {
  const cut = [...(c.at ? ['-ss', String(c.at)] : []), ...(c.len ? ['-t', String(c.len)] : [])], pre = ['aformat=channel_layouts=mono'];
  if (!c.loop && !c.wave) pre.push('silenceremove=start_periods=1:start_threshold=-42dB:start_silence=0.004');
  if (c.low) pre.push('lowpass=f=3200');
  const probe = spawnSync('ffmpeg', ['-hide_banner', ...cut, '-i', c.f, '-af', [...pre, 'volumedetect'].join(','), '-f', 'null', '-'], {encoding: 'utf8'}).stderr, peak = +/max_volume: (-?[\d.]+)/.exec(probe)[1];
  const post = [`volume=${(-1.5 - peak).toFixed(2)}dB`]; if (c.len) post.push('areverse', 'afade=t=in:d=0.15', 'areverse'); if (c.wave) post.push('afade=t=in:d=0.5');
  // a loop must stay exactly as long as it is, which mp3 cannot do, so loops are WAV when tiny and cross-faded by the game when long
  const wav = c.loop && !c.low, f = join(out, `${name}${i}.${wav ? 'wav' : 'mp3'}`);
  run('ffmpeg', ['-v', 'error', '-y', ...cut, '-i', c.f, '-af', [...pre, ...post].join(','), '-map_metadata', '-1', '-ar', wav || c.low ? '22050' : '32000', ...(wav ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'libmp3lame', '-q:a', c.low ? '7' : '5']), f]);
  bytes += statSync(f).size; n++; });
console.log(Object.entries(SET).map(([k, l]) => `${k}:${l.length}`).join(','));
console.log(n + ' files, ' + Math.round(bytes / 1024) + ' KB');
