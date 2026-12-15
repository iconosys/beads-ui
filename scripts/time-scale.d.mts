export interface TimeScaleOptions {
  env?: Record<string, string | undefined>;
  load?: number;
  cores?: number;
}
export declare const TIME_SCALE_VAR: "BEADS_UI_TIME_SCALE";
export declare const MAX_MEASURED_SCALE: number;
export declare function measuredScale(load?: number, cores?: number): number;
export declare function timeScale(options?: TimeScaleOptions): number;
export declare function budget(ms: number, options?: TimeScaleOptions): number;
export declare const MOD_SCALE_FILE: "time-scale.generated.ts";
export declare function writeModScale(modDir: string, options?: TimeScaleOptions): void;
