export type LabelledField = 'country' | 'region' | 'producer' | 'altitude' | 'variety' | 'process' | 'notes';

// Words roasters put in front of a detail, in English, German, French, Italian, Spanish, Dutch and Japanese.
const LABEL_WORDS: Record<LabelledField, string[]> = {
  country: ['origin', 'country', 'country of origin', 'origine', 'pays', "pays d'origine", 'origen', 'país', 'pais', 'paese', 'herkunft', 'ursprung', 'land', 'herkomst', 'land van herkomst', '生産国', '産地', '国'],
  region: ['region', 'région', 'regione', 'región', 'regio', '地域', 'エリア'],
  producer: ['producer', 'producer name', 'producer/farm', 'farm/producer', 'farm', 'farm name', 'farmer', 'producteur', 'ferme', 'produttore', 'fattoria', 'productor', 'finca', 'produzent', 'erzeuger', 'producent', '生産者', '農園'],
  altitude: ['altitude', 'elevation', 'altitud', 'altitudine', 'anbauhöhe', 'höhe', 'hoogte', '標高'],
  variety: ['varietal', 'varietals', 'varietal(s)', 'variety', 'variety(ies)', 'varieties', 'cultivar', 'varietät', 'sorte', 'variété', 'variétés', 'cépage', 'varietà', 'variedad', 'variedades', 'variëteit', '品種'],
  process: ['process', 'processing', 'process method', 'processing method', 'aufbereitung', 'aufbereitungsmethode', 'verarbeitung', 'procédé', 'traitement', 'processo', 'lavorazione', 'proceso', 'procesamiento', 'verwerking', 'verwerkingsmethode', '精製', '精製方法', '処理方法'],
  notes: ['tasting notes', 'flavour notes', 'flavor notes', 'notes', 'flavour', 'flavor', 'flavour profile', 'flavor profile', 'taste', 'taste notes', 'cup profile', 'cupping notes', 'tasting profile', 'in the cup', 'geschmack', 'geschmacksnotizen', 'geschmacksprofil', 'aromen', 'notes de dégustation', 'arômes', 'profil aromatique', 'note di degustazione', 'notas de cata', 'notas de sabor', 'perfil de sabor', 'smaaknotities', 'smaak', 'noten', 'tastes like', 'coffee tastes like', 'flavours', 'flavors', 'taste profile', 'cupping profile', '味', '風味', 'フレーバー', 'テイスティングノート'],
};

const FIELD_BY_WORD = new Map<string, LabelledField>();
for (const [field, words] of Object.entries(LABEL_WORDS) as [LabelledField, string[]][]) {
  for (const word of words) FIELD_BY_WORD.set(word, field);
}

function escapeForPattern(word: string): string {
  return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\//g, '\\s*\\/\\s*').replace(/ /g, '\\s+');
}

const LABEL_AT_START = new RegExp(
  `^(${[...FIELD_BY_WORD.keys()].sort((a, b) => b.length - a.length).map(escapeForPattern).join('|')})(?=[\\s:|\\u2013\\u2014\\uFF1A-]|$)`,
  'i',
);

const LABEL_AFTER_SPACE = new RegExp(
  `\\s(${[...FIELD_BY_WORD.keys()].sort((a, b) => b.length - a.length).map(escapeForPattern).join('|')})(?=\\s*[:\\uFF1A])`,
  'gi',
);

// Shops often drop the line breaks: "ColombiaFarm: Los ChorrosRegion: Huila" or "Origin: Kenya Process: Washed".
export function breakBeforeLabels(text: string): string {
  return text
    .replace(/(?<=[\p{Ll}\d.)])(?=\p{Lu}[\p{L} ,/&-]{2,30}:)/gu, '\n')
    .replace(/\s(?=\p{Lu}{4,}:)/gu, '\n')
    .replace(LABEL_AFTER_SPACE, (match, label: string) => (/^\p{Lu}/u.test(label) ? `\n${label}` : match));
}

export interface LabelMatch {
  field: LabelledField;
  label: string;
  value: string;
  separated: boolean;
}

export function matchLabel(line: string): LabelMatch | undefined {
  const match = LABEL_AT_START.exec(line);
  if (!match) return undefined;
  const label = match[1];
  const field = FIELD_BY_WORD.get(label.toLowerCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' '));
  if (!field) return undefined;
  const rest = line.slice(label.length);
  const separator = /^\s*(?:[:|\u2013\u2014\uFF1A]|-(?=\s))\s*/.exec(rest);
  return { field, label, value: (separator ? rest.slice(separator[0].length) : rest).trim(), separated: separator !== null };
}

const COUNTRY_NAMES: Record<string, string[]> = {
  Brazil: ['brazil', 'brasil', 'brasilien', 'brésil'],
  Burundi: ['burundi'],
  Cameroon: ['cameroon'],
  China: ['china', 'yunnan'],
  Colombia: ['colombia', 'kolumbien', 'colombie', 'colômbia'],
  'Costa Rica': ['costa rica'],
  Cuba: ['cuba'],
  'DR Congo': ['dr congo', 'drc', 'democratic republic of congo', 'democratic republic of the congo', 'congo'],
  Ecuador: ['ecuador'],
  'El Salvador': ['el salvador'],
  Ethiopia: ['ethiopia', 'äthiopien', 'éthiopie', 'etiopía', 'etiopia', 'ethiopië'],
  Guatemala: ['guatemala'],
  Haiti: ['haiti'],
  Honduras: ['honduras'],
  India: ['india', 'indien', 'inde'],
  Indonesia: ['indonesia', 'indonesien', 'indonésie', 'indonesië', 'sumatra', 'java', 'sulawesi', 'bali', 'flores'],
  Jamaica: ['jamaica'],
  Kenya: ['kenya', 'kenia'],
  Laos: ['laos'],
  Malawi: ['malawi'],
  Mexico: ['mexico', 'mexiko', 'mexique', 'méxico'],
  Myanmar: ['myanmar', 'burma'],
  Nicaragua: ['nicaragua'],
  Panama: ['panama'],
  'Papua New Guinea': ['papua new guinea', 'papua-neuguinea', 'png'],
  Peru: ['peru', 'pérou', 'perú'],
  Philippines: ['philippines'],
  Rwanda: ['rwanda', 'ruanda'],
  Tanzania: ['tanzania', 'tansania', 'tanzanie'],
  Thailand: ['thailand', 'thaïlande'],
  Uganda: ['uganda', 'ouganda'],
  Vietnam: ['vietnam', 'viet nam'],
  Yemen: ['yemen'],
  Zambia: ['zambia'],
  Zimbabwe: ['zimbabwe'],
};

const COUNTRY_PATTERNS = Object.entries(COUNTRY_NAMES).map(([country, names]) => ({
  country,
  pattern: new RegExp(`(?<![\\p{L}])(?:${names.map((name) => name.replace(/ /g, '\\s+')).join('|')})(?![\\p{L}])`, 'iu'),
}));

// The first producing country named in the text, so "Region: Nariño, Colombia" or "Kenya Rungeto Kii" gives a country.
export function findCountry(text: string): string | undefined {
  let best: { country: string; index: number } | undefined;
  for (const { country, pattern } of COUNTRY_PATTERNS) {
    const index = pattern.exec(text)?.index;
    if (index !== undefined && (!best || index < best.index)) best = { country, index };
  }
  return best?.country;
}
