// Firebase AI Logic: the three ways RedactFirst runs Gemini.
//
// 1. detector   ONLY_ON_DEVICE   Gemini Nano finds PII. Raw text never has a
//                                cloud fallback: if Nano is missing we use the
//                                local rule engine instead, never the cloud.
// 2. hybrid     PREFER_ON_DEVICE light tasks (triage, summary) on the REDACTED
//                                text: Nano when present, cloud Gemini otherwise.
// 3. cloud      ONLY_IN_CLOUD    heavy reasoning (reply, action items) on the
//                                REDACTED text only.
import { getGenerativeModel, InferenceMode, InferenceSource, Schema, ThinkingLevel } from "firebase/ai";
import { ai } from "./firebase.js";
import { ENTITY_TYPES } from "./core/detectors.js";
import { buildDetectPrompt, buildTaskPrompt } from "./core/config.js";
import { parseEntityJson } from "./core/engine.js";

const LANG = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

const entitySchema = Schema.object({
  properties: {
    entities: Schema.array({
      items: Schema.object({
        properties: {
          text: Schema.string(),
          type: Schema.enumString({ enum: ENTITY_TYPES }),
        },
      }),
    }),
  },
});

const MODES = {
  prefer_on_device: InferenceMode.PREFER_ON_DEVICE,
  only_on_device: InferenceMode.ONLY_ON_DEVICE,
  prefer_in_cloud: InferenceMode.PREFER_IN_CLOUD,
  only_in_cloud: InferenceMode.ONLY_IN_CLOUD,
};

const cache = new Map();
let downloadStarted = false;

/** Status of Chrome's built-in Gemini Nano (Prompt API). */
export async function nanoAvailability() {
  if (typeof globalThis.LanguageModel === "undefined") return "unsupported";
  try {
    return await globalThis.LanguageModel.availability(LANG);
  } catch {
    return "unavailable";
  }
}

function detectorModel() {
  if (!cache.has("detector")) {
    cache.set(
      "detector",
      getGenerativeModel(ai, {
        mode: InferenceMode.ONLY_ON_DEVICE,
        onDeviceParams: {
          createOptions: { ...LANG, temperature: 0.1, topK: 1 },
          promptOptions: { responseConstraint: entitySchema },
        },
      }),
    );
  }
  return cache.get("detector");
}

function taskModel(mode, cloudModel, thinkingLevel) {
  const key = `${mode}|${cloudModel}|${thinkingLevel ?? ""}`;
  const generationConfig = { temperature: 0.4, maxOutputTokens: 2048 };
  if (thinkingLevel && ThinkingLevel?.[thinkingLevel]) generationConfig.thinkingConfig = { thinkingLevel: ThinkingLevel[thinkingLevel] };
  if (!cache.has(key)) {
    cache.set(
      key,
      getGenerativeModel(ai, {
        mode: MODES[mode] ?? InferenceMode.ONLY_IN_CLOUD,
        inCloudParams: { model: cloudModel, generationConfig },
        onDeviceParams: { createOptions: { ...LANG, temperature: 0.4, topK: 3 } },
      },
      // A busy cloud model should not stall the user: give up after 25 s and
      // let runTask retry on the lighter fallback model.
      { timeout: 25000 }),
    );
  }
  return cache.get(key);
}

/**
 * Must run inside a user gesture (button click): Chrome requires user
 * activation to create / download the on-device model.
 */
export function warmUpOnDevice(onProgress, fallbackCloudModel = "gemini-3.5-flash-lite") {
  const models = [detectorModel(), taskModel("prefer_on_device", fallbackCloudModel)];
  const jobs = models.map((m) =>
    typeof m.initializeDeviceModel === "function"
      ? m.initializeDeviceModel((p) => onProgress?.(p)).catch((e) => console.warn("initializeDeviceModel", e))
      : Promise.resolve(),
  );
  downloadStarted = true;
  return Promise.all(jobs);
}

export function hasStartedDownload() {
  return downloadStarted;
}

/** Step 1: on-device PII detection with Gemini Nano. Throws if Nano is unavailable. */
export async function detectOnDevice(text, promptTemplate) {
  const t0 = performance.now();
  const result = await detectorModel().generateContent(buildDetectPrompt(promptTemplate, text));
  const ms = Math.round(performance.now() - t0);
  const source = result.response.inferenceSource;
  if (source && source !== InferenceSource.ON_DEVICE) {
    // Defence in depth: ONLY_ON_DEVICE must never report a cloud call.
    throw new Error("Detector did not run on-device; refusing to continue.");
  }
  return { entities: parseEntityJson(result.response.text()), ms, raw: result.response.text() };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not answer within ${ms / 1000}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Step 2: run a task on the redacted payload with the routed inference mode. */
export async function runTask({ redacted, taskPrompt, mode, cloudModel, fallbackCloudModel, thinkingLevel }) {
  const prompt = buildTaskPrompt(taskPrompt, redacted);
  const attempt = async (modelName, thinking) => {
    const t0 = performance.now();
    const result = await withTimeout(taskModel(mode, modelName, thinking).generateContent(prompt), 30000, modelName);
    return {
      text: result.response.text(),
      ms: Math.round(performance.now() - t0),
      inferenceSource: result.response.inferenceSource ?? (mode === "only_in_cloud" ? InferenceSource.IN_CLOUD : "unknown"),
      model: modelName,
      sentChars: prompt.length,
    };
  };
  try {
    return mode === "prefer_on_device"
      ? await attempt(fallbackCloudModel)
      : await attempt(cloudModel, thinkingLevel);
  } catch (e) {
    // Quota or model-availability issues on the primary cloud model: retry once on the lighter model.
    if (cloudModel !== fallbackCloudModel && mode !== "prefer_on_device") {
      console.warn("Primary cloud model failed, retrying on fallback", e);
      const r = await attempt(fallbackCloudModel);
      return { ...r, note: `fell back from ${cloudModel}` };
    }
    throw e;
  }
}

export { InferenceSource };
