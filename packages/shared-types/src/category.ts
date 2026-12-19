import type { Language } from './language';
import { z } from 'zod';

export const CATEGORIES = [
  'World',
  'Business',
  'Markets',
  'Tech',
  'Politics',
  'Opinion',
  'Arts',
] as const;

export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;

export const CategoryDocSchema = z.object({
  slug: z.string(),
  name: CategorySchema,
  order: z.number().int().min(0),
});
export type CategoryDoc = z.infer<typeof CategoryDocSchema>;

export function categorySlug(name: Category): string {
  return name.toLowerCase();
}

/**
 * Localized section names. English IS the canonical `Category` value, so the
 * `en` edition simply returns it; `es`/`fr` provide a translation per category.
 */
const CATEGORY_LABELS: Record<Exclude<Language, 'en'>, Record<Category, string>> = {
  es: {
    World: 'Mundo',
    Business: 'Negocios',
    Markets: 'Mercados',
    Tech: 'Tecnología',
    Politics: 'Política',
    Opinion: 'Opinión',
    Arts: 'Cultura',
  },
  fr: {
    World: 'Monde',
    Business: 'Affaires',
    Markets: 'Marchés',
    Tech: 'Tech',
    Politics: 'Politique',
    Opinion: 'Opinion',
    Arts: 'Arts',
  },
};

/** The localized label for a section. English returns the category value itself. */
export function categoryLabel(category: Category, lang: Language): string {
  if (lang === 'en') {
    return category;
  }
  return CATEGORY_LABELS[lang][category];
}
