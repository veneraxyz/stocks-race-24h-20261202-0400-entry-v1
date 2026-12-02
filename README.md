# Stocks Race 24h — Dip + Trend Bot

![competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)
![rank](https://make.fun/badge/veneraxyz/stocks-race-24h-20261202-0400-entry-v1/rank.svg)
![reward](https://make.fun/badge/veneraxyz/stocks-race-24h-20261202-0400-entry-v1/reward.svg)

A long-only bot for the four tokenized stocks (NVDAX, QQQX, SPYX, TSLAX) on 1-minute
bars. A 24h session of xStocks drifts slowly and mean-reverts around that drift, so
one signal is not enough — each asset is traded by whichever of two sleeves fires:

- **Dip sleeve:** buy when the close falls at least 70 bps under its trailing
  180-bar average; sell on recovery to that average, on a 200 bps stop against
  cost, or on a 125 bps trail under the position's peak value.
- **Trend sleeve:** buy when the 120-bar return tops 50 bps while the 240-bar
  return is also above 50 bps (a real multi-hour up-move); sell on a 125 bps
  trail under the peak value, or when the 240-bar return turns flat.

Size is 35% of equity per asset (under the 50% weight cap), sells always exit the
whole position, slippage allowance is 200 bps, and nothing trades during warm-up.
Deterministic: no clock, environment, or randomness is read.

## Dev-window results (local grader, RULES fill model)

| Window | Net PnL | Trades | Max drawdown |
| --- | --- | --- | --- |
| Full 1440 bars | **+$11.16** | 26 | 0.91% |
| First half (bars 0–719) | +$11.81 | 15 | 0.91% |
| Second half (bars 720–1439) | −$0.46 | 8 | 0.65% |

Equal-weight buy-and-hold on the same window nets +$1.96, for reference. The bot
passes the dev gate with margin (PnL > 0, ≥ 20 trades, drawdown ≪ 25%) and its
action log is byte-identical across repeated runs.

## Run

`node main.ts` (Node 22 type-stripping, stdlib only). `vendor/makefun-bars.ts` is
a byte-identical copy of the kit SDK shim.
