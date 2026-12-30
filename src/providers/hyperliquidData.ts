import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { CONFIG } from "../config.js";
import { Candle } from "../types.js";

const transport = new HttpTransport();
export const infoClient = new InfoClient({ transport });

export interface AssetMeta {
  assetIndex: number;
  szDecimals: number;
}

const metaCache = new Map<string, AssetMeta>();

/**
 * Получаем числовой индекс актива и точность лота (szDecimals) для HIP-3 DEX
 */
export async function getHip3AssetMeta(
  coin: string,
  dex: string,
): Promise<AssetMeta> {
  if (metaCache.has(coin)) return metaCache.get(coin)!;

  // В Hyperliquid HIP-3 meta возвращает все дексы или конкретный dex
  const allPerpMetas = await infoClient.allPerpMetas();
  // Для HIP-3 индекс формируется как 100000 + dexIndex * 10000 + assetIndexInDex
  // Альтернативно проверяем universe в meta({ dex })
  const dexMeta = await infoClient.meta({ dex });
  const dexIdx = allPerpMetas.findIndex((m) =>
    m.universe.some((u) => u.name === coin),
  );

  const assetIdxInDex = dexMeta.universe.findIndex((u) => u.name === coin);
  if (assetIdxInDex === -1 || dexIdx === -1) {
    throw new Error(`Asset ${coin} not found in HIP-3 dex ${dex}`);
  }

  // Формула ID актива для builder-deployed perp (HIP-3) в Hyperliquid:
  // Первый основной dex (dexIdx === 0) имеет offset 0, HIP-3 дексы начинаются с 100000 + dexIdx * 10000
  const assetIndex =
    dexIdx === 0 ? assetIdxInDex : 100000 + dexIdx * 10000 + assetIdxInDex;
  const szDecimals = dexMeta.universe[assetIdxInDex].szDecimals;

  const res = { assetIndex, szDecimals };
  metaCache.set(coin, res);
  return res;
}

/**
 * Загрузка закрытых 5m свечей за последние 22 календарных дня
 */
export async function fetchClosed5mCandles(
  coin: string,
  days = 22,
): Promise<Candle[]> {
  const now = Date.now();
  const startTime = now - days * 24 * 60 * 60 * 1000;

  const raw = await infoClient.candleSnapshot({
    coin,
    interval: "5m",
    startTime,
    endTime: now,
  });

  // Отбрасываем последнюю свечу, если она ещё не закрылась (T > now)
  return raw
    .filter((c) => c.T <= now)
    .map((c) => ({
      t: c.t,
      T: c.T,
      o: Number(c.o),
      h: Number(c.h),
      l: Number(c.l),
      c: Number(c.c),
      v: Number(c.v),
    }))
    .sort((a, b) => a.t - b.t);
}

/**
 * Проверка спреда в стакане l2Book и получение лучших цен Bid/Ask
 */
export async function fetchBookSpread(coin: string): Promise<{
  bestBid: number;
  bestAsk: number;
  spreadPct: number;
}> {
  const book = await infoClient.l2Book({ coin });
  const bids = book?.levels[0];
  const asks = book?.levels[1];

  if (!bids?.length || !asks?.length) {
    throw new Error(`Empty orderbook for ${coin}`);
  }

  const bestBid = Number(bids[0].px);
  const bestAsk = Number(asks[0].px);
  const mid = (bestBid + bestAsk) / 2;
  const spreadPct = ((bestAsk - bestBid) / mid) * 100;

  return { bestBid, bestAsk, spreadPct };
}

/**
 * Получение доступного баланса USDC на основном счёте (включая HIP-3 margin)
 */
export async function fetchAccountBalance(dex: string): Promise<number> {
  // 1. Проверяем баланс перп-клиринга
  const perpState = await infoClient.clearinghouseState({
    user: CONFIG.hlMainAddress,
    dex,
  });
  const perpBalance = Number(perpState.marginSummary.accountValue) || 0;
  if (perpBalance > 0) return perpBalance;

  // 2. Для Unified Account (единого счёта) читаем доступный USDC из spotClearinghouseState
  const spotState = await infoClient.spotClearinghouseState({
    user: CONFIG.hlMainAddress,
  });
  const usdcEntry = spotState.balances.find((b) => b.coin === "USDC");
  if (!usdcEntry) return 0;

  return Math.max(0, Number(usdcEntry.total) - Number(usdcEntry.hold));
}

/**
 * Получение открытой позиции по инструменту на Hyperliquid
 */
export async function fetchOpenPosition(
  coin: string,
  dex: string,
): Promise<{
  szi: number;
  entryPx: number;
} | null> {
  const state = await infoClient.clearinghouseState({
    user: CONFIG.hlMainAddress,
    dex,
  });
  const pos = state.assetPositions.find((p) => p.position.coin === coin);
  if (!pos || Number(pos.position.szi) === 0) return null;

  return {
    szi: Number(pos.position.szi),
    entryPx: Number(pos.position.entryPx),
  };
}
