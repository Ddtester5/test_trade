export type Side = "LONG" | "SHORT";

export interface Candle {
  t: number; // open time (ms)
  T: number; // close time (ms)
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface AssetConfig {
  hlCoin: string; // например, "xyz:XYZ100"
  hhSymbol: string; // например, "NAS100"
  displayName: string; // например, "Nasdaq-100"
  dex: string; // "xyz" для HIP-3
}

export interface TradeSignal {
  asset: AssetConfig;
  side: Side;
  entryPrice: number;
  stopPrice: number;
  atr14: number;
  stopDistancePct: number;
  er20: number;
  noiseBand: number;
  timestampMs: number;
}

export interface BotState {
  tradingDateNY: string; // YYYY-MM-DD
  tradesToday: Record<string, number>; // hlCoin -> count
  activePositions: Record<
    string,
    {
      side: Side;
      entryPrice: number;
      stopPrice: number;
      size: number;
    }
  >;
}

export interface IStrategy {
  name: string;
  evaluate(asset: AssetConfig, candles: Candle[]): TradeSignal | null;
}

export interface IExecutor {
  name: string;
  onSignal(signal: TradeSignal): Promise<void>;
  onCloseAll(reason: string): Promise<void>;
}
