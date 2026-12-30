import dotenv from "dotenv";
import { AssetConfig } from "./types.js";

dotenv.config();

function reqEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env variable: ${key}`);
  return val;
}

export const CONFIG = {
  hlPrivateKey: reqEnv("HL_PRIVATE_KEY") as `0x${string}`,
  hlMainAddress: reqEnv("HL_MAIN_ADDRESS") as `0x${string}`,
  tgBotToken: reqEnv("TG_BOT_TOKEN"),
  tgChatId: reqEnv("TG_CHAT_ID"),
  hlRiskPct: Number(process.env.HL_RISK_PCT || "2.0") / 100, // 0.02 = 2%
  hhRiskPct: Number(process.env.HH_RISK_PCT || "0.5") / 100, // 0.005 = 0.5%
  hashHedgeBalance: Number(process.env.HASH_HEDGE_BALANCE || "10000"),
  hashHedgeMaxLeverage: 5,
  maxSpreadPct: 0.05, // 0.05% фильтр спреда

  // Параметры стратегии [0.1.3]
  strategy: {
    maLen: 16,
    breakoutLen: 8,
    erLen: 20,
    erThreshold: 0.4,
    noiseLookbackDays: 10,
    atrLen: 14,
    slAtrMult: 2.0,
  },

  // Торгуемые инструменты HIP-3 (Trade.xyz) [0.1.105]
  assets: [
    {
      hlCoin: "xyz:XYZ100",
      hhSymbol: "NAS100",
      displayName: "Nasdaq-100",
      dex: "xyz",
    },
    {
      hlCoin: "xyz:SP500",
      hhSymbol: "US500",
      displayName: "S&P 500",
      dex: "xyz",
    },
  ] satisfies AssetConfig[],
};
