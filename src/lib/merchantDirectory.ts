/**
 * Common merchants, mostly Singapore-based, with the spellings and abbreviations that show up on
 * receipts and statements. It is one signal among several when reading a receipt: unfamiliar shops
 * are still found from the receipt layout (see receiptMerchant.ts), and the user's own corrections
 * (their saved merchant names) take priority over this list.
 *
 * `strict` marks names that are also ordinary words ("Giant", "Popular", "Cheers"): those only
 * match when they make up most of a line, never as a word inside an item name.
 */
export interface KnownMerchant {
  name: string;
  aliases: string[];
  domains?: string[];
  strict?: boolean;
}

export const KNOWN_MERCHANTS: KnownMerchant[] = [
  // Drinks, cafes and bakeries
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
  { name: 'The Coffee Bean & Tea Leaf', aliases: ['coffee bean', 'the coffee bean & tea leaf', 'coffee bean and tea leaf'], domains: ['coffeebean'] },
  { name: 'Tim Hortons', aliases: ['tim hortons'] },
  { name: 'BreadTalk', aliases: ['breadtalk', 'bread talk'], domains: ['breadtalk'] },
  { name: 'Paris Baguette', aliases: ['paris baguette'] },
  { name: 'Four Leaves', aliases: ['four leaves'] },
  { name: 'Bengawan Solo', aliases: ['bengawan solo'] },
  { name: 'Old Chang Kee', aliases: ['old chang kee'], domains: ['oldchangkee'] },
  { name: 'Mr Bean', aliases: ['mr bean', 'mr. bean'] },
  { name: 'Polar Puffs & Cakes', aliases: ['polar puffs', 'polar puffs & cakes'] },
  { name: 'Tiong Bahru Bakery', aliases: ['tiong bahru bakery'] },
  // Fast food and restaurants
  { name: "McDonald's", aliases: ['mcdonalds', "mcdonald's", 'mcdonald', 'mc donalds', 'mcd'], domains: ['mcdonalds'] },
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
  { name: 'Pizza Hut', aliases: ['pizza hut'] },
  { name: "Domino's", aliases: ['dominos', "domino's", 'domino pizza'] },
  { name: 'Din Tai Fung', aliases: ['din tai fung'] },
  { name: 'Crystal Jade', aliases: ['crystal jade'] },
  { name: 'Sushiro', aliases: ['sushiro'] },
  { name: 'Genki Sushi', aliases: ['genki sushi'] },
  { name: 'Sukiya', aliases: ['sukiya'] },
  { name: 'Saizeriya', aliases: ['saizeriya'] },
  { name: "Swensen's", aliases: ['swensens', "swensen's"] },
  { name: 'Fun Toast', aliases: ['fun toast'] },
  { name: 'Kopitiam', aliases: ['kopitiam'] },
  { name: 'Koufu', aliases: ['koufu'] },
  { name: 'Food Republic', aliases: ['food republic'] },
  { name: 'Food Junction', aliases: ['food junction'] },
  // Supermarkets, convenience and pharmacies
  { name: 'NTUC FairPrice', aliases: ['ntuc fairprice', 'fairprice', 'fair price', 'fairprice finest', 'fairprice xtra', 'ntuc fairprice co-operative'], domains: ['fairprice'] },
  { name: 'Cold Storage', aliases: ['cold storage'], domains: ['coldstorage'] },
  { name: 'Giant', aliases: ['giant', 'giant hypermarket'], strict: true },
  { name: 'Sheng Siong', aliases: ['sheng siong'], domains: ['shengsiong'] },
  { name: 'Don Don Donki', aliases: ['don don donki', 'dondondonki', 'donki', 'don quijote'], domains: ['donki'] },
  { name: '7-Eleven', aliases: ['7-eleven', '7 eleven', '7eleven', 'seven eleven', 'seven-eleven'] },
  { name: 'Cheers', aliases: ['cheers'], strict: true },
  { name: 'Guardian', aliases: ['guardian', 'guardian health & beauty'], strict: true },
  { name: 'Watsons', aliases: ['watsons'] },
  { name: 'Unity Pharmacy', aliases: ['unity pharmacy'] },
  { name: 'Mustafa Centre', aliases: ['mustafa', 'mustafa centre'] },
  // Retail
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
  { name: 'Cotton On', aliases: ['cotton on'] },
  { name: 'H&M', aliases: ['h&m', 'h & m', 'hennes & mauritz'] },
  { name: 'Zara', aliases: ['zara'], strict: true },
  { name: 'Charles & Keith', aliases: ['charles & keith', 'charles and keith'] },
  { name: 'Sephora', aliases: ['sephora'] },
  // Transport, fuel and entertainment
  { name: 'Shell', aliases: ['shell'], strict: true },
  { name: 'Esso', aliases: ['esso'] },
  { name: 'Caltex', aliases: ['caltex'] },
  { name: 'SPC', aliases: ['spc'], strict: true },
  { name: 'Golden Village', aliases: ['golden village'] },
  { name: 'Shaw Theatres', aliases: ['shaw theatres', 'shaw theatre'] },
  { name: 'Cathay Cineplexes', aliases: ['cathay cineplexes', 'cathay cineplex'] },
];
