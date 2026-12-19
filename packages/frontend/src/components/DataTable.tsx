import { useState } from 'react';
import type { Language } from '@gwj/shared-types';
import land from '../assets/world-land.svg';
import type { Exploration } from '../lib/dataTables';

const LABELS = {
  en: {
    compare: 'Compare',
    location: 'Location',
    map: 'World map',
    original: 'Table order',
    high: 'Highest first',
    low: 'Lowest first',
    sort: 'Sort by',
    measure: 'Measure',
    table: 'Original data',
  },
  es: {
    compare: 'Comparativa',
    location: 'Lugar',
    map: 'Mapa mundial',
    original: 'Orden de la tabla',
    high: 'De mayor a menor',
    low: 'De menor a mayor',
    sort: 'Ordenar',
    measure: 'Indicador',
    table: 'Datos originales',
  },
  fr: {
    compare: 'Comparaison',
    location: 'Lieu',
    map: 'Carte du monde',
    original: 'Ordre du tableau',
    high: 'Ordre décroissant',
    low: 'Ordre croissant',
    sort: 'Trier',
    measure: 'Indicateur',
    table: 'Données originales',
  },
};
const SELECT =
  'min-h-10 max-w-full cursor-pointer border border-rule bg-paper px-2 text-sm text-ink';

function LocationMap({
  places,
  measure,
  lang,
}: {
  places: Exploration['places'];
  measure?: Exploration['measures'][number];
  lang: Language;
}) {
  const [selected, setSelected] = useState(0);
  const place = places[selected];
  const labels = LABELS[lang];
  if (!place) return null;
  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{labels.map}</strong>
        <select
          className={SELECT}
          aria-label={labels.location}
          value={selected}
          onChange={(event) => setSelected(Number(event.target.value))}
        >
          {places.map((item, index) => (
            <option key={item.label} value={index}>
              {item.label}
            </option>
          ))}
        </select>
      </div>
      {/* Natural Earth Plate Carrée. Every point can also be selected by
          name, including coincident locations and points near the poles. */}
      <div className="relative mx-3 my-4 aspect-[2/1]">
        <img
          alt=""
          src={land}
          className="h-full w-full"
          loading="lazy"
          width="3600"
          height="1800"
        />
        {places.map((item, index) => (
          <button
            type="button"
            key={item.label}
            aria-label={item.label}
            aria-pressed={selected === index}
            title={item.label}
            className="absolute flex size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full focus-visible:z-10 aria-pressed:z-1"
            style={{
              left: `${((item.lon + 180) / 360) * 100}%`,
              top: `${((90 - item.lat) / 180) * 100}%`,
            }}
            onClick={() => setSelected(index)}
          >
            <span
              className={`rounded-full border-2 border-white shadow-sm ${selected === index ? 'size-4 bg-accent ring-1 ring-accent' : 'size-3 bg-ink'}`}
            />
          </button>
        ))}
      </div>
      <div aria-live="polite" className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
        <strong>{place.label}</strong>
        <span className="text-xs text-ink-soft">{place.coordinates}</span>
        {measure ? (
          <span className="ml-auto font-semibold">
            {measure.name} · {measure.values[selected]?.text}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Comparison({
  measure,
  lang,
}: {
  measure: Exploration['measures'][number];
  lang: Language;
}) {
  const [order, setOrder] = useState('original');
  const labels = LABELS[lang];
  const values = [...measure.values];
  if (order !== 'original')
    values.sort((a, b) => (order === 'low' ? a.number - b.number : b.number - a.number));
  const numbers = values.map((item) => item.number);
  const min = Math.min(0, ...numbers);
  const range = Math.max(0, ...numbers) - min || 1;
  const position = (n: number) => `${((n - min) / range) * 100}%`;
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <strong>{measure.name}</strong>
        <select
          className={SELECT}
          aria-label={labels.sort}
          value={order}
          onChange={(event) => setOrder(event.target.value)}
        >
          {(['original', 'high', 'low'] as const).map((key) => (
            <option key={key} value={key}>
              {labels[key]}
            </option>
          ))}
        </select>
      </div>
      <ol className="divide-y divide-rule border-y border-rule">
        {values.map(({ label, number, text }) => (
          <li
            key={label}
            className="grid grid-cols-[minmax(0,1fr)_2fr_minmax(0,.8fr)] items-center gap-3 py-2"
          >
            <span>{label}</span>
            <div aria-hidden="true" className="relative h-4">
              <div
                className="absolute inset-y-0 border-l border-ink"
                style={{ left: position(0) }}
              />
              <div
                className={`absolute inset-y-0.5 ${number < 0 ? 'bg-accent' : 'bg-ink'}`}
                style={{
                  left: position(Math.min(0, number)),
                  width: `${(Math.abs(number) / range) * 100}%`,
                }}
              />
            </div>
            <strong className="text-right tabular-nums">{text}</strong>
          </li>
        ))}
      </ol>
    </>
  );
}

export function DataTable({ data, lang }: { data: Exploration; lang: Language }) {
  const [index, setIndex] = useState(0);
  const measure = data.measures[index];
  const labels = LABELS[lang];
  return (
    <figure className="mt-6 border-t-2 border-ink pt-3 font-label text-sm">
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="kicker">GWJ Data{measure ? ` · ${labels.compare}` : ''}</span>
        {data.measures.length > 1 ? (
          <select
            className={SELECT}
            aria-label={labels.measure}
            value={index}
            onChange={(event) => setIndex(Number(event.target.value))}
          >
            {data.measures.map((item, i) => (
              <option key={item.name} value={i}>
                {item.name}
              </option>
            ))}
          </select>
        ) : null}
      </figcaption>
      {data.places.length ? (
        <LocationMap places={data.places} measure={measure} lang={lang} />
      ) : null}
      {measure ? <Comparison measure={measure} lang={lang} /> : null}
      <div className="label mt-6 text-xs font-bold">{labels.table}</div>
    </figure>
  );
}
