// Azazex pump.fun paper sprint bot — written fresh 2026-12-11 for
// u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.
//
// Idea, in one paragraph: most fresh pump.fun curves die, so never chase a
// vertical launch. Wait until a coin has proven real demand (price ran up
// several-fold from creation on a deep real-SOL reserve), then buy only a
// deep pullback from its peak while buyers are demonstrably back on the tape
// (a sizable buy in this very batch, buy flow dominating recent flow). Exit
// mechanically: take-profit, stop-loss, a loose trailing stop once well in
// profit, a time stop, or immediately on a whale-sized sell. A tiny "scout"
// stake on merely-active young coins keeps breadth above the 20-coin
// guardrail even in a quiet final window. Everything is deterministic:
// no clock, no randomness, no network, no file reads; decisions use only
// the batch and the SDK state handed to onBatch.

import type { Bot, BotState, Batch, OrderInput } from './vendor/makefun-bot.ts';

export interface Params {
  // Main dip entry
  stakeSol: number;          // target main stake (capped by 1%-of-reserve rule)
  minRealSol: number;        // minimum real SOL reserve for a main entry
  minRunup: number;          // peak price / creation price required
  dipMin: number;            // pullback from peak, lower bound (fraction)
  dipMax: number;            // pullback from peak, upper bound (fraction)
  minAgeSlots: number;
  maxAgeSlots: number;
  minTrades: number;
  confirmBuySol: number;     // a buy at least this big in the entry batch
  flowWindowSlots: number;   // recent-flow lookback
  minBuyFlowShare: number;   // buy SOL / (buy+sell SOL) over the window
  maxEntriesPerCoin: number;
  cooldownSlots: number;
  // Exits (fractions vs entry mark price)
  takeProfit: number;
  stopLoss: number;
  trailArm: number;          // profit level that arms the trailing stop
  trailDrop: number;         // drop from post-entry peak that triggers it
  maxHoldSlots: number;
  bigSellSol: number;        // absolute whale-sell exit threshold
  bigSellReserveShare: number; // ...or this share of real reserve
  // Scout breadth entry
  scoutStakeSol: number;
  scoutMinRealSol: number;
  scoutRunupMin: number;
  scoutRunupMax: number;
  scoutMaxAgeSlots: number;
  scoutTargetCoins: number;  // stop scouting once this many coins traded
  scoutTakeProfit: number;
  scoutStopLoss: number;
  scoutMaxHoldSlots: number;
  bounceMin: number;         // rebound off post-peak trough required
  maxPeakAgeSlots: number;   // peak must be this recent
  minBuyers: number;
  buySlippageBps: number;
  sellSlippageBps: number;
}

export const DEFAULT_PARAMS: Params = {
  stakeSol: 0.5,
  minRealSol: 30,
  minRunup: 2.2,
  dipMin: 0.30,
  dipMax: 0.45,
  minAgeSlots: 20,
  maxAgeSlots: 20000,
  minTrades: 12,
  confirmBuySol: 0.5,
  flowWindowSlots: 120,
  minBuyFlowShare: 0.35,
  maxEntriesPerCoin: 3,
  cooldownSlots: 300,
  takeProfit: 0.20,
  stopLoss: 0.09,
  trailArm: 0.15,
  trailDrop: 0.25,
  maxHoldSlots: 2400,
  bigSellSol: 0.5,
  bigSellReserveShare: 0.10,
  scoutStakeSol: 0.015,
  scoutMinRealSol: 1.5,
  scoutRunupMin: 1.02,
  scoutRunupMax: 1.8,
  scoutMaxAgeSlots: 4000,
  scoutTargetCoins: 15,
  scoutTakeProfit: 0.25,
  scoutStopLoss: 0.15,
  scoutMaxHoldSlots: 1200,
  bounceMin: 0.02,
  maxPeakAgeSlots: 100000,
  minBuyers: 8,
  buySlippageBps: 600,
  sellSlippageBps: 10000,
};

const SOL = 1e9;

interface Coin {
  bornSlot: number;
  startPrice: number;
  peakPrice: number;
  peakSlot: number;
  troughPrice: number;
  trades: number;
  buyers: Set<string>;
  flow: { slot: number; buy: number; sell: number }[]; // SOL, pruned
  entries: number;
  lastExitSlot: number;
  scouted: boolean;
}

interface Held {
  entryPrice: number;
  entrySlot: number;
  peakPrice: number;
  scout: boolean;
  selling: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const coins = new Map<string, Coin>();
  const held = new Map<string, Held>();
  const tradedCoins = new Set<string>();
  let scoutCount = 0;

  const priceOf = (state: BotState, mint: string): number | null => {
    const c = state.curves.get(mint);
    if (!c || c.virtual_token_reserves === 0n) return null;
    return Number(c.virtual_quote_reserves) / Number(c.virtual_token_reserves);
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const slot = batch.slot;
      const orders: OrderInput[] = [];
      const batchBuy = new Map<string, number>();  // biggest buy this batch, SOL
      const batchSell = new Map<string, number>(); // biggest sell this batch, SOL

      // ---- fold events into per-coin tape state ----
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const vt = Number(e.virtual_token_reserves);
          const vq = Number(e.virtual_quote_reserves);
          if (vt > 0) {
            coins.set(e.mint, {
              bornSlot: e.slot, startPrice: vq / vt, peakPrice: vq / vt,
              peakSlot: e.slot, troughPrice: vq / vt, trades: 0, buyers: new Set(), flow: [],
              entries: 0, lastExitSlot: -1e9, scouted: false,
            });
          }
          continue;
        }
        if (e.event !== 'TradeEvent') continue;
        let coin = coins.get(e.mint);
        const px = priceOf(state, e.mint);
        if (!coin) {
          if (px === null) continue;
          coin = {
            bornSlot: e.slot, startPrice: px, peakPrice: px, peakSlot: e.slot, troughPrice: px,
            trades: 0, buyers: new Set(), flow: [], entries: 0,
            lastExitSlot: -1e9, scouted: false,
          };
          coins.set(e.mint, coin);
        }
        coin.trades++;
        const solAmt = Number(BigInt(e.quote_amount)) / SOL;
        if (px !== null && px > coin.peakPrice) { coin.peakPrice = px; coin.peakSlot = slot; coin.troughPrice = px; }
        else if (px !== null && px < coin.troughPrice) coin.troughPrice = px;
        if (e.is_buy) {
          coin.buyers.add(e.user);
          coin.flow.push({ slot, buy: solAmt, sell: 0 });
          if (solAmt > (batchBuy.get(e.mint) ?? 0)) batchBuy.set(e.mint, solAmt);
        } else {
          coin.flow.push({ slot, buy: 0, sell: solAmt });
          if (solAmt > (batchSell.get(e.mint) ?? 0)) batchSell.set(e.mint, solAmt);
        }
        const cutoff = slot - Math.max(p.flowWindowSlots, 300);
        while (coin.flow.length && coin.flow[0]!.slot < cutoff) coin.flow.shift();
      }

      // ---- reconcile held map with actual positions / pending ----
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint)) {
          const h = held.get(mint)!;
          const stillPending = [...state.pending.values()].some((o) => o.order.mint === mint);
          if (!stillPending) {
            held.delete(mint);
            const coin = coins.get(mint);
            if (coin) coin.lastExitSlot = slot;
            void h;
          }
        }
      }
      // A filled buy we have not registered yet (fill arrived this batch):
      for (const f of batch.fills) {
        if (f.side === 'buy' && f.status === 'filled' && !held.has(f.mint)) {
          const px = priceOf(state, f.mint);
          if (px !== null) {
            held.set(f.mint, {
              entryPrice: px, entrySlot: slot, peakPrice: px,
              scout: Number(BigInt(f.quote_lamports)) < 0.05 * SOL, selling: false,
            });
            tradedCoins.add(f.mint);
          }
        }
        if (f.side === 'sell' && f.status !== 'filled') {
          const h = held.get(f.mint);
          if (h) h.selling = false; // retry next batch
        }
      }

      const maxOrders = state.hello.caps.max_orders_per_batch;

      // ---- exits first: they free position slots ----
      for (const [mint, pos] of state.positions) {
        if (orders.length >= maxOrders) break;
        const h = held.get(mint);
        const px = priceOf(state, mint);
        if (!h || px === null || h.selling) continue;
        if (px > h.peakPrice) h.peakPrice = px;
        const ret = px / h.entryPrice - 1;
        const curve = state.curves.get(mint);
        const realSol = curve ? Number(curve.real_quote_reserves) / SOL : 0;
        const whale = batchSell.get(mint) ?? 0;
        const tp = h.scout ? p.scoutTakeProfit : p.takeProfit;
        const sl = h.scout ? p.scoutStopLoss : p.stopLoss;
        const maxHold = h.scout ? p.scoutMaxHoldSlots : p.maxHoldSlots;
        let exit = false;
        if (ret >= tp) exit = true;
        else if (ret <= -sl) exit = true;
        else if (!h.scout && h.peakPrice / h.entryPrice - 1 >= p.trailArm &&
                 px <= h.peakPrice * (1 - p.trailDrop)) exit = true;
        else if (slot - h.entrySlot >= maxHold) exit = true;
        else if (whale >= Math.max(p.bigSellSol, p.bigSellReserveShare * realSol) && ret < tp) exit = true;
        if (exit) {
          orders.push({
            side: 'sell', mint, token_amount: pos.token_amount,
            max_slippage_bps: p.sellSlippageBps,
          });
          h.selling = true;
        }
      }

      // ---- entries ----
      let slotsFree = state.hello.caps.max_open_positions - state.committedPositionCount();
      // sells queued above will free slots only after they fill; stay conservative.
      let freeCash = state.freeCashLamports();
      const txFee = state.txFeeLamports();

      interface Cand { mint: string; stake: bigint; score: number; scout: boolean }
      const cands: Cand[] = [];

      for (const mint of batchBuy.keys()) {
        if (state.positions.has(mint) || held.has(mint)) continue;
        if ([...state.pending.values()].some((o) => o.order.mint === mint)) continue;
        const coin = coins.get(mint);
        const curve = state.curves.get(mint);
        const px = priceOf(state, mint);
        if (!coin || !curve || curve.complete || px === null) continue;
        const realSol = Number(curve.real_quote_reserves) / SOL;
        const age = slot - coin.bornSlot;
        const runup = coin.peakPrice / coin.startPrice;
        const dip = 1 - px / coin.peakPrice;
        const cap = state.maxBuyLamports(mint);

        // main dip entry
        if (
          coin.entries < p.maxEntriesPerCoin &&
          slot - coin.lastExitSlot >= p.cooldownSlots &&
          age >= p.minAgeSlots && age <= p.maxAgeSlots &&
          coin.trades >= p.minTrades &&
          realSol >= p.minRealSol &&
          runup >= p.minRunup &&
          dip >= p.dipMin && dip <= p.dipMax &&
          (batchBuy.get(mint) ?? 0) >= p.confirmBuySol &&
          px >= coin.troughPrice * (1 + p.bounceMin) &&
          slot - coin.peakSlot <= p.maxPeakAgeSlots
        ) {
          let buyFlow = 0, sellFlow = 0;
          for (const f of coin.flow) {
            if (f.slot >= slot - p.flowWindowSlots) { buyFlow += f.buy; sellFlow += f.sell; }
          }
          const share = buyFlow + sellFlow > 0 ? buyFlow / (buyFlow + sellFlow) : 0;
          if (share >= p.minBuyFlowShare && coin.buyers.size >= p.minBuyers) {
            const want = BigInt(Math.round(p.stakeSol * SOL));
            const stake = cap < want ? cap : want;
            if (stake >= BigInt(0.01 * SOL)) {
              // deeper dip + stronger flow + more distinct buyers ranks first
              cands.push({ mint, stake, scout: false, score: dip * 2 + share + Math.min(coin.buyers.size, 60) / 120 });
              continue;
            }
          }
        }

        // scout breadth entry (only until breadth target is safely met)
        if (
          !coin.scouted && scoutCount < 60 &&
          tradedCoins.size + scoutCount < p.scoutTargetCoins + 10 &&
          age <= p.scoutMaxAgeSlots &&
          realSol >= p.scoutMinRealSol &&
          runup >= p.scoutRunupMin && runup <= p.scoutRunupMax &&
          dip <= 0.35
        ) {
          const want = BigInt(Math.round(p.scoutStakeSol * SOL));
          const stake = cap < want ? cap : want;
          if (stake >= BigInt(0.01 * SOL)) {
            cands.push({ mint, stake, scout: true, score: -1 + runup / 10 });
          }
        }
      }

      cands.sort((a, b) => b.score - a.score);
      for (const c of cands) {
        if (orders.length >= maxOrders || slotsFree <= 0) break;
        // Keep a cash buffer so exits/fees never starve; never commit >60% of capital.
        if (freeCash < c.stake + txFee + BigInt(4 * SOL)) continue;
        orders.push({
          side: 'buy', mint: c.mint, quote_lamports: c.stake,
          max_slippage_bps: p.buySlippageBps,
        });
        freeCash -= c.stake + txFee;
        slotsFree--;
        const coin = coins.get(c.mint)!;
        if (c.scout) { coin.scouted = true; scoutCount++; }
        else coin.entries++;
        // provisional held record; corrected on fill
        const px = priceOf(state, c.mint);
        if (px !== null) {
          held.set(c.mint, { entryPrice: px, entrySlot: slot, peakPrice: px, scout: c.scout, selling: false });
        }
      }

      return orders;
    },
  };
}
