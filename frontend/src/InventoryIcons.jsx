import { useTranslation } from "react-i18next";
import { Backpack, BookOpen, Box, FlaskConical, Gem, KeyRound, Package, ScrollText,
  Shield, Sparkles, Swords, Utensils, CircleDot, Coins } from "lucide-react";
import copper from "./assets/coins/cp.svg";
import silver from "./assets/coins/sp.svg";
import electrum from "./assets/coins/ep.svg";
import gold from "./assets/coins/gp.svg";
import platinum from "./assets/coins/pp.svg";

const coins = { cp: copper, sp: silver, ep: electrum, gp: gold, pp: platinum };
const categories = {
  weapon: Swords, armor: Shield, potion: FlaskConical, scroll: ScrollText, gem: Gem,
  equipment: Backpack, magic: Sparkles, book: BookOpen, ring: CircleDot, key: KeyRound,
  provisions: Utensils, consumables: FlaskConical, materials: Package, coins: Coins, other: Box,
};

export function CoinIcon({ denomination, decorative = false }) {
  const { t } = useTranslation();
  if (!coins[denomination]) return null;
  return <img className="coin-icon" src={coins[denomination]}
    alt={decorative ? "" : t(`currency.${denomination}.name`)} width={22} height={22} />;
}

export function CurrencyAmount({ amount, denomination }) {
  const { t, i18n } = useTranslation();
  return <span className="currency-amount">
    <CoinIcon denomination={denomination} decorative />
    {new Intl.NumberFormat(i18n.resolvedLanguage).format(amount)}
    <abbr title={t(`currency.${denomination}.name`)}>{t(`currency.${denomination}.short`)}</abbr>
  </span>;
}

const namedTypes = [
  ["weapon", /\b(espada|daga|hacha|lanza|sword|dagger|axe|spear|espasa|destral)\b/],
  ["armor", /\b(armadura|escudo|armor|armour|shield|escut)\b/],
  ["potion", /\b(pocion|potion|pocio|elixir)\b/],
  ["scroll", /\b(pergamino|scroll|pergami)\b/],
  ["gem", /\b(gema|gem|diamante|diamond|rubi|ruby)\b/],
  ["book", /\b(libro|cuaderno|book|journal|llibre|quadern|grimorio)\b/],
  ["ring", /\b(anillo|ring|anell)\b/],
  ["key", /\b(llave|key|clau)\b/],
  ["provisions", /\b(racion|raciones|ration|rations|provisiones|provisions)\b/],
  ["magic", /\b(magico|magica|magic|encantado|enchanted)\b/],
];

export function ItemCategoryIcon({ category, name = "" }) {
  const normalized = name.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
  const type = namedTypes.find(([,pattern]) => pattern.test(normalized))?.[0];
  const Icon = categories[type] ?? categories[category] ?? Box;
  return <Icon size={22} aria-hidden="true" />;
}
