# Correcciones del 18 de diciembre de 2026

El [informe editorial](./2026-12-18.md) contiene la evidencia y la propuesta en cada idioma. El [paquete de cambios](./2026-12-18.json) incluye cinco revisiones de texto y tres traslados de notas al registro. Cada versión tiene su propio ID.

## Comprobar sin escribir

Usa la configuración del backend de GWJ. Desde la raíz del repositorio, el primer comando comprueba las ocho versiones y el segundo comprueba una sola.

```sh
bun run packages/backend/src/editorial/reviewCli.ts
bun run packages/backend/src/editorial/reviewCli.ts 6b24db0e465dc3c417a81c4d
```

La utilidad comprueba el nombre real de la base de datos, que debe ser `gwj`. También comprueba que la noticia continúa publicada y coinciden ID, idioma, título original y fecha de última modificación con precisión de milisegundos. El proceso termina con un código distinto de cero ante una discrepancia. La comprobación no edita artículos ni encola envíos.

Si el entorno no contiene la carpeta de documentación, usa `--stdin` como primer argumento y proporciona por entrada estándar el JSON revisado. Por ejemplo, desde una copia del repositorio se puede comprobar su contenido de esta forma.

```sh
bun run packages/backend/src/editorial/reviewCli.ts --stdin < docs/editorial/2026-12-18.json
```

## Aplicar una revisión aprobada

Esta operación **modifica una noticia publicada**. Selecciona su ID en el informe, comprueba la versión justo antes del cambio y revisa el contenido con la redacción. La variable `ARTICLE_ID` debe contener exactamente ese ID.

```sh
bun run packages/backend/src/editorial/reviewCli.ts --apply "${ARTICLE_ID}" --target-database=gwj
```

Solo se admite una noticia por ejecución. Una revisión que cambie mientras se prepara la edición se rechaza bajo el bloqueo de la fila. Si el artículo ha cambiado, compara la versión vigente con el informe antes de preparar una propuesta nueva. Conservar el control de fecha evita que se sobrescriba una edición posterior.

El servicio guarda la versión anterior, la nueva, la nota y las tareas de distribución en la misma transacción. Conserva la URL, la firma, la fecha de primera publicación y las rectificaciones previas. En los tres traslados se usa el texto de la nota de cierre y se registra el momento de su incorporación al historial. La herramienta registra los canales del backend sin arrancar el servidor ni los procesos de entrega. Los procesos habituales pueden recoger las tareas en cuanto se confirme el cambio.

Comprueba después la página pública, su historial, el resto de los idiomas y el estado de distribución de las correcciones. Si se interrumpe la conexión, revisa el historial antes de reintentar. Una propuesta ya aplicada queda desactualizada.

## Pruebas locales

Desde `packages/backend`, el primer comando comprueba el paquete sin conexión. El segundo utiliza una base efímera creada por el entorno de pruebas con `TEST_POSTGRES_URL` apuntando al servidor PostgreSQL de desarrollo.

```sh
bun test src/editorial/__tests__/review.test.ts
bun test --isolate --timeout=60000 src/editorial/__tests__/review.realdb.test.ts
```

### Ediciones del Congreso en producción

El flujo manual **Apply one approved December correction** de GitHub Actions admite únicamente las tres ediciones del Congreso. Se ejecuta en `main` tras verificar la versión desplegada. El modo predeterminado comprueba una sola edición sin escribir. El modo `apply` requiere aprobación editorial previa y llama al mismo comando de aplicación sobre el paquete de la imagen. Cada edición conserva su comprobación de versión bajo bloqueo. La imagen no ejecuta el paquete al arrancar, al migrar ni al desplegar.
