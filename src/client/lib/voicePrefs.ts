export interface VoiceInputPrefs {
  primaryMicDeviceId: string;
  primaryMicLabel: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
  isDefault: boolean;
}

const VOICE_PREFS_KEY = "bldy_voice_prefs_v1";
const VOICE_PREFS_SCHEMA_VERSION = 2;

export const DEFAULT_VOICE_INPUT_PREFS: VoiceInputPrefs = {
  primaryMicDeviceId: "",
  primaryMicLabel: "",
  // Echo cancellation off by default: on macOS / AirPods WebRTC AEC aggressively
  // gates the first 300-500ms of speech and degrades natural vocal clarity.
  echoCancellation: false,
  noiseSuppression: true,
  autoGainControl: true,
};

export function loadVoiceInputPrefs(): VoiceInputPrefs {
  try {
    const raw = window.localStorage.getItem(VOICE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_VOICE_INPUT_PREFS };
    const parsed = JSON.parse(raw) as Partial<VoiceInputPrefs> & { _v?: number };
    const isV2 = parsed._v === VOICE_PREFS_SCHEMA_VERSION;
    return {
      primaryMicDeviceId:
        typeof parsed.primaryMicDeviceId === "string" ? parsed.primaryMicDeviceId : "",
      primaryMicLabel: typeof parsed.primaryMicLabel === "string" ? parsed.primaryMicLabel : "",
      echoCancellation: isV2 ? parsed.echoCancellation === true : false,
      noiseSuppression: parsed.noiseSuppression !== false,
      autoGainControl: parsed.autoGainControl !== false,
    };
  } catch {
    return { ...DEFAULT_VOICE_INPUT_PREFS };
  }
}

export function saveVoiceInputPrefs(prefs: VoiceInputPrefs): void {
  try {
    window.localStorage.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({ ...prefs, _v: VOICE_PREFS_SCHEMA_VERSION })
    );
  } catch {
    // ignore storage errors
  }
}

export async function listAudioInputDevices(): Promise<{
  devices: AudioInputDeviceOption[];
  hasLabels: boolean;
}> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return { devices: [], hasLabels: false };
  }
  const all = await navigator.mediaDevices.enumerateDevices();
  const inputs = all.filter((d) => d.kind === "audioinput");
  const hasLabels = inputs.some((d) => d.label && d.label.trim().length > 0);

  const defaultEntry = inputs.find((d) => d.deviceId === "default");
  const defaultGroupId = defaultEntry?.groupId || "";
  const defaultStrippedLabel = (defaultEntry?.label ?? "")
    .replace(/^default\s*[-\u2013\u2014:(]\s*/i, "")
    .replace(/\)$/, "")
    .trim()
    .toLowerCase();

  const seen = new Set<string>();
  const devices: AudioInputDeviceOption[] = [];
  let unnamedIdx = 1;

  for (const d of inputs) {
    if (!d.deviceId || seen.has(d.deviceId)) continue;
    seen.add(d.deviceId);
    const isVirtualDefault = d.deviceId === "default";
    const cleanLabel =
      d.label?.trim() ||
      (isVirtualDefault ? "System Default Microphone" : `Microphone ${unnamedIdx++}`);
    const matchesHardwareDefault =
      !isVirtualDefault &&
      ((Boolean(defaultGroupId) && d.groupId === defaultGroupId) ||
        (Boolean(defaultStrippedLabel) && cleanLabel.toLowerCase() === defaultStrippedLabel));
    devices.push({
      deviceId: d.deviceId,
      label: cleanLabel,
      isDefault: isVirtualDefault || matchesHardwareDefault,
    });
  }
  return { devices, hasLabels };
}

/**
 * Resolves the saved primary microphone deviceId safely against currently connected inputs.
 * Falls back to matching by label if the browser rotated deviceId, or undefined (system default)
 * if the saved external mic is currently unplugged.
 */
export async function resolvePreferredMicDeviceId(
  prefs: VoiceInputPrefs
): Promise<string | undefined> {
  if (!prefs.primaryMicDeviceId || prefs.primaryMicDeviceId === "default") {
    return undefined;
  }
  try {
    const { devices } = await listAudioInputDevices();
    if (devices.some((d) => d.deviceId === prefs.primaryMicDeviceId)) {
      return prefs.primaryMicDeviceId;
    }
    if (prefs.primaryMicLabel) {
      const byLabel = devices.find((d) => d.label === prefs.primaryMicLabel);
      if (byLabel) return byLabel.deviceId;
    }
  } catch {
    // Fallback cleanly to system default
  }
  return undefined;
}
