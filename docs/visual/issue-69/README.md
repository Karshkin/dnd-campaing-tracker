# Auditoría visual de la issue #69

Las capturas comparan el commit `1c15d5f` y esta rama en Chromium contra el mismo Supabase local y las mismas cuentas de prueba. La matriz usa 1440 px para las comparativas. Playwright recorrió también las rutas autorizadas a 768 y 390 px, y verificó que el jugador quedara fuera de Administración en las tres resoluciones.

| Vista | Ruta o acceso | Comparativa | Verificación |
| --- | --- | --- | --- |
| Acceso y registro | `#/login, #/register` | [Antes](antes/acceso.jpg) · [Después](despues/acceso.jpg) | Acceso, registro por invitación y etiquetas de los formularios |
| Inicio | `#/home` | [Antes](antes/inicio.jpg) · [Después](despues/inicio.jpg) | Accesos rápidos, resumen y actividad |
| Atlas | `#, #/tracker` | [Antes](antes/atlas.jpg) · [Después](despues/atlas.jpg) | Visor, leyenda y panel de localizaciones con búsqueda |
| Localizaciones y rutas | `Atlas` | [Antes](antes/localizaciones-y-rutas.jpg) · [Después](despues/localizaciones-y-rutas.jpg) | Acciones, apertura de rutas y puntos del mapa |
| Calendario | `#/calendar` | [Antes](antes/calendario.jpg) · [Después](despues/calendario.jpg) | Acontecimientos en tarjetas y edición en panel |
| Encuentros | `#/encounters` | [Antes](antes/encuentros.jpg) · [Después](despues/encuentros.jpg) | Búsqueda, preparación, iniciativa y datos de combate |
| Correspondencia | `#/correspondence` | [Antes](antes/correspondencia.jpg) · [Después](despues/correspondencia.jpg) | Bandeja y panel de lectura |
| Documento | `Correspondencia` | [Antes](antes/detalle-documento.jpg) · [Después](despues/detalle-documento.jpg) | Lectura, autor, estado y acciones |
| Rumores | `#/investigation` | [Antes](antes/rumores.jpg) · [Después](despues/rumores.jpg) | Contadores visibles, filtros, permisos y lectura ampliable |
| Tablero | `Investigación` | [Antes](antes/tablero.jpg) · [Después](despues/tablero.jpg) | Pistas, conexiones y detalle |
| Crónica | `#/chronicle` | [Antes](antes/cronica.jpg) · [Después](despues/cronica.jpg) | Índice temporal de sesiones, capítulos y panel de lectura |
| Misiones | `Crónica` | [Antes](antes/misiones.jpg) · [Después](despues/misiones.jpg) | Estados, progreso, objetivos y búsqueda |
| Diario | `Crónica` | [Antes](antes/diario.jpg) · [Después](despues/diario.jpg) | Tarjetas, búsqueda y edición |
| Galería | `Crónica` | [Antes](antes/galeria.jpg) · [Después](despues/galeria.jpg) | Álbum de campaña |
| Inventario personal | `#/inventory` | [Antes](antes/inventario-personal.jpg) · [Después](despues/inventario-personal.jpg) | Objetos, monedas, equipo y transferencias |
| Inventario grupal | `#/inventory y #/resources` | [Antes](antes/inventario-grupal.jpg) · [Después](despues/inventario-grupal.jpg) | Monedero compartido, grupo, objetos y recursos anteriores |
| Tiendas | `#/merchants` | [Antes](antes/tiendas.jpg) · [Después](despues/tiendas.jpg) | Catálogo de objetos y operaciones |
| Personajes | `#/characters` | [Antes](antes/personajes.jpg) · [Después](despues/personajes.jpg) | Fichas propias y compañeros con búsqueda |
| Ficha de personaje | `Personajes` | [Antes](antes/ficha-personaje.jpg) · [Después](despues/ficha-personaje.jpg) | Retrato, datos y navegación por secciones |
| Bestiario | `#/bestiary` | [Antes](antes/bestiario.jpg) · [Después](despues/bestiario.jpg) | Estadísticas en vista compacta y perfil ampliable |
| Organizaciones | `#/organizations` | [Antes](antes/organizaciones.jpg) · [Después](despues/organizaciones.jpg) | Emblemas, búsqueda y fichas |
| Ficha de organización | `Organizaciones` | [Antes](antes/ficha-organizacion.jpg) · [Después](despues/ficha-organizacion.jpg) | Miembros y reputación existente |
| PNJ | `#/npcs` | [Antes](antes/pnj.jpg) · [Después](despues/pnj.jpg) | Afiliación, relación, búsqueda y perfil |
| Apariencia e invitaciones | `#/admin` | [Antes](antes/administracion.jpg) · [Después](despues/administracion.jpg) | Configuración separada de usuarios |
| Usuarios y permisos | `Administración` | [Antes](antes/usuarios-permisos.jpg) · [Después](despues/usuarios-permisos.jpg) | Tabla de acceso con controles etiquetados |
| Notificaciones | `Cabecera` | [Antes](antes/notificaciones.jpg) · [Después](despues/notificaciones.jpg) | Apertura y cierre por teclado |
| Editor de rumor | `Investigación` | [Antes](antes/modal-rumor.jpg) · [Después](despues/modal-rumor.jpg) | Formulario y foco de regreso |
| Editor de sesión | `Crónica` | [Antes](antes/modal-sesion.jpg) · [Después](despues/modal-sesion.jpg) | Formulario en panel y notas de dirección |
| Editor de ficha | `Personajes` | [Antes](antes/modal-personaje.jpg) · [Después](despues/modal-personaje.jpg) | Formularios y foco |
| Invitación | `?invite=…#/register` | [Antes](antes/registro-invitacion.jpg) · [Después](despues/registro-invitacion.jpg) | Entrada por enlace con token local |

## Estados y resoluciones

- Tablet a 768 px · [Rumores como director](despues/director-768-rumores.jpg)
- Móvil a 390 px · [Acceso](despues/acceso-390.jpg) · [Registro](despues/registro-390.jpg) · [Atlas](despues/jugador-390-atlas.jpg) · [Rumores](despues/jugador-390-rumores.jpg) · [Personajes](despues/jugador-390-personajes.jpg)
- Juego de datos con múltiples PNJ, sin retratos y con rumor largo · [Directorio](despues/pnj.jpg) · [Rumores](despues/rumores.jpg)
- [Búsqueda vacía](despues/rumores-vacio.jpg) · [Carga](despues/rumores-cargando.jpg) · [Error simulado](despues/rumores-error.jpg)
- Temas · [Oscuro](despues/rumores-dark.jpg) · [Arcano](despues/rumores-arcane.jpg)
- Privacidad · [Búsqueda de jugador sin contenido oculto](despues/busqueda-sin-secretos.jpg). El recorrido también comprueba que un rumor privado y un PNJ oculto estén ausentes del DOM del jugador en todas sus rutas.

## Pruebas

| Comando | Resultado |
| --- | --- |
| `npm run lint` | Sintaxis y reglas estáticas en el código JS/JSX y las suites JS |
| `npm run typecheck` | TypeScript estricto en el núcleo nuevo del sistema de diseño |
| `npm run build` | Compilación de producción |
| `npm run test:design` | 15 comprobaciones de referencia y 87 del resultado, además de autenticación, menús, modales, temas y estados de error/carga |
| `npm run test:chronicle` | Pruebas de sesiones, atlas, inventarios, reputación, permisos y comercio |
| `npm run test:supabase` | Autenticación, campañas, CRUD, RLS, Storage y ficha en navegador |
| `python -m pytest -q` | 34 pruebas del backend anterior con SQLite local, tras aplicar sus migraciones de prueba |

Para repetir las comparativas, iniciar un servidor Vite del commit anterior y ejecutar `test:design` desde el frontend con las credenciales de Supabase **local**, `TRACKER_DESIGN_BASELINE` y `TRACKER_DESIGN_CAPTURE_DIR`. La prueba rechaza URLs de Supabase que no sean locales.

Los cambios se limitan al frontend. El catálogo de rutas, los servicios, los datos de campaña y las políticas RLS se reutilizan.
