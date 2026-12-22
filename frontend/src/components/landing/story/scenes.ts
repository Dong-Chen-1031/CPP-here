/** Recorded by scripts/record-demo.mjs. */
export const SCENES = ["import", "write", "compile", "test", "local"] as const;
export type SceneId = (typeof SCENES)[number];
