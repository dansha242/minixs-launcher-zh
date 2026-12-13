import test from "node:test";
import assert from "node:assert/strict";

import {
  evaluateShaderWorkInLogs,
  hasShaderPrewarmFinishedOrEnteredWorld,
  isShaderWorkActiveInLogs,
} from "./shaderStatus.ts";
import type { ProcessLogLine } from "../types/launcher.ts";

function makeLogs(lines: string[]): ProcessLogLine[] {
  return lines.map((text, idx) => ({
    timestamp: `12:00:${String(idx % 60).padStart(2, "0")}`,
    stream: "stdout",
    text,
  }));
}

test("shader wait notice turns on during active pipeline compilation and clears once prewarm finishes", () => {
  const compiling = makeLogs([
    "[launcher] Launching MiniXS v2.2.0-rc.3...",
    "loading cached pipelines from cache",
    "compiling shaders 120/4000",
  ]);
  assert.equal(isShaderWorkActiveInLogs(compiling), true);
  assert.equal(hasShaderPrewarmFinishedOrEnteredWorld(compiling), false);

  const completed = makeLogs([
    "[launcher] Launching MiniXS v2.2.0-rc.3...",
    "compiling shaders 120/4000",
    "4000 made in 182s",
  ]);
  assert.equal(isShaderWorkActiveInLogs(completed), false);
  assert.equal(hasShaderPrewarmFinishedOrEnteredWorld(completed), true);

  const fractionDone = makeLogs([
    "[launcher] Launching MiniXS v2.2.0-rc.3...",
    "pipelines: 4183/4183",
  ]);
  assert.equal(isShaderWorkActiveInLogs(fractionDone), false);
  assert.equal(hasShaderPrewarmFinishedOrEnteredWorld(fractionDone), true);
});

test("shader wait notice clears permanently once the game enters the world (draws >= 500)", () => {
  const inWorld = makeLogs([
    "[launcher] Launching MiniXS v2.2.0-rc.3...",
    "compiling pipelines 400/1200",
    "fps=61.2 draws/frame=1420 vram=6.1GB",
    // Background late pipeline compile after entering world must not re-stick the banner
    "pipeline cache miss: compiling 1 shader",
  ]);
  const state = evaluateShaderWorkInLogs(inWorld);
  assert.equal(state.active, false);
  assert.equal(state.completedOrInWorld, true);
});

test("new launch boundary resets prior session completion state", () => {
  const relaunched = makeLogs([
    "[launcher] Launching MiniXS v2.2.0-rc.3...",
    "fps=60.0 draws=1200",
    "[launcher] Launching MiniXS v2.2.0-rc.3...",
    "warming pipelines 10/500",
  ]);
  assert.equal(isShaderWorkActiveInLogs(relaunched), true);
  assert.equal(hasShaderPrewarmFinishedOrEnteredWorld(relaunched), false);
});
