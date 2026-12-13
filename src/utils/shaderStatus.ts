import type { ProcessLogLine } from "../types/launcher";

const SHADER_WORK_ACTIVE_RE =
  /\b(?:translating\s+shaders|compiling\s+(?:shaders?|pipelines?|pso)|preload(?:ing|er)\s+(?:shaders?|pipelines?)|warm(?:ing|up)\s+(?:shaders?|pipelines?)|building\s+pipelines?|loading\s+cached\s+pipelines?|pipeline\s+cache\s+miss|compiling\s+\d+\/\d+|pipelines?:\s*\d+\/\d+)\b/i;

const SHADER_WORK_DONE_RE =
  /(?:^\s*\d+\s+made\s+in\s+\d+\s*s\b|\b(?:wrote|saved|loaded)\s+warm-manifest\b|\b(?:prewarm|preload|warmup|shader\s+warmup|pipeline\s+warmup|shader\s+compil(?:ation|e)|pipeline\s+prewarm)\s+(?:complete|completed|done|finished)\b|\b(?:shaders?|pipelines?)\s+(?:ready|warmed|loaded\s+in\s+\d+|finished|complete)\b|\bentering\s+world\b|\bworld\s+loaded\b)/i;

const IN_WORLD_DRAWS_KV_RE = /\bdraws(?:\/frame)?\s*[:=]\s*(\d+)\b/i;
const IN_WORLD_DRAWS_POSTFIX_RE = /(?:^|[\s,(|])(\d+)\s+draws\/frame\b(?!\s*[:=])/i;

const MIN_IN_WORLD_DRAWS = 500;

const LAUNCH_BOUNDARY_RE = /^\[launcher\]\s*(?:launching|starting)\b/i;

const PROGRESS_FRACTION_RE = /\b(\d+)\s*\/\s*(\d+)\b/;

export interface ShaderWorkState {
  /** True while shader/pipeline compilation or prewarm is actively running and has not completed or entered the world. */
  active: boolean;
  /** True once prewarm/warmup explicitly completed OR the game entered the world (`draws/frame >= 500`). */
  completedOrInWorld: boolean;
}

/**
 * Inspects the current session's live log stream chronologically (from the latest
 * `[launcher] Launching ...` boundary) to determine whether shader/pipeline prewarm is
 * still actively running, or has finished / entered the world.
 */
export function evaluateShaderWorkInLogs(
  logs: ProcessLogLine[] | undefined
): ShaderWorkState {
  if (!logs || logs.length === 0) {
    return { active: false, completedOrInWorld: false };
  }

  let startIdx = 0;
  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const text = logs[i]?.text?.trim();
    if (text && LAUNCH_BOUNDARY_RE.test(text)) {
      startIdx = i;
      break;
    }
  }

  let active = false;
  let completedOrInWorld = false;
  let enteredWorld = false;

  for (let i = startIdx; i < logs.length; i += 1) {
    const text = logs[i]?.text?.trim();
    if (!text) continue;

    // 1. Entering the rendered world (`draws/frame >= 500`) permanently clears the pre-launch
    //    "WAIT until shaders finish preloading" banner for the rest of this session.
    const drawsMatch =
      IN_WORLD_DRAWS_KV_RE.exec(text) ?? IN_WORLD_DRAWS_POSTFIX_RE.exec(text);
    if (drawsMatch) {
      const draws = Number.parseInt(drawsMatch[1] ?? "0", 10);
      if (Number.isFinite(draws) && draws >= MIN_IN_WORLD_DRAWS) {
        active = false;
        completedOrInWorld = true;
        enteredWorld = true;
        continue;
      }
    }

    // 2. Explicit prewarm / warmup completion line clears the banner.
    if (SHADER_WORK_DONE_RE.test(text)) {
      active = false;
      completedOrInWorld = true;
      continue;
    }

    // 3. Fraction progress hitting N/N (e.g. "pipelines: 4183/4183") also signals completion.
    if (SHADER_WORK_ACTIVE_RE.test(text)) {
      const frac = PROGRESS_FRACTION_RE.exec(text);
      if (frac) {
        const done = Number.parseInt(frac[1], 10);
        const total = Number.parseInt(frac[2], 10);
        if (Number.isFinite(done) && Number.isFinite(total) && total > 0 && done >= total) {
          active = false;
          completedOrInWorld = true;
          continue;
        }
      }
      if (!enteredWorld) {
        active = true;
      }
    }
  }

  return { active, completedOrInWorld };
}

export function isShaderWorkActiveInLogs(logs: ProcessLogLine[] | undefined): boolean {
  return evaluateShaderWorkInLogs(logs).active;
}

export function hasShaderPrewarmFinishedOrEnteredWorld(
  logs: ProcessLogLine[] | undefined
): boolean {
  return evaluateShaderWorkInLogs(logs).completedOrInWorld;
}
