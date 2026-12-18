export interface OutcomeReading {
  at: string;
  value: string | number | null;
  met: boolean | null;
}

export interface Outcome {
  id: string;
  rank: number;
  title: string;
  owner: string;
  due_date: string;
  measure_command: string;
  last_reading: string | number | null;
  history?: OutcomeReading[];
}

export type OutcomesSnapshot = { state: "ready"; outcomes: Outcome[] } | { state: "unavailable" };
