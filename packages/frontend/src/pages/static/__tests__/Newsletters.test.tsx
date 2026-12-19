import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { telegramChannelFor, type Language, type PublicArticle } from '@gwj/shared-types';
import { LanguageProvider } from '../../../lib/i18n';
import { localizePath } from '../../../lib/locale';
import { formatDate } from '../../../lib/format';
import { Newsletters } from '../Newsletters';

function view(lang: Language, articles: PublicArticle[] = [], accepting = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['newsletter', 'status'], { accepting });
  client.setQueryData(['articles', 'edition', lang], { data: articles });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[localizePath(lang, '/newsletters')]}>
        <LanguageProvider lang={lang}>
          <Newsletters />
        </LanguageProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const now = new Date().toISOString();
const article: PublicArticle = {
  id: '1',
  slug: 'el-puerto',
  title: 'El puerto reabre tras la tormenta',
  deck: 'Vuelve el tráfico marítimo.',
  category: 'World',
  language: 'es',
  author: 'María Ruiz',
  body: 'Artículo completo.',
  status: 'published',
  featured: 0,
  tags: [],
  seo: {},
  publishedAt: now,
  createdAt: now,
  updatedAt: now,
};

describe('Newsletters', () => {
  it.each([
    ['en', 'Morning Briefing', 'Email address', 'View a sample newsletter'],
    ['es', 'Resumen de la mañana', 'Correo electrónico', 'Ver el boletín de muestra'],
    ['fr', 'Le point du matin', 'Adresse e-mail', 'Voir un exemple de newsletter'],
  ] as const)(
    'offers one %s signup and the full sample when there is no recent story',
    (lang, title, label, sample) => {
      view(lang);
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(title);
      expect(screen.getByRole('textbox')).toHaveAccessibleName(label);
      expect(screen.getByRole('textbox')).toHaveAccessibleDescription();
      expect(screen.queryByRole('article')).toBeNull();
      const link = screen.getByRole('link', { name: new RegExp(sample) });
      expect(link).toHaveAttribute(
        'href',
        expect.stringContaining(`/api/newsletter/preview?language=${lang}`),
      );
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      const channel = telegramChannelFor(lang);
      expect(screen.getByRole('link', { name: new RegExp(channel.handle) })).toHaveAttribute(
        'href',
        channel.url,
      );
    },
  );

  it('selects only one briefing at a time and previews the chosen issue', () => {
    view('es');
    const morning = screen.getByRole('radio', { name: /Resumen de la mañana.*07:00/ });
    const evening = screen.getByRole('radio', { name: /Resumen de la noche.*19:00/ });
    expect(morning).toBeChecked();
    expect(evening).not.toBeChecked();
    fireEvent.click(evening);
    expect(morning).not.toBeChecked();
    expect(evening).toBeChecked();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Resumen de la noche');
    expect(screen.getByRole('link', { name: /Ver el boletín de muestra/ })).toHaveAttribute(
      'href',
      expect.stringContaining('?language=es&briefing=evening'),
    );
  });

  it('links a recent story with its localized section, date and responsive photo', () => {
    view('es', [
      { ...article, id: '2', slug: 'otra', title: 'Otra noticia' },
      {
        ...article,
        heroImage: {
          url: 'https://cdn.example.test/port.webp',
          alt: 'Barcos en el puerto',
          width: 1200,
          variants: [{ width: 400, url: 'https://cdn.example.test/small.webp' }],
        },
      },
    ]);
    expect(screen.getByRole('link', { name: article.title })).toHaveAttribute(
      'href',
      '/es/article/el-puerto',
    );
    expect(screen.getByText('Mundo')).toBeInTheDocument();
    expect(screen.getByText(formatDate(now, 'es'))).toBeInTheDocument();
    expect(screen.getByAltText('The Global World Journal')).toHaveAttribute(
      'src',
      '/brand/masthead.png',
    );
    const image = screen.getByAltText('Barcos en el puerto');
    expect(image.getAttribute('srcset')).toContain('small.webp 400w');
    Object.defineProperty(image, 'currentSrc', { value: 'https://cdn.example.test/small.webp' });
    fireEvent.error(image);
    expect(image).not.toHaveAttribute('srcset');
    expect(image).toHaveAttribute('src', 'https://cdn.example.test/port.webp');
    fireEvent.error(image);
    expect(screen.queryByAltText('Barcos en el puerto')).toBeNull();
    expect(screen.getByText('Vuelve el tráfico marítimo.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: article.title })).toBeInTheDocument();
  });

  it('keeps the story and sample available when sign-ups are closed', () => {
    view('es', [article], false);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Vuelve el tráfico marítimo.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ver el boletín de muestra/ })).toBeInTheDocument();
  });
});
