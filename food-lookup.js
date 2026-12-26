// Where calorie and protein numbers come from, all free and all plain code:
//   - USDA FoodData Central (generic foods with household portions, and
//     branded foods with their real serving size)
//   - Open Food Facts, as a second try for barcodes
//   - a photo of a nutrition label, read on this device with Tesseract
// Every lookup returns the same shape so the Food tab can treat them alike:
//   { name, brand, per100: { calories, protein }, portions: [{ label, grams }] }

import { USDA_API_KEY } from "./usda-config.js";

const USDA = "https://api.nal.usda.gov/fdc/v1/foods/search";
export const lookupReady = USDA_API_KEY !== "YOUR_API_KEY_HERE";

const titleCase = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s);

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function fromUsda(f) {
  const nutrient = (id) => f.foodNutrients?.find((n) => n.nutrientId === id)?.value;
  const calories = nutrient(1008) ?? nutrient(2047) ?? nutrient(2048);
  if (calories == null) return null;
  const portions = [];
  if (f.servingSize && /^(g|grm|ml|mlt)$/i.test(f.servingSizeUnit || "")) {
    const household = f.householdServingFullText ? ` (${f.householdServingFullText.toLowerCase()})` : "";
    portions.push({ label: `serving, ${Math.round(f.servingSize)}${/^m/i.test(f.servingSizeUnit) ? "ml" : "g"}${household}`, grams: f.servingSize });
  }
  for (const m of f.foodMeasures || []) {
    if (!m.gramWeight || /not specified/i.test(m.disseminationText || "")) continue;
    portions.push({ label: `${m.disseminationText} (${Math.round(m.gramWeight)}g)`, grams: m.gramWeight });
  }
  portions.push({ label: "100g", grams: 100 }, { label: "ounce", grams: 28.35 }, { label: "gram", grams: 1 });
  return { name: titleCase(f.description), brand: titleCase(f.brandName || f.brandOwner || ""), per100: { calories, protein: nutrient(1003) ?? 0 }, portions };
}

async function usda(query, dataType, size) {
  const url = `${USDA}?api_key=${encodeURIComponent(USDA_API_KEY)}&query=${encodeURIComponent(query)}&pageSize=${size}&dataType=${encodeURIComponent(dataType)}`;
  // This API now and then answers a perfectly good search with an error.
  const data = await getJson(url).catch(() => getJson(url));
  return data.foods || [];
}

// "2 cups of rice" -> "rice"
function stripQuantity(q) {
  return q.replace(/^\s*\d+(\.\d+)?\s*(servings?|cups?|oz|ounces?|grams?|g|lbs?|pounds?|pieces?|slices?|tbsp|tablespoons?|tsp|teaspoons?)?\s+(of\s+)?/i, "").trim() || q;
}

export async function searchFoods(rawQuery) {
  const query = stripQuantity(rawQuery);
  const results = await Promise.allSettled([
    usda(query, "Survey (FNDDS),SR Legacy,Foundation", 12),
    usda(query, "Branded", 12)
  ]);
  if (results.every((r) => r.status === "rejected")) throw results[0].reason;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set();
  return results
    .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
    .map(fromUsda)
    .filter(Boolean)
    .map((f, i) => {
      const text = `${f.name} ${f.brand}`.toLowerCase();
      const missing = words.filter((w) => !text.includes(w.replace(/s$/, ""))).length;
      // Foods with a real portion ("1 egg") beat ones that only come per 100g.
      return { f, score: missing * 100 + i + (f.portions[0].label === "100g" ? 8 : 0) };
    })
    .sort((a, b) => a.score - b.score)
    .map(({ f }) => f)
    .filter((f) => {
      const key = `${f.name}|${f.brand}|${Math.round(f.per100.calories)}`.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 8);
}

export const isBarcode = (text) => /^\d{8,14}$/.test(text.replace(/[\s-]/g, ""));

export async function lookupBarcode(text) {
  const code = text.replace(/[\s-]/g, "");
  const bare = code.replace(/^0+/, "");
  if (lookupReady) {
    try {
      const hit = (await usda(code, "Branded", 5)).find((f) => (f.gtinUpc || "").replace(/^0+/, "") === bare);
      const food = hit && fromUsda(hit);
      if (food) return food;
    } catch { /* fall through to the second source */ }
  }
  const data = await getJson(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,brands,nutriments,serving_size,serving_quantity`).catch((err) => {
    if (/404/.test(err.message)) return null;
    throw err;
  });
  const p = data?.product;
  const calories = p?.nutriments?.["energy-kcal_100g"];
  if (!p?.product_name || calories == null) return null;
  const portions = [{ label: "100g", grams: 100 }, { label: "gram", grams: 1 }];
  if (Number(p.serving_quantity) > 0) portions.unshift({ label: `serving, ${p.serving_size || `${p.serving_quantity}g`}`, grams: Number(p.serving_quantity) });
  return { name: p.product_name, brand: (p.brands || "").split(",")[0], per100: { calories: Number(calories), protein: Number(p.nutriments.proteins_100g) || 0 }, portions };
}

// ---------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------
async function toCanvas(file, maxSide, { upscaleTo = 0, grayscale = false } = {}) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = longest > maxSide ? maxSide / longest : longest < upscaleTo ? upscaleTo / longest : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const c = canvas.getContext("2d");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, canvas.width, canvas.height);
    if (grayscale) c.filter = "grayscale(1) contrast(1.3)";
    c.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch {
    throw new Error("That file couldn't be opened as a picture. Try a JPG, PNG, or a screenshot.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Small enough to store in one Firestore document (1 MB limit) and to send
// with a prompt. Returns bare base64 JPEG.
export async function shrinkPhoto(file) {
  const canvas = await toCanvas(file, 900);
  for (const quality of [0.75, 0.6, 0.45, 0.3]) {
    const base64 = canvas.toDataURL("image/jpeg", quality).split(",")[1];
    if (base64.length < 600_000) return base64;
  }
  throw new Error("That photo is too large. Try cropping it.");
}

let ocr = null;
async function ocrWorker(onProgress) {
  if (!ocr) {
    ocr = (async () => {
      const { default: Tesseract } = await import("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.esm.min.js");
      return Tesseract.createWorker("eng", 1, { logger: (m) => ocr.report?.(m) });
    })();
    ocr.catch(() => { ocr = null; });
  }
  ocr.report = (m) => { if (m.status === "recognizing text") onProgress?.(Math.round(m.progress * 100)); };
  return ocr;
}

// Reads calories, protein and serving size off a nutrition label. The photo
// never leaves the device. Fields it can't make out come back null.
export async function readLabel(file, onProgress) {
  const canvas = await toCanvas(file, 2000, { upscaleTo: 1400, grayscale: true });
  const worker = await ocrWorker(onProgress);
  const { data } = await worker.recognize(canvas);
  return parseLabel(data.text);
}

const digits = (s) => Number(s.replace(/[oO]/g, "0").replace(/[lI|]/g, "1"));

export function parseLabel(text) {
  const t = text.replace(/\r/g, "").replace(/[ \t]+/g, " ");
  // "Calories 230", "Calories\n230", "Amount per serving Calories: 230" — but
  // not "Calories from fat 40" or "a 2,000 calorie diet".
  const cal = t.match(/calories(?!\s*(?:from|a day))[^\d\n]{0,12}\n?\s*([\dOo]{1,4})\b/i) || t.match(/energy[^\n]*?(\d{2,4})\s*kcal/i);
  const pro = t.match(/protein[^\dOo\n]{0,8}([\dOolI|]{1,3}(?:\.\d)?)\s*([a-z]?)/i);
  let protein = pro ? digits(pro[1]) : null;
  // "13g" is often read as "139": three digits, no unit after them.
  if (protein > 99 && !pro[2] && /9$/.test(pro[1])) protein = Math.floor(protein / 10);
  const serving = t.match(/serving size:?\s*([^\n]{2,40})/i);
  const calories = cal ? digits(cal[1]) : null;
  return {
    calories: Number.isFinite(calories) ? calories : null,
    protein: Number.isFinite(protein) ? protein : null,
    serving: serving ? serving[1].replace(/[^\w\s/().,%-]/g, "").replace(/\((\d{2,3})9\)/, "($1g)").trim() : ""
  };
}
