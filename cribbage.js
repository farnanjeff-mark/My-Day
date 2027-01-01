/* Cribbage against the phone: two players, first to 121. */
(() => {
const NAMES = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS = ["♠", "♥", "♣", "♦"];
const val = c => Math.min(c.r, 10);
const show = c => NAMES[c.r] + SUITS[c.s];

// Points in a four-card hand (or crib) with the starter card, with the reasons.
function score(hand, starter, isCrib) {
  const all = hand.concat(starter), lines = [];
  let fifteens = 0;
  for (let mask = 1; mask < 32; mask++) {
    let sum = 0;
    for (let i = 0; i < 5; i++) if (mask & (1 << i)) sum += val(all[i]);
    if (sum === 15) fifteens++;
  }
  if (fifteens) lines.push(["Fifteens", fifteens * 2]);
  const count = Array(15).fill(0);
  all.forEach(c => count[c.r]++);
  const pairs = count.reduce((t, n) => t + n * (n - 1), 0);
  if (pairs) lines.push(["Pairs", pairs]);
  let runs = 0, length = 0, ways = 1;
  for (let r = 1; r <= 14; r++) {
    if (count[r]) { length++; ways *= count[r]; continue; }
    if (length >= 3) runs += length * ways;
    length = 0; ways = 1;
  }
  if (runs) lines.push(["Runs", runs]);
  if (hand.every(c => c.s === hand[0].s)) {
    const five = starter.s === hand[0].s;
    if (five || !isCrib) lines.push(["Flush", five ? 5 : 4]);
  }
  if (hand.some(c => c.r === 11 && c.s === starter.s)) lines.push(["Jack of the cut suit", 1]);
  return { total: lines.reduce((t, l) => t + l[1], 0), lines };
}

// Points for the card just played; pile is the cards since the count last restarted.
function pegScore(pile) {
  const total = pile.reduce((t, c) => t + val(c), 0), lines = [];
  if (total === 15) lines.push(["fifteen", 2]);
  if (total === 31) lines.push(["thirty-one", 2]);
  const last = pile[pile.length - 1];
  let same = 1;
  while (same < pile.length && pile[pile.length - 1 - same].r === last.r) same++;
  if (same > 1) lines.push([same === 2 ? "pair" : same === 3 ? "three of a kind" : "four of a kind", same * (same - 1)]);
  for (let n = pile.length; n >= 3; n--) {
    const ranks = pile.slice(-n).map(c => c.r).sort((a, b) => a - b);
    if (ranks.every((r, i) => !i || r === ranks[i - 1] + 1)) { lines.push(["run of " + n, n]); break; }
  }
  return { total: lines.reduce((t, l) => t + l[1], 0), lines };
}

function deck() {
  const d = [];
  for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) d.push({ r, s });
  for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

// The phone keeps the four cards worth most on average, allowing for whose crib it is.
function phoneDiscard(six, myCrib) {
  const unseen = deck().filter(c => !six.some(x => x.r === c.r && x.s === c.s));
  let best = null;
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) {
    const keep = six.filter((_, i) => i !== a && i !== b), x = six[a], y = six[b];
    let sum = 0;
    for (const s of unseen) sum += score(keep, s, false).total;
    let crib = (x.r === y.r ? 2 : 0) + (val(x) + val(y) === 15 ? 2 : 0) + (x.r === 5) * 2 + (y.r === 5) * 2 + (Math.abs(x.r - y.r) === 1 ? 1 : 0);
    const worth = sum / unseen.length + (myCrib ? crib : -crib);
    if (!best || worth > best.worth) best = { worth, out: [a, b] };
  }
  return best.out;
}
function phonePlay(hand, pile) {
  const total = pile.reduce((t, c) => t + val(c), 0);
  let best = -1, most = -Infinity;
  hand.forEach((c, i) => {
    const t = total + val(c);
    if (t > 31) return;
    const worth = pegScore(pile.concat(c)).total * 10 - (t === 5 || t === 21 ? 5 : 0) - (!pile.length && c.r === 5 ? 5 : 0) + val(c) / 10;
    if (worth > most) { most = worth; best = i; }
  });
  return best;
}

/* ---- The game. Player 0 is you, player 1 is the phone. ---- */
const other = p => 1 - p;
const NAME = ["You", "Phone"];
function newGame() { const g = { score: [0, 0], dealer: Math.random() < .5 ? 0 : 1, winner: null }; deal(g); return g; }
function deal(g) {
  const d = deck();
  Object.assign(g, { phase: "discard", hands: [d.slice(0, 6), d.slice(6, 12)], starter: d[12], crib: [], picked: [], left: [[], []], pile: [], turn: null, step: 0, log: [] });
  g.hands[0].sort((a, b) => a.r - b.r);
}
const note = (g, text) => { g.log = g.log.concat(text).slice(-3); };
function add(g, p, points) {
  if (g.winner !== null || !points) return;
  g.score[p] = Math.min(121, g.score[p] + points);
  if (g.score[p] >= 121) { g.winner = p; g.phase = "over"; }
}
function discard(g) {
  const out = phoneDiscard(g.hands[1], g.dealer === 1);
  g.crib = g.picked.map(i => g.hands[0][i]).concat(out.map(i => g.hands[1][i]));
  g.hands = [g.hands[0].filter((_, i) => !g.picked.includes(i)), g.hands[1].filter((_, i) => !out.includes(i))];
  g.picked = []; g.phase = "play"; g.left = [g.hands[0].slice(), g.hands[1].slice()]; g.turn = other(g.dealer);
  note(g, "Cut card: " + show(g.starter));
  if (g.starter.r === 11) { note(g, NAME[g.dealer] + ": 2 for cutting a Jack"); add(g, g.dealer, 2); }
}
const canPlay = (g, p) => { const t = g.pile.reduce((s, c) => s + val(c), 0); return g.left[p].some(c => t + val(c) <= 31); };
function play(g, p, i) {
  if (g.phase !== "play" || g.turn !== p) return false;
  const card = g.left[p][i], total = g.pile.reduce((s, c) => s + val(c), 0);
  if (!card || total + val(card) > 31) return false;
  // A finished count stays on the table until the next card is played.
  if (g.done) { g.pile = []; g.done = false; return play(g, p, i); }
  g.left[p].splice(i, 1); g.pile.push(card);
  const got = pegScore(g.pile), now = total + val(card);
  note(g, NAME[p] + " played " + show(card) + ". Count " + now + (got.total ? ". " + got.total + " for " + got.lines.map(l => l[0]).join(", ") : ""));
  add(g, p, got.total);
  if (g.winner !== null) return true;
  if (now !== 31 && canPlay(g, other(p))) { g.turn = other(p); return true; }
  if (now !== 31 && canPlay(g, p)) { note(g, NAME[other(p)] + ": go"); g.turn = p; return true; }
  if (now !== 31) { note(g, NAME[p] + ": 1 for " + (g.left[0].length + g.left[1].length ? "go" : "last card")); add(g, p, 1); if (g.winner !== null) return true; }
  if (!g.left[0].length && !g.left[1].length) { g.phase = "played"; g.turn = null; return true; }
  // New count: the other player leads if they still have cards.
  g.done = true; g.turn = g.left[other(p)].length ? other(p) : p;
  return true;
}
// A new count starts before the next card, so the turn can be judged against an empty pile.
function startCount(g) { if (g.done) { g.pile = []; g.done = false; } }
// Counting order: the player who didn't deal, the dealer, then the dealer's crib.
function counting(g) {
  const who = g.step === 0 ? other(g.dealer) : g.dealer, cards = g.step === 2 ? g.crib : g.hands[who];
  return { who, cards, result: score(cards, g.starter, g.step === 2), name: g.step === 2 ? (who ? "Phone's crib" : "Your crib") : (who ? "Phone's hand" : "Your hand") };
}
function countStep(g) { const c = counting(g); add(g, c.who, c.result.total); }
function next(g) {
  if (g.phase === "played") { g.phase = "show"; g.step = 0; countStep(g); }
  else if (g.phase === "show" && g.step < 2) { g.step++; countStep(g); }
  else if (g.phase === "show") { g.dealer = other(g.dealer); deal(g); }
}

const engine = { score, pegScore, newGame, discard, play, startCount, next, counting, phonePlay, val };
if (typeof module !== "undefined") { module.exports = engine; return; }

/* ---- The screen ---- */
const KEY = "myday-cribbage";
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
let g = null, timer = null, sure = false;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(g)); } catch (e) {} };
function load() {
  try { const x = JSON.parse(localStorage.getItem(KEY)); if (x && x.hands && x.score) return x; } catch (e) {}
  return newGame();
}
function cardFace(c, onTap, cls, label) {
  const b = el(onTap ? "button" : "span", "pc" + (c ? (c.s % 2 ? " red" : "") : " back") + (cls ? " " + cls : ""));
  if (onTap) { b.type = "button"; b.onclick = onTap; }
  if (c) { b.append(el("b", "", NAMES[c.r]), el("i", "", SUITS[c.s] + "\uFE0E")); b.setAttribute("aria-label", label || show(c)); }
  return b;
}
function board() {
  const box = el("div", "board");
  box.setAttribute("role", "img"); box.setAttribute("aria-label", "Board: you " + g.score[0] + ", phone " + g.score[1] + ", game to 121");
  for (let s = 0; s < 3; s++) {
    const street = el("div", "street"), rows = el("div", "rows");
    street.append(el("small", "", String(s * 40 + 40)), rows);
    for (let p = 0; p < 2; p++) {
      const row = el("div", "holes");
      for (let i = 1; i <= 40; i++) {
        const n = s * 40 + i, at = Math.min(g.score[p], 120);
        row.append(el("i", n === at ? "peg p" + p : n < at ? "passed" : ""));
      }
      rows.append(row);
    }
    box.append(street);
  }
  return box;
}
function bigButton(text, go) { const b = el("button", "go-on", text); b.type = "button"; b.onclick = () => { go(); save(); draw(); }; return b; }
function draw() {
  clearTimeout(timer);
  const box = $("games");
  box.textContent = "";
  const scores = el("div", "scores");
  scores.append(el("b", "you", "You: " + g.score[0] + (g.dealer === 0 ? " (dealer)" : "")), el("b", "phone", "Phone: " + g.score[1] + (g.dealer === 1 ? " (dealer)" : "")));
  box.append(scores, board());
  const table = el("div", "table"), hand = el("div", "hand"), say = el("div", "say");
  const line = text => say.append(el("div", "", text));
  const cut = () => { const w = el("div", "spot"); w.append(cardFace(g.phase === "discard" ? null : g.starter), el("small", "", g.phase === "discard" ? "Deck" : "Cut card")); table.append(w); };
  if (g.phase === "discard") {
    cut();
    line(g.dealer === 0 ? "Pick 2 cards for your crib" : "Pick 2 cards for the phone's crib");
    g.hands[0].forEach((c, i) => hand.append(cardFace(c, () => {
      const at = g.picked.indexOf(i);
      if (at >= 0) g.picked.splice(at, 1); else { g.picked.push(i); if (g.picked.length > 2) g.picked.shift(); }
      save(); draw();
    }, g.picked.includes(i) ? "up" : "")));
    const send = bigButton("Send to crib", () => discard(g));
    send.disabled = g.picked.length !== 2;
    box.append(table, say, hand, send);
    return;
  }
  if (g.phase === "play" || g.phase === "played") {
    cut();
    const pile = el("div", "spot"), cards = el("div", "pile");
    g.pile.forEach(c => cards.append(cardFace(c)));
    pile.append(cards, el("small", "", "Count: " + g.pile.reduce((t, c) => t + val(c), 0)));
    table.append(pile);
    g.log.forEach(line);
    g.left[0].forEach((c, i) => {
      const total = g.done ? 0 : g.pile.reduce((t, x) => t + val(x), 0);
      const ok = g.phase === "play" && g.turn === 0 && total + val(c) <= 31;
      const b = cardFace(c, () => { startCount(g); play(g, 0, i); save(); draw(); });
      b.disabled = !ok; hand.append(b);
    });
    box.append(table, say, el("div", "whose", g.phase === "play" ? (g.turn === 0 ? "Your turn" : "Phone's turn…") + " · Phone holds " + g.left[1].length : ""), hand);
    if (g.phase === "played") box.append(bigButton("Count the hands", () => next(g)));
    else if (g.turn === 1) timer = setTimeout(() => {
      if (box.hidden) return;
      startCount(g); play(g, 1, phonePlay(g.left[1], g.pile)); save(); draw();
    }, 1100);
    return;
  }
  if (g.phase === "show") {
    const c = counting(g);
    cut();
    box.append(table, el("h2", "", c.name));
    c.cards.forEach(x => hand.append(cardFace(x)));
    c.result.lines.forEach(l => line(l[0] + ": " + l[1]));
    say.append(el("b", "", c.result.total ? "Total: " + c.result.total : "No points"));
    box.append(hand, say, bigButton(g.step === 0 ? (g.dealer ? "Count phone's hand" : "Count your hand") : g.step === 1 ? "Count the crib" : "Deal next hand", () => next(g)));
    return;
  }
  box.append(el("h2", "", g.winner === 0 ? "You win!" : "Phone wins."), el("p", "", "Final score: you " + g.score[0] + ", phone " + g.score[1] + "."), bigButton("Play again", () => { g = newGame(); }));
}
window.cribbage = {
  open() { if (!g) g = load(); sure = false; $("newGame").textContent = "New game"; draw(); },
  pause() { clearTimeout(timer); },
  fresh() {
    const b = $("newGame");
    if (!sure) { sure = true; b.textContent = "Yes, restart"; setTimeout(() => { sure = false; b.textContent = "New game"; }, 4000); return; }
    sure = false; b.textContent = "New game"; g = newGame(); save(); draw();
  }
};
})();
