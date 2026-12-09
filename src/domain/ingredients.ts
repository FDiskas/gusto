/**
 * An ingredient line that ends with a colon ("Pomidorams:") is a group heading
 * for the ingredients below it, not an ingredient itself.
 */
export const isIngredientGroup = (line: string): boolean => line.trimEnd().endsWith(':');

/** Ingredient lines without group headings */
export const ingredientItems = (ingredients: string[]): string[] =>
  ingredients.filter((line) => !isIngredientGroup(line));
