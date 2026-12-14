import assert from "node:assert/strict";
import test from "node:test";

import { estimateMemoryBudget, resolveSelectedGpu } from "./memoryEstimate.ts";
import type { HardwareInfo, LaunchSettings } from "../types/launcher.ts";

function makeHardware(vramGb: number, ramGb: number, vendor: "nvidia" | "amd" = "nvidia"): HardwareInfo {
  return {
    gpu: {
      name: `Test GPU ${vramGb} GB`,
      vendor,
      vendor_id: vendor === "nvidia" ? 4318 : 4098,
      device_id: 1,
      vram_mb: Math.round(vramGb * 1024),
      vram_gb_label: `${vramGb} GB`,
      shared_memory_mb: Math.round((ramGb * 1024) / 2),
      vram_tier: vramGb <= 8 ? "low8_gb" : vramGb <= 12 ? "mid10_to12_gb" : "high16_gb_plus",
      supports_dlss: vendor === "nvidia",
      supports_dlss_fg: vendor === "nvidia",
      older_rtx: false,
      supports_dxr11: true,
      supports_mesh_shaders: true,
    },
    all_gpus: [],
    system_ram_mb: Math.round(ramGb * 1024),
    system_ram_gb_label: `${ramGb} GB`,
    os_name: "Windows 11",
    os_build: 26100,
    is_windows_10: false,
    cpu_logical_cores: 16,
    cpu_name: "Test CPU",
    gpu_driver: "572.83",
  };
}

function makeSettings(overrides: Partial<LaunchSettings> = {}): LaunchSettings {
  return {
    console_profile: "series-s",
    resolution: "1440",
    series_s_res: "1080",
    upscaler: "dlss",
    dlss_mode: "quality",
    frame_gen: "off",
    frame_gen_type: "auto",
    frame_gen_ready: false,
    ray_tracing: false,
    ray_tracing_mode: "off",
    fullscreen: true,
    hdr: false,
    stats_overlay: false,
    fps_limit: 1000,
    preload_before_launch: false,
    auto_preload_first_run: true,
    preload_threads: "auto",
    stream_budget_mb: null,
    auto_capture_presentmon: false,
    dred_mode: "off",
    log_level: "info",
    gpu_adapter: null,
    skip_intro: true,
    mouse_keyboard: false,
    cache_dir: null,
    data_dir: null,
    env_prefix: "auto",
    extra_vars: [],
    ...overrides,
  };
}

test("usable Windows DXGI VRAM budget matches empirical 6/8/12/16 GB targets (v2.1.x & v2.2.0+)", () => {
  const est6Legacy = estimateMemoryBudget({
    settings: makeSettings(),
    hardware: makeHardware(6, 16),
    buildVersion: "v2.1.2",
  });
  const est8Legacy = estimateMemoryBudget({
    settings: makeSettings(),
    hardware: makeHardware(8, 32),
    buildVersion: "v2.1.2",
  });
  const est12Legacy = estimateMemoryBudget({
    settings: makeSettings(),
    hardware: makeHardware(12, 32),
    buildVersion: "v2.1.2",
  });
  const est16Legacy = estimateMemoryBudget({
    settings: makeSettings(),
    hardware: makeHardware(16, 32),
    buildVersion: "v2.1.2",
  });

  assert.equal(est6Legacy.usableVramGb, 4.89);
  assert.equal(est8Legacy.usableVramGb, 6.57);
  assert.equal(est12Legacy.usableVramGb, 9.93);
  assert.equal(est16Legacy.usableVramGb, 13.29);

  // Moonshot v2.2.0-rc.3+ usable budget on RTX 4060 Ti (7982 MiB = 7.79 GB -> 6.81 GB usable)
  const rtx4060Ti = makeHardware(8, 32);
  rtx4060Ti.gpu.vram_mb = 7982;
  const est4060TiV22 = estimateMemoryBudget({
    settings: makeSettings(),
    hardware: rtx4060Ti,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.equal(est4060TiV22.usableVramGb, 6.81);

  // Linux / Proton slightly higher usable ratio
  const est8Linux = estimateMemoryBudget({
    settings: makeSettings(),
    hardware: makeHardware(8, 32),
    isWindows: false,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.ok(est8Linux.usableVramGb > est4060TiV22.usableVramGb);
  assert.equal(est8Linux.usableRatio, 0.9);
});

test("v2.2.0-rc.3 Moonshot v3/v4 recalibration matches RTX 4060 Ti / 3070 8 GB measured telemetry", () => {
  const rtx4060Ti = makeHardware(8, 32);
  rtx4060Ti.gpu.name = "NVIDIA GeForce RTX 4060 Ti";
  rtx4060Ti.gpu.vram_mb = 7982; // 7.79 GB physical -> 6.81 GB usable

  // 1. Series S 1080p RT-ON (DLSS Quality): ~6.0-6.2 GB VRAM, ~7.2-8.7 GB RAM, ~19.0-19.5 GB commit
  const s1080Rt = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-s",
      series_s_res: "1080",
      ray_tracing: true,
      ray_tracing_mode: "hw",
    }),
    hardware: rtx4060Ti,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.ok(s1080Rt.estimatedVramGb >= 6.0 && s1080Rt.estimatedVramGb <= 6.2);
  assert.ok(s1080Rt.estimatedRamGb >= 7.2 && s1080Rt.estimatedRamGb <= 8.7);
  assert.ok(s1080Rt.estimatedCommitGb >= 19.0 && s1080Rt.estimatedCommitGb <= 19.5);
  assert.equal(s1080Rt.vramSeverity, "warn"); // Tight, NOT false-positive Over VRAM budget

  // 2. Series X 1440p RT-OFF (DLSS Quality): ~6.6-6.7 GB VRAM, ~7.2-7.5 GB RAM, ~21.0 GB commit
  const x1440Off = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "1440",
      ray_tracing: false,
      ray_tracing_mode: "off",
    }),
    hardware: rtx4060Ti,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.ok(x1440Off.estimatedVramGb >= 6.6 && x1440Off.estimatedVramGb <= 6.7);
  assert.ok(x1440Off.estimatedRamGb >= 7.2 && x1440Off.estimatedRamGb <= 7.5);
  assert.equal(x1440Off.estimatedCommitGb, 21.0);
  assert.equal(x1440Off.vramSeverity, "warn"); // Fits inside 6.81 GB usable without false red

  // 3. Series X 4K RT-ON (DLSS Quality): ~6.7-6.8 GB VRAM, ~9.5-9.9 GB RAM, ~19.0-19.8 GB commit
  const x4kRt = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      ray_tracing: true,
      ray_tracing_mode: "hw",
    }),
    hardware: rtx4060Ti,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.ok(x4kRt.estimatedVramGb >= 6.7 && x4kRt.estimatedVramGb <= 6.8);
  assert.ok(x4kRt.estimatedRamGb >= 9.5 && x4kRt.estimatedRamGb <= 9.9);
  assert.ok(x4kRt.estimatedCommitGb >= 19.0 && x4kRt.estimatedCommitGb <= 19.8);
  assert.equal(x4kRt.vramSeverity, "warn");

  // 4. Adding Frame Gen 2x on 8 GB genuinely exceeds 6.81 GB usable and trips red Over VRAM budget
  const x4kRtFg = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      ray_tracing: true,
      ray_tracing_mode: "hw",
      frame_gen: "2x",
    }),
    hardware: rtx4060Ti,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.ok(x4kRtFg.estimatedVramGb > x4kRtFg.usableVramGb);
  assert.equal(x4kRtFg.vramSeverity, "err");
});

test("6 GB GPU: 720p Series S is tight, 1080p Series S exceeds usable DXGI cap and shows <10GB guidance", () => {
  const hw6 = makeHardware(6, 16);

  const s720 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "720" }),
    hardware: hw6,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.equal(s720.estimatedVramGb, 4.9);
  assert.equal(s720.vramSeverity, "warn"); // 4.9 / 5.23 = 93.7%
  assert.equal(s720.showSub10GbGuidance, false);

  const s1080 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "1080" }),
    hardware: hw6,
    buildVersion: "v2.2.0-rc.3",
  });
  assert.equal(s1080.estimatedVramGb, 5.65);
  assert.equal(s1080.vramSeverity, "err"); // 5.65 > 5.23 usable
  assert.equal(s1080.showSub10GbGuidance, true);
});

test("8 GB GPU x Series S/X x RT Off/On x FG Off/On state transitions (legacy v2.1.2)", () => {
  const hw8 = makeHardware(8, 32);

  // Series S 1080p, RT Off, FG Off -> 5.2 / 6.57 = 79.1% -> Comfortable (green), no sub-10GB warning
  const sBase = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "1080" }),
    hardware: hw8,
    buildVersion: "v2.1.2",
  });
  assert.equal(sBase.estimatedVramGb, 5.2);
  assert.equal(sBase.vramSeverity, "ok");
  assert.equal(sBase.showSub10GbGuidance, false);

  // Series S 1080p, HW-RT On -> 5.2 + 0.55 = 5.75 / 6.57 = 87.5% -> Tight (amber)
  const sRt = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-s",
      series_s_res: "1080",
      ray_tracing: true,
      ray_tracing_mode: "hw",
    }),
    hardware: hw8,
    buildVersion: "v2.1.2",
  });
  assert.equal(sRt.estimatedVramGb, 5.75);
  assert.equal(sRt.vramSeverity, "warn");

  // Series S 1080p, FG 2x On -> 5.2 + 1.3 = 6.5 / 6.57 = 98.9% -> Over DXGI VRAM budget (red)
  const sFg = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-s",
      series_s_res: "1080",
      frame_gen: "2x",
    }),
    hardware: hw8,
    buildVersion: "v2.1.2",
  });
  assert.equal(sFg.estimatedVramGb, 6.5);
  assert.equal(sFg.vramSeverity, "err");

  // Series X 1440p on 8 GB card -> 6.4 / 6.57 = 97.4% (amber) AND triggers <10 GB VRAM guidance!
  const x1440 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-x", resolution: "1440" }),
    hardware: hw8,
    buildVersion: "v2.1.2",
  });
  assert.equal(x1440.estimatedVramGb, 6.4);
  assert.equal(x1440.vramSeverity, "warn");
  assert.equal(x1440.showSub10GbGuidance, true);

  // Series X 4K + HW-RT + FG on 8 GB -> 6.8 + 0.8 + 1.7 = 9.3 GB -> clearly red + <10 GB guidance
  const x4kAll = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      ray_tracing: true,
      ray_tracing_mode: "hw",
      frame_gen: "2x",
    }),
    hardware: hw8,
    buildVersion: "v2.1.2",
  });
  assert.equal(x4kAll.estimatedVramGb, 9.3);
  assert.equal(x4kAll.vramSeverity, "err");
  assert.equal(x4kAll.showSub10GbGuidance, true);
});

test("12 GB and 16 GB GPUs x Series X x RT On x FG On x Upscaler Off (legacy v2.1.2)", () => {
  const hw12 = makeHardware(12, 32);
  const hw16 = makeHardware(16, 32);

  // 12 GB: Series X 1440p + HW-RT On + FG Off -> 6.4 + 0.8 = 7.2 / 9.93 = 72.5% -> Comfortable
  const est12Rt = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "1440",
      ray_tracing: true,
      ray_tracing_mode: "hw",
    }),
    hardware: hw12,
    buildVersion: "v2.1.2",
  });
  assert.equal(est12Rt.estimatedVramGb, 7.2);
  assert.equal(est12Rt.vramSeverity, "ok");
  assert.equal(est12Rt.showSub10GbGuidance, false);

  // 12 GB: Series X 4K + HW-RT + FG 2x -> 6.8 + 0.8 + 1.7 = 9.3 / 9.93 = 93.7% -> Tight
  const est12Max = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      ray_tracing: true,
      ray_tracing_mode: "hw",
      frame_gen: "2x",
    }),
    hardware: hw12,
    buildVersion: "v2.1.2",
  });
  assert.equal(est12Max.estimatedVramGb, 9.3);
  assert.equal(est12Max.vramSeverity, "warn");
  assert.equal(est12Max.showSub10GbGuidance, false);

  // 12 GB: Series X 4K + HW-RT + FG 2x + Upscaler Off -> 9.3 + 0.6 = 9.9 / 9.93 = 99.7% -> Over budget
  const est12NativeOff = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      upscaler: "off",
      ray_tracing: true,
      ray_tracing_mode: "hw",
      frame_gen: "2x",
    }),
    hardware: hw12,
    buildVersion: "v2.1.2",
  });
  assert.equal(est12NativeOff.estimatedVramGb, 9.9);
  assert.equal(est12NativeOff.vramSeverity, "err");

  // 16 GB: Series X 4K + HW-RT + FG 3x + Upscaler Off -> 9.9 / 13.29 = 74.5% -> Comfortable
  const est16Max = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      upscaler: "off",
      ray_tracing: true,
      ray_tracing_mode: "hw",
      frame_gen: "3x",
    }),
    hardware: hw16,
    buildVersion: "v2.1.2",
  });
  assert.equal(est16Max.estimatedVramGb, 9.9);
  assert.equal(est16Max.vramSeverity, "ok");
});

test("Manual Stream Budget override shifts VRAM delta cleanly", () => {
  const hw8 = makeHardware(8, 32);
  const autoEst = estimateMemoryBudget({
    settings: makeSettings({ stream_budget_mb: null }),
    hardware: hw8,
  });
  const lowerEst = estimateMemoryBudget({
    settings: makeSettings({ stream_budget_mb: 1600 }),
    hardware: hw8,
  });
  const higherEst = estimateMemoryBudget({
    settings: makeSettings({ stream_budget_mb: 3400 }),
    hardware: hw8,
  });

  assert.ok(lowerEst.estimatedVramGb < autoEst.estimatedVramGb);
  assert.ok(higherEst.estimatedVramGb > autoEst.estimatedVramGb);
  assert.equal(
    lowerEst.vramBreakdown.streamBudgetDeltaGb,
    Math.round((((1600 - 2400) / 1024) * 0.85) * 100) / 100
  );
});

test("System RAM & Windows commit thresholds: 32 GB ok, 16 GB warn, <16 GB err", () => {
  const ram32 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "1080" }),
    hardware: makeHardware(8, 32),
    buildVersion: "v2.2.0-rc.3",
  });
  assert.equal(ram32.ramSeverity, "ok");
  assert.equal(ram32.estimatedRamGb, 7.6);
  assert.ok(ram32.estimatedCommitGb >= 19.0 && ram32.estimatedCommitGb <= 19.5);

  const ram16 = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "4k",
      ray_tracing: true,
      ray_tracing_mode: "hw",
    }),
    hardware: makeHardware(12, 16),
    buildVersion: "v2.2.0-rc.3",
  });
  assert.equal(ram16.ramSeverity, "warn");
  assert.equal(ram16.estimatedRamGb, 9.7);
  assert.equal(ram16.estimatedCommitGb, 19.5);
  assert.match(ram16.ramStatusLabel, /System Managed pagefile/i);

  const ram12 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "1080" }),
    hardware: makeHardware(8, 12),
  });
  assert.equal(ram12.ramSeverity, "err");
  assert.match(ram12.ramStatusLabel, /MXS-101/i);

  // 32 GB physical RAM with iGPU hardware reservation (~31 GB / 31744 MB) -> green "Comfortable"
  const hw31 = makeHardware(8, 32);
  hw31.system_ram_mb = 31744;
  const ram31 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "1080" }),
    hardware: hw31,
  });
  assert.equal(ram31.physicalRamGb, 31);
  assert.equal(ram31.ramSeverity, "ok");
  assert.equal(ram31.ramStatusLabel, "Comfortable");

  // 16 GB physical RAM with iGPU reservation (~15 GB / 15360 MB) -> amber "Tight" (not red)
  const hw15 = makeHardware(8, 16);
  hw15.system_ram_mb = 15360;
  const ram15 = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-s", series_s_res: "1080" }),
    hardware: hw15,
  });
  assert.equal(ram15.physicalRamGb, 15);
  assert.equal(ram15.ramSeverity, "warn");
});

test("resolveSelectedGpu follows gpu_adapter name or index over hybrid iGPU primary", () => {
  const intel = {
    ...makeHardware(4, 16).gpu,
    name: "Intel Iris Xe Graphics",
    vendor: "intel" as const,
    vendor_id: 0x8086,
    vram_mb: 0,
    supports_dlss: false,
    supports_dxr11: false,
    supports_mesh_shaders: false,
  };
  const rtx3060 = {
    ...makeHardware(6, 16).gpu,
    name: "NVIDIA GeForce RTX 3060 Laptop GPU",
    vendor: "nvidia" as const,
    vendor_id: 0x10de,
    vram_mb: 6144,
    supports_dlss: true,
    supports_dxr11: true,
    supports_mesh_shaders: true,
  };
  const hybrid = {
    ...makeHardware(6, 16),
    gpu: intel,
    all_gpus: [intel, rtx3060],
  };

  assert.equal(resolveSelectedGpu(hybrid, null).name, intel.name);
  assert.equal(resolveSelectedGpu(hybrid, "RTX 3060").name, rtx3060.name);
  assert.equal(resolveSelectedGpu(hybrid, "1").name, rtx3060.name);
  assert.equal(resolveSelectedGpu(hybrid, "RTX 3060").supports_dxr11, true);
  assert.equal(resolveSelectedGpu(hybrid, "RTX 3060").supports_mesh_shaders, true);
});

test("Manual VRAM override fixes Linux APU reporting 2 GiB instead of 16 GiB BIOS pool", () => {
  const apu2gb = makeHardware(2, 32);
  const autoEst = estimateMemoryBudget({
    settings: makeSettings({ console_profile: "series-x", resolution: "1440" }),
    hardware: apu2gb,
    isWindows: false,
  });
  assert.equal(autoEst.isVramOverridden, false);
  assert.equal(autoEst.vramSeverity, "err");
  assert.equal(autoEst.showSub10GbGuidance, true);

  const overrideEst = estimateMemoryBudget({
    settings: makeSettings({
      console_profile: "series-x",
      resolution: "1440",
      vram_override_gb: 16,
    }),
    hardware: apu2gb,
    isWindows: false,
  });
  assert.equal(overrideEst.isVramOverridden, true);
  assert.equal(overrideEst.physicalVramGb, 16);
  assert.equal(overrideEst.vramSeverity, "ok");
  assert.equal(overrideEst.showSub10GbGuidance, false);
});
