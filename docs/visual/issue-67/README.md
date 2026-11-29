# Miembros y reputación de organizaciones

Las capturas se tomaron en Chromium con cuentas de prueba distintas y datos persistidos en Supabase local.

| Pantalla | Cuenta |
| --- | --- |
| [Organización, miembros y desglose de reputación](director-organizacion-reputacion.jpg) | Director, escritorio |
| [Historial de reputación individual](director-historial-individual.jpg) | Director, escritorio |
| [Organización con el recuento visible](jugador-organizacion.jpg) | Jugador, móvil |
| [Reputación individual y grupal desde la ficha](jugador-ficha-reputacion.jpg) | Jugador propietario, móvil |

## Reglas aplicadas

- La pertenencia reutiliza el vínculo existente de cada PJ y PNJ. El director puede añadir, trasladar y retirar miembros. El rango se guarda en el campo de función que ya existe para los PNJ. El modelo de PJ conserva su vínculo sin añadirle un rango nuevo.
- Las puntuaciones anteriores pasan a mostrarse como base grupal y conservan su historial. Un PJ puede tener reputación con una organización aunque pertenezca a otra o a ninguna. El historial individual guarda los cambios de valor o visibilidad, con autor, motivo y fecha.
- La reputación efectiva se calcula al consultar: base + peso × media de los PJ activos. El peso se configura por organización y empieza en 50 %. El resultado se redondea al entero más próximo y se limita entre −100 y +100. El grupo existente tiene membresía por cuenta, por lo que participan todos los PJ de cada cuenta que siga en el grupo y en la campaña. Los PJ sin puntuación y los grupos sin integrantes aportan cero.
- El director puede consultar la reputación efectiva completa y la compartida. El jugador ve su puntuación individual y la reputación compartida de sus grupos autorizados. Para esa cifra y para los descuentos, solo contribuyen puntuaciones que el director marcó como compartidas. Las privadas se tratan como cero y siguen protegidas en su historial. Los PNJ ocultos quedan fuera tanto del listado como del total del jugador.
- El resultado efectivo se deriva del estado actual. Las entradas de historial corresponden a cambios de puntuación, no a cada lectura o cambio de integrantes del grupo.

## Validación y despliegue

- `test:chronicle` comprueba altas y bajas, recuentos, actores de otra campaña, puntuaciones positivas y negativas, límites, grupos vacíos, cambios de integrantes y de peso, duplicados, historial y descuentos. En Chromium comprueba los controles del director, el recuento del jugador y el desglose en su ficha.
- `test:supabase` cubre el acceso por campaña, RLS y Storage. `build` compila el frontend.
- La migración `20261129141000_individual_organization_reputation.sql` es aditiva. Se probó en el Supabase local y debe aplicarse en producción antes del despliegue del frontend.
