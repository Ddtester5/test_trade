import { CONFIG } from "../config.js";
import { AssetConfig, Candle, IStrategy, TradeSignal } from "../types.js";
import {
  getNYDateStr,
  getSlotKeyNY,
  isEntryWindowNY,
  isRegularSessionNY,
  toNY,
} from "../utils/time.js";

function calcSMA(closes: number[], endIdx: number, len: number): number {
  let sum = 0;
  for (let i = endIdx - len + 1; i <= endIdx; i++) {
    sum += closes[i];
  }
  return sum / len;
}

function calcEfficiencyRatio(
  closes: number[],
  endIdx: number,
  len: number,
): number {
  const netChange = Math.abs(closes[endIdx] - closes[endIdx - len]);
  let volatility = 0;
  for (let i = endIdx - len + 1; i <= endIdx; i++) {
    volatility += Math.abs(closes[i] - closes[i - 1]);
  }
  return volatility === 0 ? 0 : netChange / volatility;
}

/**
 * Классический ATR Уайлдера по всей доступной выборке свечей
 */
function calcWilderATR(candles: Candle[], len: number): number {
  if (candles.length < len + 1) return 0;

  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].h;
    const l = candles[i].l;
    const pc = candles[i - 1].c;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    trs.push(tr);
  }

  let atr = trs.slice(0, len).reduce((a, b) => a + b, 0) / len;
  for (let i = len; i < trs.length; i++) {
    atr = (atr * (len - 1) + trs[i]) / len;
  }
  return atr;
}

/**
 * Расчёт относительной шумовой полосы (Zarattini et al.) по 14 предыдущим торговым дням США
 */
function calcNoiseBand(
  candles: Candle[],
  currentDayStr: string,
  targetSlotKey: string,
  lookbackDays: number,
): { open0930: number; avgRelMove: number } | null {
  // Группируем свечи регулярной сессии по датам NY
  const daysMap = new Map<
    string,
    { open0930?: number; slotCloses: Map<string, number> }
  >();

  for (const c of candles) {
    const dt = toNY(c.t); // время открытия свечи
    if (!isRegularSessionNY(dt)) continue;

    const dateStr = getNYDateStr(dt);
    const slotKey = getSlotKeyNY(dt);

    if (!daysMap.has(dateStr)) {
      daysMap.set(dateStr, { slotCloses: new Map() });
    }
    const dayObj = daysMap.get(dateStr)!;

    if (slotKey === "09:30") {
      dayObj.open0930 = c.o;
    }
    dayObj.slotCloses.set(slotKey, c.c);
  }

  const todayData = daysMap.get(currentDayStr);
  if (!todayData?.open0930) return null;

  // Берём завершённые прошлые дни (строго раньше currentDayStr)
  const pastDates = Array.from(daysMap.keys())
    .filter((d) => d < currentDayStr)
    .sort()
    .slice(-lookbackDays);

  const relMoves: number[] = [];
  for (const d of pastDates) {
    const day = daysMap.get(d)!;
    const slotClose = day.slotCloses.get(targetSlotKey);
    if (day.open0930 && slotClose !== undefined) {
      relMoves.push(Math.abs(slotClose / day.open0930 - 1));
    }
  }

  if (relMoves.length < Math.min(10, lookbackDays)) return null;

  const avgRelMove = relMoves.reduce((a, b) => a + b, 0) / relMoves.length;
  return { open0930: todayData.open0930, avgRelMove };
}

export class NoiseBreakoutStrategy implements IStrategy {
  name = "NoiseBreakout_5m";

  evaluate(asset: AssetConfig, candles: Candle[]): TradeSignal | null {
    const {
      maLen,
      breakoutLen,
      erLen,
      erThreshold,
      noiseLookbackDays,
      atrLen,
      slAtrMult,
    } = CONFIG.strategy;

    if (candles.length < 100) return null;

    const lastIdx = candles.length - 1;
    const lastCandle = candles[lastIdx];

    // Проверяем окно входа по времени закрытия последней свечи (T + 1ms -> точная минута закрытия)
    const closeTimeNY = toNY(lastCandle.T + 1);
    const openTimeNY = toNY(lastCandle.t);

    if (!isEntryWindowNY(closeTimeNY)) return null;

    const closes = candles.map((c) => c.c);
    const close = lastCandle.c;

    // 1. Тренд SMA(16)
    const smaCurr = calcSMA(closes, lastIdx, maLen);
    const smaPrev = calcSMA(closes, lastIdx - 1, maLen);
    const maUp = close > smaCurr && smaCurr > smaPrev;
    const maDown = close < smaCurr && smaCurr < smaPrev;

    if (!maUp && !maDown) return null;

    // 2. Пробой диапазона последних 8 закрытых свечей (до текущей)
    let highestHigh = -Infinity;
    let lowestLow = Infinity;
    for (let i = lastIdx - breakoutLen; i < lastIdx; i++) {
      if (candles[i].h > highestHigh) highestHigh = candles[i].h;
      if (candles[i].l < lowestLow) lowestLow = candles[i].l;
    }

    const breakLong = close > highestHigh;
    const breakShort = close < lowestLow;
    if (!breakLong && !breakShort) return null;

    // 3. Efficiency Ratio(20) > 0.40
    const er20 = calcEfficiencyRatio(closes, lastIdx, erLen);
    if (er20 <= erThreshold) return null;

    // 4. Noise Band (14 дней)
    const todayStr = getNYDateStr(openTimeNY);
    const slotKey = getSlotKeyNY(openTimeNY);
    const nb = calcNoiseBand(candles, todayStr, slotKey, noiseLookbackDays);
    if (!nb) return null;

    const upperBand = nb.open0930 * (1 + nb.avgRelMove);
    const lowerBand = nb.open0930 * (1 - nb.avgRelMove);

    const isLong = maUp && breakLong && close > upperBand;
    const isShort = maDown && breakShort && close < lowerBand;

    if (!isLong && !isShort) return null;

    // 5. ATR(14) и расчёт стоп-лосса
    const atr14 = calcWilderATR(candles, atrLen);
    if (atr14 <= 0) return null;

    const stopDist = slAtrMult * atr14;
    const stopPrice = isLong ? close - stopDist : close + stopDist;
    const stopDistancePct = (stopDist / close) * 100;

    return {
      asset,
      side: isLong ? "LONG" : "SHORT",
      entryPrice: close,
      stopPrice,
      atr14,
      stopDistancePct,
      er20,
      noiseBand: isLong ? upperBand : lowerBand,
      timestampMs: Date.now(),
    };
  }
}
