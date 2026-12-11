// Entrypoint for u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.
// Paper trading only: the harness replays recorded pump.fun chain data and
// no real funds move. Strategy lives in strategy.ts; vendor/makefun-bot.ts
// is the kit SDK shim, byte-identical to the kit's sdk/ts/makefun-bot.ts.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

// Parent revision: fail loudly if the strategy factory ever returns nothing,
// rather than silently paper-trading zero fills in the replay harness.
const strategy = createStrategy();
if (!strategy || typeof strategy !== 'object') {
  throw new Error('createStrategy() returned no strategy');
}
await runBot(strategy);
