#!/usr/bin/env node
// Crisp & Crumb day simulator.
//
//   node pixel4a/sim/cookie-sim.mjs mc   [--runs 500]          Monte Carlo of many evenings (no server needed)
//   node pixel4a/sim/cookie-sim.mjs live [--url http://127.0.0.1:4500] [--seed 7]
//        plays one full day through the real Crisp & Crumb console API: every walk-in at the factory outlet,
//        the cupcake-shop and bakery bulk orders, payments, deliveries (one wrong delivery code), a ticket and a refund.
//        Run the console with its own data folder so the owners' real data is never touched:
//        CC_DATA=/tmp/ccdata node apps/console/server.mjs
//   node pixel4a/sim/cookie-sim.mjs phone   prints the calls and texts the day sends to the owner's phone (for Kapp)
//
// The numbers are assumptions, written down here so they can be changed:
//   outlet open 17:00–20:00, visitors arrive at random (Poisson) at RATE per hour, each buys 1 or 2 packets (50/50),
//   billing at the counter takes 40–100 s (pick, pack, UPI scan), and the day's stock is the production target of
//   100 packets per cookie (600 a day, src/lib/dailyProduction.ts) minus whatever the bulk orders take that day.

const SKUS = [
  { id: "SKU-001", name: "Ragi Chocolate", price: 220, w: 0.24 },
  { id: "SKU-002", name: "Mini Chocochip", price: 180, w: 0.21 },
  { id: "SKU-003", name: "Delight Chocoflow (box of 6)", price: 320, w: 0.12 },
  { id: "SKU-004", name: "Millet Mango", price: 210, w: 0.13 },
  { id: "SKU-005", name: "Millet Butterscotch", price: 210, w: 0.16 },
  { id: "SKU-006", name: "Strawberry", price: 230, w: 0.14 },
];
const PER_SKU_STOCK = 100;          // production target per cookie per day

// Bulk buyers: cupcake shops crumble cookies into toppings and bases; bakeries resell boxes and use them in platters.
export const BUYERS = [
  { name: "Sugar Bloom Cupcakes", kind: "cupcake shop", phone: "9848011001", pincode: "530017", lines: { "SKU-002": 60, "SKU-001": 20 }, due: "Saturday 10 am" },
  { name: "Frost & Fold Cupcake Studio", kind: "cupcake shop", phone: "9848011002", pincode: "530045", lines: { "SKU-005": 40, "SKU-006": 30 }, due: "tomorrow 4 pm" },
  { name: "Vizag Bake House", kind: "bakery", phone: "9848011003", pincode: "530026", lines: { "SKU-001": 50, "SKU-003": 30, "SKU-004": 40, "SKU-005": 30 }, due: "tomorrow 9 am" },
  { name: "Siripuram Bakers Corner", kind: "bakery", phone: "9848011004", pincode: "530048", lines: { "SKU-002": 40, "SKU-006": 40 }, due: "Friday" },
  { name: "Beach Road Cafe & Bakery", kind: "bakery", phone: "9848011005", pincode: "530045", lines: { "SKU-003": 60 }, due: "Sunday brunch" },
  { name: "Novotel Banquets", kind: "hotel bakery", phone: "9848011006", pincode: "530017", lines: { "SKU-001": 120, "SKU-002": 120, "SKU-003": 80, "SKU-006": 80 }, due: "wedding on the 14th" },
];

// ---------- random numbers that repeat for the same seed ----------
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pickW = (r, items) => { let x = r() * items.reduce((a, i) => a + i.w, 0); for (const i of items) { x -= i.w; if (x <= 0) return i; } return items.at(-1); };

/** One evening at the outlet. Returns what happened, second by second (times in seconds after 17:00). */
export function evening({ rate = 100, hours = 3, counters = 1, bulk = [], seed = 1, serviceMin = 40, serviceMax = 100, twoPackShare = 0.5, mixByDemand = false, bulkShift = false }) {
  const r = rng(seed);
  // stock: 100 of each cookie, or the same 600 split by what the outlet actually sells
  const sw = SKUS.reduce((a, s) => a + s.w, 0);
  const stock = Object.fromEntries(SKUS.map((s) => [s.id, mixByDemand ? Math.round(6 * PER_SKU_STOCK * s.w / sw) : PER_SKU_STOCK]));
  // bulk orders are packed first, out of the day's stock, unless an extra shift bakes them
  if (!bulkShift) for (const b of bulk) for (const [sku, q] of Object.entries(b.lines)) stock[sku] -= q;
  const short = Object.entries(stock).filter(([, q]) => q < 0).map(([sku, q]) => ({ sku, missing: -q }));
  for (const k in stock) stock[k] = Math.max(0, stock[k]);
  const visitors = [];
  for (let t = 0; ; ) { t += -Math.log(1 - r()) * 3600 / rate; if (t >= hours * 3600) break;
    const n = r() < twoPackShare ? 2 : 1; const want = Array.from({ length: n }, () => pickW(r, SKUS).id);
    visitors.push({ t, want, service: serviceMin + r() * (serviceMax - serviceMin) }); }
  const free = Array(counters).fill(0); const waits = []; let sold = 0, lost = 0, swapped = 0, revenue = 0, maxQueue = 0, walkedOff = 0;
  const firstOut = {};
  const departures = [];
  for (const v of visitors) {
    const i = free.indexOf(Math.min(...free)); const start = Math.max(v.t, free[i]);
    const queue = departures.filter((d) => d > v.t).length - counters; maxQueue = Math.max(maxQueue, queue);
    if (start - v.t > 15 * 60) { walkedOff++; lost += v.want.length; continue; }     // nobody waits more than 15 minutes
    waits.push(start - v.t); free[i] = start + v.service; departures.push(free[i]);
    for (const sku of v.want) {
      let take = sku;
      if (stock[take] <= 0) { const alt = SKUS.filter((s) => stock[s.id] > 0).sort((a, b) => stock[b.id] - stock[a.id])[0]; firstOut[sku] ??= v.t;
        if (alt && r() < 0.6) { take = alt.id; swapped++; } else { lost++; continue; } }   // 6 in 10 take another flavour
      stock[take]--; sold++; revenue += SKUS.find((s) => s.id === take).price;
    }
  }
  waits.sort((a, b) => a - b);
  const bulkPackets = bulk.reduce((a, b) => a + Object.values(b.lines).reduce((x, y) => x + y, 0), 0);
  const bulkRevenue = bulk.reduce((a, b) => a + Object.entries(b.lines).reduce((x, [sku, q]) => x + q * SKUS.find((s) => s.id === sku).price, 0), 0);
  return { visitors: visitors.length, wanted: visitors.reduce((a, v) => a + v.want.length, 0), sold, lost, swapped, walkedOff, revenue,
    avgWait: waits.reduce((a, w) => a + w, 0) / (waits.length || 1), p95Wait: waits[Math.floor(waits.length * 0.95)] ?? 0, maxQueue,
    firstOut, leftover: stock, bulkPackets, bulkRevenue, short };
}

const SCENARIOS = [
  { id: "A", title: "Normal weekday, 1 counter", rate: 100, counters: 1 },
  { id: "B", title: "Normal weekday, 2 counters", rate: 100, counters: 2 },
  { id: "C", title: "Rainy evening (60 an hour)", rate: 60, counters: 1 },
  { id: "D", title: "Festival evening (150 an hour), 2 counters", rate: 150, counters: 2 },
  { id: "E", title: "Weekday + 2 cupcake-shop orders, 2 counters", rate: 100, counters: 2, bulk: ["Sugar Bloom Cupcakes", "Frost & Fold Cupcake Studio"] },
  { id: "F", title: "Weekday + 2 bakery orders, 2 counters", rate: 100, counters: 2, bulk: ["Vizag Bake House", "Siripuram Bakers Corner"] },
  { id: "G", title: "Weekday + hotel wedding order (400 packets), 2 counters", rate: 100, counters: 2, bulk: ["Novotel Banquets"] },
  { id: "I", title: "Festival evening, 3 counters", rate: 150, counters: 3 },
  { id: "J", title: "Weekday + 2 bakery orders, 2 counters, 600 split by demand + extra shift for bulk", rate: 100, counters: 2, bulk: ["Vizag Bake House", "Siripuram Bakers Corner"], mixByDemand: true, bulkShift: true },
  { id: "H", title: "Festival + all six bulk orders on one day", rate: 150, counters: 2, bulk: BUYERS.map((b) => b.name) },
];

function monteCarlo(runs) {
  const out = [];
  for (const sc of SCENARIOS) {
    const bulk = (sc.bulk ?? []).map((n) => BUYERS.find((b) => b.name === n));
    const rs = Array.from({ length: runs }, (_, i) => evening({ ...sc, bulk, seed: 1000 + i }));
    const mean = (f) => rs.reduce((a, x) => a + f(x), 0) / runs;
    const pct = (f, p) => { const v = rs.map(f).sort((a, b) => a - b); return v[Math.floor(v.length * p)]; };
    const outs = {}; for (const x of rs) for (const k of Object.keys(x.firstOut)) outs[k] = (outs[k] ?? 0) + 1;
    out.push({ ...sc, runs, visitors: mean((x) => x.visitors), wanted: mean((x) => x.wanted), sold: mean((x) => x.sold), lost: mean((x) => x.lost),
      lostP95: pct((x) => x.lost, 0.95), walkedOff: mean((x) => x.walkedOff), swapped: mean((x) => x.swapped), revenue: mean((x) => x.revenue),
      avgWaitMin: mean((x) => x.avgWait) / 60, p95WaitMin: mean((x) => x.p95Wait) / 60, maxQueue: mean((x) => x.maxQueue),
      bulkPackets: rs[0].bulkPackets, bulkRevenue: rs[0].bulkRevenue, short: rs[0].short,
      sellsOut: Object.fromEntries(Object.entries(outs).map(([k, n]) => [k, Math.round(100 * n / runs)])) });
  }
  return out;
}

// ---------- live: one day through the real console ----------
class Client {
  constructor(base, name) { this.base = base; this.name = name; this.cookie = ""; this.lat = []; }
  async call(path, body) {
    const t = performance.now();
    const res = await fetch(this.base + path, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", cookie: this.cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get("set-cookie"); if (sc) this.cookie = sc.split(";")[0];
    const j = await res.json(); this.lat.push({ path, ms: performance.now() - t, n: j.state?.orders?.length ?? 0 });
    if (!j.ok) throw Object.assign(new Error(`${this.name} ${path}: ${j.error}`), { body: j }); return j;
  }
}
const utr = (r) => String(Math.floor(1e11 + r() * 9e11));

async function live(base, seed) {
  const r = rng(seed); const log = []; const say = (m) => { log.push(m); console.log(m); };
  const PW = process.env.SIM_PASSWORD || "sim-pass-7x";   // test accounts in the simulation data folder only
  const team = { owner: "Owner (sim)", sales: "Counter — Divya (sim)", finance: "Finance — Arun (sim)", delivery: "Driver — Ramesh (sim)", support: "Support — Sana (sim)" };
  const c = {};
  const me = await new Client(base, "anon").call("/api/auth/me");
  const logins = { owner: "owner.sim@crispcrumb.test", sales: "sales.sim@crispcrumb.test", finance: "finance.sim@crispcrumb.test", delivery: "delivery.sim@crispcrumb.test", support: "support.sim@crispcrumb.test" };
  for (const role of Object.keys(team)) {
    c[role] = new Client(base, role);
    try { await c[role].call("/api/auth/register", { name: team[role], login: logins[role], password: PW, role }); } catch (e) { if (!/already exists/.test(e.message)) throw e; }
  }
  if (!me.firstRun) say("(accounts already existed; logging in)");
  await c.owner.call("/api/auth/login", { login: logins.owner, password: PW });
  const st0 = await c.owner.call("/api/state");
  for (const u of st0.state.users.filter((u) => u.status === "pending")) await c.owner.call("/api/users/decide", { id: u.id, status: "active" });
  for (const role of Object.keys(team).filter((x) => x !== "owner")) await c[role].call("/api/auth/login", { login: logins[role], password: PW });
  await c.owner.call("/api/reset", {});
  say(`Accounts ready: ${Object.values(team).join(", ")}`);

  // 1. morning: bulk orders from cupcake shops and bakeries (taken by sales over the phone), paid by UPI
  const bulk = [];
  for (const b of BUYERS.slice(0, 4)) {
    const o = (await c.sales.call("/api/shop/order", { lines: Object.entries(b.lines).map(([sku, qty]) => ({ sku, qty })), name: b.name, phone: b.phone, pincode: b.pincode, fulfilment: "delivery" })).order;
    bulk.push({ ...b, order: o });
    say(`Bulk order ${o.order_id}: ${b.name} (${b.kind}), ${o.items.reduce((a, i) => a + i.qty, 0)} packets, ₹${o.total}, due ${b.due}`);
  }
  for (const b of bulk.slice(0, 3)) await c.finance.call("/api/payments/manual", { payment_id: b.order.payment_id, utr: utr(r) });
  say(`Finance marked 3 of 4 bulk orders paid; ${bulk[3].name} has not paid yet`);
  // the hotel's 400-packet wedding order is bigger than a day's production for some cookies: sales must not take it blind
  const hotel = BUYERS[5]; const cap = Object.entries(hotel.lines).filter(([, q]) => q > PER_SKU_STOCK);
  say(`Novotel Banquets asks for ${Object.values(hotel.lines).reduce((a, b) => a + b, 0)} packets: ${cap.map(([s, q]) => `${s} ${q} > ${PER_SKU_STOCK} a day`).join(", ")} → needs a production plan before saying yes`);

  // 2. deliveries of the paid bulk orders: one driver, one wrong delivery code at the door
  const st1 = await c.owner.call("/api/state");
  for (const [i, b] of bulk.slice(0, 3).entries()) {
    const d = st1.state.deliveries.find((x) => x.order_id === b.order.order_id);
    await c.delivery.call("/api/deliveries/dispatch", { order_id: b.order.order_id, van: i < 2 ? "EV-01" : "EV-02" });
    if (i === 1) { for (let k = 0; k < 3; k++) { try { await c.delivery.call("/api/deliveries/deliver", { order_id: b.order.order_id, code: "0000" }); } catch (e) { say(`  ${b.order.order_id}: wrong code → ${e.message}`); } } }
    else { await c.delivery.call("/api/deliveries/deliver", { order_id: b.order.order_id, code: d.code }); say(`  ${b.order.order_id} delivered to ${b.name} (code checked)`); }
  }

  // 3. evening rush at the factory outlet: every walk-in is billed at the counter and paid by UPI on the spot
  const ev = evening({ rate: 100, counters: 2, bulk: bulk.slice(0, 4), seed });
  const rv = rng(seed + 1); let placed = 0, failed = 0, slow = 0; const t0 = performance.now();
  const stock = Object.fromEntries(SKUS.map((s) => [s.id, PER_SKU_STOCK])); for (const b of bulk) for (const [s, q] of Object.entries(b.lines)) stock[s] -= q;
  for (let i = 0; i < ev.visitors; i++) {
    const n = rv() < 0.5 ? 2 : 1; const lines = {};
    for (let k = 0; k < n; k++) { let sku = pickW(rv, SKUS).id; if (stock[sku] <= 0) sku = SKUS.filter((s) => stock[s.id] > 0).sort((a, b) => stock[b.id] - stock[a.id])[0]?.id; if (!sku) continue; stock[sku]--; lines[sku] = (lines[sku] ?? 0) + 1; }
    if (!Object.keys(lines).length) { failed++; continue; }
    try {
      const t = performance.now();
      const o = (await c.sales.call("/api/shop/order", { lines: Object.entries(lines).map(([sku, qty]) => ({ sku, qty })), name: `Walk-in ${i + 1}`, phone: `9${String(700000000 + i).padStart(9, "0")}`, fulfilment: "pickup" })).order;
      await c.sales.call("/api/payments/manual", { payment_id: o.payment_id, utr: utr(rv) });
      if (performance.now() - t > 1000) slow++;
      placed++;
    } catch (e) { failed++; if (failed < 4) say(`  walk-in ${i + 1} failed: ${e.message}`); }
  }
  const secs = (performance.now() - t0) / 1000;
  const lat = c.sales.lat.filter((x) => x.path === "/api/shop/order"); const first = lat.slice(0, 20), last = lat.slice(-20);
  const avg = (a) => a.reduce((x, y) => x + y.ms, 0) / (a.length || 1);
  say(`Outlet 5–8 pm: ${ev.visitors} visitors billed (${placed} orders, ${failed} turned away: nothing left) in ${secs.toFixed(1)} s of API time; order call ${avg(first).toFixed(0)} ms at the start → ${avg(last).toFixed(0)} ms at ${lat.at(-1)?.n} orders; ${slow} bills over 1 s`);

  // 4. after hours: a customer complaint, a refund, and the money for the day
  const walkIn = (await c.owner.call("/api/state")).state.orders.find((o) => o.name === "Walk-in 5");
  await c.support.call("/api/tickets", { customer: "Walk-in 5", phone: walkIn.phone, subject: "Packet was crushed, cookies broken", channel: "phone", order_id: walkIn.order_id });
  await c.support.call("/api/refunds/request", { order_id: walkIn.order_id, reason: "Packet crushed at the counter" });
  const st2 = await c.owner.call("/api/state");
  const rf = st2.state.refunds.at(-1); await c.finance.call("/api/refunds/decide", { id: rf.id, decision: "approved", by: team.finance });
  await c.finance.call("/api/refunds/paid", { id: rf.id, utr: utr(r) });
  say(`Support ticket + refund ${rf.id} for ${walkIn.order_id}: approved and sent`);
  const fin = (await c.finance.call("/api/state")).state;
  const s = fin.finance ?? {}; const orders = fin.orders;
  const packets = orders.reduce((a, o) => a + o.items.reduce((x, i) => x + i.qty, 0), 0);
  say(`End of day: ${orders.length} orders, ${packets} packets, paid ₹${orders.filter((o) => o.status === "paid").reduce((a, o) => a + o.total, 0)}, waiting ₹${orders.filter((o) => o.status !== "paid").reduce((a, o) => a + o.total, 0)} (${orders.filter((o) => o.status !== "paid").map((o) => o.name).join(", ")})`);
  say(`Finance summary from the app: ${JSON.stringify(s).slice(0, 400)}`);
  const del = fin.deliveries.map((d) => `${d.order_id}:${d.status}`).join(" ");
  say(`Deliveries: ${del}`);
  say(`Overdue tickets: ${fin.tickets?.overdue?.length ?? 0}; refunds: ${fin.refunds.map((x) => `${x.id} ${x.status}`).join(", ")}`);
  // what each role is allowed to see/do (the app checks it on the server)
  for (const [role, path, body] of [["delivery", "/api/payments/manual", { payment_id: bulk[3].order.payment_id, utr: "123456789012" }], ["sales", "/api/refunds/decide", { id: rf.id, decision: "approved" }], ["support", "/api/deliveries/dispatch", { order_id: bulk[3].order.order_id, van: "EV-01" }]]) {
    try { await c[role].call(path, body); say(`  ✗ ${role} could call ${path}`); } catch (e) { say(`  ✓ ${role} blocked from ${path}: ${e.message}`); }
  }
  // the console keeps no stock: does it still take an order when the day's cookies are gone?
  try { const o = (await c.sales.call("/api/shop/order", { lines: [{ sku: "SKU-001", qty: 120 }, { sku: "SKU-002", qty: 120 }], name: "Novotel Banquets", phone: hotel.phone, pincode: hotel.pincode, fulfilment: "delivery" })).order;
    say(`  ! The console took ${o.order_id} for 240 more Ragi Chocolate + Chocochip after both sold out: it has no stock count`); } catch (e) { say(`  ✓ order refused when sold out: ${e.message}`); }
  return { log, lat: c.sales.lat };
}

// ---------- the owner's phone: what this day sends to Kapp ----------
export function phoneDay() {
  return [
    { at: "07:40", kind: "sms", from: "9848011003", name: "Vizag Bake House", text: "Good morning! Vizag Bake House here. Need 150 packets assorted (50 ragi choco, 30 chocoflow, 40 mango, 30 butterscotch) tomorrow 9 am. Please confirm and send UPI link." },
    { at: "08:05", kind: "missed", from: "9848011001", name: "Sugar Bloom Cupcakes" },
    { at: "08:06", kind: "sms", from: "9848011001", name: "Sugar Bloom Cupcakes", text: "Hi, Sugar Bloom Cupcakes. Can you do 60 packets Mini Chocochip + 20 Ragi Chocolate by Saturday 10am for our cupcake toppings? Call me back." },
    { at: "09:10", kind: "sms", from: "9000000001", name: "Vizag Millets Co", text: "Ragi flour 200 kg ready. Pickup tomorrow 9am at Pendurthi. Invoice attached, payment due Friday." },
    { at: "10:30", kind: "call", from: "9848011006", name: "Novotel Banquets", secs: 420 },
    { at: "10:38", kind: "sms", from: "9848011006", name: "Novotel Banquets", text: "As discussed, wedding on the 14th: 120 ragi choco, 120 chocochip, 80 chocoflow, 80 strawberry = 400 packets. Need confirmation by tomorrow evening." },
    { at: "12:15", kind: "sms", from: "9848011002", name: "Frost & Fold Cupcake Studio", text: "Frost & Fold here, 40 butterscotch + 30 strawberry for tomorrow 4 pm please. Will pay on delivery." },
    { at: "14:00", kind: "sms", from: "9701100001", name: "Ramesh Driver C&C", text: "EV-01 battery 18%. 2 drops left Gajuwaka, MVP. Charge first or go?" },
    { at: "16:45", kind: "sms", from: "9701100002", name: "Divya Counter C&C", text: "Outlet: Mini Chocochip only 12 left, rush starting at 5. Send more from factory?" },
    { at: "18:20", kind: "missed", from: "9848011004", name: "Siripuram Bakers Corner" },
    { at: "18:22", kind: "sms", from: "9848011004", name: "Siripuram Bakers Corner", text: "Siripuram Bakers: need 40 chocochip and 40 strawberry by Friday. Payment pending from last order, will pay tomorrow." },
    { at: "19:30", kind: "sms", from: "9876501234", name: null, text: "Order WEB-00012 packet was crushed, cookies broken. Please refund." },
    { at: "20:15", kind: "sms", from: "9989900000", name: "Amma", text: "Ela unnav? Dinner ki vastava? Repu temple ki veldam." },
    { at: "20:40", kind: "sms", from: "9001234567", name: null, text: "Your KYC is blocked. Click here to verify your account now" },
  ];
}

const args = process.argv.slice(2); const mode = args[0] ?? "mc";
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
if (import.meta.url === `file://${process.argv[1]}`) {
  if (mode === "mc") {
    const res = monteCarlo(Number(opt("--runs", 500)));
    if (args.includes("--json")) console.log(JSON.stringify(res, null, 2));
    else for (const s of res) {
      console.log(`\n${s.id}. ${s.title}  (${s.runs} evenings)`);
      console.log(`   visitors ${s.visitors.toFixed(0)}, packets wanted ${s.wanted.toFixed(0)}, sold ${s.sold.toFixed(0)}, lost ${s.lost.toFixed(0)} (worst 5%: ${s.lostP95}), took another flavour ${s.swapped.toFixed(0)}, walked off ${s.walkedOff.toFixed(1)}`);
      console.log(`   outlet takings ₹${s.revenue.toFixed(0)}; wait avg ${s.avgWaitMin.toFixed(1)} min, 95th pct ${s.p95WaitMin.toFixed(1)} min, longest queue ${s.maxQueue.toFixed(0)}`);
      if (s.bulkPackets) console.log(`   bulk orders ${s.bulkPackets} packets, ₹${s.bulkRevenue}${s.short.length ? `; can't make: ${s.short.map((x) => `${x.sku} short ${x.missing}`).join(", ")}` : ""}`);
      console.log(`   sells out (share of evenings): ${Object.entries(s.sellsOut).map(([k, v]) => `${k} ${v}%`).join(", ") || "none"}`);
    }
  } else if (mode === "live") await live(opt("--url", "http://127.0.0.1:4500"), Number(opt("--seed", 7)));
  else if (mode === "phone") console.log(JSON.stringify(phoneDay(), null, 2));
}
