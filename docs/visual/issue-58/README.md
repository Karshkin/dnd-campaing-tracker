# Issue #58 · Duplicación de rutas del Atlas

En `cca7d95`, `MapRoutes` y `CampaignComments` eran hermanos con la misma clave, el ID del mapa. Al cambiar de mapa, el reconciliador de React dejaba instancias antiguas en el DOM. El bucle de rutas recorría los registros de cada instancia, por lo que una ruta persistida aparecía varias veces. La carga de rutas reemplaza su resultado y no usa suscripciones en tiempo real. Los eventos de foco solo refrescan la consulta y se desregistran al desmontar el componente.

El mapa activo ahora tiene una única clave para todo su contenido. Dentro de ese contenido se monta un panel plegable que comparte la selección con el trazado. Al cambiar de mapa se desmonta el contenido anterior. La auditoría de claves de hermanos encontró el mismo patrón entre la ficha y la galería de personajes y se corrigió ahí también.

## Registros frente al DOM

La consulta de solo lectura en producción devolvió **dos mapas y una ruta**, con un ID único y un único contenido. Un mapa activo tenía una ruta y tres puntos de interés, el otro tenía cero rutas. Las capturas de Chromium usan una campaña local con marcadores de prueba.

| Escenario local | Filas del mapa en Supabase | Paneles en el DOM | Filas visibles de ruta | Avisos de claves repetidas |
| --- | ---: | ---: | ---: | ---: |
| Código publicado, tras alternar mapas | 1 | 13 | 5 | 13 |
| Mismo recorrido, cambiando solo la clave de Comentarios | 1 | 1 | 1 | 0 |
| Corrección final, director tras crear, editar y recargar | 2 | 1 | 2 | — |
| Corrección final, mapa vacío después de varios cambios | 0 | 1 | 0 y un solo estado vacío | — |
| Corrección final, jugador en móvil | 2 | 1 | 1 autorizada | — |

La regresión dispara dos envíos consecutivos y comprueba un solo POST y una sola alta. También compara los IDs visibles con los persistidos, verifica edición y eliminación tras recargar, y comprueba que el trazado conserve sus coordenadas tras zoom, desplazamiento y pantalla completa. La eliminación se ejercita únicamente con una ruta creada por la prueba. El cambio no requiere migración.

## Capturas de Chromium

- [Antes de la corrección](rutas-antes.jpg)
- [Reproducción controlada cambiando una sola clave](rutas-prueba-clave.jpg)
- [Director en escritorio, con dos rutas y un trazado seleccionado](rutas-director-escritorio.jpg)
- [Mapa sin rutas](rutas-mapa-vacio.jpg)
- [Jugador en móvil, con una ruta autorizada](rutas-jugador-movil.jpg)
