import type { Language } from '@gwj/shared-types';

interface NewslettersCopy {
  frequency: string;
  intro: string;
  eveningIntro: string;
  choose: string;
  city: string;
  sample: string;
  newTab: string;
  telegram: string;
}

export const NEWSLETTERS_COPY: Record<Language, NewslettersCopy> = {
  en: {
    city: 'New York',
    choose: 'Choose a briefing',
    eveningIntro:
      'Catch up on the afternoon’s news with short summaries and links. Confirm the evening issue separately from the morning one.',
    frequency: 'Free daily newsletter',
    intro:
      'Start your morning with the day’s top stories, a short summary of each and links to the full reporting.',
    sample: 'View a sample newsletter',
    newTab: 'Opens in a new tab',
    telegram: 'Get headlines on your phone as we publish them throughout the day.',
  },
  es: {
    city: 'Madrid',
    choose: 'Elige un boletín',
    eveningIntro:
      'Ponte al día con las noticias de la tarde, sus resúmenes y enlaces. La suscripción de la noche se confirma por separado.',
    frequency: 'Boletín diario gratuito',
    intro:
      'Recibe cada mañana las noticias más importantes del día, un breve resumen de cada una y enlaces a los artículos completos.',
    sample: 'Ver el boletín de muestra',
    newTab: 'Se abre en otra pestaña',
    telegram: 'Recibe los titulares en tu móvil a medida que los publicamos.',
  },
  fr: {
    city: 'Paris',
    choose: 'Choisissez une newsletter',
    eveningIntro:
      'Retrouvez les actualités de l’après-midi, leurs résumés et les liens vers les articles. L’abonnement du soir se confirme séparément.',
    frequency: 'Newsletter quotidienne gratuite',
    intro:
      'Retrouvez chaque matin les grands titres du jour, un résumé de chaque sujet et les liens vers les articles complets.',
    sample: 'Voir un exemple de newsletter',
    newTab: 'Ouvre un nouvel onglet',
    telegram: 'Retrouvez les titres de la journée sur notre chaîne en anglais.',
  },
};
