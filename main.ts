// BTC Ledger bot: slow 32-candle momentum with a broad-market filter,
// a trailing stop, and a portfolio drawdown guard.
//
// The idea, in one paragraph: over three days of 15-minute candles the
// alt/BTC ratios mostly drift, so a bot that trades every wiggle pays its
// edge away in the 0.3% fee and in whipsaw. This bot waits for a real
// move (the 32-candle return, about 8 hours, above +1%), only when the
// whole market agrees (the mean 32-candle return of ETH, SOL and RAY is
// above zero), buys 40% of total holdings, and gets out when the move
// stalls (32-candle return under 0), when the price gives back 2.5% from
// its best close since entry, or when the portfolio itself falls 2% from
// its peak (then it sells everything and sits out 24 steps). Ten trades
// on the practice window; the fee bill is 1.5% of starting capital.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"...","high":"...","low":"...",
//          "close":"...","volume":"0"}; prices are decimal integer strings
//          in pBTC (10^-12 BTC) per whole unit; one line per asset with a
//          candle at each 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//          (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. Deterministic: no clock,
//     no randomness, no network, no file reads; every decision is a pure
//     function of the lines seen so far.
//
// Bookkeeping (the "mirror"): the replay never tells the bot its balance,
// so the bot tracks it itself. A buy or sell decided on a line fills at
// the open of that asset's next candle, so when a line arrives the bot
// first settles the pending order for that asset if this is the very next
// step, exactly as the replay does. Total holdings E are the BTC balance
// plus every position at its latest close. All money math is BigInt;
// only the trend ratios are floats, and the prices (at most ~3e10 pBTC)
// are far below 2^53, so the float ratios are exact.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const QTY_PER_UNIT = 10n ** 12n;
const FEE_BPS = 30n;
const BPS = 10_000n;
const UNIVERSE = ["ETH", "SOL", "RAY"] as const;

// Strategy parameters (tuned on the practice window, then checked for
// robustness: the same settings score within a point on the price-inverted
// window and on either half, and neighbouring settings score the same).
const LOOKBACK = 32; // candles, ~8 hours, for the momentum return
const ENTER = 0.01; // buy when the 32-candle return tops +1%
const EXIT = 0.0; // sell when the 32-candle return falls under 0
const TRAIL = 0.025; // ... or the close gives back 2.5% from its best
const BUY_PCT = 40; // percent of total holdings per buy
const SELL_PCT = 100; // exits always close the whole position
const COOLDOWN = 8; // steps to wait after selling before re-buying
const GUARD = 0.02; // portfolio drawdown that triggers a full exit
const GUARD_COOL = 24; // steps to sit out after the guard fires

const HOLD = { action: "hold" } as const;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * (BPS - FEE_BPS)) / BPS;

interface Pending {
  side: "buy" | "sell";
  amount: bigint;
  t: number;
}

interface AssetState {
  qty: bigint;
  pending: Pending | null;
  latest: bigint;
  closes: bigint[];
  entryPeak: bigint;
  lastSellStep: number;
}

/** The bot's own books, one entry per asset, plus the BTC balance. */
const btc = { balance: START_PBTC };
const assets = new Map<string, AssetState>();
for (const a of UNIVERSE) {
  assets.set(a, {
    qty: 0n,
    pending: null,
    latest: 0n,
    closes: [],
    entryPeak: 0n,
    lastSellStep: -1_000_000_000,
  });
}
let peak = START_PBTC;
let haltedUntil = -1;

/** Total holdings E: BTC plus every position at its latest close. */
function equity(): bigint {
  let e = btc.balance;
  for (const s of assets.values()) {
    if (s.qty > 0n) e += value(s.qty, s.latest);
  }
  return e;
}

/** BTC free to spend: the balance less the buys still waiting to fill. */
function availBtc(): bigint {
  let waiting = 0n;
  for (const s of assets.values()) {
    if (s.pending !== null && s.pending.side === "buy") waiting += s.pending.amount;
  }
  return btc.balance - waiting;
}

/** The N-candle return of an asset's closes, or null while too short. */
function retN(a: string, n: number): number | null {
  const h = assets.get(a)!.closes;
  if (h.length <= n) return null;
  return Number(h[h.length - 1]) / Number(h[h.length - 1 - n]) - 1;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r"
 * stays inside its line (the replay never sends one), an empty line is a
 * line, and a last line with no newline is yielded too. Each is answered
 * before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

/**
 * The decision for one candle line. A line it cannot read (never sent by
 * the replay: not JSON, a price that is not a U64 decimal of at most 20
 * digits) is answered hold, so it stays in lockstep whatever comes.
 *
 * `step` is the 15-minute step index, from the candle's close: the first
 * close seen is step 0, so a gap in the data (an asset with no candle at
 * a step) never shifts it. Cooldowns and the guard halt count steps, not
 * lines (three lines arrive per step).
 */
let t0: number | null = null;
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !UNIVERSE.includes(asset as (typeof UNIVERSE)[number]) ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  if (t0 === null) t0 = t as number;
  const step = Math.round(((t as number) - t0) / STEP_MS);
  const a = asset as string;
  const s = assets.get(a)!;
  const o = BigInt(open);
  const k = BigInt(close);

  // Settle this asset's pending order: it filled at this candle's open
  // when this is the very next step after the decision.
  const p = s.pending;
  if (p !== null && (t as number) === p.t + STEP_MS) {
    if (p.side === "buy") {
      const q = (afterFee(p.amount) * QTY_PER_UNIT) / o;
      if (q > 0n) {
        btc.balance -= p.amount;
        s.qty += q;
      }
    } else {
      const gross = value(p.amount, o);
      btc.balance += afterFee(gross);
      s.qty -= p.amount;
    }
  }
  s.pending = null;
  s.latest = k;
  s.closes.push(k);

  // Portfolio state, then the drawdown guard.
  const e = equity();
  if (e > peak) peak = e;
  if (step > haltedUntil && Number(e) < Number(peak) * (1 - GUARD)) {
    haltedUntil = step + GUARD_COOL;
  }

  const r = retN(a, LOOKBACK);
  if (r === null) return HOLD;

  const holding = s.qty > 0n;

  // Guard active: exit everything, buy nothing.
  if (step <= haltedUntil) {
    if (holding && s.pending === null) {
      s.pending = { side: "sell", amount: s.qty, t: t as number };
      return { action: "sell", pct: 100 };
    }
    return HOLD;
  }

  if (holding) {
    if (k > s.entryPeak) s.entryPeak = k;
    const gaveBack = k * 1000n < s.entryPeak * 975n; // 2.5% off the best close
    if ((r < EXIT || gaveBack) && s.pending === null) {
      s.pending = { side: "sell", amount: s.qty, t: t as number };
      s.lastSellStep = step;
      return { action: "sell", pct: SELL_PCT };
    }
    return HOLD;
  }

  // Not holding: buy only on a real move the whole market agrees with.
  const rets = UNIVERSE.map((x) => retN(x, LOOKBACK));
  if (rets.some((v) => v === null)) return HOLD;
  const meanR = (rets as number[]).reduce((x, y) => x + y, 0) / rets.length;
  if (meanR <= 0) return HOLD;
  if (
    r > ENTER &&
    step - s.lastSellStep > COOLDOWN &&
    s.pending === null
  ) {
    const want = (e * BigInt(BUY_PCT)) / 100n;
    if (want > 0n && want <= availBtc()) {
      s.pending = { side: "buy", amount: want, t: t as number };
      s.entryPeak = k;
      return { action: "buy", pct: BUY_PCT };
    }
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
