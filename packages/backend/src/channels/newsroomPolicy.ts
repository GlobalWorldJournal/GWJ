// A release policy for GWJ's managed production service. Overrides apply to
// the whole object so an operator can roll back with a single "{}".
const english = [
  'Breaking News',
  'Breaking',
  'Ukraine',
  'European Union',
  'China',
  'G20',
  'Congress',
  'Federal Reserve',
  'Interest Rates',
  'Inflation',
  'Markets',
  'Energy',
  'Trade Policy',
  'Semiconductors',
  'Artificial Intelligence',
  'AI',
  'Cybersecurity',
  'Climate Change',
  'Culture',
  'Technology',
];
const spanish = [
  'Última hora',
  'Urgente',
  'Ucrania',
  'Unión Europea',
  'China',
  'G20',
  'Congreso',
  'Cataluña',
  'España',
  'Inflación',
  'Mercados',
  'Energía',
  'Política Comercial',
  'Semiconductores',
  'Inteligencia Artificial',
  'IA',
  'Ciberseguridad',
  'Cambio Climático',
  'Cultura',
  'Tecnología',
];

function edition(
  tags: string[],
  urgentTags: string[],
  photos: [number, number],
  text: [number, number],
) {
  return {
    instagram: { tags, urgentTags, hoursUtc: photos, stories: true },
    threads: { tags, urgentTags, hoursUtc: text, allowText: true },
  };
}

// The normal environment schema validates the release policy too.
export const newsroomPolicy = JSON.stringify({
  en: edition(english, ['Breaking News', 'Breaking'], [13, 23], [13, 2]),
  es: edition(spanish, ['Última hora', 'Urgente'], [9, 20], [7, 22]),
});
