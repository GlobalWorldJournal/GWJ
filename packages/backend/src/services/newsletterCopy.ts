import type { Language, NewsletterBriefing } from '@gwj/shared-types';

/** Reader-facing text for the email and its public sample. */
export interface NewsletterCopy {
  confirmSubject: string;
  confirmIntro: string;
  confirmButton: string;
  confirmIgnore: string;
  digestName: string;
  digestFooter: string;
  unsubscribe: string;
  readMore: string;
  moreNews: string;
  homepage: string;
  sample: string;
  subscribe: string;
  empty: string;
  minutes: (n: number) => string;
}

export const NEWSLETTER_COPY: Record<Language, NewsletterCopy> = {
  en: {
    confirmSubject: 'Confirm your subscription to The Global World Journal',
    confirmIntro:
      'Confirm your email to receive our morning selection of headlines, short summaries and links to the full stories.',
    confirmButton: 'Confirm subscription',
    confirmIgnore: 'If you didn’t sign up, you can ignore this email. You won’t be subscribed.',
    digestName: 'Morning Briefing',
    digestFooter: 'You’re receiving this email because you signed up for the Morning Briefing.',
    unsubscribe: 'Unsubscribe',
    readMore: 'Read the full story',
    moreNews: 'More to read',
    homepage: 'See the latest news',
    sample: 'Sample issue',
    subscribe: 'Get the free newsletter',
    empty: 'Our next selection of stories will appear here.',
    minutes: (n) => `${n} min read`,
  },
  es: {
    confirmSubject: 'Confirma tu suscripción a The Global World Journal',
    confirmIntro:
      'Confirma tu correo para recibir cada mañana nuestra selección de noticias, con un breve resumen y enlaces a los artículos completos.',
    confirmButton: 'Confirmar suscripción',
    confirmIgnore:
      'Si no lo has pedido tú, puedes ignorar este correo. La suscripción no se activará.',
    digestName: 'Resumen de la mañana',
    digestFooter: 'Recibes este correo porque te suscribiste al Resumen de la mañana.',
    unsubscribe: 'Darse de baja',
    readMore: 'Leer la noticia completa',
    moreNews: 'Más noticias',
    homepage: 'Ver las últimas noticias',
    sample: 'Boletín de muestra',
    subscribe: 'Suscribirme gratis',
    empty: 'Aquí encontrarás nuestra próxima selección de noticias.',
    minutes: (n) => `${n} min de lectura`,
  },
  fr: {
    confirmSubject: 'Confirmez votre abonnement à The Global World Journal',
    confirmIntro:
      'Confirmez votre adresse e-mail pour recevoir chaque matin notre sélection de titres, avec un résumé et un lien vers chaque article.',
    confirmButton: 'Confirmer l’abonnement',
    confirmIgnore:
      'Si vous n’êtes pas à l’origine de cette demande, ignorez ce message. Votre inscription ne sera pas activée.',
    digestName: 'Le point du matin',
    digestFooter:
      'Vous recevez cet e-mail car vous êtes abonné à notre newsletter Le point du matin.',
    unsubscribe: 'Se désabonner',
    readMore: 'Lire la suite de l’article',
    moreNews: 'À lire aussi',
    homepage: 'Voir les dernières actualités',
    sample: 'Exemple de newsletter',
    subscribe: 'S’inscrire gratuitement',
    empty: 'Notre prochaine sélection d’articles paraîtra ici.',
    minutes: (n) => `${n} min de lecture`,
  },
};

const evening: Record<
  Language,
  Pick<NewsletterCopy, 'digestName' | 'confirmSubject' | 'confirmIntro' | 'digestFooter'>
> = {
  en: {
    digestName: 'Evening Briefing',
    confirmSubject: 'Confirm your GWJ Evening Briefing subscription',
    confirmIntro:
      'Confirm your email to receive our Evening Briefing in English. This subscription is separate from the morning edition.',
    digestFooter:
      'You signed up for the Evening Briefing. Unsubscribing here only cancels this edition.',
  },
  es: {
    digestName: 'Resumen de la noche',
    confirmSubject: 'Confirma tu suscripción al Resumen de la noche de GWJ',
    confirmIntro:
      'Confirma tu correo para recibir el Resumen de la noche en español. Esta suscripción es independiente del boletín de la mañana.',
    digestFooter: 'Te suscribiste al Resumen de la noche. La baja solo afecta a este boletín.',
  },
  fr: {
    digestName: 'Le point du soir',
    confirmSubject: 'Confirmez votre abonnement à la newsletter du soir de GWJ',
    confirmIntro:
      'Confirmez votre adresse e-mail pour recevoir Le point du soir en français. Cet abonnement est indépendant de celui du matin.',
    digestFooter:
      'Vous recevez Le point du soir à votre demande. Le désabonnement ne concerne que cette newsletter.',
  },
};

export function briefingCopy(language: Language, briefing: NewsletterBriefing = 'morning') {
  const copy = NEWSLETTER_COPY[language];
  return briefing === 'evening' ? { ...copy, ...evening[language] } : copy;
}
