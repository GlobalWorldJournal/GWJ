# Publishing a GWJ Data table

Choose **GWJ Data** in **Editorial formats**. Place a plain Markdown table under the numbers heading. Keep the method heading and complete it before publication. Introduce the period, units, definitions and scope in the surrounding text. Verify every value and coordinate before publishing. The reader never estimates missing data.

This illustration uses fictional measurements. It is for preview and testing only.

```markdown
## The numbers

| City | Latitude | Longitude | Annual change | Units |
| --- | ---: | ---: | ---: | ---: |
| Madrid | 40.4 | -3.7 | -2.5% | 21 |
| Lima | -12.0 | -77 | 7.5% | 10 |
| Tokyo | 35.7 | 139.7 | 0% | 3 |

## How we measured it

This sample uses fictional values to demonstrate the display.
```

The Spanish headings are `## Las cifras` and `## Cómo lo medimos`. For French use `## Les chiffres` and `## Notre méthode`.

* Leave a blank line above and below each table. Use a leading and trailing pipe, the same number of cells on each line, unique headings, and a distinct plain-text label for every row in the first column. Keep 2–30 rows per interactive display. Avoid markup and escaped pipes in cells.
* Include up to five numeric indicators. Readers can switch between them and sort the bars without changing the table. Put units in the column heading or use a percent sign in every cell of that column. Write numbers without grouping separators, with a decimal point in English or a decimal comma in Spanish and French. Signed values are welcome. The chart always includes zero.
* To include the map, provide both latitude and longitude in signed decimal degrees. North and east are positive. Accepted headings are `Latitude`, `Latitud`, `Lat` and `Longitude`, `Longitud`, `Lon`, `Lng`. Coordinates accept a decimal point or comma in all three editions. The map does not infer locations from names. The place selector works even when markers overlap.
* Omit both coordinates for a comparison alone, or omit all indicators for a location map alone. A missing measurement, duplicate label, out-of-range point or inconsistent format suppresses interactive controls. Keep missing data clearly marked in the table instead of filling it with zero.

The public reader enhances eligible tables in the browser. The original data remains below each graphic and is available in the server-rendered HTML without JavaScript. The CMS body editor previews the interactive display. Reader controls and maps are local to the site, with no third-party map requests.

## Base map

The bundled `packages/frontend/src/assets/world-land.svg` uses [Natural Earth 1:110m physical land](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/) version 4.1.0, [public domain](https://www.naturalearthdata.com/about/terms-of-use/). It shows approximate coastlines without political boundaries. The source [archive](https://naturalearth.s3.amazonaws.com/110m_physical/ne_110m_land.zip) has SHA-256 `1926c621afd6ac67c3f36639bb1236134a48d82226dc675d3e3df53d02d2a3de`. Each polygon ring is projected onto a 3600 × 1800 plate carrée map, with longitude shifted by 180 degrees and latitude subtracted from 90 degrees, each multiplied by 10 and rounded to the nearest integer. Points use the same projection before rounding.
