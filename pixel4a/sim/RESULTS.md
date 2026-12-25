# Crisp & Crumb on the Pixel 4a: simulation results (6 Dec 2026)

## Setup

- **Server:** the cookie company console from `~/Documents/AgenticAI/cookie-company`, running on this Mac with its own data
  folder, so the owners' data is never touched:

  ```bash
  CC_DATA=/tmp/ccdata node apps/console/server.mjs
  ```

- **Phone apps:** the emulator reaches the server through `adb reverse tcp:4500 tcp:4500`. Both apps were installed from
  Chrome with "Install app": **Crisp & Crumb Bakes** (the customer shop, `/shop/`) and **C&C Team** (the staff app, `/m/`).
- **Scripts:**
  - `cookie-sim.mjs mc` runs the Monte Carlo evenings.
  - `cookie-sim.mjs live` plays one day through the real API.
  - `cookie-phone.mjs` plays the owner's phone day on the emulator for Kapp.

## Assumptions (all can be changed in `cookie-sim.mjs`)

- **Outlet hours:** 5–8 pm. Visitors arrive at random (Poisson) at about 100 an hour.
- **Basket:** each visitor buys 1 or 2 packets, half and half (1.5 on average).
- **Billing time:** 40–100 s per visitor (pick, pack, UPI scan).
- **Waiting:** nobody waits more than 15 minutes.
- **Stock:** 100 packets of each cookie a day, 600 in all (the production target in `src/lib/dailyProduction.ts`). Bulk
  orders are packed out of that stock first.
- **Sold out:** when a cookie is gone, 6 in 10 buyers take another flavour.
- **Flavour shares:** Ragi Chocolate 24%, Mini Chocochip 21%, Butterscotch 16%, Strawberry 14%, Mango 13%, Chocoflow
  12%. These are guesses: replace them with real sales figures.

## 1,000 evenings per scenario

"Lost" means packets people wanted but didn't buy, because they walked away from the queue or their cookie was gone.

| | Scenario | Sold | Lost | Avg wait | Takings | What runs out |
|---|---|---|---|---|---|---|
| A | Weekday, **1 counter** | 250 | **200** (133 walk away) | 13 min | ₹55,500 | the queue, not the cookies |
| B | Weekday, **2 counters** | 444 | 6 | 3.8 min | ₹99,000 | Ragi Choco on 73% of evenings |
| C | Rainy, 60 an hour, 1 counter | 242 | 28 | 9 min | ₹53,800 | none |
| D | Festival, 150 an hour, 2 counters | 489 | 187 (117 walk away) | 12 min | ₹1,09,600 | Ragi Choco 98%, Chocochip 67% |
| I | Festival, **3 counters** | 598 | 77 | 3.1 min | ₹1,36,500 | Chocochip and Ragi always |
| E | Weekday + 2 cupcake-shop orders (150 packets) | 410 | 40 | 3.8 min | ₹96,200 + ₹30,500 bulk | Chocochip, Ragi, Butterscotch |
| F | Weekday + 2 bakery orders (230) | 370 | 80 | 3.8 min | ₹85,200 + ₹51,700 bulk | everything, 94–100% |
| G | Weekday + hotel wedding (400) | 240 | 210 | 3.8 min | ₹53,000 + ₹92,000 bulk | everything; the order itself is 20 short on 2 cookies |
| H | Festival + all 6 bulk orders (840) | 90 | 585 | 12 min | ₹18,900 + ₹1,93,400 bulk | can't make the orders: 330 packets short |
| J | **F with the 600 split by demand, and an extra shift for bulk** | 448 | 2 | 3.8 min | ₹99,500 + ₹51,700 bulk | nothing |

### What the numbers say

1. **One counter can't serve 100 visitors an hour.** It bills about 51 an hour, so 4 in 10 visitors leave and the
   evening takes ₹55k instead of ₹99k. Two counters fix that on a normal day; a festival evening needs three.
2. **100 of each cookie doesn't match what people buy.** Ragi Chocolate and Chocochip sell out on most evenings while
   Mango is left over. Splitting the same 600 packets by sales share (scenario J) cuts losses from 80 packets to 2.
3. **Bulk orders and the outlet compete for the same 600 packets.** The outlet alone sells about 450 a day, which
   leaves about 150 spare. Any bulk order over 150 packets for tomorrow empties the outlet shelves unless an extra shift
   bakes it.
4. **The hotel wedding order (400 packets) can't be made in one day.** It needs 120 each of Ragi and Chocochip, against
   100 made a day. It fits only if production starts days ahead, which is what Kapp's plan below shows.

## One live day through the console API (seeds 7, 11, 23)

- **Accounts:** owner, counter (sales), finance, driver and support accounts were registered, and the owner approved
  them.
- **Bulk orders and payments:** 4 bulk orders (2 cupcake shops, 2 bakeries; 80, 70, 150 and 80 packets). Finance marked
  3 paid; Siripuram stayed unpaid.
- **Deliveries:** 2 were delivered with the correct code. 3 wrong codes on Frost & Fold moved it to "needs a call",
  which is the intended rule.
- **Outlet rush:** 287–302 visitors. About 150 bills went through before the stock ran out (the 4 bulk orders had taken
  380 of the 600 packets). Each bill took 2–3 ms; none took over a second.
- **After hours:** a support ticket, then a refund that was requested, approved and sent (UTR recorded). The finance
  summary agreed: gross ₹1,20,980, refunds ₹210 to ₹460, ₹17,260 pending.
- **Role checks:** the driver could not mark payments, the counter could not approve refunds, and support could not
  dispatch vans.
- **Gap found:**
  - **The console keeps no stock count.** After Ragi Chocolate and Chocochip sold out it still accepted a 240-packet
    order for both.
  - **The public shop allows 20 orders an hour per network.** A bakery ordering through the shop from a shared Wi-Fi
    would hit that limit.

## Kapp on the owner's phone (emulator)

- **What the phone received:** 9 contacts, 11 texts, 2 missed calls and 1 answered call. They came from cupcake shops,
  bakeries, a hotel, the flour supplier, the driver, the outlet counter, a customer complaint, Amma and a KYC scam. Kapp
  read them as real calls and SMS.
- **Groups:** each contact went into Buyers, Suppliers, Team, Family or Spam. New "Team" detection uses the staff tag
  "C&C" in contact names.
- **To-do list:** Jolly shows one list for every group, filterable by group:
  1. **Can't make 1 order in time.** Frost & Fold's 70 packets for tomorrow 4 pm don't fit: Vizag Bake House's 150 for 9
     am already use today's 150 spare packets. Everything else fits in this baking order: Vizag 150 → Siripuram 80 →
     Sugar Bloom 80 → Novotel 400. This takes the outlet's ~450 into account (600 baked − 450 = 150 spare a day).
  2. Reply to the driver ("charge first or go?") and to the counter ("send more Chocochip?").
  3. Confirm each order. The reply is drafted with the packet count and due date; it offers a UPI link, or "payment on
     delivery" if that's what the buyer asked for.
  4. Call back the bakeries that missed you. Sort out the crushed-packet complaint. Plan the flour pickup. Follow up
     with Amma. Block the scam number.
- **Bug found and fixed in agentd:** "Ask Kapp" on the order summary replied "done: volume 14%". The command classifier
  was 100% sure the text was a volume command and read "14" out of "the 14th". The fix:
  - Commands of 4 words or fewer work as before. Longer text must share a word with that command's own phrasings, or it
    goes to the model.
  - The fix is in `agenticOS/crates/agentd/src/qa.rs` and `core.rs`, saved as Kapp patch `0005-commands-must-be-on-topic.patch`.
  - Tests: 101 agenticOS tests pass. The phonesim crate only builds on Linux, so it was left out. One sign-in test failed once
    when run with all the others, and passes on its own.
