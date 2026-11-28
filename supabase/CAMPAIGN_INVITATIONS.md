# Invitaciones de campaña

Desde Administración, la dirección genera un enlace nuevo y lo copia. El enlace contiene un token de 64 caracteres y caduca a los 30 días. Generar otro enlace o revocar el actual impide nuevas incorporaciones con el anterior. Los enlaces antiguos que solo llevan el slug deben sustituirse. El slug sigue sirviendo para navegar a una campaña.

El alta guarda la invitación pendiente en una tabla privada. La confirmación de Auth crea la membresía y utiliza los permisos de Jugador que ya asigna `campaign_private.add_member`. El clic en el correo puede ocurrir en otra pestaña o dispositivo. Si la invitación caduca, se revoca o se agota mientras se espera la confirmación, la cuenta puede confirmar el correo y recibir un enlace nuevo. Las cuentas existentes aceptan el enlace al iniciar sesión. Los reintentos conservan los permisos y las membresías existentes. Las invitaciones no asignan personajes.

La campaña procede del token validado. El servidor almacena su hash, valida el correo y bloquea la fila de invitación al consumir un uso. Los enlaces de Administración son reutilizables hasta que se revocan o caducan. La función de emisión también admite un máximo de usos. Una segunda ejecución con un token ya canjeado conserva el resultado mientras siga existiendo la membresía.

## Altas anteriores

La revisión de producción previa a esta PR encontró cero cuentas con `campaign_slug` y cero cuentas con correo confirmado sin slug ni membresía. La consulta no permite identificar a quien hubiera intentado unirse a otra campaña y ya perteneciera a una. El slug en los metadatos históricos tampoco acredita una invitación, porque el usuario puede cambiarlo.

Cuando se confirme un caso, la dirección de la campaña indicada puede entregar un enlace vigente a la persona afectada. Esa persona usa su cuenta existente y el servidor crea la membresía con los permisos básicos. Los casos sin campaña verificable se revisan con su dirección. La migración no concede membresías retroactivas.

## Despliegue y verificación

Aplica `20261128152904_campaign_invitation_tokens.sql` antes de publicar el frontend. Supabase Auth debe permitir la URL de retorno de GitHub Pages configurada para el proyecto.

`npm run test:supabase` comprueba el alta con confirmación inmediata, la verificación real de un token de correo de Auth con un cliente nuevo, la concurrencia de una invitación de un uso, invitaciones inválidas, revocación, múltiples campañas, permisos almacenados y aislamiento por RLS. `npm run test:chronicle` recorre en Chromium el registro desde un enlace y el acceso persistente al panel después de recargar.
