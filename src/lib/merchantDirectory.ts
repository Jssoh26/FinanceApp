/**
 * Common merchants, mostly Singapore-based with regional chains, with the spellings and
 * abbreviations that show up on receipts and statements, and the kind of spending each one usually
 * is. It is one signal among several when reading a receipt: unfamiliar shops are still found from
 * the receipt layout (see receiptMerchant.ts), and the user's own corrections (their saved merchant
 * names and learned aliases) take priority over this list.
 *
 * `strict` marks names that are also ordinary words or generic trade names ("Giant", "Popular",
 * "Kopitiam"): those only match when they make up most of a line, never as a word inside a longer
 * name ("Ah Seng Kopitiam" is not the Kopitiam chain).
 *
 * `category` is a category system key (see default_category_catalog in the database).
 */
export interface KnownMerchant {
  name: string;
  aliases: string[];
  domains?: string[];
  strict?: boolean;
  category?: string;
}

const m = (category: string, list: Omit<KnownMerchant, 'category'>[]): KnownMerchant[] => list.map((x) => ({ ...x, category }));

export const KNOWN_MERCHANTS: KnownMerchant[] = [
  // Drinks, cafes and bakeries
  ...m('food', [
    { name: 'KOI Thé', aliases: ['koi the', 'koi thé', 'koi cafe', 'koithe'], domains: ['koithe'] },
    { name: 'Starbucks', aliases: ['starbucks', 'starbucks coffee'], domains: ['starbucks'] },
    { name: 'Toast Box', aliases: ['toast box', 'toastbox'], domains: ['toastbox'] },
    { name: 'Ya Kun Kaya Toast', aliases: ['ya kun', 'yakun', 'ya kun kaya toast'], domains: ['yakun'] },
    { name: 'Gong Cha', aliases: ['gong cha', 'gongcha'], domains: ['gongcha'] },
    { name: 'LiHO TEA', aliases: ['liho', 'liho tea'], domains: ['liho'] },
    { name: 'CHAGEE', aliases: ['chagee'], domains: ['chagee'] },
    { name: 'Mixue', aliases: ['mixue', 'mixue ice cream & tea'] },
    { name: 'HEYTEA', aliases: ['heytea', 'hey tea'] },
    { name: 'Playmade', aliases: ['playmade'] },
    { name: 'Each A Cup', aliases: ['each a cup', 'each-a-cup'] },
    { name: 'Luckin Coffee', aliases: ['luckin', 'luckin coffee'] },
    { name: 'Flash Coffee', aliases: ['flash coffee'] },
    { name: 'Coffee Bean & Tea Leaf', aliases: ['coffee bean', 'the coffee bean & tea leaf', 'coffee bean and tea leaf'], domains: ['coffeebean'] },
    { name: 'Tim Hortons', aliases: ['tim hortons'] },
    { name: '% Arabica', aliases: ['% arabica', 'arabica coffee'] },
    { name: 'Common Man Coffee Roasters', aliases: ['common man coffee', 'common man coffee roasters'] },
    { name: 'Tealive', aliases: ['tealive'] },
    { name: 'Tiger Sugar', aliases: ['tiger sugar'] },
    { name: 'The Alley', aliases: ['the alley'], strict: true },
    { name: 'BreadTalk', aliases: ['breadtalk', 'bread talk'], domains: ['breadtalk'] },
    { name: 'Paris Baguette', aliases: ['paris baguette'] },
    { name: 'Four Leaves', aliases: ['four leaves'] },
    { name: 'Bengawan Solo', aliases: ['bengawan solo'] },
    { name: 'Old Chang Kee', aliases: ['old chang kee'], domains: ['oldchangkee'] },
    { name: 'Mr Bean', aliases: ['mr bean', 'mr. bean'] },
    { name: 'Polar Puffs & Cakes', aliases: ['polar puffs', 'polar puffs & cakes'] },
    { name: 'Tiong Bahru Bakery', aliases: ['tiong bahru bakery'] },
    { name: 'Swee Heng', aliases: ['swee heng', 'swee heng bakery'] },
    { name: 'Prima Deli', aliases: ['prima deli'] },
    { name: 'Délifrance', aliases: ['delifrance', 'délifrance'] },
    { name: "Auntie Anne's", aliases: ["auntie anne's", 'auntie annes'] },
    { name: 'Llao Llao', aliases: ['llao llao', 'llaollao'] },
    { name: 'Baskin-Robbins', aliases: ['baskin robbins', 'baskin-robbins'] },
    { name: "Häagen-Dazs", aliases: ['haagen dazs', 'häagen-dazs', 'haagen-dazs'] },
    // Fast food and restaurants
    { name: "McDonald's", aliases: ['mcdonalds', "mcdonald's", 'mcdonald', 'mc donalds', 'mcd', 'mcdelivery'], domains: ['mcdonalds', 'mcdelivery'] },
    { name: 'KFC', aliases: ['kfc', 'kentucky fried chicken'], domains: ['kfc'] },
    { name: 'Burger King', aliases: ['burger king'], domains: ['burgerking'] },
    { name: 'Subway', aliases: ['subway'], strict: true },
    { name: 'MOS Burger', aliases: ['mos burger'] },
    { name: 'Jollibee', aliases: ['jollibee'] },
    { name: 'Texas Chicken', aliases: ['texas chicken'] },
    { name: 'Popeyes', aliases: ['popeyes'] },
    { name: '4Fingers', aliases: ['4fingers', '4 fingers'] },
    { name: 'Wingstop', aliases: ['wingstop'] },
    { name: 'Shake Shack', aliases: ['shake shack'] },
    { name: 'Five Guys', aliases: ['five guys'] },
    { name: 'Carl’s Jr.', aliases: ["carl's jr", 'carls jr'] },
    { name: 'A&W', aliases: ['a&w', 'a & w'], strict: true },
    { name: 'Pizza Hut', aliases: ['pizza hut'] },
    { name: "Domino's", aliases: ['dominos', "domino's", 'domino pizza'] },
    { name: "Mr. Teh Tarik", aliases: ['mr teh tarik', 'mr. teh tarik'] },
    { name: 'Din Tai Fung', aliases: ['din tai fung'] },
    { name: 'Crystal Jade', aliases: ['crystal jade'] },
    { name: 'Paradise Dynasty', aliases: ['paradise dynasty'] },
    { name: 'Tim Ho Wan', aliases: ['tim ho wan'] },
    { name: 'Haidilao', aliases: ['haidilao', 'hai di lao', 'haidilao hot pot'] },
    { name: 'Sushiro', aliases: ['sushiro'] },
    { name: 'Sushi Tei', aliases: ['sushi tei'] },
    { name: 'Genki Sushi', aliases: ['genki sushi'] },
    { name: 'Ichiban Sushi', aliases: ['ichiban sushi'] },
    { name: 'Ajisen Ramen', aliases: ['ajisen', 'ajisen ramen'] },
    { name: 'Ippudo', aliases: ['ippudo'] },
    { name: 'Pepper Lunch', aliases: ['pepper lunch'] },
    { name: 'Sukiya', aliases: ['sukiya'] },
    { name: 'Yoshinoya', aliases: ['yoshinoya'] },
    { name: 'Saizeriya', aliases: ['saizeriya'] },
    { name: "Swensen's", aliases: ['swensens', "swensen's"] },
    { name: 'Fish & Co.', aliases: ['fish & co', 'fish and co', 'fish & co.'] },
    { name: "Jack's Place", aliases: ["jack's place", 'jacks place'] },
    { name: 'Astons', aliases: ['astons', 'astons specialities'] },
    { name: 'Collin’s', aliases: ["collin's", 'collins grille'] },
    { name: 'PastaMania', aliases: ['pastamania', 'pasta mania'] },
    { name: 'Nando’s', aliases: ["nando's", 'nandos'] },
    { name: 'Soup Restaurant', aliases: ['soup restaurant'] },
    { name: 'Song Fa Bak Kut Teh', aliases: ['song fa', 'song fa bak kut teh'] },
    { name: 'Boon Tong Kee', aliases: ['boon tong kee'] },
    { name: 'Jumbo Seafood', aliases: ['jumbo seafood'] },
    { name: 'Fun Toast', aliases: ['fun toast'] },
    { name: 'Kopitiam', aliases: ['kopitiam'], strict: true },
    { name: 'Koufu', aliases: ['koufu'] },
    { name: 'Food Republic', aliases: ['food republic'] },
    { name: 'Food Junction', aliases: ['food junction'] },
    { name: 'Kimly', aliases: ['kimly', 'kim san leng'] },
    { name: 'GrabFood', aliases: ['grabfood', 'grab food'] },
    { name: 'foodpanda', aliases: ['foodpanda', 'food panda'], domains: ['foodpanda'] },
    { name: 'Deliveroo', aliases: ['deliveroo'], domains: ['deliveroo'] },
  ]),
  // Supermarkets and convenience
  ...m('groceries', [
    { name: 'NTUC FairPrice', aliases: ['ntuc fairprice', 'fairprice', 'fair price', 'fairprice finest', 'fairprice xtra', 'ntuc fairprice co-operative', 'ntuc fairprice co-operative ltd'], domains: ['fairprice'] },
    { name: 'Cold Storage', aliases: ['cold storage'], domains: ['coldstorage'] },
    { name: 'CS Fresh', aliases: ['cs fresh'] },
    { name: 'Giant', aliases: ['giant', 'giant hypermarket'], strict: true },
    { name: 'Sheng Siong', aliases: ['sheng siong', 'sheng siong supermarket'], domains: ['shengsiong'] },
    { name: 'Don Don Donki', aliases: ['don don donki', 'dondondonki', 'donki', 'don quijote'], domains: ['donki'] },
    { name: '7-Eleven', aliases: ['7-eleven', '7 eleven', '7eleven', 'seven eleven', 'seven-eleven'] },
    { name: 'Cheers', aliases: ['cheers'], strict: true },
    { name: 'Prime Supermarket', aliases: ['prime supermarket'] },
    { name: 'U Stars Supermarket', aliases: ['u stars', 'u stars supermarket'] },
    { name: 'Little Farms', aliases: ['little farms'] },
    { name: 'Hao Mart', aliases: ['hao mart'] },
    { name: 'Mustafa Centre', aliases: ['mustafa', 'mustafa centre'] },
    { name: 'Lotus’s', aliases: ["lotus's", 'lotuss', 'tesco lotus'] },
    { name: 'AEON', aliases: ['aeon', 'aeon big'], strict: true },
    { name: 'Jaya Grocer', aliases: ['jaya grocer'] },
    { name: 'FamilyMart', aliases: ['familymart', 'family mart'] },
    { name: 'Lawson', aliases: ['lawson'], strict: true },
    { name: 'Woolworths', aliases: ['woolworths'] },
    { name: 'Coles', aliases: ['coles'], strict: true },
    { name: 'Aldi', aliases: ['aldi'], strict: true },
    { name: 'Lidl', aliases: ['lidl'], strict: true },
    { name: 'Tesco', aliases: ['tesco'] },
    { name: "Sainsbury's", aliases: ["sainsbury's", 'sainsburys'] },
    { name: 'Walmart', aliases: ['walmart', 'wal-mart'] },
    { name: 'Costco', aliases: ['costco', 'costco wholesale'] },
    { name: 'Indomaret', aliases: ['indomaret'] },
    { name: 'Alfamart', aliases: ['alfamart'] },
  ]),
  // Pharmacies and personal care
  ...m('healthcare', [
    { name: 'Guardian', aliases: ['guardian', 'guardian health & beauty', 'guardian pharmacy'], strict: true },
    { name: 'Watsons', aliases: ['watsons'] },
    { name: 'Unity Pharmacy', aliases: ['unity pharmacy', 'unity'], strict: true },
    { name: 'Raffles Medical', aliases: ['raffles medical'] },
    { name: 'Parkway Shenton', aliases: ['parkway shenton'] },
    { name: 'Boots', aliases: ['boots'], strict: true },
  ]),
  ...m('personal_care', [
    { name: 'Sephora', aliases: ['sephora'] },
    { name: 'Sasa', aliases: ['sasa'], strict: true },
    { name: 'The Body Shop', aliases: ['the body shop', 'body shop'] },
    { name: 'Innisfree', aliases: ['innisfree'] },
  ]),
  // Retail
  ...m('shopping', [
    { name: 'Daiso', aliases: ['daiso'] },
    { name: 'MINISO', aliases: ['miniso'] },
    { name: 'MUJI', aliases: ['muji'] },
    { name: 'UNIQLO', aliases: ['uniqlo'] },
    { name: 'IKEA', aliases: ['ikea'] },
    { name: 'Decathlon', aliases: ['decathlon'] },
    { name: 'Popular', aliases: ['popular', 'popular bookstore', 'popular book'], strict: true },
    { name: 'Kinokuniya', aliases: ['kinokuniya'] },
    { name: 'Courts', aliases: ['courts'], strict: true },
    { name: 'Challenger', aliases: ['challenger'], strict: true },
    { name: 'Best Denki', aliases: ['best denki'] },
    { name: 'Harvey Norman', aliases: ['harvey norman'] },
    { name: 'Gain City', aliases: ['gain city'] },
    { name: 'Apple', aliases: ['apple store', 'apple orchard road', 'apple marina bay sands'], strict: true },
    { name: 'Cotton On', aliases: ['cotton on'] },
    { name: 'H&M', aliases: ['h&m', 'h & m', 'hennes & mauritz'] },
    { name: 'Zara', aliases: ['zara'], strict: true },
    { name: 'Charles & Keith', aliases: ['charles & keith', 'charles and keith'] },
    { name: 'Pedro', aliases: ['pedro'], strict: true },
    { name: 'Love, Bonito', aliases: ['love bonito', 'love, bonito'] },
    { name: 'Giordano', aliases: ['giordano'] },
    { name: 'Bata', aliases: ['bata'], strict: true },
    { name: 'Typo', aliases: ['typo'], strict: true },
    { name: 'Toys"R"Us', aliases: ['toys r us', 'toysrus', 'toys"r"us'] },
    { name: 'Takashimaya', aliases: ['takashimaya'] },
    { name: 'Metro', aliases: ['metro'], strict: true },
    { name: 'Robinsons', aliases: ['robinsons'], strict: true },
    { name: 'Isetan', aliases: ['isetan'] },
    { name: 'Lazada', aliases: ['lazada'], domains: ['lazada'] },
    { name: 'Shopee', aliases: ['shopee'], domains: ['shopee'] },
    { name: 'Amazon', aliases: ['amazon', 'amazon.sg'], domains: ['amazon'] },
    { name: 'Taobao', aliases: ['taobao'] },
    { name: 'Selffix', aliases: ['selffix', 'selffix diy'] },
    { name: 'Bunnings', aliases: ['bunnings', 'bunnings warehouse'] },
  ]),
  ...m('gifts', [
    { name: 'Far East Flora', aliases: ['far east flora'] },
    { name: 'Interflora', aliases: ['interflora'] },
  ]),
  // Transport, fuel and travel
  ...m('transport', [
    { name: 'Shell', aliases: ['shell'], strict: true },
    { name: 'Esso', aliases: ['esso'] },
    { name: 'Caltex', aliases: ['caltex'] },
    { name: 'SPC', aliases: ['spc'], strict: true },
    { name: 'Sinopec', aliases: ['sinopec'] },
    { name: 'Petronas', aliases: ['petronas'] },
    { name: 'BP', aliases: ['bp'], strict: true },
    { name: 'ComfortDelGro', aliases: ['comfortdelgro', 'comfort delgro', 'comfortdelgro taxi', 'comfort taxi', 'citycab', 'city cab'], domains: ['cdgtaxi', 'comfortdelgro'] },
    { name: 'Strides Premier', aliases: ['strides premier', 'strides taxi'] },
    { name: 'Trans-Cab', aliases: ['trans-cab', 'trans cab', 'transcab'] },
    { name: 'Grab', aliases: ['grab', 'grabcar', 'grab taxi'], strict: true, domains: ['grab'] },
    { name: 'Gojek', aliases: ['gojek', 'go-jek'] },
    { name: 'TADA', aliases: ['tada'], strict: true },
    { name: 'SMRT', aliases: ['smrt', 'smrt taxis'] },
    { name: 'SBS Transit', aliases: ['sbs transit'] },
    { name: 'TransitLink', aliases: ['transitlink', 'transit link'] },
    { name: 'Uber', aliases: ['uber'], strict: true },
  ]),
  ...m('travel', [
    { name: 'Singapore Airlines', aliases: ['singapore airlines'] },
    { name: 'Scoot', aliases: ['scoot'], strict: true },
    { name: 'AirAsia', aliases: ['airasia', 'air asia'] },
    { name: 'Jetstar', aliases: ['jetstar'] },
    { name: 'Agoda', aliases: ['agoda'], domains: ['agoda'] },
    { name: 'Booking.com', aliases: ['booking.com'], domains: ['booking'] },
    { name: 'Klook', aliases: ['klook'], domains: ['klook'] },
  ]),
  // Entertainment and recreation
  ...m('entertainment', [
    { name: 'Golden Village', aliases: ['golden village', 'gv cinemas', 'gv'], strict: true },
    { name: 'Shaw Theatres', aliases: ['shaw theatres', 'shaw theatre'] },
    { name: 'Cathay Cineplexes', aliases: ['cathay cineplexes', 'cathay cineplex'] },
    { name: 'Timezone', aliases: ['timezone'] },
    { name: 'Teo Heng KTV', aliases: ['teo heng', 'teo heng ktv'] },
  ]),
  ...m('recreation', [
    { name: 'Universal Studios Singapore', aliases: ['universal studios singapore', 'universal studios'] },
    { name: 'Mandai Wildlife Reserve', aliases: ['mandai wildlife', 'singapore zoo', 'night safari'], strict: true },
    { name: 'Gardens by the Bay', aliases: ['gardens by the bay'] },
  ]),
  ...m('fitness', [
    { name: 'ActiveSG', aliases: ['activesg', 'active sg'] },
    { name: 'Anytime Fitness', aliases: ['anytime fitness'] },
    { name: 'Fitness First', aliases: ['fitness first'] },
    { name: 'Virgin Active', aliases: ['virgin active'] },
    { name: 'Pure Fitness', aliases: ['pure fitness', 'pure yoga'] },
    { name: 'F45', aliases: ['f45', 'f45 training'], strict: true },
  ]),
  // Bills and telcos
  ...m('bills', [
    { name: 'Singtel', aliases: ['singtel'] },
    { name: 'StarHub', aliases: ['starhub'] },
    { name: 'M1', aliases: ['m1 limited', 'm1'], strict: true },
    { name: 'SP Group', aliases: ['sp group', 'sp services'] },
  ]),
];

/**
 * Places that are printed in the address block and are never the shop: malls, buildings, estates.
 * A line that is only one of these is the outlet, not the merchant.
 */
export const PLACE_NAMES = [
  'plaza singapura', 'ion orchard', 'vivocity', 'vivo city', 'jurong point', 'tampines mall', 'tampines 1', 'century square', 'raffles city', 'raffles city shopping centre',
  'bugis junction', 'bugis+', 'bugis plus', 'suntec city', 'northpoint', 'northpoint city', 'causeway point', 'westgate', 'jem', 'jcube', 'nex', 'paragon', 'ngee ann city', 'wisma atria',
  'orchard central', '313@somerset', '313 somerset', 'somerset', 'marina bay sands', 'the shoppes', 'marina square', 'millenia walk', 'funan', 'compass one', 'waterway point', 'amk hub',
  'junction 8', 'bedok mall', 'changi airport', 'jewel changi airport', 'jewel', 'tiong bahru plaza', 'great world', 'great world city', 'i12 katong', 'parkway parade', 'white sands',
  'hougang mall', 'lot one', 'bukit panjang plaza', 'hillion mall', 'west mall', 'imm', 'clementi mall', 'the clementi mall', 'star vista', 'the star vista', 'holland village', 'novena square',
  'velocity', 'united square', 'thomson plaza', 'city square mall', 'tanjong pagar centre', 'guoco tower', 'one raffles place', 'chinatown point', 'people’s park', 'peoples park complex',
  'sun plaza', 'yew tee point', 'seletar mall', 'the seletar mall', 'punggol plaza', 'oasis terraces', 'rivervale mall', 'kallang wave mall', 'leisure park kallang', 'paya lebar quarter', 'plq',
  'sengkang grand mall', 'jurong east', 'orchard', 'orchard road', 'tampines', 'bedok', 'jurong', 'woodlands', 'yishun', 'punggol', 'sengkang', 'bishan', 'toa payoh', 'ang mo kio', 'clementi',
  'pasir ris', 'hougang', 'serangoon', 'bukit timah', 'bukit batok', 'choa chu kang', 'queenstown', 'kallang', 'geylang', 'katong', 'novena', 'dhoby ghaut', 'city hall', 'raffles place',
  'tanjong pagar', 'chinatown', 'little india', 'marina bay', 'harbourfront', 'sentosa', 'singapore', 'kuala lumpur', 'petaling jaya', 'johor bahru', 'penang', 'jakarta', 'bangkok', 'sydney',
  'melbourne', 'london', 'tokyo', 'shinjuku', 'shibuya', 'hong kong', 'new york', 'san francisco', 'berlin', 'munich', 'münchen', 'paris',
];

/**
 * Banks, card schemes, acquirers and terminal makers. They are printed on card slips and are never
 * the shop the money was spent at.
 */
export const PAYMENT_PROVIDERS = [
  'dbs', 'dbs bank', 'posb', 'ocbc', 'ocbc bank', 'uob', 'united overseas bank', 'maybank', 'citibank', 'citi', 'hsbc', 'standard chartered', 'cimb', 'rhb', 'public bank', 'bank of china',
  'icbc', 'trust bank', 'gxs', 'american express', 'amex', 'visa', 'mastercard', 'master card', 'unionpay', 'union pay', 'jcb', 'diners club', 'nets', 'enets', 'nets qr', 'paynow', 'paylah',
  'grabpay', 'shopeepay', 'alipay', 'wechat pay', 'adyen', 'stripe', 'square', 'sumup', 'worldpay', 'global payments', 'fiserv', 'first data', 'ingenico', 'verifone', 'pax', 'castles',
  '2c2p', 'fiuu', 'molpay', 'razer merchant services', 'ipay88', 'eghl', 'eftpos', 'tyro', 'paypal', 'atome', 'hoolah', 'favepay', 'payment terminal', 'card terminal', 'edc',
];
