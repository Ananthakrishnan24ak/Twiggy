import type { DietType, VegType } from "../db/schema.js";
import { findAllergenConflicts } from "./allergens.js";

// Orders above this amount require explicit second confirmation in code.
export const HIGH_VALUE_ORDER_THRESHOLD = 2000;

export interface DishForSafety {
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
}

export interface UserSafetyProfile {
  diet: DietType;
  allergens: string[];
}

export interface SafetyCheckResult {
  allowed: boolean;
  dietOk: boolean;
  allergenConflicts: string[];
  reasons: string[];
}

// Single source of truth for Twiggy's 4-tier diet hierarchy.
export function isDishAllowedForDiet(
  diet: DietType,
  dish: Pick<DishForSafety, "vegType" | "jainFriendly">
): boolean {
  switch (diet) {
    case "jain":
      return dish.jainFriendly && dish.vegType === "veg";
    case "veg":
      return dish.vegType === "veg";
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function checkDishSafety(
  profile: UserSafetyProfile,
  dish: DishForSafety
): SafetyCheckResult {
  const reasons: string[] = [];
  const dietOk = isDishAllowedForDiet(profile.diet, dish);

  if (!dietOk) {
    reasons.push(
      profile.diet === "jain"
        ? "Not Jain-friendly."
        : `Diet mismatch: dish is "${dish.vegType}" but user diet is "${profile.diet}".`
    );
  }

  const allergenConflicts = findAllergenConflicts(
    profile.allergens,
    dish.allergens
  );

  if (allergenConflicts.length > 0) {
    reasons.push(`Contains allergen(s): ${allergenConflicts.join(", ")}.`);
  }

  return {
    allowed: dietOk && allergenConflicts.length === 0,
    dietOk,
    allergenConflicts,
    reasons,
  };
}
