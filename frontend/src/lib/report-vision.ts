// Reads a citizen's hazard photo with Gemini and proposes the report fields.
// The model may only describe what is visible; it says so when the photo shows no tree
// or when it cannot tell, and the citizen reviews every suggested field before submitting.
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";

export const HAZARD_CATEGORIES = [
  "FALLING_BRANCH", "TRUNK_DECAY_FUNGUS", "ROOT_EXCAVATION_DAMAGE", "PEST_INFESTATION",
  "OVERHANGING_POWERLINE", "DEAD_TREE_HAZARD", "OTHER",
] as const;
export const URGENCY_LEVELS = ["LOW", "MODERATE", "HIGH", "EMERGENCY"] as const;

export interface PhotoAnalysis {
  shows_tree: boolean;
  hazard_category: (typeof HAZARD_CATEGORIES)[number];
  urgency_level: (typeof URGENCY_LEVELS)[number];
  description: string;
  species: string;
  location_clue: string;
  confidence: "LOW" | "MEDIUM" | "HIGH";
  model: string;
}

const RULES = `You review a photo a resident attached to a street-tree hazard report for the Bengaluru municipal forestry department.
Describe only what is visible in the photo. Never invent a location, measurements, dates, people, vehicles or damage you cannot see.
- shows_tree: false if the photo does not show a tree or part of one (then use OTHER, LOW, and explain briefly in description).
- hazard_category, pick the closest:
  FALLING_BRANCH = broken, split or hanging branch, or fallen limb;
  TRUNK_DECAY_FUNGUS = bracket fungus, mushrooms at the base, cavities, rot or oozing on the trunk;
  ROOT_EXCAVATION_DAMAGE = exposed or cut roots, heaved pavement, digging near roots;
  PEST_INFESTATION = bore holes, sawdust/frass, insects, webs, galls, leaves eaten or spotted by pests;
  OVERHANGING_POWERLINE = branches touching or near overhead wires;
  DEAD_TREE_HAZARD = dead, leafless or severely leaning tree;
  OTHER = anything else, or a healthy tree with no visible hazard.
- urgency_level: EMERGENCY only for an imminent fall onto a road, people or live wires; HIGH for large damage near traffic or wires; MODERATE for visible damage without immediate danger; LOW for minor or no visible hazard.
- description: 1 to 3 plain sentences a resident could have written, about what the photo shows.
- species: common name only if you can clearly identify it (e.g. Rain Tree, Gulmohar, Neem); otherwise an empty string.
- location_clue: street name, shop signboard, bus stop, metro station, or recognizable landmark text clearly visible in the photo (e.g. "MG Road, Bengaluru" or "Lalbagh West Gate"); otherwise an empty string. Never guess a location that is not visibly shown.
- confidence: how sure you are of the category.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    shows_tree: { type: "BOOLEAN" },
    hazard_category: { type: "STRING", enum: [...HAZARD_CATEGORIES] },
    urgency_level: { type: "STRING", enum: [...URGENCY_LEVELS] },
    description: { type: "STRING" },
    species: { type: "STRING" },
    location_clue: { type: "STRING" },
    confidence: { type: "STRING", enum: ["LOW", "MEDIUM", "HIGH"] },
  },
  required: ["shows_tree", "hazard_category", "urgency_level", "description", "species", "location_clue", "confidence"],
};

export async function analyzeHazardPhoto(bytes: Buffer, mime: string): Promise<PhotoAnalysis> {
  const { parsed, model } = await askGemini(bytes, mime, RULES, SCHEMA, "Fill in the report fields for this photo.");
  if (!HAZARD_CATEGORIES.includes(parsed.hazard_category) || !URGENCY_LEVELS.includes(parsed.urgency_level)) {
    throw new Error("Gemini returned no usable answer for this photo.");
  }
  return {
    shows_tree: Boolean(parsed.shows_tree),
    hazard_category: parsed.hazard_category,
    urgency_level: parsed.urgency_level,
    description: String(parsed.description ?? "").trim().slice(0, 600),
    species: String(parsed.species ?? "").trim().slice(0, 80),
    location_clue: String(parsed.location_clue ?? "").trim().slice(0, 120),
    confidence: ["LOW", "MEDIUM", "HIGH"].includes(parsed.confidence) ? parsed.confidence : "LOW",
    model,
  };
}

export type AffectedTreePart = "leaf" | "bark" | "trunk" | "root" | "canopy" | "whole_tree" | "none";
export const AFFECTED_PARTS: AffectedTreePart[] = ["leaf", "bark", "trunk", "root", "canopy", "whole_tree", "none"];

export interface TreeVisionDiagnosis {
  shows_tree: boolean;
  symptomatic: boolean;
  affected_part: AffectedTreePart;
  likely_disease: string;
  visual_findings: string;
  severity: "LOW" | "MODERATE" | "HIGH" | "CRITICAL";
  confidence: "LOW" | "MEDIUM" | "HIGH";
  recommended_action: string;
  model: string;
}

export interface SymptomCheck {
  symptomatic: boolean;
  symptoms: string;
  model: string;
  diagnosis?: TreeVisionDiagnosis;
}

const DIAGNOSIS_RULES = `You are a plant pathologist and urban forestry visual diagnostics engine inspecting a tree photo.
Analyze the entire image carefully (leaves, bark, trunk, root flare, canopy, fungi, lesions, oozing, cracks, cavities, pests, or structural failure):
- shows_tree: false only if the photo does not show a tree, foliage, bark, trunk, roots, or tree pest.
- symptomatic: true if you see ANY sign of disease, decay, physiological stress, structural damage, or pests (e.g. leaf spots, blight, chlorosis/yellowing, wilting, dieback, rot, trunk cavities, cankers, oozing sap/slime flux, cracked/peeling diseased bark, bracket fungus/mushrooms, powdery mildew, galls, bore holes, frass, or insects like borers/aphids/scale/caterpillars). False only when the visible tree looks genuinely healthy.
- affected_part: pick the primary tree part showing the issue ("trunk", "bark", "leaf", "root", "canopy", "whole_tree"), or "none" if healthy / not a tree.
- likely_disease: give the most specific condition/disease name supported by visual evidence (e.g. "Ganoderma Root & Butt Rot", "Bacterial Wetwood / Slime Flux", "Powdery Mildew", "Anthracnose Leaf Blight", "Sooty Mold", "Leaf Rust", "Bark Canker / Stem Decay", "Stem Borer Infestation", "Iron Chlorosis", "Structural Split / Root Heave"), or "No visible disease" if healthy, or "Not a tree specimen" if shows_tree is false.
- visual_findings: 1 to 2 clear sentences describing exactly what is visible and where, e.g. "Tree with visible issue in trunk: dark wet sap oozing from vertical bark cracks near the lower stem, consistent with Bacterial Wetwood / Slime Flux." Always describe what is actually in the photo.
- severity: CRITICAL for severe decay/bracket fungus/structural collapse risk, HIGH for active spreading disease/canker/heavy infestation, MODERATE for localized lesions/spots/early symptoms, LOW for minor cosmetic blemishes or healthy trees.
- confidence: HIGH when visual symptoms are unmistakable, MEDIUM when suggestive, LOW when image is blurry/ambiguous or non-tree.
- recommended_action: 1 short actionable sentence for the field arborist or inspector.`;

const DIAGNOSIS_SCHEMA = {
  type: "OBJECT",
  properties: {
    shows_tree: { type: "BOOLEAN" },
    symptomatic: { type: "BOOLEAN" },
    affected_part: { type: "STRING", enum: [...AFFECTED_PARTS] },
    likely_disease: { type: "STRING" },
    visual_findings: { type: "STRING" },
    severity: { type: "STRING", enum: ["LOW", "MODERATE", "HIGH", "CRITICAL"] },
    confidence: { type: "STRING", enum: ["LOW", "MEDIUM", "HIGH"] },
    recommended_action: { type: "STRING" },
  },
  required: ["shows_tree", "symptomatic", "affected_part", "likely_disease", "visual_findings", "severity", "confidence", "recommended_action"],
};

/** Full Gemini Vision image-processing diagnosis for similarity search (works even with 0 DB matches). */
export async function diagnoseTreeImage(bytes: Buffer, mime: string): Promise<TreeVisionDiagnosis> {
  const { parsed, model } = await askGemini(
    bytes,
    mime,
    DIAGNOSIS_RULES,
    DIAGNOSIS_SCHEMA,
    "Inspect this tree image and diagnose any visible disease, pest, or structural issue by tree part."
  );
  const part = AFFECTED_PARTS.includes(parsed.affected_part) ? parsed.affected_part : "none";
  const severity = ["LOW", "MODERATE", "HIGH", "CRITICAL"].includes(parsed.severity) ? parsed.severity : "MODERATE";
  const confidence = ["LOW", "MEDIUM", "HIGH"].includes(parsed.confidence) ? parsed.confidence : "LOW";
  return {
    shows_tree: Boolean(parsed.shows_tree),
    symptomatic: Boolean(parsed.symptomatic),
    affected_part: part,
    likely_disease: String(parsed.likely_disease ?? "Unknown condition").trim().slice(0, 120),
    visual_findings: String(parsed.visual_findings ?? "").trim().slice(0, 400),
    severity,
    confidence,
    recommended_action: String(parsed.recommended_action ?? "Have a field inspector verify on site.").trim().slice(0, 260),
    model,
  };
}

/** Decides whether a photo shows disease signs, so similarity search compares it with the right group of precedents. */
export async function checkSymptoms(bytes: Buffer, mime: string): Promise<SymptomCheck> {
  const diagnosis = await diagnoseTreeImage(bytes, mime);
  return {
    symptomatic: diagnosis.symptomatic,
    symptoms: diagnosis.visual_findings,
    model: diagnosis.model,
    diagnosis,
  };
}

function parseGeminiJson(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  return JSON.parse(cleaned);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function askGemini(bytes: Buffer, mime: string, rules: string, schema: object, prompt: string): Promise<{ parsed: any; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Photo analysis is not configured (GEMINI_API_KEY).");
  // Overloaded models (429/5xx) are short-lived: retry once, then fall back to lighter models.
  const models = [
    ...new Set([
      process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
      "gemini-3.5-flash",
    ]),
  ];
  let lastError = "unknown error";
  for (const model of models) {
    const res = await fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: rules }] },
        contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: bytes.toString("base64") } }, { text: prompt }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
          responseSchema: schema,
        },
      }),
    }).catch((e: Error) => e);
    if (res instanceof Error) {
      lastError = res.message;
      continue;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      lastError = `Gemini ${res.status}: ${data?.error?.message ?? "request failed"}`;
      if (![429, 500, 503].includes(res.status)) continue;
      await new Promise((r) => setTimeout(r, 800));
      continue;
    }
    const text: string | undefined = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = parseGeminiJson(text);
      } catch {
        lastError = `Gemini (${model}) returned invalid JSON`;
        continue;
      }
    }
    if (!parsed) {
      lastError = `Gemini (${model}) returned an empty response`;
      continue;
    }
    return { parsed, model };
  }
  throw new Error(`Photo analysis unavailable: ${lastError}`);
}
