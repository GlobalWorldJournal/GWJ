import type { Language } from './language';

export const PRODUCTS = [
  'GWJ Briefing',
  'GWJ Explains',
  'GWJ Live',
  'GWJ Data',
  'GWJ Fact Check',
] as const;
export type Product = (typeof PRODUCTS)[number];
export const ENDED_LIVE = 'GWJ Live · Replay';

export function productOf(kicker?: string | null): Product | undefined {
  if (kicker === ENDED_LIVE) return 'GWJ Live';
  return PRODUCTS.find((p) => p === kicker);
}

const headings = {
  en: {
    'GWJ Briefing': ['What happened', 'What to watch'],
    'GWJ Explains': ['What changed', 'Why it matters', 'What happens next'],
    'GWJ Data': ['The numbers', 'How we measured it'],
    'GWJ Fact Check': ['The claim', 'The evidence', 'The verdict'],
  },
  es: {
    'GWJ Briefing': ['Qué ha pasado', 'A qué prestar atención'],
    'GWJ Explains': ['Qué ha cambiado', 'Por qué importa', 'Qué viene ahora'],
    'GWJ Data': ['Las cifras', 'Cómo lo medimos'],
    'GWJ Fact Check': ['La afirmación', 'Las pruebas', 'El veredicto'],
  },
  fr: {
    'GWJ Briefing': ['Les faits', 'À suivre'],
    'GWJ Explains': ['Ce qui change', 'Les enjeux', 'La suite'],
    'GWJ Data': ['Les chiffres', 'Notre méthode'],
    'GWJ Fact Check': ['L’affirmation', 'Les preuves', 'Le verdict'],
  },
};

export function productOutline(product: Product, lang: Language) {
  return product === 'GWJ Live' ? [] : headings[lang][product];
}

export function splitSections(body: string) {
  const [intro, ...blocks] = body.replace(/\r\n/g, '\n').split(/^##[ \t]+/m);
  const sections = blocks.map((block) => {
    const [title, ...lines] = block.split('\n');
    return { title: title?.trim() ?? '', text: lines.join('\n').trim() };
  });
  return { intro: intro?.trim() ?? '', sections };
}

export function liveHeading(date: Date, headline: string) {
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC — ${headline.trim()}`;
}

export function parseLiveHeading(heading: string) {
  const match = /^(\d{4}-\d{2}-\d{2}) (\d\d:\d\d) UTC — (.+)$/.exec(heading);
  if (!match?.[3]) return null;
  const date = new Date(`${match[1]}T${match[2]}:00Z`);
  if (!Number.isFinite(date.getTime()) || liveHeading(date, match[3]) !== heading) return null;
  return { at: date.toISOString(), headline: match[3] };
}

const LIVE_WINDOW_MS = 6 * 60 * 60 * 1000;
export function isCurrentLive(story: { kicker?: string | null; body: string }, now = Date.now()) {
  if (story.kicker !== 'GWJ Live') return false;
  const heading = parseLiveHeading(splitSections(story.body).sections[0]?.title ?? '');
  if (!heading) return false;
  const age = now - Date.parse(heading.at);
  return age >= 0 && age < LIVE_WINDOW_MS;
}

// Drafts can be incomplete. For publication the editor must fill in the
// outline, link documentary evidence for a fact check and date each dispatch.
export function productIssue(
  kicker: string | null | undefined,
  body: string,
  lang: Language,
  now = Date.now(),
) {
  const product = productOf(kicker);
  if (!product) return;
  const { sections } = splitSections(body);
  if (!sections.length || sections.some((s) => !s.title || !s.text))
    return 'Complete every section of this edition before publishing.';
  if (product === 'GWJ Live') {
    let previous = now;
    for (const section of sections) {
      const entry = parseLiveHeading(section.title);
      if (!entry || Date.parse(entry.at) > previous)
        return 'Use dated updates in newest-first order, with no future times.';
      previous = Date.parse(entry.at);
    }
    return;
  }
  for (const title of productOutline(product, lang)) {
    if (!sections.some((s) => s.title === title))
      return `Add the “${title}” section before publishing.`;
  }
  if (product === 'GWJ Fact Check') {
    const evidence = sections.find((s) => s.title === headings[lang][product][1]);
    if (!evidence?.text.match(/(?:^|[^!])\[[^\]\n]+\]\(https:\/\/[^\s)]+\)/u))
      return 'Link the primary document in the evidence section of this fact check.';
  }
}
