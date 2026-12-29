import { CONFIG } from "./config.js";
import { HyperliquidExecutor } from "./executors/hyperliquidExec.js";
import { TelegramExecutor } from "./executors/telegramExec.js";
import {
  fetchClosed5mCandles,
  fetchOpenPosition,
} from "./providers/hyperliquidData.js";
import { NoiseBreakoutStrategy } from "./strategies/noiseBreakout.js";
import { IExecutor, IStrategy } from "./types.js";
import { loadState, saveState } from "./utils/stateManager.js";
import { getNYDateStr, nowNY } from "./utils/time.js";

const strategy: IStrategy = new NoiseBreakoutStrategy();
const executors: IExecutor[] = [
  new HyperliquidExecutor(),
  new TelegramExecutor(),
];

let closedTodayDate = "";

/**
 * Основной цикл анализа на закрытии 5-минутной свечи
 */
async function runCycle(): Promise<void> {
  const dt = nowNY();
  console.log(
    `\n[${dt.toFormat("yyyy-MM-dd HH:mm:ss 'EST'")}] Запуск 5m цикла...`,
  );

  const state = loadState();

  for (const asset of CONFIG.assets) {
    try {
      const tradesCount = state.tradesToday[asset.hlCoin] || 0;
      if (tradesCount >= CONFIG.maxTradesPerDay) {
        console.log(
          `[${asset.hlCoin}] Достигнут дневной лимит сделок (${tradesCount}/${CONFIG.maxTradesPerDay})`,
        );
        continue;
      }

      const candles = await fetchClosed5mCandles(asset.hlCoin, 22);
      const signal = strategy.evaluate(asset, candles);

      if (!signal) {
        console.log(`[${asset.hlCoin}] Сигнала нет.`);
        continue;
      }

      console.log(
        `[${asset.hlCoin}] ОБНАРУЖЕН СИГНАЛ: ${signal.side} @ ${signal.entryPrice}`,
      );

      // Параллельное исполнение на Hyperliquid и отправка в Telegram
      await Promise.allSettled(executors.map((ex) => ex.onSignal(signal)));

      state.tradesToday[asset.hlCoin] = tradesCount + 1;
      saveState(state);
    } catch (err) {
      console.error(`[${asset.hlCoin}] Ошибка в цикле:`, err);
    }
  }
}

/**
 * Планировщик точного запуска в :00, :05, :10 ... + 2 секунды
 */
function scheduleNext5mTick(): void {
  const now = Date.now();
  const fiveMinMs = 5 * 60 * 1000;
  const nextBoundary = Math.ceil(now / fiveMinMs) * fiveMinMs;
  const delay = nextBoundary - now + 2000; // +2 сек на финализацию свечи биржей

  setTimeout(async () => {
    await runCycle();
    scheduleNext5mTick();
  }, delay);
}

/**
 * Независимый контроль принудительного закрытия в 15:55:00 EST
 */
function startEodCloseWatcher(): void {
  setInterval(async () => {
    const dt = nowNY();
    if (dt.weekday > 5) return;

    const todayStr = getNYDateStr(dt);
    // Срабатывает в 15:55 EST один раз в день
    if (dt.hour === 15 && dt.minute === 55 && closedTodayDate !== todayStr) {
      closedTodayDate = todayStr;
      console.log(
        `[EOD] Время 15:55 EST — принудительное закрытие всех позиций!`,
      );
      await Promise.allSettled(
        executors.map((ex) =>
          ex.onCloseAll("Плановый выход перед закрытием сессии (15:55 EST)"),
        ),
      );
    }
  }, 1000);
}

async function bootstrap(): Promise<void> {
  console.log("=== Запуск HL Index Bot (HIP-3 + Telegram Hash Hedge) ===");
  console.log(
    `Текущее время NY: ${nowNY().toFormat("yyyy-MM-dd HH:mm:ss ZZZZ")}`,
  );

  // Сверка открытых позиций при старте
  for (const asset of CONFIG.assets) {
    const pos = await fetchOpenPosition(asset.hlCoin, asset.dex);
    console.log(
      `[Startup] ${asset.hlCoin}: активная позиция = ${pos ? pos.szi : "нет"}`,
    );
  }

  startEodCloseWatcher();
  scheduleNext5mTick();
}

bootstrap().catch((err) => {
  console.error("Критическая ошибка запуска:", err);
  process.exit(1);
});
