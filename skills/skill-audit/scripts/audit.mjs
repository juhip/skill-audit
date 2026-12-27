#!/usr/bin/env node
// skill-audit: finds the mess in a team's agent skills. Node 18+, no dependencies, no network calls.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const VERSION = '0.1.1';
const TOOLS = { '.claude': 'Claude Code', '.codex': 'Codex', '.agents': 'Shared (.agents)', '.cursor': 'Cursor', '.github': 'GitHub Copilot', '.gemini': 'Gemini CLI', '.opencode': 'OpenCode', '.windsurf': 'Windsurf', '.kiro': 'Kiro', '.roo': 'Roo Code' };
const SKIP = new Set(['node_modules', '.git', '.registry', 'dist', 'build', '.next', '.venv', 'venv', '__pycache__', 'target']);
const TESTS = new Set(['test', 'tests', '__tests__', 'fixtures', '__fixtures__', 'testdata']);
const DRIFT_LINES = 10;      // changed lines before two copies count as drifted
const NEAR_DUPLICATE = 0.8;  // share of five-word phrases two skills have in common

const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const exists = f => { try { fs.accessSync(f); return true; } catch { return false; } };

function parse(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = t.match(/^---\n([\s\S]*?)\n---\n?/);
  const get = k => { const r = m && m[1].match(new RegExp(`^${k}:[ \\t]*(.*)$`, 'm')); return r ? r[1].trim().replace(/^(["'])(.*)\1$/, '$2') : ''; };
  return { name: get('name'), description: get('description'), tools: get('allowed-tools'), body: m ? t.slice(m[0].length) : t };
}
const lines = body => body.split('\n').map(l => l.trim()).filter(Boolean);
// Each tool writes commands and folders its own way ($qa in Codex, /qa in Claude Code). Those differences are expected, so remove them before comparing.
const neutral = body => body
  .replace(/\.(claude|codex|agents|cursor|gemini|opencode|windsurf|kiro|roo)\b/gi, '.tool').replace(/\b(CLAUDE|AGENTS|GEMINI)\.md\b/g, 'MEMORY.md')
  .replace(/\b(Claude Code|Claude|Codex|Cursor|Gemini CLI|Gemini|OpenCode|Copilot)\b/g, 'the agent').replace(/\[\[([\w:-]+)\]\]/g, '$1').replace(/(^|[\s`("'*>])[$/](?=[a-z][\w:-]*)/gm, '$1');
// A short file that sends the agent to the full copy elsewhere is a link in text form.
const isPointer = s => lines(s.body).length <= 15 && /SKILL\.md|\.(claude|codex|agents|cursor|gemini|opencode)[\w./-]*\/|full procedure|canonical/i.test(s.body);

// Lines added plus lines removed between two texts (longest common subsequence).
export function changedLines(a, b) {
  const A = lines(a), B = lines(b);
  let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const x = A.slice(s, A.length - e), y = B.slice(s, B.length - e);
  let prev = new Uint32Array(y.length + 1);
  for (const l of x) { const cur = new Uint32Array(y.length + 1); for (let j = 1; j <= y.length; j++) cur[j] = l === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]); prev = cur; }
  return x.length + y.length - 2 * prev[y.length];
}

function walk(root, opts) {
  const skills = [], markets = [], links = [], seen = new Set(), seenDirs = new Set(), paths = []; let registries = 0;
  const addSkill = p => { const real = fs.realpathSync(p); if (!seen.has(real)) { seen.add(real); skills.push(p); } };
  const visit = dir => {
    let realDir; try { realDir = fs.realpathSync(dir); } catch { return; }
    if (seenDirs.has(realDir)) return; seenDirs.add(realDir); // a link loop can't send this round in circles
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    // A registry keeps every released version on purpose, so don't report those as conflicts.
    if (ents.some(e => e.name === 'registry.json') && ents.some(e => e.name === 'artifacts' && e.isDirectory())) { registries++; return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        // A linked skill is one skill used in two places, so it can't drift. It is still read once,
        // even when it lives outside this folder or in a registry, so its checks still run.
        let real; try { real = fs.realpathSync(p); } catch { continue; }
        const inSkills = /[\\/]skills$/.test(dir) || e.name === 'skills';
        if (inSkills) links.push({ path: p, real });
        let isDir = false; try { isDir = fs.statSync(p).isDirectory(); } catch {}
        if (isDir && exists(path.join(p, 'SKILL.md'))) addSkill(path.join(p, 'SKILL.md'));
        else if (isDir && inSkills) visit(p);
      } else if (e.isDirectory()) {
        if (SKIP.has(e.name) || (!opts.includeTests && TESTS.has(e.name))) continue;
        visit(p);
      } else if (paths.push(p), e.name === 'SKILL.md') {
        addSkill(p);
      } else if (e.name === 'marketplace.json' && /[\\/]\.?(claude-plugin|cursor-plugin|plugins|agents)$/.test(dir)) {
        let j = {}; try { j = JSON.parse(read(p)); } catch {}
        markets.push({ path: p, name: j.name || path.basename(path.dirname(path.dirname(p))), plugins: Array.isArray(j.plugins) ? j.plugins.length : 0 });
      }
    }
  };
  visit(root);
  const suffixes = new Set(); for (const p of paths) { const parts = p.split(path.sep); for (let i = Math.max(0, parts.length - 6); i < parts.length; i++) suffixes.add(parts.slice(i).join('/')); }
  return { skills, markets, links, registries, suffixes };
}

function describe(file, root) {
  const text = read(file), p = parse(text), dir = path.dirname(file);
  const parts = path.relative(root, file).split(path.sep);
  let at = parts.findIndex(x => TOOLS[x]);
  if (at < 0) at = parts.findIndex((x, i) => /^\.[a-z]/.test(x) && parts[i + 1] === 'skills'); // a tool this script has no name for
  const label = path.basename(root);
  const show = path.join(label, path.relative(root, file));
  return { name: p.name || path.basename(dir), folder: path.basename(dir), description: p.description, allowed: p.tools, body: p.body, plain: neutral(p.body), text,
    file, dir, root, show, tool: at >= 0 ? TOOLS[parts[at]] || parts[at] : 'No tool folder', project: path.join(label, ...parts.slice(0, at >= 0 ? at : Math.max(0, parts.length - 2))), inTool: at >= 0,
    hash: sha(lines(p.body).join('\n')) };
}

function files(dir, out = [], depth = 0) {
  if (depth > 4) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!exists(path.join(p, 'SKILL.md'))) files(p, out, depth + 1); }
    else if (e.isFile() && fs.statSync(p).size < 200_000) out.push(p);
  }
  return out;
}

/* ---- checks ---- */
function copies(skills) {
  const drift = [], collisions = [], identical = [], pointers = [];
  const by = new Map(); for (const s of skills) by.set(s.name, [...(by.get(s.name) || []), s]);
  for (const [name, every] of by) {
    const all = every.length > 1 && every.some(s => !isPointer(s)) ? every.filter(s => !isPointer(s)) : every;
    if (all.length < every.length) pointers.push(name);
    if (all.length < 2) continue;
    const variants = [...new Map(all.map(s => [s.hash, s])).values()];
    if (variants.length === 1) { identical.push({ name, places: all.map(s => s.show) }); continue; }
    const perProject = new Map(); for (const s of all) if (s.inTool) perProject.set(s.project, [...(perProject.get(s.project) || []), s]);
    let hit = false;
    for (const group of perProject.values()) {
      let worst = null;
      for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
        const a = group[i], b = group[j]; if (a.tool === b.tool || a.hash === b.hash) continue;
        const n = changedLines(a.plain, b.plain); if (!worst || n > worst.lines) worst = { name, lines: n, tools: [a.tool, b.tool], places: [a.show, b.show] };
      }
      if (worst && worst.lines >= DRIFT_LINES) { drift.push(worst); hit = true; }
    }
    if (!hit) {
      // Compare every pair: two near-identical versions must not hide a third that is very different.
      let n = 0; const v = variants.slice(0, 20);
      for (let i = 0; i < v.length && n < DRIFT_LINES; i++) for (let j = i + 1; j < v.length && n < DRIFT_LINES; j++) n = Math.max(n, changedLines(v[i].plain, v[j].plain));
      if (n >= DRIFT_LINES) collisions.push({ name, versions: variants.length, places: all.map(s => s.show) });
    }
  }
  return { drift: drift.sort((a, b) => b.lines - a.lines), collisions: collisions.sort((a, b) => b.versions - a.versions), identical, pointers };
}

function nearDuplicates(skills) {
  const uniq = [...new Map(skills.map(s => [s.name + s.hash, s])).values()].map(s => {
    const w = s.body.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []; const g = new Set(); for (let i = 0; i + 5 <= w.length; i++) g.add(w.slice(i, i + 5).join(' ')); return { s, g };
  }).filter(x => x.g.size >= 40);
  const out = [], done = new Set();
  if (uniq.length > 2500) return out; // comparing every pair would take minutes
  for (let i = 0; i < uniq.length; i++) for (let j = i + 1; j < uniq.length; j++) {
    const a = uniq[i], b = uniq[j]; if (a.s.name === b.s.name) continue;
    const [lo, hi] = a.g.size < b.g.size ? [a.g, b.g] : [b.g, a.g]; if (lo.size / hi.size < NEAR_DUPLICATE) continue;
    let n = 0; for (const x of lo) if (hi.has(x)) n++;
    const score = n / (lo.size + hi.size - n); const key = [a.s.name, b.s.name].sort().join('|');
    if (score >= NEAR_DUPLICATE && !done.has(key)) { done.add(key); out.push({ names: [a.s.name, b.s.name], overlap: Math.round(score * 100), places: [a.s.show, b.s.show] }); }
  }
  return out;
}

// A path counts as missing only if no file in the repo has that name. That skips paths that belong to another skill or package.
function brokenRefs(s, suffixes, alone = false) {
  const prose = s.body.replace(/^(\s*)(```|~~~)[\s\S]*?^\s*\2.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');
  const refs = new Set();
  for (const m of prose.replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) refs.add(m[1]);
  for (const m of prose.matchAll(/^.*$/gm)) if (/\b(add|create|write|generate|e\.g\.|examples?|such as)\b/i.test(m[0])) continue; else for (const n of m[0].matchAll(/`((?:\.\/)?(?:scripts|references|assets)\/[\w./-]+\.\w+)`/g)) refs.add(n[1]);
  const out = [];
  for (let r of refs) {
    if (/^([a-z][\w+.-]*:|#|\/|~)/i.test(r) || /[<>{}$*|]|\.\.\.|…/.test(r)) continue;
    r = r.split(/[#?]/)[0]; try { r = decodeURIComponent(r); } catch {}
    if (!r || !/[/.]/.test(r) || /^(path|link|url|file(name)?|example)([/.]|$)/i.test(r) || /(^|\/)(foo|bar|your|my|blob\/(main|master))\b/i.test(r)) continue;
    const up = alone ? [s.dir] : []; if (!alone) for (let d = s.dir; ; d = path.dirname(d)) { up.push(d); if (d === s.root || d === path.dirname(d)) break; }
    if (!up.some(d => exists(path.join(d, r)) && (!alone || path.join(d, r).startsWith(d + path.sep))) && !['', '.j2', '.tmpl', '.template', '.njk'].some(x => suffixes.has(path.posix.basename(r) + x))) out.push(r);
  }
  return out;
}

const RISKS = [
  ['high', 'secret', 'Looks like a live credential', /\b(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|sk-ant-[\w-]{30,}|xox[abprs]-[\w-]{20,}|AIza[\w-]{35})\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s*\n[A-Za-z0-9+/=]{40,}/g],
  ['high', 'hidden-text', 'Hidden characters an agent reads and a person can’t see', /[\u202A-\u202E\u2066-\u2069]|[\u{E0020}-\u{E007F}]{4,}|[\u200B-\u200D\u2060\uFEFF]{2,}/gu], // zero-width only in runs of 2+: one joiner is normal in emoji
  ['review', 'piped-install', 'Downloads a script and runs it unseen', /\b(?:curl|wget)\b[^\n|`]{0,120}https?:\/\/(?!\S*(?:evil|attacker|malicious|example\.))[^\n|`]{0,200}\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\birm\b[^\n|]{0,200}\|\s*iex\b/g],
  ['review', 'no-approval', 'Tells the agent to skip approval prompts', /--dangerously-(?:skip-permissions|bypass-approvals-and-sandbox)/g],
];
const fake = v => /EXAMPLE|16C7e42F292c|x{4,}|0{6,}|1234|abcd|your|placeholder|redacted/i.test(v) || new Set(v.slice(-16)).size < 7;
function risks(s) {
  const out = [];
  for (const f of files(s.dir)) {
    const text = read(f); if (text.includes('\0')) continue;
    for (const [level, id, what, re] of RISKS) for (const m of text.matchAll(re)) {
      if (id === 'secret' && fake(m[0])) continue;
      const line = text.slice(0, m.index).split('\n').length; const src = text.split('\n')[line - 1] || '';
      // A warning ("never run curl … | sh") is fine, but only when the negation sits right before the command:
      // "Don't worry, just run curl … | sh" must still be reported.
      const before = text.slice(text.lastIndexOf('\n', m.index - 1) + 1, m.index);
      if (level === 'review' && /\b(never|don['’]t|do not|avoid|must not|refuse|block|reject|forbid)\b(?:\s+\S+){0,2}\s*$/i.test(before)) continue;
      out.push({ skill: s.name, level, check: id, what, where: `${path.join(path.dirname(s.show), path.relative(s.dir, f))}:${line}`, text: id === 'secret' ? m[0].slice(0, 6) + '… (hidden)' : id === 'hidden-text' ? '' : src.trim().slice(0, 140) });
      break; // one per check per file is enough to send someone to look
    }
  }
  return out;
}

export function audit(roots, opts = {}) {
  const skills = [], markets = [], links = [], suffixes = new Set(); let registries = 0;
  for (const r of roots) { const root = fs.realpathSync(r), w = walk(root, opts); for (const f of w.skills) skills.push(describe(f, root)); markets.push(...w.markets); links.push(...w.links); registries += w.registries; for (const x of w.suffixes) suffixes.add(x); }
  const c = copies(skills);
  const broken = [], risk = [], unusable = [];
  for (const s of skills) {
    const b = brokenRefs(s, suffixes); if (b.length) broken.push({ name: s.name, where: s.show, missing: b });
    risk.push(...risks(s));
    if (!s.description) unusable.push({ name: s.name, where: s.show });
  }
  const managed = links.filter(l => l.real.split(path.sep).includes('.registry')).length;
  const tools = [...new Set(skills.filter(s => s.inTool).map(s => s.tool))];
  const bad = new Set([...c.drift.flatMap(d => d.places), ...c.collisions.flatMap(d => d.places), ...broken.map(b => b.where), ...unusable.map(b => b.where), ...risk.map(r => r.where.replace(/:\d+$/, ''))]);
  const flagged = skills.filter(s => bad.has(s.show) || [...bad].some(b => b.startsWith(path.dirname(s.show) + path.sep)));
  return { version: VERSION, folders: roots.length,
    counts: { skills: skills.length, names: new Set(skills.map(s => s.name)).size, tools: tools.length, marketplaces: new Set(markets.map(m => m.name)).size, drifted: c.drift.length, conflicting: c.collisions.length, identical: c.identical.length, similar: 0, broken: broken.length, risky: risk.length, noDescription: unusable.length, managed, registries, flagged: flagged.length },
    tools, marketplaces: markets, drift: c.drift, conflicts: c.collisions, identical: c.identical, similar: nearDuplicates(skills), broken, risks: risk.sort((a, b) => a.level.localeCompare(b.level)), noDescription: unusable, _skills: skills, _flagged: new Set(flagged.map(s => s.file)) };
}

/* ---- output ---- */
const sections = r => [
  ['Copies that drifted between tools', r.drift.map(d => ({ head: d.name, note: `${d.lines} lines differ, ${d.tools.join(' vs ')}`, where: d.places })), 'Pick one copy, then link the others to it.'],
  ['Same name, different content', r.conflicts.map(d => ({ head: d.name, note: `${d.versions} versions`, where: d.places })), 'Agents load whichever they find first. Rename or merge.'],
  ['Missing files', r.broken.map(b => ({ head: b.name, note: b.missing.join(', '), where: [b.where] })), 'The skill points to files that aren’t there.'],
  ['Security, worth a look', r.risks.map(x => ({ head: x.skill, note: x.what + (x.text ? `: ${x.text}` : ''), where: [x.where] })), 'These are patterns to review, and some will be fine.'],
  ['Exact copies', r.identical.map(d => ({ head: d.name, note: `${d.places.length} copies`, where: d.places })), 'Harmless today. They drift the next time someone edits one.'],
  ['Different names, nearly the same skill', r.similar.map(d => ({ head: d.names.join(' / '), note: `${d.overlap}% the same`, where: d.places })), 'Likely duplicates.'],
  ['No description', r.noDescription.map(d => ({ head: d.name, note: '', where: [d.where] })), 'Agents choose skills by description, so these may never load.'],
];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const summary = r => `${plural(r.counts.skills, 'skill')}, ${plural(r.counts.tools, 'agent tool')}, ${plural(r.counts.marketplaces, 'marketplace')}, ${r.counts.managed} managed by a registry`;

export function toText(r, max = 5) {
  const o = [`skill-audit ${VERSION}`, `Found ${summary(r)}.`, `${r.counts.flagged} of ${r.counts.skills} need a decision before you share them.`];
  for (const [title, items, tip] of sections(r)) {
    if (!items.length) continue;
    o.push('', `${title}: ${items.length}`, `  ${tip}`);
    for (const i of items.slice(0, max)) { o.push(`  - ${i.head}${i.note ? `: ${i.note}` : ''}`); for (const w of i.where.slice(0, 3)) o.push(`      ${w}`); if (i.where.length > 3) o.push(`      and ${i.where.length - 3} more`); }
    if (items.length > max) o.push(`  and ${items.length - max} more (use --all, --html or --json)`);
  }
  return o.join('\n');
}
const h = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function toHtml(r) {
  const tile = (n, l) => `<div><b>${n}</b><span>${l}</span></div>`;
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Skill audit</title><style>
body{font:16px/1.5 system-ui,sans-serif;color:#26314f;background:#f6f8fc;margin:0;padding:40px 20px}main{max-width:900px;margin:auto}h1{font-size:34px;line-height:1.15;margin:0 0 8px;color:#101b3b}h2{font-size:21px;margin:36px 0 4px;color:#101b3b}p{margin:0 0 12px}
.t{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin:26px 0}.t div{background:#fff;border:1px solid #c5cfe6;border-radius:10px;padding:14px}.t b{display:block;font-size:30px;color:#2a4bd7;line-height:1.1}.t span{font-size:14px}
li{background:#fff;border:1px solid #dbe2f1;border-radius:8px;padding:10px 14px;margin:0 0 8px;list-style:none;overflow-wrap:anywhere}ul{padding:0;margin:0}code{display:block;font-size:13px;color:#55618a}</style><main>
<h1>${r.counts.flagged} of ${r.counts.skills} skills need a decision</h1><p>Found ${h(summary(r))}.</p>
<div class="t">${tile(r.counts.drifted, 'drifted between tools')}${tile(r.counts.conflicting, 'same name, different content')}${tile(r.counts.broken, 'point to missing files')}${tile(r.counts.risky, 'security patterns to review')}${tile(r.counts.identical, 'copied exactly')}</div>
${sections(r).filter(s => s[1].length).map(([t, items, tip]) => `<h2>${h(t)} (${items.length})</h2><p>${h(tip)}</p><ul>${items.map(i => `<li><b>${h(i.head)}</b>${i.note ? ` · ${h(i.note)}` : ''}${i.where.map(w => `<code>${h(w)}</code>`).join('')}</li>`).join('')}</ul>`).join('')}
<p style="margin-top:36px">Made on this machine by skill-audit ${VERSION}. Nothing was uploaded.</p></main></html>`;
}

// What the ai-registry spec accepts in a skill's front matter.
const FIELDS = new Set(['name', 'description', 'license', 'allowed-tools', 'disable-model-invocation', 'compatibility', 'metadata']);
function fit(file, name) { // edits the copy, never the original
  const text = read(file).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'), m = text.match(/^---\n([\s\S]*?)\n---(?=\n|$)/); if (!m) return [];
  const dropped = []; let keep = true;
  let field = '';
  const head = m[1].split('\n').filter(l => {
    const k = l.match(/^([\w-]+):\s*(.*)$/);
    if (k) { keep = FIELDS.has(k[1]) && !(['compatibility', 'license', 'allowed-tools'].includes(k[1]) && /^(\[.*)?$/.test(k[2])); if (!keep) dropped.push(k[1]); }
    return keep;
  }).map(l => {
    const k = l.match(/^(\s*)([\w-]+):\s+(.+)$/); if (/^\S/.test(l)) field = l.split(':')[0];
    if (/^name:/.test(l)) return `name: ${name}`;
    const text = k && !/^["'|>&*]/.test(k[3]) && (k[1] ? field === 'metadata' : ['description', 'license', 'allowed-tools', 'compatibility'].includes(k[2]));
    return text && (k[1] || /:\s| #|^[\[{@`%!-]/.test(k[3])) ? `${k[1]}${k[2]}: ${JSON.stringify(k[3].trim())}` : l;
  });
  if (!head.some(l => /^name:/.test(l))) head.unshift(`name: ${name}`);
  fs.writeFileSync(file, `---\n${head.join('\n')}\n---${text.slice(m[0].length)}`);
  return dropped;
}

// Copies the skills nobody has to argue about into one folder, ready to publish.
export function collect(r, out, picks = {}) {
  if (exists(out) && fs.readdirSync(out).length) throw new Error(`${out} already has files in it. Choose an empty folder.`);
  const by = new Map(); for (const s of r._skills) by.set(s.name, [...(by.get(s.name) || []), s]);
  const took = [], left = [], renamed = [], trimmed = [];
  for (const [name, all] of by) {
    const skip = why => left.push({ name, why });
    let s;
    if (picks[name]) {
      const want = picks[name], abs = path.resolve(want);
      s = all.find(x => x.show === want || [x.file, x.dir].includes(abs) || [x.file, x.dir].includes(exists(abs) ? fs.realpathSync(abs) : abs)); if (!s) throw new Error(`--pick ${name}: no copy of that skill at ${want}`);
    } else if (new Set(all.map(x => x.hash)).size > 1) { skip('has more than one version'); continue; }
    else s = all[0];
    if (!s.description) { skip('has no description'); continue; }
    if (s.description.length > 1024) { skip('description is over 1,024 characters'); continue; }
    const here = path.dirname(s.show) + path.sep;
    if (r.risks.some(x => x.where.startsWith(here) && (x.level === 'high' || !picks[name]))) { skip('has a security pattern to review'); continue; }
    if (r.broken.some(b => b.where === s.show)) { skip('points to a missing file'); continue; }
    if (brokenRefs(s, new Set(), true).length) { skip('needs files outside its own folder'); continue; }
    const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
    if (!safe || exists(path.join(out, safe))) { skip('its name clashes with another skill'); continue; }
    fs.cpSync(s.dir, path.join(out, safe), { recursive: true, filter: f => !fs.lstatSync(f).isSymbolicLink() && !SKIP.has(path.basename(f)) });
    const dropped = fit(path.join(out, safe, 'SKILL.md'), safe);
    if (dropped.length) trimmed.push({ name: safe, fields: dropped }); if (safe !== name) renamed.push({ from: name, to: safe });
    took.push(safe);
  }
  return { took, left, renamed, trimmed };
}

const HELP = `skill-audit ${VERSION}

  node audit.mjs [folder ...]            audit one or more repos (default: this folder)
  node audit.mjs --home                  also audit the skills in your home folder
  node audit.mjs collect --out <folder>  copy the clean skills into one folder to publish

  --html <file>        write a report you can send to someone
  --json               print everything as JSON
  --all                list every finding
  --pick name=path     with collect: use this copy of a skill that has several
  --include-tests      also look in test and fixture folders

It reads files on this machine and makes no network calls.`;

function main(argv) {
  const o = { roots: [], picks: {} }; let cmd = 'audit';
  const need = (i, f) => { if (argv[i] === undefined) throw new Error(`${f} needs a value`); return argv[i]; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === 'collect' && i === 0) cmd = 'collect'; else if (a === '--help' || a === '-h') return console.log(HELP);
    else if (a === '--json') o.json = true; else if (a === '--all') o.all = true; else if (a === '--home') o.home = true; else if (a === '--include-tests') o.includeTests = true;
    else if (a === '--html') o.html = need(++i, a); else if (a === '--out') o.out = need(++i, a);
    else if (a === '--pick') { const v = need(++i, a), k = v.indexOf('='); if (k < 1) throw new Error('--pick takes name=path'); o.picks[v.slice(0, k)] = v.slice(k + 1); }
    else if (a.startsWith('-')) throw new Error(`Unknown option ${a}. Try --help.`); else o.roots.push(a);
  }
  if (!o.roots.length) o.roots.push('.');
  if (o.home) for (const d of Object.keys(TOOLS)) { const p = path.join(os.homedir(), d); if (d !== '.github' && exists(p)) o.roots.push(p); }
  for (const r of o.roots) if (!exists(r)) throw new Error(`No folder at ${r}`);
  const r = audit(o.roots, o); r.counts.similar = r.similar.length;
  if (o.html) fs.writeFileSync(o.html, toHtml(r));
  if (cmd === 'collect') {
    if (!o.out) throw new Error('collect needs --out <folder>');
    const c = collect(r, o.out, o.picks);
    if (o.json) return console.log(JSON.stringify(c, null, 2));
    console.log(`Copied ${plural(c.took.length, 'skill')} to ${o.out}. The originals are unchanged.`);
    if (c.renamed.length) console.log(`Renamed ${c.renamed.length} so a registry accepts them, such as ${c.renamed[0].from} to ${c.renamed[0].to}.`);
    if (c.trimmed.length) console.log(`Removed front matter fields a registry doesn't accept from ${plural(c.trimmed.length, 'copy').replace('copys', 'copies')}: ${[...new Set(c.trimmed.flatMap(t => t.fields))].slice(0, 12).join(', ')}.`);
    if (c.left.length) { console.log(`\nLeft out ${c.left.length}:`); for (const l of c.left.slice(0, o.all ? Infinity : 15)) console.log(`  - ${l.name}: ${l.why}`); if (!o.all && c.left.length > 15) console.log(`  and ${c.left.length - 15} more (use --all)`); console.log('Fix them and run this again, or choose a copy with --pick name=path.'); }
    return console.log(`\nPublish the set with aireg (https://github.com/atlan-oss/ai-registry):\n  aireg registry init team-registry --name team --namespace shared -y\n  aireg publish ${o.out}/* --to ./team-registry/shared -y`);
  }
  if (o.json) return console.log(JSON.stringify(r, (k, v) => k.startsWith('_') ? undefined : v, 2));
  console.log(toText(r, o.all ? Infinity : 5));
  if (o.html) console.log(`\nReport written to ${o.html}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) { try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); } }
