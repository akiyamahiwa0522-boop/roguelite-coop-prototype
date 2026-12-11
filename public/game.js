// 二人用協力ローグライト v0.1 — 同じキーボードで2人プレイ
const cv = document.getElementById('game'), ctx = cv.getContext('2d');
const ov = document.getElementById('overlay');
const $ = id => document.getElementById(id);
const keys = {};
// オンライン：ホスト（P1）が進行役。ゲスト（P2）は入力だけ送り、ホストからの状態を受け取って描く。
const NET = { mode: 'local', isHost: true, ws: null, code: null, slot: 'p1', paired: false,
  remote: { up: false, down: false, left: false, right: false }, remoteAttack: false, remoteSwitch: false,
  attackQueued: false, switchQueued: false, lastSend: 0, lastSnap: 0 };
function sendNet(o) { if (NET.ws && NET.ws.readyState === 1) NET.ws.send(JSON.stringify(o)); }
function connectWS() {
  return new Promise((resolve, reject) => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}`);
    NET.ws = ws;
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error('つながらなかったよ'));
    ws.onmessage = ev => { try { onNet(JSON.parse(ev.data)); } catch {} };
    ws.onclose = () => { if (NET.mode === 'online') show(`<h2>接続が切れたよ</h2><p>相方との接続が切れちゃった。</p><button class="btn" onclick="titleScreen()">タイトルへ</button>`); };
  });
}
addEventListener('keydown', e => { keys[e.code] = true; if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
  if (NET.mode === 'online' && !NET.isHost) { if (e.code === 'Space') NET.attackQueued = true; if (e.code === 'KeyQ') NET.switchQueued = true; return; }
  if (e.code === 'Space') attack(G.p1); if (NET.mode === 'local' && e.code === 'Enter') attack(G.p2);
  if (e.code === 'KeyQ') switchW(G.p1); if (NET.mode === 'local' && e.code === 'Slash') switchW(G.p2); });
addEventListener('keyup', e => keys[e.code] = false);

const RELICS = [
  { id: 'time', name: '時計職人', d2: '制限時間+5秒', d3: '制限時間+15秒', a2: p => p.timeBonus += 5, a3: p => p.timeBonus += 10 },
  { id: 'guard', name: '守護者', d2: '体力+20', d2b: '', d3: '蘇生2秒＋1回だけ半分HPで復活', a2: p => { p.maxHp += 20; p.hp += 20; }, a3: p => p.secondChance = true },
  { id: 'hunter', name: '猟師', d2: '攻撃+15%', d3: 'クリティカル率+20%', a2: p => p.atk *= 1.15, a3: p => p.crit += 0.2 },
  { id: 'herald', name: '伝令', d2: '同時パズル判定+0.3秒', d3: '近くにいると攻撃+20%', a2: p => p.syncBonus = 0.3, a3: p => p.nearBonus = true },
  { id: 'healer', name: '回復師', d2: '回復量+30%', d3: '3部屋ごとにHP20回復', a2: p => p.healMul = 1.3, a3: p => p.regen = true },
  { id: 'carrier', name: '運び屋', d2: '移動速度+10%', d3: '運ぶ部屋で速度+30%', a2: p => p.speed *= 1.1, a3: p => p.carryBonus = true },
];
const WEAPONS = [
  { id: 'sword', name: 'ソード', cat: '近接', dmg: 20, range: 46, cd: 0.35, desc: 'バランス型・早い' },
  { id: 'hammer', name: 'ハンマー', cat: '近接', dmg: 34, range: 62, cd: 0.7, desc: '遅いが範囲攻撃' },
  { id: 'dagger', name: 'ダガー', cat: '近接', dmg: 12, range: 36, cd: 0.18, desc: '速い・クリティカル+10%' },
  { id: 'bow', name: 'ボウ', cat: '遠距離', dmg: 18, range: 260, cd: 0.5, proj: true, desc: '遠くから狙える' },
  { id: 'blaster', name: 'ブラスター', cat: '遠距離', dmg: 10, range: 220, cd: 0.22, proj: true, desc: '連射できる' },
  { id: 'boomer', name: 'ブーメラン', cat: '遠距離', dmg: 14, range: 200, cd: 0.6, proj: true, desc: '戻って2回当たる' },
  { id: 'wand', name: 'ヒールワンド', cat: 'サポート', dmg: 8, range: 200, cd: 0.5, proj: true, heal: true, desc: '相方を遠くから回復' },
  { id: 'shield', name: 'シールド', cat: 'サポート', dmg: 6, range: 60, cd: 0.8, desc: '5秒バリア（自分）' },
  { id: 'trap', name: 'トラップ', cat: 'サポート', dmg: 16, range: 40, cd: 0.9, desc: '床に置いて敵を止める' },
];
const SUPPORTS = [
  { name: '時計うさぎ', eff: '制限時間+10秒', apply: () => G.timeBonus += 10 },
  { name: 'ヒントねこ', eff: '次の部屋の目標が最初から見える', apply: () => G.hint = true },
  { name: '選択肢きつね', eff: '攻撃+10%', apply: () => [G.p1, G.p2].forEach(p => p.atk *= 1.1) },
  { name: '回復くま', eff: 'HP40回復', apply: () => [G.p1, G.p2].forEach(p => p.hp = Math.min(p.maxHp, p.hp + 40)) },
  { name: '蘇生とり', eff: '蘇生時間 3秒→2秒', apply: () => G.reviveTime = 2 },
  { name: 'コインたぬき', eff: 'コイン+50', apply: () => G.coins += 50 },
];
const REWARDS = [
  { name: '攻撃+20%', apply: () => [G.p1, G.p2].forEach(p => p.atk *= 1.2) },
  { name: '体力+20', apply: () => [G.p1, G.p2].forEach(p => { p.maxHp += 20; p.hp += 20; }) },
  { name: '移動速度+10%', apply: () => [G.p1, G.p2].forEach(p => p.speed *= 1.1) },
  { name: '蘇生時間-1秒', apply: () => G.reviveTime = Math.max(1, G.reviveTime - 1) },
  { name: '制限時間+10秒', apply: () => G.timeBonus += 10 },
  { name: 'コイン+40', apply: () => G.coins += 40 },
  { name: 'クリティカル率+10%', apply: () => [G.p1, G.p2].forEach(p => p.crit += 0.1) },
  { name: '攻撃速度+15%', apply: () => [G.p1, G.p2].forEach(p => p.cdMul *= 0.85) },
  { name: '敵撃破コイン+5', apply: () => [G.p1, G.p2].forEach(p => p.coinBonus += 5) },
  { name: '蘇生でHP全回復', apply: () => G.fullRevive = true },
];
const SHOP = [
  { name: '攻撃+20%', price: 50, apply: () => [G.p1, G.p2].forEach(p => p.atk *= 1.2) },
  { name: '体力+20', price: 40, apply: () => [G.p1, G.p2].forEach(p => { p.maxHp += 20; p.hp += 20; }) },
  { name: '移動速度+10%', price: 40, apply: () => [G.p1, G.p2].forEach(p => p.speed *= 1.1) },
  { name: '制限時間+10秒', price: 40, apply: () => G.timeBonus += 10 },
  { name: 'HP全回復', price: 30, apply: () => [G.p1, G.p2].forEach(p => p.hp = p.maxHp) },
  { name: '蘇生時間 3秒→2秒', price: 60, apply: () => G.reviveTime = 2 },
  { name: '残機+1（最大3）', price: 100, apply: () => G.lives = Math.min(3, G.lives + 1) },
  { name: '武器を1つ追加', price: 60, apply: () => addWeapon() },
  { name: '遺物のカケラ+1', price: 50, apply: () => gainRelicPiece() },
];
const TYPES = [
  { id: 'puzzle', name: '同時パズル', obj: '二人で同時にスイッチに2秒立つ' },
  { id: 'carry', name: '運ぶ×守る', obj: 'オーブを拾って右上のゴールへ運ぶ' },
  { id: 'asym', name: '非対称', obj: 'P1が偵察ポイントに立つとゴール出現' },
  { id: 'defense', name: '防衛', obj: '30秒、拠点を守りきる' },
  { id: 'relay', name: 'リレー', obj: '8秒ごとに交代。動ける人だけ星を3個集める' },
];
const G = {};
function mkPlayer(x, y, color) {
  return { x, y, r: 14, hp: 100, maxHp: 100, down: false, downT: 0, revive: 0, speed: 180, atk: 1, crit: 0.05, cdMul: 1, coinBonus: 0, weapons: [], wi: 0, cd: 0, color, timeBonus: 0, secondChance: false, usedChance: false, syncBonus: 0, nearBonus: false, healMul: 1, regen: false, carryBonus: false, shieldT: 0 };
}
function resetRun() {
  Object.assign(G, { room: 1, coins: 0, frags: 0, lives: 1, reviveTime: 3, timeBonus: 0, hint: false, fullRevive: false, supports: [], pieces: 0, type: null, timeLeft: 60, enemies: [], bullets: [], ebullets: [], switchT: 0, orb: null, goal: null, scout: null, scouted: false, stars: [], active: 'p1', activeT: 8, baseHp: 100, boss: null, over: false });
  G.p1 = mkPlayer(120, 200, '#7db4ff'); G.p2 = mkPlayer(520, 200, '#ff8a8a');
  G.p1.weapons = [WEAPONS[0]]; G.p2.weapons = [WEAPONS[3]];
}
function show(html) { ov.innerHTML = html; ov.hidden = false; }
function hide() { ov.hidden = true; }
function pick(arr, n) { const c = [...arr]; const out = []; while (out.length < n && c.length) out.push(c.splice(Math.floor(Math.random() * c.length), 1)[0]); return out; }
function applyRelic(p, relic, pieces) {
  if (pieces >= 2) relic.a2(p);
  if (pieces >= 3) relic.a3(p);
}
function gainRelicPiece() {
  if (G.pieces >= 3) return;
  G.pieces++;
  [G.p1, G.p2].forEach((p, i) => { const r = i === 0 ? G.relic1 : G.relic2; if (G.pieces === 2) r.a2(p); if (G.pieces === 3) r.a3(p); });
}
function addWeapon() {
  const p = Math.random() < 0.5 ? G.p1 : G.p2;
  if (p.weapons.length >= 3) { G.coins += 30; return; }
  const rest = WEAPONS.filter(w => !p.weapons.includes(w));
  p.weapons.push(rest[Math.floor(Math.random() * rest.length)]);
}
function switchW(p) { if (p.weapons.length > 1) p.wi = (p.wi + 1) % p.weapons.length; }
function netPhase(phase) { if (NET.mode === 'online' && NET.isHost) sendNet({ type: 'phase', phase }); }
function snapshot() {
  const sp = p => ({ x: p.x, y: p.y, hp: p.hp, maxHp: p.maxHp, down: p.down, wi: p.wi, wids: p.weapons.map(w => w.id), speed: p.speed, atk: p.atk, shieldT: p.shieldT, revive: p.revive });
  return { room: G.room, coins: G.coins, frags: G.frags, lives: G.lives, timeLeft: G.timeLeft, reviveTime: G.reviveTime,
    type: G.type ? { id: G.type.id, name: G.type.name, obj: G.type.obj } : null, pieces: G.pieces,
    p1: sp(G.p1), p2: sp(G.p2), enemies: G.enemies, bullets: G.bullets, ebullets: G.ebullets,
    boss: G.boss, switchT: G.switchT, orb: G.orb, goal: G.goal, scout: G.scout, scouted: G.scouted,
    stars: G.stars, active: G.active, activeT: G.activeT, baseHp: G.baseHp, supports: G.supports };
}
function applySnapshot(s) {
  if (!s || !G.p1) return;
  Object.assign(G, { room: s.room, coins: s.coins, frags: s.frags, lives: s.lives, timeLeft: s.timeLeft, reviveTime: s.reviveTime, type: s.type, pieces: s.pieces, enemies: s.enemies, bullets: s.bullets, ebullets: s.ebullets, boss: s.boss, switchT: s.switchT, orb: s.orb, goal: s.goal, scout: s.scout, scouted: s.scouted, stars: s.stars, active: s.active, activeT: s.activeT, baseHp: s.baseHp, supports: s.supports });
  [['p1', s.p1], ['p2', s.p2]].forEach(([k, sp]) => { if (!sp) return; Object.assign(G[k], sp); G[k].weapons = sp.wids.map(id => WEAPONS.find(w => w.id === id)).filter(Boolean); });
  $('hud').hidden = false;
  updateHud();
}
function sendGuestInput() {
  sendNet({ type: 'input', move: { up: !!keys.KeyW, down: !!keys.KeyS, left: !!keys.KeyA, right: !!keys.KeyD }, attack: NET.attackQueued, switchW: NET.switchQueued });
  NET.attackQueued = false; NET.switchQueued = false;
}

// ---- 画面 ----
function titleScreen() {
  resetRun();
  NET.mode = 'local'; NET.isHost = true; NET.paired = false;
  if (NET.ws) { try { NET.ws.close(); } catch {} NET.ws = null; }
  $('hud').hidden = true;
  show(`<h2>二人用協力ローグライト</h2><p>1周＝12部屋。5タイプの部屋を二人でクリアして、<br>12部屋目のボスを倒そう。死んでもサポートキャラは残るよ。</p>
  <div class="row"><button class="btn" onclick="relicScreen()">ローカル2人ではじめる</button>
  <button class="btn" onclick="createRoom()">オンラインで部屋を作る</button></div>
  <div class="row"><input id="join-code" placeholder="部屋コード（4けた）" style="padding:10px;border-radius:10px;border:1px solid #555;background:#222740;color:#fff;width:160px" maxlength="4">
  <button class="btn ghost" onclick="joinRoom()">オンラインで入る</button></div>
  <p>オンライン：作った人がP1（ホスト）、入った人がP2。P2はWASD＋Spaceで動くよ。</p>`);
}
async function createRoom() {
  show(`<h2>つなげてるよ…</h2><p>しばらく待ってね。</p>`);
  try { await connectWS(); } catch { return show(`<h2>つながらなかったよ</h2><p>サーバーが起動してるか確認してね。</p><button class="btn" onclick="titleScreen()">タイトルへ</button>`); }
  NET.mode = 'online'; NET.isHost = true; NET.slot = 'p1';
  sendNet({ type: 'create' });
}
async function joinRoom() {
  const code = ($('join-code') || {}).value || '';
  if (!code) { alert('部屋コードを入れてね'); return; }
  show(`<h2>つなげてるよ…</h2><p>部屋 ${code} に入るよ。</p>`);
  try { await connectWS(); } catch { return show(`<h2>つながらなかったよ</h2><p>サーバーが起動してるか確認してね。</p><button class="btn" onclick="titleScreen()">タイトルへ</button>`); }
  NET.mode = 'online'; NET.isHost = false; NET.slot = 'p2'; NET._joinCode = code;
  sendNet({ type: 'join', code });
}
function onNet(m) {
  if (m.type === 'created') { NET.code = m.code; show(`<h2>部屋コード：${m.code}</h2><p>相方にこの4けたを教えてね。入ってくるのを待ってるよ…</p><p>P1（あなた）はWASD＋Spaceで動くよ。</p>`); }
  if (m.type === 'error') { alert(m.msg); titleScreen(); }
  if (m.type === 'paired') { NET.paired = true; onlineSelect(); }
  if (m.type === 'peer-left') { show(`<h2>相方が抜けたよ</h2><p>接続が切れちゃった。</p><button class="btn" onclick="titleScreen()">タイトルへ</button>`); }
  if (m.type === 'select') {
    if (m.kind === 'relic') { if (m.slot === 'p1') G.relic1 = RELICS[m.index]; else G.relic2 = RELICS[m.index]; }
    if (m.kind === 'weapon') { if (m.slot === 'p1') G.p1.weapons = [WEAPONS[m.index]]; else G.p2.weapons = [WEAPONS[m.index]]; }
    if (NET.isHost) maybeStartOnline();
  }
  if (m.type === 'input') { NET.remote = m.move; if (m.attack) NET.remoteAttack = true; if (m.switchW) NET.remoteSwitch = true; }
  if (m.type === 'state') applySnapshot(m.s);
  if (m.type === 'phase') {
    if (NET.isHost) return;
    if (m.phase === 'playing') hide();
    else show(`<h2>${m.phase === 'clear' ? '全クリ！' : m.phase === 'over' ? '周終了…' : 'ホストが選んでるよ…'}</h2><p>相方（ホスト）の画面で選んでるよ。しばらく待ってね。</p>`);
  }
  if (m.type === 'start') { $('hud').hidden = false; startRoom(1); }
}
function onlineSelect() {
  const me = NET.slot === 'p1' ? 'P1' : 'P2';
  const cards = RELICS.map((r, i) => `<div class="card"><b>${r.name}</b>2個：${r.d2}<br>3個：${r.d3}<br><button class="btn" onclick="onlinePickRelic(${i})">これにする</button></div>`).join('');
  show(`<h2>遺物を選ぶ（${me}・1セット）</h2><p>部屋コード ${NET.code || NET._joinCode || ''} ／ 相方も選んでるよ。</p><div class="row">${cards}</div>`);
}
function onlinePickRelic(i) {
  if (NET.slot === 'p1') G.relic1 = RELICS[i]; else G.relic2 = RELICS[i];
  sendNet({ type: 'select', slot: NET.slot, kind: 'relic', index: i });
  const opts = WEAPONS.map((w, j) => `<div class="card"><b>${w.name}（${w.cat}）</b>${w.desc}<br><button class="btn" onclick="onlinePickWeapon(${j})">これにする</button></div>`).join('');
  show(`<h2>最初の武器を選ぶ</h2><p>あとでショップで2つ目・3つ目を買えるよ。</p><div class="row">${opts}</div>`);
}
function onlinePickWeapon(i) {
  if (NET.slot === 'p1') G.p1.weapons = [WEAPONS[i]]; else G.p2.weapons = [WEAPONS[i]];
  sendNet({ type: 'select', slot: NET.slot, kind: 'weapon', index: i });
  show(`<h2>準備OK！</h2><p>相方の選択を待ってるよ…</p>`);
  if (NET.isHost) maybeStartOnline();
}
function maybeStartOnline() {
  if (G.relic1 && G.relic2 && G.p1.weapons[0] && G.p2.weapons[0]) {
    $('hud').hidden = false;
    sendNet({ type: 'start' });
    startRoom(1);
  }
}
function relicScreen() {
  const cards = RELICS.map((r, i) => `<div class="card"><b>${r.name}</b>2個：${r.d2}<br>3個：${r.d3}<br><button class="btn" onclick="pickRelic(1,${i})">P1が選ぶ</button> <button class="btn ghost" onclick="pickRelic(2,${i})">P2が選ぶ</button></div>`).join('');
  show(`<h2>遺物を選ぶ（1人1セット）</h2><p>P1とP2、それぞれ1つ選んでね。選んだら武器選択へ。</p><div class="row">${cards}</div><p id="sel">P1：未選択 ／ P2：未選択</p>`);
}
function pickRelic(who, i) {
  if (who === 1) G.relic1 = RELICS[i]; else G.relic2 = RELICS[i];
  const s = $('sel'); if (s) s.textContent = `P1：${G.relic1 ? G.relic1.name : '未選択'} ／ P2：${G.relic2 ? G.relic2.name : '未選択'}`;
  if (G.relic1 && G.relic2) weaponScreen();
}
function weaponScreen() {
  const opts = WEAPONS.map((w, i) => `<div class="card"><b>${w.name}（${w.cat}）</b>${w.desc}<br><button class="btn" onclick="pickWeapon(1,${i})">P1</button> <button class="btn ghost" onclick="pickWeapon(2,${i})">P2</button></div>`).join('');
  show(`<h2>最初の武器を選ぶ</h2><p>あとでショップで2つ目・3つ目を買えるよ（最大3つ）。</p><div class="row">${opts}</div><p id="sel2">P1：未選択 ／ P2：未選択</p>`);
}
function pickWeapon(who, i) {
  if (who === 1) G.p1.weapons = [WEAPONS[i]]; else G.p2.weapons = [WEAPONS[i]];
  const s = $('sel2'); if (s) s.textContent = `P1：${G.p1.weapons[0].name} ／ P2：${G.p2.weapons[0].name}`;
  if (G.p1.weapons[0] && G.p2.weapons[0] && G.p1.weapons[0] !== G.p2.weapons[0] || (G.p1.weapons[0] && G.p2.weapons[0])) {
    if (G.p1.weapons.length && G.p2.weapons.length && G._w1 && G._w2) startRun();
  }
  if (who === 1) G._w1 = true; if (who === 2) G._w2 = true;
  if (G._w1 && G._w2) startRun();
}
function startRun() {
  $('hud').hidden = false;
  startRoom(1);
}
function startRoom(n) {
  G.room = n; G.over = false; G.enemies = []; G.bullets = []; G.ebullets = [];
  G.p1.x = 120; G.p1.y = 200; G.p2.x = 520; G.p2.y = 200;
  G.p1.down = G.p2.down = false; G.p1.hp = Math.max(G.p1.hp, 30); G.p2.hp = Math.max(G.p2.hp, 30);
  if (n === 12) {
    G.type = { id: 'boss', name: 'ボス戦', obj: 'ボスを倒す' };
    G.timeLeft = 90 + G.timeBonus; G.boss = { x: 320, y: 100, r: 28, hp: 300, maxHp: 300, t: 0, t2: 0, phase: 1, summoned: false };
  } else {
    let t; do { t = TYPES[Math.floor(Math.random() * TYPES.length)]; } while (G._lastType === t.id);
    G._lastType = t.id; G.type = t;
    G.timeLeft = (t.id === 'defense' ? 30 : 60) + G.timeBonus;
    G.baseHp = 100; G.switchT = 0; G.scouted = false;
    G.orb = t.id === 'carry' ? { x: 320, y: 200, held: null } : null;
    G.goal = t.id === 'carry' ? { x: 590, y: 50, r: 26 } : (t.id === 'asym' ? { x: 590, y: 350, r: 26 } : null);
    G.scout = t.id === 'asym' ? { x: 320, y: 80, r: 22 } : null;
    G.stars = t.id === 'relay' ? [{ x: 150, y: 100 }, { x: 490, y: 100 }, { x: 320, y: 320 }] : [];
    G.active = 'p1'; G.activeT = 8;
    const count = 2 + Math.min(4, n);
    for (let i = 0; i < count; i++) spawnEnemy();
  }
  if (G.hint) { /* ヒントねこの効果：目標はHUDに常時表示される */ }
  hide(); updateHud(); netPhase('playing');
}
function spawnEnemy() {
  G.enemies.push({ x: 80 + Math.random() * 480, y: 60 + Math.random() * 280, r: 13, hp: 30 + G.room * 4, speed: 45 + G.room * 2, t: Math.random() });
}
function updateHud() {
  $('hud-room').textContent = `${G.room}/12`; $('hud-type').textContent = G.type ? G.type.name : '';
  $('hud-time').textContent = Math.max(0, Math.ceil(G.timeLeft));
  $('hud-coins').textContent = G.coins; $('hud-frag').textContent = G.frags; $('hud-lives').textContent = G.lives;
  $('hud-obj').textContent = '目標：' + (G.type ? G.type.obj : '');
  $('p1-info').textContent = ` ${G.p1.weapons[G.p1.wi].name}・${G.relic1 ? G.relic1.name : ''}・遺物${G.pieces}/3`;
  $('p2-info').textContent = ` ${G.p2.weapons[G.p2.wi].name}・${G.relic2 ? G.relic2.name : ''}・遺物${G.pieces}/3`;
  $('p1-hp').style.width = Math.max(0, G.p1.hp / G.p1.maxHp * 100) + '%';
  $('p2-hp').style.width = Math.max(0, G.p2.hp / G.p2.maxHp * 100) + '%';
}
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function movePlayer(p, up, down, left, right, dt, frozen) {
  if (p.down || frozen) return;
  let vx = (right ? 1 : 0) - (left ? 1 : 0), vy = (down ? 1 : 0) - (up ? 1 : 0);
  if (!vx && !vy) return;
  const m = Math.hypot(vx, vy); p.x += vx / m * p.speed * dt; p.y += vy / m * p.speed * dt;
  p.x = Math.max(p.r, Math.min(640 - p.r, p.x)); p.y = Math.max(p.r, Math.min(400 - p.r, p.y));
}
function attack(p) {
  if (!G.type || G.over || p.down || p.cd > 0) return;
  const w = p.weapons[p.wi]; p.cd = w.cd * (p.cdMul || 1);
  const target = nearestEnemy(p, w.range + 40);
  if (w.proj) {
    const dir = target ? Math.atan2(target.y - p.y, target.x - p.x) : -Math.PI / 2;
    G.bullets.push({ x: p.x, y: p.y, vx: Math.cos(dir) * 380, vy: Math.sin(dir) * 380, dmg: w.dmg * p.atk, from: p, heal: !!w.heal, life: 0.9 });
    if (w.id === 'shield') p.shieldT = 5;
    return;
  }
  if (w.id === 'trap') { G.bullets.push({ x: p.x, y: p.y, vx: 0, vy: 0, dmg: w.dmg * p.atk, from: p, trap: true, life: 6 }); return; }
  G.enemies.concat(G.boss ? [G.boss] : []).forEach(e => { if (dist(p, e) < w.range + e.r) hurtEnemy(e, w.dmg * p.atk * (Math.random() < p.crit ? 2 : 1)); });
}
function nearestEnemy(p, range) {
  let best = null, bd = range;
  G.enemies.concat(G.boss ? [G.boss] : []).forEach(e => { const d = dist(p, e); if (d < bd) { bd = d; best = e; } });
  return best;
}
function hurtEnemy(e, dmg) {
  e.hp -= dmg;
  if (e.hp <= 0 && e !== G.boss) { G.enemies = G.enemies.filter(x => x !== e); G.coins += 5 + (G.p1.coinBonus || 0); }
  if (e === G.boss && e.hp <= 0) roomClear();
}
function hurtPlayer(p, dmg) {
  if (p.down || p.shieldT > 0) return;
  p.hp -= dmg;
  if (p.hp <= 0) {
    p.hp = 0; p.down = true; p.downT = 0;
    if (p.secondChance && !p.usedChance) { p.usedChance = true; p.down = false; p.hp = p.maxHp / 2; }
  }
}
function roomClear() {
  if (G.over) return; G.over = true;
  G.coins += 40; G.frags += 1; gainRelicPiece();
  if (G.p1.regen && G.room % 3 === 0) [G.p1, G.p2].forEach(p => p.hp = Math.min(p.maxHp, p.hp + 20));
  if (G.room === 12) { G.coins += 60; G.frags += 3; netPhase('clear'); show(`<h2>全クリ！</h2><p>12部屋クリア。かけら+3、ガチャ1回分もらえたよ。<br>コイン ${G.coins} ／ かけら ${G.frags}</p><button class="btn" onclick="gacha(true)">ガチャを引く</button> <button class="btn ghost" onclick="titleScreen()">もう一周</button>`); return; }
  const rs = pick(REWARDS, 3);
  netPhase('reward');
  show(`<h2>部屋${G.room}クリア！</h2><p>コイン+40、かけら+1、遺物${G.pieces}/3。強化を1つ選んでね。</p><div class="row">${rs.map((r, i) => `<button class="btn" onclick="pickReward(${i})">${r.name}</button>`).join('')}</div>`);
  G._rewards = rs;
}
function pickReward(i) { G._rewards[i].apply(); shopScreen(); }
function shopScreen() {
  const items = pick(SHOP, 3);
  G._shop = items;
  netPhase('shop');
  show(`<h2>ショップ（部屋${G.room}→${G.room + 1}）</h2><p>コイン ${G.coins} ／ かけら ${G.frags} ／ 残機 ${G.lives} ／ 30秒で選んでね</p>
  <div class="row">${items.map((s, i) => `<div class="card"><b>${s.name}</b>${s.price}コイン<br><button class="btn" ${G.coins < s.price ? 'disabled' : ''} onclick="buyShop(${i})">買う</button></div>`).join('')}</div>
  <div class="row"><button class="btn ghost" onclick="gacha(false)">ガチャを引く（かけら10個）</button><button class="btn" onclick="startRoom(G.room+1)">次の部屋へ</button></div>
  <p>サポート：${G.supports.join('、') || 'なし'}</p>`);
}
function buyShop(i) { const s = G._shop[i]; if (G.coins < s.price) return; G.coins -= s.price; s.apply(); shopScreen(); }
function gacha(isClear) {
  if (G.frags < 10 && !isClear) { alert('かけらが足りないよ（10個いるよ）'); return; }
  if (!isClear) G.frags -= 10;
  const s = SUPPORTS[Math.floor(Math.random() * SUPPORTS.length)];
  s.apply(); G.supports.push(s.name);
  show(`<h2>ガチャ！ ${s.name}</h2><p>${s.eff}</p><button class="btn" onclick="${isClear ? 'titleScreen()' : 'shopScreen()'}">つづける</button>`);
}
function gameOver(msg) {
  if (G.over) return; G.over = true;
  netPhase('over');
  show(`<h2>周終了…</h2><p>${msg}<br>到達：部屋${G.room}／コイン ${G.coins} ／ かけら ${G.frags}（かけらとサポートは残るよ）</p><button class="btn" onclick="titleScreen()">タイトルへ</button>`);
}
// ---- ループ ----
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (G.type && !G.over && ov.hidden) {
    // オンラインのゲストはシミュレーションしない。入力を送って描くだけ。
    if (NET.mode === 'online' && !NET.isHost) {
      if (now - NET.lastSend > 50) { NET.lastSend = now; sendGuestInput(); }
      draw(); requestAnimationFrame(loop); return;
    }
    if (NET.mode === 'online' && NET.isHost) {
      if (NET.remoteAttack) { NET.remoteAttack = false; attack(G.p2); }
      if (NET.remoteSwitch) { NET.remoteSwitch = false; switchW(G.p2); }
      if (now - NET.lastSnap > 100) { NET.lastSnap = now; sendNet({ type: 'state', s: snapshot() }); }
    }
    G.timeLeft -= dt;
    const frozen1 = G.type.id === 'relay' && G.active !== 'p1';
    const frozen2 = G.type.id === 'relay' && G.active !== 'p2';
    movePlayer(G.p1, keys.KeyW, keys.KeyS, keys.KeyA, keys.KeyD, dt, frozen1);
    if (NET.mode === 'online') movePlayer(G.p2, NET.remote.up, NET.remote.down, NET.remote.left, NET.remote.right, dt, frozen2);
    else movePlayer(G.p2, keys.ArrowUp, keys.ArrowDown, keys.ArrowLeft, keys.ArrowRight, dt, frozen2);
    [G.p1, G.p2].forEach(p => { p.cd = Math.max(0, p.cd - dt); p.shieldT = Math.max(0, p.shieldT - dt); });
    // 敵
    G.enemies.forEach(e => {
      const target = G.type.id === 'defense' ? { x: 320, y: 200 } : (dist(e, G.p1) < dist(e, G.p2) && !G.p1.down ? G.p1 : (!G.p2.down ? G.p2 : G.p1));
      const d = Math.hypot(target.x - e.x, target.y - e.y) || 1;
      e.x += (target.x - e.x) / d * e.speed * dt; e.y += (target.y - e.y) / d * e.speed * dt;
      if (G.type.id === 'defense' && dist(e, { x: 320, y: 200 }) < 30) { G.baseHp -= 20 * dt; G.enemies = G.enemies.filter(x => x !== e); }
      [G.p1, G.p2].forEach(p => { if (!p.down && dist(e, p) < e.r + p.r) hurtPlayer(p, 12 * dt); });
    });
    if (G.type.id === 'defense' && Math.random() < dt * 0.7 && G.enemies.length < 6) spawnEnemy();
    if (G.boss) {
      const b = G.boss; b.t += dt; b.t2 += dt;
      // フェーズ：HP200以下で2、HP100以下で3へ。2で雑魚2体を1回だけ召喚。
      const ph = b.hp > 200 ? 1 : b.hp > 100 ? 2 : 3;
      if (ph !== b.phase) { b.phase = ph; b.t = 0; b.t2 = 0; if (ph === 2 && !b.summoned) { b.summoned = true; spawnEnemy(); spawnEnemy(); } }
      const spd = ph === 1 ? 40 : ph === 2 ? 60 : 80;
      const t = !G.p1.down ? G.p1 : G.p2; const d = Math.hypot(t.x - b.x, t.y - b.y) || 1;
      b.x += (t.x - b.x) / d * spd * dt; b.y += (t.y - b.y) / d * spd * dt;
      // フェーズ1：狙い撃ち1発／1.2秒。フェーズ3：二人を同時に狙い撃ち。
      if (b.t > 1.2) {
        b.t = 0;
        const targets = ph === 3 ? [G.p1, G.p2] : [t];
        targets.forEach(tg => { if (tg.down) return; const a = Math.atan2(tg.y - b.y, tg.x - b.x); G.ebullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 200, vy: Math.sin(a) * 200, life: 3 }); });
      }
      // フェーズ2・3：8方向の放射弾。2は2.2秒ごと、3は1.6秒ごと。
      if (ph >= 2 && b.t2 > (ph === 2 ? 2.2 : 1.6)) {
        b.t2 = 0;
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; G.ebullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160, life: 3 }); }
      }
      [G.p1, G.p2].forEach(p => { if (!p.down && dist(b, p) < b.r + p.r) hurtPlayer(p, 20 * dt); });
    }
    // 弾
    G.bullets = G.bullets.filter(b => {
      b.x += (b.vx || 0) * dt; b.y += (b.vy || 0) * dt; b.life -= dt;
      if (b.trap) { G.enemies.forEach(e => { if (dist(b, e) < 30) hurtEnemy(e, b.dmg * dt * 2); }); return b.life > 0; }
      if (b.heal) { [G.p1, G.p2].forEach(p => { if (dist(b, p) < 30 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + b.dmg * (b.from.healMul || 1) * dt * 3); }); }
      let hit = false;
      G.enemies.concat(G.boss ? [G.boss] : []).forEach(e => { if (!b.heal && dist(b, e) < e.r + 6) { hurtEnemy(e, b.dmg); hit = true; } });
      return b.life > 0 && !hit && b.x > 0 && b.x < 640 && b.y > 0 && b.y < 400;
    });
    G.ebullets = G.ebullets.filter(b => {
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      [G.p1, G.p2].forEach(p => { if (!p.down && dist(b, p) < p.r + 6) hurtPlayer(p, 15); });
      return b.life > 0 && b.x > 0 && b.x < 640 && b.y > 0 && b.y < 400;
    });
    // 蘇生
    [G.p1, G.p2].forEach((p, i) => {
      const other = i === 0 ? G.p2 : G.p1;
      if (p.down) { p.downT += dt; if (!other.down && dist(p, other) < 50) { p.revive += dt; if (p.revive >= G.reviveTime) { p.down = false; p.hp = G.fullRevive ? p.maxHp : p.maxHp / 2; p.revive = 0; } } else p.revive = 0; }
    });
    // 目標判定
    const t = G.type.id;
    if (t === 'puzzle') {
      const on1 = dist(G.p1, { x: 120, y: 100 }) < 40 && !G.p1.down, on2 = dist(G.p2, { x: 520, y: 300 }) < 40 && !G.p2.down;
      if (on1 && on2) { G.switchT += dt; if (G.switchT >= 2 - (G.p1.syncBonus || 0)) roomClear(); } else G.switchT = 0;
    }
    if (t === 'carry' && G.orb) {
      [G.p1, G.p2].forEach(p => { if (!G.orb.held && !p.down && dist(p, G.orb) < 30) G.orb.held = p; });
      if (G.orb.held) { G.orb.x = G.orb.held.x; G.orb.y = G.orb.held.y; if (dist(G.orb, G.goal) < 30) roomClear(); }
    }
    if (t === 'asym') {
      if (!G.p1.down && dist(G.p1, G.scout) < 26) G.scouted = true;
      if (G.scouted && !G.p1.down && !G.p2.down && dist(G.p1, G.goal) < 30 && dist(G.p2, G.goal) < 30) roomClear();
    }
    if (t === 'defense') { if (G.baseHp <= 0) failRoom('拠点が壊れちゃった…'); else if (G.timeLeft <= 0) roomClear(); }
    if (t === 'relay') {
      G.activeT -= dt; if (G.activeT <= 0) { G.active = G.active === 'p1' ? 'p2' : 'p1'; G.activeT = 8; }
      const ap = G.active === 'p1' ? G.p1 : G.p2;
      G.stars = G.stars.filter(s => { if (!ap.down && dist(ap, s) < 30) return false; return true; });
      if (!G.stars.length) roomClear();
    }
    if (t === 'boss' && !G.boss) roomClear();
    if (t !== 'defense' && t !== 'boss' && G.enemies.length === 0 && t !== 'puzzle' && t !== 'carry' && t !== 'asym' && t !== 'relay') roomClear();
    if (G.timeLeft <= 0 && t !== 'defense') failRoom('時間切れ…');
    if (G.p1.down && G.p2.down) failRoom('二人とも倒れちゃった…');
    updateHud();
  }
  draw();
  requestAnimationFrame(loop);
}
function failRoom(msg) {
  if (G.over) return;
  if (G.lives > 0) { G.lives--; show(`<h2>${msg}</h2><p>残機を使ってもう一度この部屋から（残機 ${G.lives}）</p><button class="btn" onclick="startRoom(G.room)">リトライ</button>`); G.over = true; }
  else gameOver(msg);
}
function draw() {
  ctx.clearRect(0, 0, 640, 400);
  if (!G.type) { ctx.fillStyle = '#888'; ctx.font = '16px sans-serif'; ctx.fillText('タイトルからはじめてね', 240, 200); return; }
  // 目標物
  if (G.type.id === 'puzzle') {
    [[120, 100, '#7db4ff'], [520, 300, '#ff8a8a']].forEach(([x, y, c]) => { ctx.strokeStyle = c; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, 34, 0, 7); ctx.stroke(); ctx.fillStyle = c; ctx.font = '12px sans-serif'; ctx.fillText('スイッチ', x - 24, y + 50); });
    if (G.switchT > 0) { ctx.fillStyle = '#fff'; ctx.fillText(`同時押し ${G.switchT.toFixed(1)}秒`, 270, 30); }
  }
  if (G.type.id === 'carry' && G.orb) { ctx.fillStyle = '#ffd54a'; ctx.beginPath(); ctx.arc(G.orb.x, G.orb.y, 10, 0, 7); ctx.fill(); ctx.strokeStyle = '#ffd54a'; ctx.strokeRect(G.goal.x - 26, G.goal.y - 26, 52, 52); ctx.fillStyle = '#ffd54a'; ctx.fillText('ゴール', G.goal.x - 18, G.goal.y - 32); }
  if (G.type.id === 'asym') {
    ctx.fillStyle = '#9fb4ff'; ctx.beginPath(); ctx.arc(G.scout.x, G.scout.y, 20, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText('偵察', G.scout.x - 14, G.scout.y - 26);
    if (G.scouted) { ctx.fillStyle = '#4ade80'; ctx.beginPath(); ctx.arc(G.goal.x, G.goal.y, 24, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText('ゴール（二人で）', G.goal.x - 44, G.goal.y - 30); }
    else { ctx.fillStyle = '#888'; ctx.fillText('ゴールはまだ見えない（P1が偵察へ）', 200, 30); }
  }
  if (G.type.id === 'defense') { ctx.fillStyle = '#4ade80'; ctx.fillRect(300, 180, 40, 40); ctx.fillStyle = '#fff'; ctx.fillText(`拠点HP ${Math.ceil(G.baseHp)}`, 290, 170); }
  if (G.type.id === 'relay') {
    ctx.fillStyle = '#ffd54a'; G.stars.forEach(s => { ctx.beginPath(); ctx.arc(s.x, s.y, 10, 0, 7); ctx.fill(); });
    ctx.fillStyle = '#fff'; ctx.fillText(`動けるのは ${G.active === 'p1' ? 'P1' : 'P2'}（あと${Math.ceil(G.activeT)}秒）`, 240, 30);
  }
  // 敵・ボス
  ctx.fillStyle = '#c084fc'; G.enemies.forEach(e => { ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, 7); ctx.fill(); });
  if (G.boss) { ctx.fillStyle = '#e11d48'; ctx.beginPath(); ctx.arc(G.boss.x, G.boss.y, G.boss.r, 0, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(`ボスHP ${Math.max(0, Math.ceil(G.boss.hp))}（フェーズ${G.boss.phase || 1}）`, G.boss.x - 52, G.boss.y - 36); }
  // 弾
  ctx.fillStyle = '#ffe66d'; G.bullets.forEach(b => { ctx.beginPath(); ctx.arc(b.x, b.y, b.trap ? 8 : 5, 0, 7); ctx.fill(); });
  ctx.fillStyle = '#ff5b5b'; G.ebullets.forEach(b => { ctx.beginPath(); ctx.arc(b.x, b.y, 6, 0, 7); ctx.fill(); });
  // プレイヤー
  [G.p1, G.p2].forEach((p, i) => {
    ctx.globalAlpha = p.down ? 0.4 : 1;
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
    if (p.shieldT > 0) { ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 6, 0, 7); ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.font = '12px sans-serif'; ctx.fillText(i === 0 ? 'P1' : 'P2', p.x - 8, p.y - 20);
    if (p.down) ctx.fillText(`蘇生待ち ${p.revive.toFixed(1)}/${G.reviveTime}秒`, p.x - 36, p.y + 30);
    ctx.globalAlpha = 1;
  });
}
if (new URLSearchParams(location.search).has('demo')) {
  // プレビュー用：選択を自動で済ませて部屋1を始める
  resetRun();
  G.relic1 = RELICS[2]; G.relic2 = RELICS[1];
  G.p1.weapons = [WEAPONS[0]]; G.p2.weapons = [WEAPONS[3]];
  $('hud').hidden = false;
  startRoom(1);
} else {
  titleScreen();
}
requestAnimationFrame(loop);
