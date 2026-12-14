/**
 * Suggests a spending category for a receipt from what it says: the shop (a known chain, or the
 * kind of business in its name), what was bought, and the receipt's wording ("Table 12", "Pump 4",
 * "Consultation"). The result is a category *system key* (food, groceries, transport…) that the
 * scan screen maps to the user's own category with that key; the user's rules and their past
 * choice for the same shop always come first, and nothing new is ever created.
 *
 * Items can point somewhere else than the shop (a pharmacy that also sells snacks), so each item
 * gets its own key when it clearly belongs elsewhere; the review screen offers to split those.
 */

export interface CategoryGuess {
  key: string | null;
  /** 0..1 */
  confidence: number;
  /** Plain-words reason shown next to the suggestion. */
  reason: string | null;
  /** Per item: a key when the item clearly belongs to a category, else null. */
  itemKeys: (string | null)[];
}

const LABEL: Record<string, string> = {
  food: 'food & dining',
  groceries: 'groceries',
  transport: 'transport',
  healthcare: 'healthcare',
  personal_care: 'personal care',
  fitness: 'fitness',
  entertainment: 'entertainment',
  recreation: 'recreation',
  shopping: 'shopping',
  gifts: 'gifts',
  education: 'education',
  travel: 'travel',
  bills: 'bills',
  housing: 'home',
};

/** Words in a shop's name that say what kind of business it is. Order matters: first match wins. */
const SHOP_WORDS: [RegExp, string][] = [
  [/\b(?:clinic|medical|medicare|pharmacy|apothecary|apotheke|dental|dentist|hospital|polyclinic|physio\w*|chiropract\w*|tcm|surgery|optical|optometr\w*|health ?care|klinik|farmasi)\b/i, 'healthcare'],
  [/\b(?:taxi|cab|cabs|petrol|fuel|gas station|service station|parking|car ?park|motor\w*|transit|limousine|car wash|tyres?|ez-?link|ride)\b/i, 'transport'],
  [/\b(?:gym|fitness|yoga|pilates|crossfit|boxing|muay thai|martial|swim\w*|climb\w*|spin(?:ning)? studio|barre|bjj)\b/i, 'fitness'],
  [/\b(?:cinemas?|cineplex\w*|theatres?|theaters?|karaoke|ktv|arcade|bowling|concert|escape room)\b/i, 'entertainment'],
  [/\b(?:museum|zoo|aquarium|theme park|attraction|gallery)\b/i, 'recreation'],
  [/\b(?:salon|hair|barber\w*|spa|nails?|beauty|massage|cosmetics?|lash|brow)\b/i, 'personal_care'],
  [/\b(?:florist|flowers?|gifts?|hamper)\b/i, 'gifts'],
  [/\b(?:hotel|hostel|resort|inn|airlines?|airways|travel agency|tours?)\b/i, 'travel'],
  [/\b(?:school|tuition|academy|learning cent(?:re|er)|enrichment|university|college|kindergarten)\b/i, 'education'],
  [/\b(?:telecom|mobile plan|utilities|electricity|water board|broadband)\b/i, 'bills'],
  [/\b(?:supermarket|super market|minimart|mini mart|mart|grocer\w*|provision\w*|hypermarket|wet market|bottle shop|bottle-o|liquor|wine shop|butcher\w*|fishmonger|green ?grocer|fresh market|convenience store|konbini|kedai runcit|pasar)\b/i, 'groceries'],
  [/\b(?:restaurant|restoran|ristorante|trattoria|cafe|café|caffe|coffee|kopi|kopitiam|bakery|bakehouse|bäckerei|baeckerei|backerei|boulangerie|patisserie|bistro|diner|grill|kitchen|eatery|food ?court|hawker|noodles?|ramen|sushi|izakaya|pizz\w*|burgers?|chicken|bbq|barbecue|steak\w*|taqueria|tacos?|warung|rumah makan|teh|tea house|boba|bubble tea|dessert|gelato|ice cream|pub|brasserie|canteen|catering|dim sum|seafood|curry|nasi|mee|laksa|satay|prata|kebab|deli|juice|smoothie|dining|food|pantry|cuisine|thai|bar)\b/i, 'food'],
  [/\b(?:electronics?|gadgets?|digital|computer|mobile|phones?|hardware|tailors?|fashion|boutique|apparel|clothing|outfitters?|shoes?|footwear|books?|bookstore|stationery|toys?|furniture|department store|optics|jewel\w*|watches|sports|outlet store|trading|enterprise)\b/i, 'shopping'],
];

/** What an item is. Checked in order; the first match wins. */
const ITEM_WORDS: [RegExp, string][] = [
  [/\b(?:panadol|paracetamol|ibuprofen|nurofen|aspirin|antihistamine|cough|lozenges?|strepsils|vitamins?|supplements?|probiotic|medicine|medication|tablets?|capsules?|syrup|ointment|plasters?|bandage|antiseptic|thermometer|consultation|consult|prescription|dispensing|x-?ray|vaccin\w*|injection|mc\b|test kit|art kit)\b/i, 'healthcare'],
  [/\b(?:unleaded|diesel|petrol|v-?power|ron\s?9[2578]|premium 9[58]|primax|synergy|fuel|metered fare|fare|booking fee|erp|parking|toll|top-?up ez-?link)\b/i, 'transport'],
  [/\b(?:admission|ticket|tickets|seat|screening|imax|movie|film|popcorn combo|ktv room|game credits?)\b/i, 'entertainment'],
  [/\b(?:class pass|drop-?in|membership|personal training|pt session|yoga class|pilates class|gym)\b/i, 'fitness'],
  [/\b(?:shampoo|conditioner|toothpaste|toothbrush|mouthwash|lotion|sunscreen|sunblock|moisturi[sz]er|cleanser|facial|deodorant|razor|cotton pads?|lip balm|haircut|manicure|pedicure|perfume|cologne|makeup|mascara|lipstick)\b/i, 'personal_care'],
  [/\b(?:bouquet|roses?|flowers?|lilies|orchids?|gift wrap|wrapping|greeting card|hamper)\b/i, 'gifts'],
  [/\b(?:milk|eggs?|bread loaf|wholemeal|flour|sugar|cooking oil|rice \d|rice \(\d|jasmine rice|\d\s?kg|\d+\s?g\b|\d+\s?ml\b|\d(?:\.\d)?\s?l\b|apples?|bananas?|oranges?|vegetables?|veg\b|carrots?|onions?|potatoes?|tomatoes?|cabbage|spinach|broccoli|chicken breast|chicken thigh|pork belly|minced|beef|salmon fillet|tofu|yogh?urt|cheese|butter|cereal|oats|detergent|softener|tissue|toilet roll|kitchen towel|dish(?:washing)? liquid|bin bags?|instant noodles?|biscuits?|snacks?|chips|canned|frozen|water \d|mineral water|soft drinks?|beer|wine|whisky|gin|vodka|soda water)\b/i, 'groceries'],
  [/\b(?:kopi|teh|latte|cappuccino|americano|espresso|mocha|flat white|frappuccino|macchiato|milk tea|bubble tea|boba|matcha|smoothie|juice|toast|kaya|burger|fries|nuggets?|mcspicy|mcchicken|big mac|happy meal|set meal|combo|value meal|chicken rice|nasi|mee|noodles?|laksa|ramen|udon|soba|sushi|sashimi|dim sum|dumplings?|bao|pizza|pasta|spaghetti|salad|sandwich|wrap|soup|curry|rendang|satay|prata|thosai|briyani|biryani|fried rice|steak|ribs|wings|fish & chips|fish and chips|tacos?|burrito|quesadilla|nachos|pancakes?|waffles?|croissant|muffin|cake|bun|tart|donut|doughnut|cookies?|ice cream|gelato|dessert|breakfast|lunch|dinner|brunch|beverage|drinks?|tea|coffee|tom yum|pad thai|green curry|mango sticky rice|nasi lemak|teh tarik|roti|bakso|soto|mie goreng|nasi goreng|es teh|kopi susu|brezel|brötchen|kaffee|scone|bacon roll|sausage roll|eggs benedict|omelette|bagel)\b/i, 'food'],
  [/\b(?:cable|charger|adapter|earphones?|headphones?|earbuds?|speaker|keyboard|mouse|monitor|laptop|tablet|phone case|screen protector|power ?bank|usb|hdmi|ssd|hard disk|memory card|batter(?:y|ies)|shirt|t-?shirt|tee|jeans|trousers|pants|shorts|dress|skirt|jacket|hoodie|sweater|socks?|underwear|shoes?|sneakers|sandals|bag|wallet|belt|cap|hat|umbrella|notebook|pen|pencil|stationery|book|novel|toy|lego|screwdriver|hammer|drill|spanner|wrench|pliers|nails|screws|bolts|paint|brush|tape|glue|light bulb|led bulb|extension cord|alteration|tailoring|hemming)\b/i, 'shopping'],
];

/** Wording on the receipt that says what kind of place it is, when the name doesn't. */
const TEXT_CLUES: [RegExp, string, number][] = [
  [/\b(?:table\s*(?:no\.?)?\s*[:#]?\s*\d|pax\b|covers?\b|dine[- ]?in|take[- ]?away|eat[- ]?in|server\s*:|waiter|service charge|svc chg|order no\.?\s*\d|kitchen)\b/i, 'food', 2],
  [/\b(?:pump\s*(?:no\.?)?\s*\d|litres?|liters?|\d\s?l\s*@|\/l\b|nozzle|unleaded|diesel)\b/i, 'transport', 3],
  [/\b(?:vehicle|driver id|taxi|distance\s*:|km\b|metered|flag ?down|booking fee|pickup|drop-?off)\b/i, 'transport', 2],
  [/\b(?:patient|consultation|diagnosis|doctor|dr\.\s|medical cert|nric|clinic)\b/i, 'healthcare', 3],
  [/\b(?:hall\s*\d|seat\s*[a-z]?\d|screening|cinema|movie|showtime|ticket type)\b/i, 'entertainment', 3],
  [/\b(?:class\b|instructor|studio|membership|session)\b/i, 'fitness', 1],
  [/\b(?:check-?in|check-?out|room\s*(?:no\.?)?\s*\d|nights?\b|folio)\b/i, 'travel', 2],
];

export function shopKind(name: string): string | null {
  for (const [re, key] of SHOP_WORDS) if (re.test(name)) return key;
  return null;
}

export function itemKind(name: string): string | null {
  for (const [re, key] of ITEM_WORDS) if (re.test(name)) return key;
  return null;
}

/**
 * Suggest a category for a receipt.
 * `directoryCategory` is the known chain's category, when the shop is one (see merchantDirectory.ts).
 */
const MIXED_BASKET = new Set(['groceries', 'shopping', 'healthcare', 'personal_care']);
const FEE_LINE = /\b(?:fee|charge|deposit|delivery|surcharge|levy|bag)\b/i;

export function inferCategory(input: { merchant: string | null; directoryCategory: string | null; items: string[]; text: string; amounts?: number[] }): CategoryGuess {
  const itemKeys = input.items.map(itemKind);
  const weights = input.amounts && input.amounts.length === input.items.length ? input.amounts.map((a) => Math.max(1, Math.abs(a))) : input.items.map(() => 1);
  const itemVotes = new Map<string, number>();
  let itemWeight = 0;
  itemKeys.forEach((k, i) => {
    itemWeight += weights[i];
    if (k) itemVotes.set(k, (itemVotes.get(k) ?? 0) + weights[i]);
  });
  const topItem = [...itemVotes.entries()].sort((a, b) => b[1] - a[1])[0];
  const itemShare = topItem && itemWeight ? topItem[1] / itemWeight : 0;

  const textVotes = new Map<string, number>();
  for (const [re, key, w] of TEXT_CLUES) {
    const hits = input.text.match(new RegExp(re.source, 'gi'))?.length ?? 0;
    if (hits) textVotes.set(key, (textVotes.get(key) ?? 0) + Math.min(2, hits) * w);
  }
  const topText = [...textVotes.entries()].sort((a, b) => b[1] - a[1])[0];

  // A supermarket sells food, a restaurant sells "food": groceries vs dining is decided by the shop.
  const reconcile = (shop: string, items: string | undefined) => (shop === 'groceries' && items === 'food') || (shop === 'food' && items === 'groceries');

  // Only shops that sell many kinds of things (supermarkets, pharmacies, department stores) get
  // per-item categories; popcorn at a cinema or a booking fee belongs to the outing. Fees, charges
  // and deposits always stay with the purchase.
  const withItemKeys = (key: string) =>
    MIXED_BASKET.has(key) ? itemKeys.map((k, i) => (k && k !== key && !reconcile(key, k) && !FEE_LINE.test(input.items[i]) ? k : null)) : itemKeys.map(() => null);

  if (input.directoryCategory) {
    const key = input.directoryCategory;
    const agrees = !topItem || topItem[0] === key || reconcile(key, topItem[0]);
    return { key, confidence: agrees ? 0.92 : 0.82, reason: `Usual category for ${input.merchant ?? 'this shop'}`, itemKeys: withItemKeys(key) };
  }
  const fromName = input.merchant ? shopKind(input.merchant) : null;
  if (fromName) {
    const agrees = !topItem || topItem[0] === fromName || reconcile(fromName, topItem[0]);
    const textAgrees = topText?.[0] === fromName;
    // A generic trading name ("… Trading", "… Enterprise") is weak on its own.
    const weak = fromName === 'shopping' && /\b(?:trading|enterprise)\b/i.test(input.merchant ?? '') && topItem && topItem[0] !== 'shopping';
    if (!weak) {
      const confidence = agrees ? (textAgrees || topItem ? 0.86 : 0.8) : itemShare >= 0.6 ? 0.55 : 0.7;
      const key = !agrees && itemShare >= 0.6 && topItem ? topItem[0] : fromName;
      return { key, confidence, reason: key === fromName ? `"${input.merchant}" sounds like ${LABEL[key] ?? key}` : `Most items look like ${LABEL[key] ?? key}`, itemKeys: withItemKeys(key) };
    }
  }
  if (topItem && topText && (topItem[0] === topText[0] || reconcile(topText[0], topItem[0]))) {
    const key = topText[0];
    return { key, confidence: 0.78, reason: `The items and wording look like ${LABEL[key] ?? key}`, itemKeys: withItemKeys(key) };
  }
  if (topText && topText[1] >= 3) {
    const key = topText[0];
    return { key, confidence: 0.68, reason: `The receipt's wording looks like ${LABEL[key] ?? key}`, itemKeys: withItemKeys(key) };
  }
  if (topItem && itemShare >= 0.5) {
    const key = topItem[0];
    return { key, confidence: itemShare >= 0.8 ? 0.7 : 0.6, reason: `Most items look like ${LABEL[key] ?? key}`, itemKeys: withItemKeys(key) };
  }
  if (topText) {
    const key = topText[0];
    return { key, confidence: 0.55, reason: `The receipt's wording looks like ${LABEL[key] ?? key}`, itemKeys: withItemKeys(key) };
  }
  return { key: null, confidence: 0.3, reason: null, itemKeys: itemKeys.map(() => null) };
}
