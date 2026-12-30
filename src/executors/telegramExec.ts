import { CONFIG } from "../config.js";
import { IExecutor, TradeSignal } from "../types.js";
import { nowNY } from "../utils/time.js";

export async function sendTelegramMessage(
  text: string,
  retries = 3,
): Promise<void> {
  const url = `https://api.telegram.org/bot${CONFIG.tgBotToken}/sendMessage`;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: CONFIG.tgChatId,
          text,
          parse_mode: "HTML",
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        console.error(`[TG] Ошибка API (${resp.status}): ${errText}`);
        return;
      }
      return;
    } catch (err) {
      console.warn(
        `[TG] Попытка ${attempt}/${retries} не удалась (ECONNRESET):`,
        err,
      );
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
}

export class TelegramExecutor implements IExecutor {
  name = "Telegram_HashHedge";

  async onSignal(signal: TradeSignal): Promise<void> {
    const { asset, side, entryPrice, stopPrice, stopDistancePct, er20 } =
      signal;

    // Расчёт объёма сделки для Hash Hedge (депозит из .env, риск 0.5%, макс. плечо 1:5)
    const deposit = CONFIG.hashHedgeBalance;
    const riskUsd = deposit * CONFIG.hhRiskPct;
    const stopRatio = stopDistancePct / 100;

    // Номинальный объём по риску и ограничение по максимальному плечу 1:5
    const notionalByRisk = riskUsd / stopRatio;
    const maxNotionalByLeverage = deposit * CONFIG.hashHedgeMaxLeverage;
    const finalNotionalUsd = Math.min(notionalByRisk, maxNotionalByLeverage);
    const effectiveRiskUsd = finalNotionalUsd * stopRatio;

    const emoji = side === "LONG" ? "🟢" : "🔴";
    const timeStr = nowNY().toFormat("HH:mm:ss 'EST'");

    const msg = [
      `${emoji} <b>СИГНАЛ: ${asset.displayName} (${asset.hhSymbol})</b>`,
      `Направление: <b>${side}</b>`,
      `Время (NY): <code>${timeStr}</code>`,
      ``,
      `📊 <b>Параметры сигнала (Hyperliquid):</b>`,
      `• Цена закрытия 5m: <code>${entryPrice.toFixed(2)}</code>`,
      `• Расчётный Stop-Loss: <code>${stopPrice.toFixed(2)}</code>`,
      `• Дистанция стопа: <b>${stopDistancePct.toFixed(2)}%</b>`,
      `• Efficiency Ratio (20): <code>${er20.toFixed(3)}</code>`,
      ``,
      `💼 <b>Расчёт для Hash Hedge (Депозит $${deposit}):</b>`,
      `• Объём позиции (Notional): <b>$${finalNotionalUsd.toFixed(0)}</b> (Плечо ${(finalNotionalUsd / deposit).toFixed(2)}x / макс 5x)`,
      `• Риск на сделку: <b>$${effectiveRiskUsd.toFixed(2)}</b> (${((effectiveRiskUsd / deposit) * 100).toFixed(2)}%)`,
      `• Действие: Откройте <b>${side} ${asset.hhSymbol}</b> по рынку и выставьте SL на <b>${stopDistancePct.toFixed(2)}%</b> от цены входа.`,
    ].join("\n");

    await sendTelegramMessage(msg);
  }

  async onCloseAll(reason: string): Promise<void> {
    const timeStr = nowNY().toFormat("HH:mm:ss 'EST'");
    const msg = [
      `🚨 <b>CLOSE ALL — КОНЕЦ ТОРГОВОГО ДНЯ</b>`,
      `Время (NY): <code>${timeStr}</code>`,
      `Причина: ${reason}`,
      ``,
      `👉 <b>Закройте все открытые сделки по NAS100 / US500 в Hash Hedge по рынку!</b>`,
    ].join("\n");

    await sendTelegramMessage(msg);
  }
}
