// Maps common spelling / plural variations to the dataset's canonical names.
const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  "tree-nut": "tree_nut",
  "tree-nuts": "tree_nut",
  tree_nut: "tree_nut",
  tree_nuts: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  shellfish: "shellfish",
  "shell fish": "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  egg: "egg",
  eggs: "egg",
  sesame: "sesame",
  "sesame seeds": "sesame",
  fish: "fish",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) return "";
  if (ALLERGEN_ALIASES[cleaned]) return ALLERGEN_ALIASES[cleaned];
  // Simple fallback: strip trailing "s" for unknown plural nouns (e.g. "almonds" -> "almond").
  if (cleaned.length > 3 && cleaned.endsWith("s") && !cleaned.endsWith("ss")) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

export function normalizeAllergens(list: string[]): string[] {
  return [...new Set(list.map(normalizeAllergen).filter(Boolean))];
}

export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  const blocked = new Set(normalizeAllergens(userAllergens));
  return normalizeAllergens(dishAllergens).filter((a) => blocked.has(a));
}
