import { readFileSync } from 'fs'
import path from 'path'
import { IngredientLine } from '../models/communityRecipe'
import type { RecipeNutrition } from './nutrition'

// Works out the nutrients of a shared recipe from its ingredients. The rules and nutrition/foods.json come from the scripts
// that made nutrition/recipes.json, where every result was looked at. Nobody looks at these, so a recipe with an ingredient
// or an amount that isn't clear gets no result, and keeps the AI's estimate.

interface FoodFacts {
    /** kcal, protein, carbs, fat, fibre and sugar in 100 g. */
    per100: number[]
    /** Grams in a millilitre. */
    ml: number
    /** Grams of one piece. */
    piece: number
    spice?: boolean
    names: string[]
}

export interface Amount {
    food: string | null
    grams: number
    /** How the grams were found. It starts with ? when they were guessed. */
    how: string
}

// Words that say how an ingredient is prepared, not what it is
const PREPARATION = new Set((
    'chopped finely roughly coarsely thinly sliced diced minced peeled grated crushed fresh freshly large medium '
    + 'small medium-sized beaten melted softened optional halved quartered cubed trimmed rinsed drained washed cut '
    + 'into pieces strips chunks thin thick slices cooked uncooked to taste garnish serving serve for plus extra more '
    + 'of or and about approximately at room temperature cold warm hot good quality ripe seeded deseeded cored pitted '
    + 'julienned shredded torn picked removed skin on off deveined cleaned toasted roasted lightly sifted packed '
    + 'divided needed as if desired your choice favourite preferably sized size bite the a with only per very each '
    + 'whole pcs piece bunch handful sprigs sprig pinch inch cm crumbled zested juiced boneless skinless bone-in '
    + 'organic free-range unsalted '
).trim().split(' '))
const SAME_IN_PLURAL = new Set(['molasses', 'hummus', 'couscous', 'asparagus', 'swiss', 'brussels', 'cheeses', 'bass', 'watercress',
    'grass', 'octopus', 'citrus', 'haas', 'hass', 'schnapps', 'lens', 'lemongrass', 'allspice', 'peas', 'oats'])

function singular(word: string): string {
    if (SAME_IN_PLURAL.has(word)) return word
    if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`
    if (/(oes|ches|shes|xes)$/.test(word)) return word.slice(0, -2)
    if (word.endsWith('leaves')) return `${word.slice(0, -6)}leaf`
    return /[^su]s$/.test(word) ? word.slice(0, -1) : word
}

function clean(name: string): string {
    const text = name.toLowerCase().normalize('NFKC').replace(/’/g, '\'').replace(/\(.*?\)/g, ' ').replace(/[^a-zà-ÿœ' &%-]/g, ' ')
    const words = text.split(/\s+/).map((word) => word.replace(/^[-']+|[-']+$/g, '')).filter((word) => word && !PREPARATION.has(word))
    if (text.trim().startsWith('whole') && ['milk', 'wheat', 'wheatmeal', 'grain'].includes(words[0])) words.unshift('whole')
    return words.map(singular).join(' ')
}

let loaded: { foods: Record<string, FoodFacts>, byName: Map<string, string> } | undefined

function table() {
    if (loaded) return loaded
    const foods = JSON.parse(readFileSync(path.join(__dirname, '..', '..', 'nutrition', 'foods.json'), 'utf8')) as Record<string, FoodFacts>
    const byName = new Map<string, string>()
    for (const [key, { names }] of Object.entries(foods)) {
        for (const name of [key, ...names]) {
            const cleaned = clean(name) || name
            if (!byName.has(cleaned)) byName.set(cleaned, key)
        }
    }
    return loaded = { foods, byName }
}

/** The food with the longest name found in the ingredient. `whole`: the name ends with it, so it isn't "almond" in "almond croissant". */
function findFood(name: string): { key: string, whole: boolean } | null {
    const { foods, byName } = table()
    const words = clean(name).split(' ')
    let best: { key: string, length: number, end: number } | undefined
    for (let start = 0; start < words.length; start++) {
        for (let end = start + 1; end <= words.length; end++) {
            const key = byName.get(words.slice(start, end).join(' '))
            const length = end - start
            if (key && (!best || length > best.length || (length === best.length && end > best.end))) best = { key, length, end }
        }
    }
    if (!best) return null
    if (best.key === 'cheese') {
        for (const word of words) {
            const kind = byName.get(word) ?? byName.get(`${word} cheese`)
            if (kind && word !== 'cheese' && (CHEESES.has(kind) || /cheese/.test(kind)) && foods[kind]) return { key: kind, whole: true }
        }
    }
    return { key: best.key, whole: best.end === words.length }
}
const CHEESES = new Set(['parmesan', 'mozzarella', 'feta', 'mascarpone', 'ricotta', 'brie', 'gruyère'])

const FRACTIONS: Record<string, number> = {
    '¼': .25, '½': .5, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': .125, '⅜': .375, '⅝': .625, '⅞': .875, '⅕': .2
}
const NUMBER_WORDS: [string, string][] = [['half a', '0.5 '], ['one half', '0.5'], ['one', '1'], ['two', '2'], ['three', '3'],
    ['four', '4'], ['six', '6'], ['half', '0.5'], ['dozen', '12']]

function plainNumbers(measure: string): string {
    let text = measure.toLowerCase().replace(/⁄/g, '/').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/ounces?/g, 'oz')
        .replace(/(\d)\s*([¼½¾⅓⅔⅛⅜⅝⅞⅕])/g, (_, whole, part) => String(Number(whole) + FRACTIONS[part]))
        .replace(/[¼½¾⅓⅔⅛⅜⅝⅞⅕]/g, (part) => FRACTIONS[part].toFixed(3))
        .replace(/(\d+)[ -]+(\d+)\/(\d+)/g, (_, whole, top, bottom) => (Number(whole) + Number(top) / Math.max(1, Number(bottom))).toFixed(3))
        .replace(/\b(\d{1,2})\/(\d{1,2})\b(?!\s*(oz|g)\b)/g, (_, top, bottom) => (Number(top) / Math.max(1, Number(bottom))).toFixed(3))
        .replace(/(\d),(\d{3})\b/g, '$1$2').replace(/(\d),(\d)/g, '$1.$2')
    for (const [word, number] of NUMBER_WORDS) text = text.replace(new RegExp(`\\b${word}\\b`, 'g'), number)
    return text.trim()
}

const NUMBER = '(\\d+(?:\\.\\d+)?|\\.\\d+)'
const RANGE = `${NUMBER}(?:\\s*(?:-|to|or|~)\\s*${NUMBER})?`
/** The middle of "2-3". */
const middle = (from: string, to?: string) => (to && Number(to) > Number(from) ? (Number(from) + Number(to)) / 2 : Number(from))

const UNITS = [
    { unit: 'kg', words: 'kgs?|kilos?|kilograms?|kilogrammes?', size: 1000, weight: true },
    { unit: 'g', words: 'g|gr|gm|gms|grams?|gramms?|grammes?', size: 1, weight: true },
    { unit: 'lb', words: 'lbs?|pounds?', size: 453.6, weight: true },
    { unit: 'floz', words: 'fl\\.?\\s*oz|fluid oz|fluid ounces?', size: 29.6, weight: false },
    { unit: 'oz', words: 'oz', size: 28.35, weight: true },
    { unit: 'ml', words: 'mls?|millilit(?:er|re)s?|cc', size: 1, weight: false },
    { unit: 'cl', words: 'cl', size: 10, weight: false },
    { unit: 'dl', words: 'dl|deciliters?', size: 100, weight: false },
    { unit: 'l', words: 'l|lit(?:er|re)s?', size: 1000, weight: false },
    { unit: 'cup', words: 'cups?|c\\b', size: 240, weight: false },
    { unit: 'tbsp', words: 'tbsps?|tblsps?|tbs|tbls|tblspn|tablespoons?|tablespoonfuls?|table spoons?|tbl|heaped tbsp|soup spoons?', size: 15, weight: false },
    { unit: 'tsp', words: 'tsps?|teaspoons?|tea spoons?|teaspoonfuls?|tsb|dessert spoons?', size: 5, weight: false },
    { unit: 'pint', words: 'pints?|pt', size: 500, weight: false },
    { unit: 'quart', words: 'quarts?|qts?', size: 946, weight: false },
    { unit: 'gallon', words: 'gallons?', size: 3785, weight: false },
    { unit: 'glass', words: 'glass(?:es)?|mugs?|bowls?', size: 220, weight: false },
    { unit: 'spoon', words: 'spoons?|ladles?|spoonfuls?', size: 15, weight: false },
    { unit: 'shot', words: 'shots?', size: 40, weight: false },
    { unit: 'drop', words: 'drops?', size: 0.05, weight: false }
].map((unit) => ({
    ...unit,
    pattern: new RegExp(`(?<![\\d.])${RANGE}\\s*-?\\s*(?:heaped |level |rounded |generous |scant |large |small |full |metric |us |about )*(?:${unit.words})(?![\\p{L}\\d_])`, 'gu')
}))
const COUNT = new RegExp(`^${NUMBER}\\s*(?:x|\\*|\\(|cans?|tins?|packs?|packets?|packages?|jars?|bags?|blocks?|sachets?|boxes|large|small|medium|whole|-)*\\s*\\(?\\s*$`)
const FIRST_NUMBER = new RegExp(`^${NUMBER}`)
const PIECE_COUNT = new RegExp(`^[^\\d.]{0,14}${RANGE}`)

const setOf = (names: string) => new Set(names.split(','))
const HERBS = setOf('parsley,coriander,basil,mint,dill,chive,thyme,rosemary,tarragon,sage,oregano')
const FATS = setOf('vegetable oil,olive oil,palm oil,coconut oil,shortening,ghee,butter,margarine')
const LIGHT = new Set([...HERBS, 'spinach', 'kale', 'rocket', 'lettuce'])
/** What is left without bones or shells. */
const EDIBLE: Record<string, number> = {
    chicken: .72, 'chicken wing': .55, 'pork rib': .65, oxtail: .5, duck: .8, mussel: .28, clam: .3, turkey: .7, lobster: .4, 'beef rib': .75
}
/** An unclear amount of these changes little. */
const SMALL = new Set([...LIGHT, ...FATS, ...setOf('sugar,brown sugar,icing sugar,honey,maple syrup,soy sauce,flour,cornflour,sesame seed,'
    + 'stock cube,lime,lemon,olive,caper,chilli,mustard,fish sauce,hotsauce,tomato ketchup,garlic,ginger,spring onion,milk,breadcrumb,vanilla extract')])
const MANY_PIECES = setOf('chicken wing,olive,prawn,almond,cherry tomato,vine leaf,black pepper,mussel,clam')
const SLICED = setOf('bread,bacon,ham,rye bread,prosciutto,salami,turkey ham,black pudding')

const PIECES: [RegExp, number][] = [
    [/pigeon|quail(?! egg)/, 180],
    [/snail/, 6],
    [/(?<!g)yogh?urt/, 125],
    [/duck leg/, 170],
    [/duck breast/, 180],
    [/turkey (?:wing|leg)/, 220],
    [/rice paper|spring roll wrapper|rice sheet/, 9],
    [/chinese sweet sausage/, 45],
    [/peppadew/, 8],
    [/lasagn/, 18],
    [/chicken (?:leg|thigh).*quarter/, 230],
    [/drumstick/, 75],
    [/lamb shank/, 280],
    [/chicken pieces|joints|pieces of chicken/, 130],
    [/boneless/, 160],
    [/round squash/, 250],
    [/cocktail sausage/, 12],
    [/pig trotter/, 250],
    [/cinnamon/, 3],
    [/pork chop/, 150],
    [/meatball/, 25],
    [/gingerbread|cookie|biscuit/, 10],
    [/shallot/, 30],
    [/baby (?:carrot|corn)/, 10],
    [/baby potato|new potato|jersey/, 45],
    [/chicken legs?/, 170],
    [/ciabatta/, 120],
    [/egg roll/, 7],
    [/pickle|gherkin/, 35],
    [/langoustine|norway lobster/, 35]
]

function pieceWeight(food: string, measure: string, name: string): number {
    const text = `${name.toLowerCase()} ${measure}`
    const weight = PIECES.find(([pattern]) => pattern.test(text))?.[1] ?? table().foods[food].piece
    return weight * (/large|big/.test(measure) ? 1.3 : 1) * (/small|baby/.test(measure) ? .65 : 1)
}

/** The same name can be another food, depending on how it comes. */
function refine(food: string, name: string, measure: string): string {
    const text = `${name} ${measure}`
    const mince: Record<string, string> = { beef: 'ground beef', lamb: 'lamb mince', pork: 'ground pork', turkey: 'turkey mince' }
    if (mince[food] && /mince|ground|hamburger/.test(text)) return mince[food]
    if (['rice', 'short-grain rice', 'brown rice'].includes(food) && /(?<!un)cooked|steamed|leftover|boiled/.test(text)
        && !/pre-?cooked|par/.test(text)) return 'steamed rice'
    if (food === 'chicken' && /(?<!un)cooked|shredded|grilled|roast(ed)? chicken/.test(text)) return 'cooked chicken'
    if (['chicken', 'chicken thigh'].includes(food) && /breast/.test(text)) return 'chicken breast'
    if (['tomato', 'plum tomato', 'cherry tomato'].includes(food) && /\bcans?\b|tins?\b|tinned|canned/.test(text)) return 'tinned tomato'
    if (food === 'tomato' && /\bpaste/.test(text)) return 'tomato puree'
    if (food === 'coconut' && /dried|desiccated|dry|shredded|flake/.test(text)) return 'desiccated coconut'
    if (food === 'mushroom' && /\bdried\b/.test(text)) return 'dried mushroom'
    if (food === 'stock cube' && /\d ?ml|cups?\b|lit|\d ?l\b/.test(measure)) return 'stock'
    if (food === 'black pepper' && /bell|sweet|green|red|yellow/.test(text)) return 'bell pepper'
    if (food === 'black pepper' && /^peppers?( .*)?$/.test(name)
        && /^\d+(\.\d+)?( (large|small|medium|chopped|diced|sliced|whole).*)?$/.test(measure)) return 'bell pepper'
    return food
}

/** From an amount with units: "500 g (1 lb)", "2 x 400g cans", "1 cup". Null without any. */
function measured(food: string, name: string, measure: string): Amount | null {
    const facts = table().foods[food]
    const found = UNITS.flatMap(({ unit, size, weight, pattern }) => [...measure.matchAll(pattern)].map((match) => (
        { at: match.index!, unit, amount: middle(match[1], match[2]) * size, weight })))
        .sort((a, b) => a.at - b.at)
    if (!found.length) return null
    const weights = found.filter((item) => item.weight)
    const first = weights.find(({ unit }) => unit === 'g' || unit === 'kg') ?? weights[0] ?? found[0]
    let grams = first.amount
    let key = food
    if (!weights.length) {
        // "1 cup + 2 tbsp"
        if (/\+|plus|and/.test(measure) && !measure.includes('(') && new Set(found.map(({ unit }) => unit)).size === found.length) {
            grams = found.reduce((sum, { amount }) => sum + amount, 0)
        }
        grams *= LIGHT.has(food) && ['tsp', 'tbsp'].includes(first.unit) ? Math.max(facts.ml, .15) : facts.ml
    } else {
        const before = measure.slice(0, first.at)
        const count = /\bor\b/.test(before) ? null : COUNT.exec(before)
        if (count && Number(count[1]) > 1 && Number(count[1]) <= 12 && (!before.includes('(')
            || /\b(x|cans?|tins?|packs?|packets?|packages?|jars?|bags?|blocks?|sachets?|each)\b/.test(measure))) grams *= Number(count[1])
        if (/\beach\b/.test(measure) && !count) {
            const each = Number(FIRST_NUMBER.exec(measure)?.[1] ?? 1)
            if (each <= 12) grams *= each
        }
        if (EDIBLE[food] && !/boneless|breast|mince|shelled|meat/.test(name + measure)) grams *= EDIBLE[food]
    }
    if (/\bdry\b|dried/.test(`${name} ${measure}`)) {
        if (food === 'chickpea') key = 'dried chickpea'
        if (food === 'kidney bean') key = 'dried bean'
    }
    return { food: key, grams, how: first.unit }
}

/** From an amount without units: "2 large", "a pinch", "1 bunch", "to taste". */
function counted(food: string, name: string, measure: string): Amount {
    const { foods } = table()
    const { piece, spice } = foods[food]
    const match = PIECE_COUNT.exec(measure)
    const number = match ? middle(match[1], match[2]) : null
    const count = number ?? 1
    const has = (words: string) => new RegExp(`\\b(?:${words})\\b`).test(measure)
    const is = (grams: number, how: string, key = food): Amount => ({ food: key, grams, how })

    if (/leaves|leaf/.test(name) && food.includes('cabbage') && number !== null) return is(number * 25, 'leaf')
    if (has('juice')) {
        const juice = ['lemon', 'lime', 'orange'].includes(food) ? `${food} juice` : food
        return is(count * foods[juice].piece, 'juice', juice)
    }
    if (has('zest|zested|rind|peel') && ['lemon', 'lime', 'orange', 'zest'].includes(food)) return is(count * 2, 'zest', 'zest')
    if (has('pinch|pinches|sprinkle|sprinkles|dust|dusting')) return is(count * .5, 'pinch')
    if (has('dash|dashes')) return is(count, 'dash')
    if (has('splash|drizzle|glug|glugs|squeeze|squirt')) return is(count * 8, 'splash')
    if (has('knob|knobs')) return is(count * 15, 'knob')
    if (has('handfuls?|fistfuls?')) return is(count * (LIGHT.has(food) ? 10 : 30), 'handful')
    if (has('bunch|bunches|bunchs')) {
        return is(count * (HERBS.has(food) ? 25 : food === 'spring onion' ? 100 : 200) * (measure.includes('small') ? .6 : 1), 'bunch')
    }
    if (has('sprigs?|springs?|stems?|twigs?')) return is(count, 'sprig')
    if (has('cloves?') && food === 'garlic') return is(count * 4, 'clove')
    if (has('heads?|bulbs?') && food === 'garlic') return is(count * 40, 'head')
    if (has('sticks?') && ['butter', 'margarine', 'shortening'].includes(food)) return is(count * 113, 'stick')
    if (has('sticks?|stalks?|ribs?') && food === 'celery') return is(count * 40, 'stalk')
    if (has('lea(?:f|ves)') && (LIGHT.has(food) || ['cabbage', 'napa cabbage'].includes(food))) {
        return is(count * (food.includes('cabbage') ? 20 : ['lettuce', 'kale'].includes(food) ? 8 : .5), 'leaf')
    }
    if (has('cans?|tins?|jars?|cartons?')) {
        return is(count * (['kidney bean', 'chickpea', 'sweetcorn'].includes(food) ? 240 : food === 'spice' ? 30
            : piece >= 300 && piece <= 450 ? piece : ['tuna', 'sardine', 'tomato puree'].includes(food) ? 140 : 400), '?can')
    }
    if (has('slices?|rashers?')) {
        return is(count * (SLICED.has(food) ? piece : food.includes('cheese') || food === 'mozzarella' ? 20
            : food === 'ginger' ? 5 : ['lemon', 'lime'].includes(food) ? 8 : piece < 300 ? 15 : 40), 'slice')
    }
    if (name.includes('vanill') && has('packs?|packets?|packages?|sachets?')) return is(count * 8, 'pack')
    if (has('packs?|packets?|packages?|pkgs?|sachets?|bags?|box|envelopes?')) {
        return is(count * (['yeast', 'jelly'].includes(food) ? 7 : LIGHT.has(food) ? 28 : ['baking powder', 'spice'].includes(food) ? 10
            : Math.max(piece, 200)), '?pack')
    }
    if (has('inch(?:es)?|cm|thumbs?|thumb-sized|pieces?|knuckles?') && food === 'ginger') {
        return is((count <= 3 && !has('cm') ? count : Math.max(1, count / 2.5)) * 8, 'piece')
    }
    if (number !== null && number >= 40 && !MANY_PIECES.has(food)) return is(number, '?bare number')
    if (number !== null) {
        const weight = food === 'chicken' && number >= 3 ? 130 : ['lamb leg', 'turkey'].includes(food) && number >= 3 ? 170
            : pieceWeight(food, measure, name)
        return is(number * weight, piece >= 2 ? 'piece' : '?piece')
    }
    if (/fry/.test(name + measure)) return is(0, 'frying')
    if (has('serve|serving|accompany|optional|side')) return is(0, 'to serve')
    if (['onion', 'potato', 'tomato', 'carrot', 'egg'].includes(food)
        && has('chopped|sliced|diced|grated|minced|large|small|medium|beaten')) return is(piece, '?one')
    return is(LIGHT.has(food) ? 5 : food === 'instant coffee' ? 0 : spice ? 1
        : FATS.has(food) || /sugar|flour/.test(food) ? 10 : 15, '?vague')
}

export function amountOf({ name, measure }: IngredientLine): Amount & { whole: boolean } {
    const found = findFood(name)
    if (!found) return { food: null, grams: 0, how: '?no food', whole: false }
    const text = plainNumbers(measure)
    const lower = name.toLowerCase()
    const food = refine(found.key, lower, text)
    const amount = food === 'none' ? { food, grams: 0, how: 'none' } : measured(food, lower, text) ?? counted(food, lower, text)
    return { ...amount, whole: found.whole }
}

/** The amounts that are eaten: beans that were soaked are dried ones, and most of the oil for frying stays in the pan. */
export function amounts(ingredients: IngredientLine[], steps: string, servings: number) {
    const text = steps.toLowerCase()
    const measures = ingredients.map(({ measure }) => measure).join(' ').toLowerCase()
    const deep = /deep[ -]?fr|hot oil until|inches of oil|cm of oil|submerge|fry in batches|fryer/.test(text) || /deep[ -]?fry/.test(measures)
    const all = ingredients.map((line) => {
        const amount = amountOf(line)
        const ready = /cans?\b|tin|jar|cooked/.test(`${line.name} ${line.measure}`.toLowerCase())
        if (text.includes('soak')) {
            if ((amount.food === 'kidney bean' && !ready) || amount.food === 'broad bean') return { ...amount, food: 'dried bean' }
            if (amount.food === 'chickpea' && !ready) return { ...amount, food: 'dried chickpea' }
        }
        return amount
    })
    const solid = all.reduce((sum, { food, grams }) => sum + (food && !FATS.has(food) && !['none', 'stock', 'milk'].includes(food) ? grams : 0), 0)
    return all.map((amount, index) => {
        const { food, grams, how } = amount
        if (!food || !FATS.has(food) || food === 'butter') return amount
        const { name, measure } = ingredients[index]
        const frying = how === 'frying' || /fry/.test((name + measure).toLowerCase())
            || ((deep || text.includes('fry')) && grams > 90 && grams > .12 * solid)
        if (!frying) return amount
        const most = deep || grams > 200 ? Math.min(.1 * solid, 15 * servings) : Math.min(.05 * solid, 8 * servings)
        return { ...amount, grams: grams ? Math.min(grams, most) : most, how: 'frying' }
    })
}

const isClear = ({ food, how, whole }: ReturnType<typeof amountOf>) => {
    if (!food) return false
    const { per100, spice } = table().foods[food]
    // Water, salt and spices don't count, however much there is
    if (food !== 'none' && !whole) return false
    if (!how.startsWith('?') || food === 'none') return true
    return how === '?vague' && (SMALL.has(food) || Boolean(spice) || per100[0] < 15)
}

export function sumUp(all: Amount[], servings: number): number[] {
    const { foods } = table()
    return all.reduce((sums, { food, grams }) => (food ? sums.map((sum, i) => sum + foods[food].per100[i] * grams / 100 / servings) : sums),
        [0, 0, 0, 0, 0, 0])
}

const tenth = (value: number) => Math.round(value * 10) / 10

/** Per serving. Null when an ingredient isn't known or an amount that matters isn't clear. */
export function calculateNutrition(ingredients: IngredientLine[], steps: string, servings?: number): RecipeNutrition | null {
    if (!servings || !ingredients.length) return null
    const all = amounts(ingredients, steps, servings)
    if (!all.every(isClear)) return null
    const [calories, protein, carbs, fat, fibre, sugar] = sumUp(all, servings)
    // Outside this the amounts or the servings must be wrong
    if (calories < 5 || calories > 2500) return null
    return {
        calories: Math.round(calories), protein: tenth(protein), carbs: tenth(carbs), fat: tenth(fat),
        fibre: tenth(fibre), sugar: tenth(Math.min(sugar, carbs))
    }
}
