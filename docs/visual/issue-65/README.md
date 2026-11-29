# Identidad de campaña y ficha de personaje

Las capturas se tomaron en Chromium contra Supabase local. La comparación usa la misma campaña y al mismo jugador propietario en el commit `1c4668c` y en la corrección. Los personajes y las ilustraciones son datos de prueba.

| Evidencia | Cuenta |
| --- | --- |
| [Antes de la corrección](antes-jugador-ficha.jpg) y [ficha reorganizada](jugador-ficha.jpg) | Jugador propietario, escritorio |
| [Editor de ficha](jugador-edicion.jpg) | Jugador propietario, escritorio |
| [Inventario personal con objetos y monedas](jugador-inventario.jpg) | Jugador propietario, escritorio |
| [Inventario personal sin acceso grupal](jugador-inventario-movil.jpg) | Jugador propietario, móvil |
| [Visor de galería compartida](companero-galeria-movil.jpg) | Otro jugador de la campaña, móvil |
| [Campaña sin portada en tema oscuro](jugador-campana-sin-portada-oscura.jpg) | Jugador propietario, escritorio |
| [Configuración de la apariencia](director-apariencia.jpg) | Director, escritorio |

## Causa y recuperación

- El encabezado anterior a #36 usaba el título en Cinzel Decorative, la descripción, el color de acento, la portada y el emblema. El rediseño dejó el nombre en el selector y prescindió de la portada y de la descripción. La configuración persistida sigue siendo la fuente de la cabecera y se conserva el selector. El historial no contiene un selector de fuentes por campaña. Cinzel Decorative vuelve a aplicarse al título, mientras el resto de la interfaz conserva su tipografía editorial.
- En producción, «Tiranía de los dragones» tiene nombre, acento `#8b4513` y tema pergamino. Sus referencias de portada y emblema y su descripción están vacías. La cabecera usa el emblema predeterminado en ese caso. Las capturas prueban la recuperación de imágenes con datos persistidos en la campaña local.
- El botón de edición estaba dentro de la ficha extensa y la RPC guardaba los campos narrativos pero omitía nombre, clase, nivel, especie y organización al actualizar. El panel por secciones vuelve a guardar estos campos y mantiene la privacidad de los campos narrativos.
- El inventario personal tenía un formulario de alta y acciones limitadas. La tabla permitía actualizar las marcas de equipo y sintonización. La migración habilita la edición de nombre, cantidad y descripción bajo la misma política de propietario, y el ajuste de monedas reutiliza la operación atómica del monedero. Las transferencias existentes siguen usando su RPC.
- La consulta de compañeros omitía los retratos y las políticas de Storage impedían firmarlos para otro jugador. El retrato asociado y las entradas de galería marcadas como compartidas se sirven con URL firmada. La ficha adjunta, las imágenes de inventario privado y las imágenes de galería sin compartir siguen restringidas. La galería existente conserva su privacidad y su propietario o el director autorizado puede compartirla desde la ficha. Las URL firmadas que ya se emitieron conservan su duración habitual, hasta 15 minutos.

## Validación y despliegue

- `npm run test:supabase` verifica las operaciones en PostgreSQL, RLS, Storage y Chromium con propietario, compañero, director y un usuario de otra campaña. Incluye editar y recargar la ficha, añadir, editar y borrar objetos, cambiar monedas, subir una imagen al inventario, abrir la galería compartida, navegarla con teclado, comprobar las denegaciones por permisos y cambiar de campaña.
- `npm run test:chronicle` cubre las regresiones de campaña, las rutas del atlas, las transferencias y ambas vistas de inventario. `npm run build` compila la aplicación.
- La migración aditiva `20261129133000_character_owner_workflows.sql` está probada en local. Debe aplicarse en producción antes de publicar este frontend.
