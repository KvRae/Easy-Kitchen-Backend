// Recipes store up to 20 ingredients and measures in numbered fields, as TheMealDB does
type Slot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20

export type IngredientField = `strIngredient${Slot}` | `strMeasure${Slot}`
export type IngredientFields = Partial<Record<IngredientField, string>>

const slots = Array.from({ length: 20 }, (_, index) => index + 1)

export const INGREDIENT_FIELDS = [
    ...slots.map((slot) => `strIngredient${slot}`),
    ...slots.map((slot) => `strMeasure${slot}`)
] as IngredientField[]

export const ingredientFieldsSchema = () =>
    Object.fromEntries(INGREDIENT_FIELDS.map((field) => [field, { type: String }]))
