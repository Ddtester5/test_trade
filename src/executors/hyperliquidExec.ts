import { ExchangeClient, HttpTransport } from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";
import { CONFIG } from "../config.js";
import {
  fetchAccountBalance,
  fetchBookSpread,
  fetchOpenPosition,
  getHip3AssetMeta,
  infoClient,
} from "../providers/hyperliquidData.js";
import { IExecutor, TradeSignal } from "../types.js";

const wallet = privateKeyToAccount(CONFIG.hlPrivateKey);
const transport = new HttpTransport();
const exchangeClient = new ExchangeClient({ transport, wallet });

/**
 * Форматирование цены под правила Hyperliquid (макс. 5 значащих цифр)
 */
function formatHlPrice(price: number): string {
  return Number(price.toPrecision(5)).toString();
}

/**
 * Форматирование объёма под szDecimals актива
 */
function formatHlSize(size: number, szDecimals: number): string {
  const factor = 10 ** szDecimals;
  const floored = Math.floor(size * factor) / factor;
  return floored.toFixed(szDecimals);
}

export class HyperliquidExecutor implements IExecutor {
  name = "Hyperliquid_HIP3";

  async onSignal(signal: TradeSignal): Promise<void> {
    const { asset, side, stopPrice } = signal;

    // 1. Проверяем, нет ли уже открытой позиции по этому инструменту
    const existingPos = await fetchOpenPosition(asset.hlCoin, asset.dex);
    if (existingPos) {
      console.log(
        `[HL] Пропуск входа ${asset.hlCoin}: уже есть открытая позиция (${existingPos.szi})`,
      );
      return;
    }

    // 2. Проверка спреда в стакане l2Book (не более 0.05%)
    const book = await fetchBookSpread(asset.hlCoin);
    if (book.spreadPct > CONFIG.maxSpreadPct) {
      console.warn(
        `[HL] Блокировка входа ${asset.hlCoin}: спред ${book.spreadPct.toFixed(4)}% > ${CONFIG.maxSpreadPct}%`,
      );
      return;
    }

    // 3. Расчёт размера позиции по риску 0.5% от капитала
    const balance = await fetchAccountBalance(asset.dex);
    if (balance <= 0) {
      console.warn(
        `[HL] Нулевой баланс ($${balance}) для ${asset.hlCoin}, пропуск.`,
      );
      return;
    }

    const riskUsd = balance * CONFIG.hlRiskPct;
    const stopDistance = Math.abs(signal.entryPrice - stopPrice);
    let rawSize = riskUsd / stopDistance;

    // Биржа Hyperliquid отклоняет ордера дешевле $10 -> подтягиваем до $10.5
    const minNotionalUsd = 10.5;
    if (rawSize * signal.entryPrice < minNotionalUsd) {
      rawSize = minNotionalUsd / signal.entryPrice;
      console.log(
        `[HL] Объём скорректирован до минимума биржи $${minNotionalUsd} (size=${rawSize.toFixed(5)})`,
      );
    }

    const meta = await getHip3AssetMeta(asset.hlCoin, asset.dex);
    const sizeStr = formatHlSize(rawSize, meta.szDecimals);

    if (Number(sizeStr) <= 0) {
      console.warn(
        `[HL] Слишком малый размер позиции (${rawSize}) для баланса $${balance}`,
      );
      return;
    }
    await exchangeClient.updateLeverage({
      asset: meta.assetIndex,
      isCross: true,
      leverage: 10,
    });
    const isBuy = side === "LONG";
    // Агрессивная лимитная цена (IOC) для гарантированного рыночного исполнения
    const execPrice = isBuy ? book.bestAsk * 1.003 : book.bestBid * 0.997;

    // 4. Отправляем входной ордер + привязанный Stop-Loss (normalTpsl)
    const res = await exchangeClient.order({
      orders: [
        {
          a: meta.assetIndex,
          b: isBuy,
          p: formatHlPrice(execPrice),
          s: sizeStr,
          r: false,
          t: { limit: { tif: "Ioc" } },
        },
        {
          a: meta.assetIndex,
          b: !isBuy,
          p: formatHlPrice(isBuy ? stopPrice * 0.99 : stopPrice * 1.01),
          s: sizeStr,
          r: true,
          t: {
            trigger: {
              isMarket: true,
              triggerPx: formatHlPrice(stopPrice),
              tpsl: "sl",
            },
          },
        },
      ],
      grouping: "normalTpsl",
    });

    console.log(
      `[HL] Ордер исполнен для ${asset.hlCoin} (${side}, size=${sizeStr}):`,
      JSON.stringify(res),
    );
  }

  async onCloseAll(reason: string): Promise<void> {
    console.log(`[HL] Запуск закрытия всех позиций. Причина: ${reason}`);

    // Отменяем все активные триггерные стоп-ордера
    const openOrders = await infoClient.frontendOpenOrders({
      user: CONFIG.hlMainAddress,
    });
    if (openOrders.length > 0) {
      const cancels = [];
      for (const o of openOrders) {
        const assetCfg = CONFIG.assets.find((a) => a.hlCoin === o.coin);
        if (assetCfg) {
          const meta = await getHip3AssetMeta(assetCfg.hlCoin, assetCfg.dex);
          cancels.push({ a: meta.assetIndex, o: o.oid });
        }
      }
      if (cancels.length > 0) {
        await exchangeClient.cancel({ cancels });
      }
    }

    // Закрываем все открытые позиции по рынку (reduceOnly IOC)
    for (const asset of CONFIG.assets) {
      const pos = await fetchOpenPosition(asset.hlCoin, asset.dex);
      if (!pos) continue;

      const meta = await getHip3AssetMeta(asset.hlCoin, asset.dex);
      const book = await fetchBookSpread(asset.hlCoin);
      const isLong = pos.szi > 0;
      const closeSize = Math.abs(pos.szi).toString();
      const closePrice = isLong ? book.bestBid * 0.995 : book.bestAsk * 1.005;

      const res = await exchangeClient.order({
        orders: [
          {
            a: meta.assetIndex,
            b: !isLong,
            p: formatHlPrice(closePrice),
            s: closeSize,
            r: true,
            t: { limit: { tif: "Ioc" } },
          },
        ],
        grouping: "na",
      });

      console.log(`[HL] Позиция ${asset.hlCoin} закрыта:`, JSON.stringify(res));
    }
  }
}
