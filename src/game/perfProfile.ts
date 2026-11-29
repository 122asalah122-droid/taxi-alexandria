// Adaptive Hardware & Memory Performance Profile for all Mobile CPUs, GPUs & RAM tiers

export type GraphicsModeSetting = 'auto' | 'ultra_low' | 'balanced' | 'high';
export type ResolvedPerfTier = 'ultra_low' | 'balanced' | 'high';

export interface PerformanceProfile {
  tier: ResolvedPerfTier;
  isMobileDevice: boolean;
  isSoftwareGl: boolean;
  deviceMemoryGb: number;
  cpuCores: number;
  pixelRatioCap: number;
  minDynamicPixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  usePbrEnvMap: boolean;
  useDynamicSpotLight: boolean;
  useNightPointLight: boolean;
  useSeaWaveShader: boolean;
  seaWidthSegs: number;
  seaZSegsMax: number;
  cameraFar: number;
  fogScale: number;
  facadeVariantsCount: number;
  includeBalconies: boolean;
  includeCafeTables: boolean;
  cafeTableStride: number;
  includeAwningBulbs: boolean;
  staticPedStep: number;
  maxTrafficCount: number;
  waveCrestCount: number;
  hudUpdateIntervalSec: number;
  precompileShaders: boolean;
  maxAnisotropy: number;
  textureScale: number;
  useLiveMirror: boolean;
}

interface HardwareProbeResult {
  isSoftwareGl: boolean;
  isWeakMobileGpu: boolean;
  maxTextureSize: number;
}

let cachedProbe: HardwareProbeResult | null = null;

export function probeWebGLHardware(): HardwareProbeResult {
  if (cachedProbe) return cachedProbe;

  if (typeof document === 'undefined') {
    cachedProbe = { isSoftwareGl: false, isWeakMobileGpu: false, maxTextureSize: 4096 };
    return cachedProbe;
  }

  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2', { powerPreference: 'default', failIfMajorPerformanceCaveat: false }) as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl', { powerPreference: 'default', failIfMajorPerformanceCaveat: false }) as WebGLRenderingContext | null);

    if (!gl) {
      cachedProbe = { isSoftwareGl: true, isWeakMobileGpu: true, maxTextureSize: 2048 };
      return cachedProbe;
    }

    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096;

    gl.getExtension('WEBGL_lose_context')?.loseContext();

    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    const isWeakMobileGpu =
      isSoftwareGl ||
      /Mali-4\d\d|Mali-T[678]\d\d|Mali-G31|Mali-G51|Mali-G52|Mali-G57|Adreno.*(3\d\d|4\d\d|50\d|51\d|610|612)|PowerVR|IMG|Tegra|Vivante|VideoCore|GC\d000|Spreadtrum|Unisoc|Intel\(R\) HD Graphics [2345]/i.test(
        gpu,
      );

    cachedProbe = { isSoftwareGl, isWeakMobileGpu, maxTextureSize };
    return cachedProbe;
  } catch {
    cachedProbe = { isSoftwareGl: true, isWeakMobileGpu: true, maxTextureSize: 2048 };
    return cachedProbe;
  }
}

export function detectIsMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    Boolean(window.matchMedia?.('(pointer: coarse)').matches) ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  );
}

export function getPerformanceProfile(
  userSetting: GraphicsModeSetting = 'auto',
  legacyQuality?: 'high' | 'medium' | 'low',
): PerformanceProfile {
  const isMobileDevice = detectIsMobileDevice();
  const probe = probeWebGLHardware();
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const deviceMemoryGb = Number(nav?.deviceMemory) || (isMobileDevice ? 3 : 8);
  const cpuCores = Number(nav?.hardwareConcurrency) || (isMobileDevice ? 4 : 8);

  let tier: ResolvedPerfTier;

  if (userSetting === 'ultra_low') {
    tier = 'ultra_low';
  } else if (userSetting === 'balanced') {
    tier = 'balanced';
  } else if (userSetting === 'high') {
    tier = probe.isSoftwareGl ? 'ultra_low' : 'high';
  } else {
    // Smart Auto-Detection for all Android/iOS CPUs, GPUs & RAM capacities
    if (legacyQuality === 'low' || probe.isSoftwareGl) {
      tier = 'ultra_low';
    } else if (isMobileDevice) {
      const isLowRam = deviceMemoryGb <= 3;
      const isWeakCpu = cpuCores <= 4;
      const isSmallVram = probe.maxTextureSize <= 4096;
      if (isLowRam || isWeakCpu || probe.isWeakMobileGpu || isSmallVram) {
        tier = 'ultra_low';
      } else {
        tier = 'balanced';
      }
    } else if (legacyQuality === 'medium' || deviceMemoryGb <= 4 || cpuCores <= 4 || probe.isWeakMobileGpu) {
      tier = 'balanced';
    } else {
      tier = 'high';
    }
  }

  if (tier === 'ultra_low') {
    return {
      tier,
      isMobileDevice,
      isSoftwareGl: probe.isSoftwareGl,
      deviceMemoryGb,
      cpuCores,
      pixelRatioCap: probe.isSoftwareGl ? 1 : 0.72,
      minDynamicPixelRatio: 0.55,
      antialias: false,
      shadows: false,
      shadowMapSize: 256,
      usePbrEnvMap: false,
      useDynamicSpotLight: false,
      useNightPointLight: false,
      useSeaWaveShader: false,
      seaWidthSegs: 6,
      seaZSegsMax: 110,
      cameraFar: 185,
      fogScale: 1.55,
      facadeVariantsCount: 4,
      includeBalconies: false,
      includeCafeTables: false,
      cafeTableStride: 3,
      includeAwningBulbs: false,
      staticPedStep: 115,
      maxTrafficCount: 8,
      waveCrestCount: 0,
      hudUpdateIntervalSec: 0.24,
      precompileShaders: false,
      maxAnisotropy: 1,
      textureScale: 0.5,
      useLiveMirror: false,
    };
  }

  if (tier === 'balanced') {
    return {
      tier,
      isMobileDevice,
      isSoftwareGl: probe.isSoftwareGl,
      deviceMemoryGb,
      cpuCores,
      pixelRatioCap: isMobileDevice ? 0.92 : 1.15,
      minDynamicPixelRatio: 0.68,
      antialias: false,
      shadows: false,
      shadowMapSize: 512,
      usePbrEnvMap: false,
      useDynamicSpotLight: false,
      useNightPointLight: true,
      useSeaWaveShader: false,
      seaWidthSegs: 12,
      seaZSegsMax: 210,
      cameraFar: 250,
      fogScale: 1.22,
      facadeVariantsCount: 6,
      includeBalconies: false,
      includeCafeTables: true,
      cafeTableStride: 2,
      includeAwningBulbs: false,
      staticPedStep: 72,
      maxTrafficCount: 11,
      waveCrestCount: 6,
      hudUpdateIntervalSec: 0.18,
      precompileShaders: false,
      maxAnisotropy: 1,
      textureScale: 0.75,
      useLiveMirror: false,
    };
  }

  return {
    tier: 'high',
    isMobileDevice,
    isSoftwareGl: probe.isSoftwareGl,
    deviceMemoryGb,
    cpuCores,
    pixelRatioCap: isMobileDevice ? 1.1 : Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.5),
    minDynamicPixelRatio: 0.8,
    antialias: !isMobileDevice,
    shadows: !isMobileDevice,
    shadowMapSize: 1024,
    usePbrEnvMap: !isMobileDevice,
    useDynamicSpotLight: !isMobileDevice,
    useNightPointLight: true,
    useSeaWaveShader: true,
    seaWidthSegs: isMobileDevice ? 18 : 64,
    seaZSegsMax: isMobileDevice ? 300 : 620,
    cameraFar: isMobileDevice ? 310 : 460,
    fogScale: 1.0,
    facadeVariantsCount: 12,
    includeBalconies: !isMobileDevice,
    includeCafeTables: true,
    cafeTableStride: 1,
    includeAwningBulbs: !isMobileDevice,
    staticPedStep: isMobileDevice ? 56 : 28,
    maxTrafficCount: isMobileDevice ? 13 : 24,
    waveCrestCount: isMobileDevice ? 8 : 28,
    hudUpdateIntervalSec: isMobileDevice ? 0.16 : 0.08,
    precompileShaders: !isMobileDevice,
    maxAnisotropy: isMobileDevice ? 1 : 4,
    textureScale: 1,
    useLiveMirror: !isMobileDevice,
  };
}
