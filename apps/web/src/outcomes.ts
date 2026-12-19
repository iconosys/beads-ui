export interface OutcomeReading {
  at: string;
  value: string | number | null;
  met: boolean | null;
  config_verified: boolean;
  slot_verified: boolean;
  current: boolean;
}

export interface Outcome {
  id: string;
  rank: number;
  title: string;
  owner: string;
  due_date: string;
  measure_command: string;
  last_reading: string | number | null;
  latest_reading: OutcomeReading | null;
  history?: OutcomeReading[];
}

export interface OutcomeSignal {
  sequence: number;
  reason: string;
  subject: string;
  owner: string;
  age: number;
}

export type OutcomeSignals =
  | { state: "ready"; reports: OutcomeSignal[] }
  | { state: "unavailable" };

export type OutcomesSnapshot =
  | {
      state: "ready";
      outcomes: Outcome[];
      signals: OutcomeSignals;
      source_host: string;
      config_fingerprint: string;
      checked_at: string;
    }
  | { state: "unavailable"; signals?: OutcomeSignals };
