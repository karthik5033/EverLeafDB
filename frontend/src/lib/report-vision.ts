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
- confidence: how sure you are of the category.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    shows_tree: { type: "BOOLEAN" },
    hazard_category: { type: "STRING", enum: [...HAZARD_CATEGORIES] },
    urgency_level: { type: "STRING", enum: [...URGENCY_LEVELS] },
    description: { type: "STRING" },
    species: { type: "STRING" },
    confidence: { type: "STRING", enum: ["LOW", "MEDIUM", "HIGH"] },
  },
  required: ["shows_tree", "hazard_category", "urgency_level", "description", "species", "confidence"],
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
    confidence: ["LOW", "MEDIUM", "HIGH"].includes(parsed.confidence) ? parsed.confidence : "LOW",
    model,
  };
}

export interface SymptomCheck { symptomatic: boolean; symptoms: string; model: string }

const SYMPTOM_RULES = `You inspect a photo of a tree or tree part (leaf, bark, trunk, branch, root, canopy, or insect on a tree) for visible signs of disease, decay, or pest damage.
Look closely at the entire image before deciding:
- symptomatic: true if you see ANY sign of disease, decay, stress, or pests — including leaf spots, lesions, blight, chlorosis/yellowing, wilting, dieback, discoloured or dead patches, rot, cankers, oozing/sap/gummosis, cracked or peeling diseased bark, mushrooms or bracket fungus, powdery mildew, galls, bore holes, sawdust/frass, or any pest/insect (beetles, borers, larvae, caterpillars, scale insects, aphids, mites). False only when the tree part looks genuinely healthy with normal foliage/bark.
- symptoms: 1 to 2 concise sentences describing what is actually visible in the photo (naming the tree part, any insect/fungus/lesion/discoloration, or noting that the visible foliage/bark looks healthy). Never reply with just "no visible issues" without describing what is in the photo.`;

const SYMPTOM_SCHEMA = {
  type: "OBJECT",
  properties: { symptomatic: { type: "BOOLEAN" }, symptoms: { type: "STRING" } },
  required: ["symptomatic", "symptoms"],
};

/** Decides whether a photo shows disease signs, so similarity search compares it with the right group of precedents. */
export async function checkSymptoms(bytes: Buffer, mime: string): Promise<SymptomCheck> {
  const { parsed, model } = await askGemini(bytes, mime, SYMPTOM_RULES, SYMPTOM_SCHEMA, "Inspect this tree photo carefully and describe any visible symptoms, pests, or condition.");
  return { symptomatic: Boolean(parsed.symptomatic), symptoms: String(parsed.symptoms ?? "").trim().slice(0, 300), model };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function askGemini(bytes: Buffer, mime: string, rules: string, schema: object, prompt: string): Promise<{ parsed: any; model: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Photo analysis is not configured (GEMINI_API_KEY).");
  // Overloaded models (429/5xx) are short-lived: retry once, then fall back to a lighter model.
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-2.5-flash", "gemini-flash-lite-latest"])];
  let lastError = "unknown error";
  for (const model of models.flatMap((m) => [m, m])) {
    const res = await fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(25000),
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
      if (![429, 500, 503].includes(res.status)) break;
      await new Promise((r) => setTimeout(r, 800));
      continue;
    }
    const text: string | undefined = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
    const parsed = text ? JSON.parse(text) : null;
    if (!parsed) throw new Error("Gemini returned no usable answer for this photo.");
    return { parsed, model };
  }
  throw new Error(`Photo analysis unavailable: ${lastError}`);
}
