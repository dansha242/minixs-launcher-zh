import type { GpuAdapterInfo, HardwareInfo, LaunchSettings } from "../types/launcher";

export type BudgetSeverity = "ok" | "warn" | "err";
export type ResolutionBucket = "720p" | "900p" | "1080p" | "1440p" | "4k";

export interface MemoryEstimateInput {
  settings: LaunchSettings;
  hardware: HardwareInfo;
  isWindows?: boolean;
  /** Active MiniXS build version tag (e.g. "v2.2.0-rc.3" vs "v2.1.2"). Defaults to v2.2.0+ Moonshot v3/v4 calibration when omitted. */
  buildVersion?: string | null;
  /** Optional physical display height in pixels used to refine "native" resolution estimates. */
  desktopHeight?: number;
}

export interface VramBreakdown {
  baseGb: number;
  hwRtGb: number;
  frameGenGb: number;
  nativeUpscalerOffGb: number;
  streamBudgetDeltaGb: number;
  autoStreamBudgetMb: number;
}

export interface MemoryEstimate {
  consoleProfile: "series-s" | "series-x";
  resolutionBucket: ResolutionBucket;
  isHighRes: boolean;
  gpuName: string;
  physicalVramGb: number;
  isVramOverridden: boolean;
  usableVramGb: number;
  usableRatio: number;
  estimatedVramGb: number;
  vramPercentOfUsable: number;
  vramPercentOfPhysical: number;
  usableCapPercentOfPhysical: number;
  vramSeverity: BudgetSeverity;
  vramStatusLabel: string;
  vramShortLabel: string;
  vramBreakdown: VramBreakdown;
  showSub10GbGuidance: boolean;
  sub10GbGuidanceText: string;

  physicalRamGb: number;
  estimatedRamGb: number;
  estimatedCommitGb: number;
  ramPercentOfPhysical: number;
  ramSeverity: BudgetSeverity;
  ramStatusLabel: string;
  ramShortLabel: string;
}

export const SUB_10GB_VRAM_GUIDANCE =
  "GPUs under 10 GB VRAM have ~6.5–6.8 GB usable on Windows. Stick to Xbox Series S (1080p) for smooth gameplay — Series X / 1440p / 4K works best on 10–12+ GB cards.";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function resolveSelectedGpu(
  hardware: HardwareInfo,
  gpuAdapter: string | null
): GpuAdapterInfo {
  const filter = (gpuAdapter ?? "").trim().toLowerCase();
  if (filter && Array.isArray(hardware.all_gpus) && hardware.all_gpus.length > 0) {
    const idx = Number.parseInt(filter, 10);
    if (/^\d+$/.test(filter) && Number.isFinite(idx) && idx >= 0 && idx < hardware.all_gpus.length) {
      return hardware.all_gpus[idx];
    }
    const matched = hardware.all_gpus.find((g) => g.name.toLowerCase().includes(filter));
    if (matched) return matched;
  }
  return hardware.gpu;
}

function resolveResolutionBucket(
  consoleProfile: "series-s" | "series-x",
  settings: LaunchSettings,
  desktopHeight?: number
): ResolutionBucket {
  if (consoleProfile === "series-s") {
    const raw = (settings.series_s_res ?? "1080").trim().toLowerCase();
    switch (raw) {
      case "540":
      case "626":
      case "720":
      case "720p":
        return "720p";
      case "900":
      case "900p":
        return "900p";
      case "1440":
      case "1440p":
      case "1080to1440":
        return "1440p";
      case "4k":
      case "2160":
      case "2160p":
        return "1440p";
      case "native":
        if (desktopHeight != null && desktopHeight >= 1440) {
          return "1440p";
        }
        return "1080p";
      default:
        return "1080p";
    }
  }

  const raw = (settings.resolution ?? "1440").trim().toLowerCase();
  switch (raw) {
    case "720":
    case "720p":
      return "1080p";
    case "900":
    case "900p":
      return "1080p";
    case "1080":
    case "1080p":
      return "1080p";
    case "1080to1440":
    case "1440":
    case "1440p":
      return "1440p";
    case "4k":
    case "2160":
    case "2160p":
      return "4k";
    case "native":
      if (desktopHeight != null && desktopHeight > 0 && desktopHeight < 1440) {
        return "1080p";
      }
      if (desktopHeight != null && desktopHeight >= 1440 && desktopHeight < 2160) {
        return "1440p";
      }
      return "4k";
    default:
      return "1440p";
  }
}

function isMoonshotV22Build(version?: string | null): boolean {
  const raw = (version ?? "").trim().toLowerCase();
  if (!raw || raw === "local" || raw.startsWith("source") || raw === "dev") {
    return true;
  }
  const head = raw.replace(/^v/, "").split(/[-+]/)[0] ?? "";
  const parts = head.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return true;
  }
  const major = parts[0];
  const minor = parts[1];
  if (major >= 2000) return false; // Legacy CalVer v1 / early builds
  if (major !== 2) return major > 2;
  return minor >= 2;
}

/**
 * Empirically calibrated VRAM & System RAM / Commit estimator:
 * - MiniXS v2.2.0+ (Moonshot v3/v4): calibrated against measured RTX 4060 Ti / 3070 8 GB telemetry
 *   (Series S 1080p RT-ON ~6.0-6.2 GB VRAM / ~8.2 GB RAM / ~19.2 GB commit;
 *    Series X 1440p RT-OFF ~6.6-6.7 GB VRAM / ~7.4 GB RAM / ~21.0 GB commit;
 *    Series X 4K RT-ON ~6.7-6.8 GB VRAM / ~9.7 GB RAM / ~19.5 GB commit).
 * - Legacy pre-2.2 builds (v2.1.x): preserves v2.1.1-rc.8 empirical model.
 */
export function estimateMemoryBudget({
  settings,
  hardware,
  isWindows = true,
  buildVersion,
  desktopHeight,
}: MemoryEstimateInput): MemoryEstimate {
  const gpu = resolveSelectedGpu(hardware, settings.gpu_adapter);
  const consoleProfile: "series-s" | "series-x" =
    settings.console_profile === "series-x" ? "series-x" : "series-s";
  const resolutionBucket = resolveResolutionBucket(consoleProfile, settings, desktopHeight);
  const isHighRes = resolutionBucket === "1440p" || resolutionBucket === "4k";
  const isMoonshot = isMoonshotV22Build(buildVersion);

  const manualVramGb =
    typeof settings.vram_override_gb === "number" &&
    Number.isFinite(settings.vram_override_gb) &&
    settings.vram_override_gb > 0
      ? clamp(Math.round(settings.vram_override_gb), 2, 64)
      : null;
  const isVramOverridden = manualVramGb != null;
  const physicalVramGb =
    manualVramGb != null ? manualVramGb : gpu.vram_mb > 0 ? round2(gpu.vram_mb / 1024) : 8.0;
  const usableRatio = isMoonshot
    ? isWindows
      ? 0.88
      : 0.9
    : isWindows
    ? 0.84
    : 0.88;
  const usableOffset = isMoonshot ? 0.05 : isWindows ? 0.15 : 0.1;
  const usableVramGb = round2(Math.max(1.5, physicalVramGb * usableRatio - usableOffset));

  // Base VRAM footprint (GB)
  let baseGb: number;
  if (isMoonshot) {
    if (consoleProfile === "series-s") {
      if (resolutionBucket === "720p" || resolutionBucket === "900p") {
        baseGb = 4.9;
      } else if (resolutionBucket === "1440p" || resolutionBucket === "4k") {
        baseGb = 6.05;
      } else {
        baseGb = 5.65;
      }
    } else {
      if (resolutionBucket === "1080p") {
        baseGb = 6.1;
      } else if (resolutionBucket === "4k") {
        baseGb = 6.75;
      } else {
        baseGb = 6.65;
      }
    }
  } else if (consoleProfile === "series-s") {
    if (resolutionBucket === "720p" || resolutionBucket === "900p") {
      baseGb = 4.6;
    } else if (resolutionBucket === "1440p" || resolutionBucket === "4k") {
      baseGb = 5.8;
    } else {
      baseGb = 5.2;
    }
  } else {
    if (resolutionBucket === "1080p") {
      baseGb = 5.8;
    } else if (resolutionBucket === "4k") {
      baseGb = 6.8;
    } else {
      baseGb = 6.4;
    }
  }

  // Hardware RT (DXR 1.1) modifier
  const isHwRt = settings.ray_tracing_mode === "hw";
  const hwRtGb = isHwRt
    ? isMoonshot
      ? isHighRes
        ? 0.55
        : 0.45
      : isHighRes
      ? 0.8
      : 0.55
    : 0;

  // Frame Generation modifier (2x / 3x / 4x / auto across DLSS, FSR, XeSS)
  const fgRaw = (settings.frame_gen ?? "off").trim().toLowerCase();
  const isFrameGenOn = fgRaw !== "" && fgRaw !== "off";
  const frameGenGb = isFrameGenOn
    ? isMoonshot
      ? isHighRes
        ? 1.45
        : 1.15
      : isHighRes
      ? 1.7
      : 1.3
    : 0;

  // Upscaler Off (Native) modifier
  const upscalerRaw = (settings.upscaler ?? "dlss").trim().toLowerCase();
  const isUpscalerOff =
    upscalerRaw === "off" ||
    (upscalerRaw === "dlss" && (settings.dlss_mode ?? "").trim().toLowerCase() === "off");
  const nativeUpscalerOffGb = isUpscalerOff
    ? isMoonshot
      ? isHighRes
        ? 0.55
        : 0.35
      : isHighRes
      ? 0.6
      : 0.35
    : 0;

  // Manual Stream Budget delta from Auto Stream Budget target
  const autoStreamBudgetMb = consoleProfile === "series-x" && physicalVramGb >= 10 ? 3072 : 2400;
  const manualBudgetMb =
    typeof settings.stream_budget_mb === "number" &&
    Number.isFinite(settings.stream_budget_mb) &&
    settings.stream_budget_mb > 0
      ? settings.stream_budget_mb
      : null;
  const streamBudgetDeltaGb =
    manualBudgetMb != null
      ? round2(((manualBudgetMb - autoStreamBudgetMb) / 1024) * 0.85)
      : 0;

  // On Moonshot v3/v4 (v2.2.0+), the live DXGI Auto Stream Budget governor trims streaming textures
  // on 8 GB cards when running Series X + HW-RT without a manual budget override (keeping 4K RT-ON
  // near ~6.75 GB unless Frame Gen or Native Upscaler Off pushes past budget).
  const autoGovernorTrimGb =
    isMoonshot &&
    manualBudgetMb == null &&
    physicalVramGb <= 8.5 &&
    consoleProfile === "series-x" &&
    isHwRt
      ? -0.55
      : 0;

  const estimatedVramGb = round2(
    Math.max(
      2.0,
      baseGb +
        hwRtGb +
        frameGenGb +
        nativeUpscalerOffGb +
        streamBudgetDeltaGb +
        autoGovernorTrimGb
    )
  );

  const vramRatio = estimatedVramGb / usableVramGb;
  const vramPercentOfUsable = Math.round(vramRatio * 100);
  const vramPercentOfPhysical = clamp(round2((estimatedVramGb / physicalVramGb) * 100), 0, 100);
  const usableCapPercentOfPhysical = clamp(round2((usableVramGb / physicalVramGb) * 100), 10, 96);

  const overBudgetThreshold = isMoonshot ? 1.0 : 0.98;
  let vramSeverity: BudgetSeverity;
  let vramStatusLabel: string;
  let vramShortLabel: string;
  if (vramRatio <= 0.85) {
    vramSeverity = "ok";
    vramStatusLabel = "Comfortable";
    vramShortLabel = "Comfortable";
  } else if (vramRatio <= overBudgetThreshold) {
    vramSeverity = "warn";
    vramStatusLabel = "Tight — close background apps/browsers";
    vramShortLabel = "Tight";
  } else {
    vramSeverity = "err";
    vramStatusLabel = "Over DXGI VRAM budget — expect spill/stutter or crashes";
    vramShortLabel = "Over VRAM budget";
  }

  const showSub10GbGuidance =
    physicalVramGb < 10 &&
    (consoleProfile === "series-x" || isHighRes || estimatedVramGb > usableVramGb);

  // System RAM & Windows commit footprint
  const physicalRamGb =
    hardware.system_ram_mb > 0 ? Math.max(4, Math.round(hardware.system_ram_mb / 1024)) : 16;

  let estimatedRamGb: number;
  let estimatedCommitGb: number;
  if (isMoonshot) {
    if (consoleProfile === "series-s") {
      if (resolutionBucket === "720p" || resolutionBucket === "900p") {
        estimatedRamGb = 7.2;
        estimatedCommitGb = 18.5;
      } else if (resolutionBucket === "1440p" || resolutionBucket === "4k") {
        estimatedRamGb = 8.4;
        estimatedCommitGb = 19.8;
      } else {
        estimatedRamGb = isHwRt ? 8.2 : 7.6;
        estimatedCommitGb = 19.2;
      }
    } else if (resolutionBucket === "4k") {
      estimatedRamGb = isHwRt ? 9.7 : 9.2;
      estimatedCommitGb = 19.5;
    } else if (resolutionBucket === "1440p") {
      estimatedRamGb = isHwRt ? 8.6 : 7.4;
      estimatedCommitGb = 21.0;
    } else {
      estimatedRamGb = isHwRt ? 8.2 : 7.6;
      estimatedCommitGb = 19.5;
    }
  } else if (consoleProfile === "series-s") {
    if (resolutionBucket === "720p" || resolutionBucket === "900p") {
      estimatedRamGb = 9.5;
      estimatedCommitGb = 18.5;
    } else if (resolutionBucket === "1440p" || resolutionBucket === "4k") {
      estimatedRamGb = 10.5;
      estimatedCommitGb = 20.0;
    } else {
      estimatedRamGb = 10.0;
      estimatedCommitGb = 19.2;
    }
  } else {
    if (resolutionBucket === "1080p") {
      estimatedRamGb = 11.0;
      estimatedCommitGb = 21.0;
    } else if (resolutionBucket === "4k") {
      estimatedRamGb = 13.0;
      estimatedCommitGb = 24.0;
    } else {
      estimatedRamGb = 12.0;
      estimatedCommitGb = 22.5;
    }
  }

  const ramPercentOfPhysical = clamp(round2((estimatedRamGb / physicalRamGb) * 100), 0, 100);

  let ramSeverity: BudgetSeverity;
  let ramStatusLabel: string;
  let ramShortLabel: string;
  if (physicalRamGb >= 30) {
    ramSeverity = "ok";
    ramStatusLabel = "Comfortable";
    ramShortLabel = "Comfortable";
  } else if (physicalRamGb >= 14.5) {
    ramSeverity = "warn";
    ramStatusLabel = "Tight — keep 20–30 GB free on C:\\ with System Managed pagefile";
    ramShortLabel = "Tight (16 GB)";
  } else {
    ramSeverity = "err";
    ramStatusLabel = "Below 16 GB minimum — high risk of MXS-101 commit crashes";
    ramShortLabel = "Below 16 GB min";
  }

  return {
    consoleProfile,
    resolutionBucket,
    isHighRes,
    gpuName: gpu.name || "Detected GPU",
    physicalVramGb,
    isVramOverridden,
    usableVramGb,
    usableRatio,
    estimatedVramGb,
    vramPercentOfUsable,
    vramPercentOfPhysical,
    usableCapPercentOfPhysical,
    vramSeverity,
    vramStatusLabel,
    vramShortLabel,
    vramBreakdown: {
      baseGb,
      hwRtGb,
      frameGenGb,
      nativeUpscalerOffGb,
      streamBudgetDeltaGb,
      autoStreamBudgetMb,
    },
    showSub10GbGuidance,
    sub10GbGuidanceText: SUB_10GB_VRAM_GUIDANCE,
    physicalRamGb,
    estimatedRamGb,
    estimatedCommitGb,
    ramPercentOfPhysical,
    ramSeverity,
    ramStatusLabel,
    ramShortLabel,
  };
}
