export interface Outcome {
  id: string;
  rank: number;
  title: string;
  owner: string;
  due_date: string;
  measure_command: string;
  last_reading: string | number | null;
}

export type OutcomesSnapshot = { state: "ready"; outcomes: Outcome[] } | { state: "unavailable" };
