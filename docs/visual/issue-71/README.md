# Issue 71 · Retratos y ficha de PNJ

La rejilla anterior reservaba al retrato una columna de ancho intrínseco. La imagen podía ocupar el espacio del nombre y las acciones. En tarjetas equivalentes, la regla de los botones de acción también podía ensanchar un retrato. Ahora los cuatro directorios usan un marco de 64 × 64 px y las imágenes se ajustan con `object-fit: cover`. Las vistas de ampliación siguen usando la imagen original.

Playwright reprodujo los casos de Escobert el Rojo, Ethvarn y Fergus Deerborn con registros de prueba homónimos en Supabase local. Las capturas muestran la aplicación real con los mismos datos de prueba antes y después. Se usaron retratos de prueba de 800 × 1440 y 1920 × 520 px, tarjetas sin imagen, una respuesta de imagen 404 y nombres y organizaciones largos.

| Vista | Capturas |
| --- | --- |
| Director, escritorio | [Antes](antes-director-1440.jpg) · [Después](despues-director-1440.jpg) |
| Director, móvil | [Antes](antes-director-390.jpg) · [Después](despues-director-390.jpg) |
| Director, tablet | [Después](despues-director-768.jpg) |
| Jugador | [Escritorio](despues-jugador-1440.jpg) · [Móvil](despues-jugador-390.jpg) · [Móvil, tema oscuro](despues-jugador-390-oscuro.jpg) |
| Acceso directo a ficha | [Director](ficha-director.jpg) · [Jugador](ficha-jugador.jpg) |
| Retrato ampliado | [Escritorio](visor-director.jpg) · [Móvil](visor-jugador.jpg) |
| Directorios relacionados | [Personajes](characters.jpg) · [Organizaciones](organizations.jpg) · [Bestiario](bestiary.jpg) |

La prueba comprueba el tamaño del marco y de la imagen, el ajuste, la alineación del menú, la ausencia de desbordamiento, la visibilidad de los controles según el rol, el visor con teclado y la recarga de `#/npcs/<id>`. La ficha conserva información, actitud, edición, visibilidad, galería y comentarios.

Validación local con `npm run test:portraits`, `npm run test:chronicle`, `npm run lint`, `npm run typecheck` y `npm run build`.
