# Motor OpenReply (código ajeno, MIT) para los comentarios del panel

| Qué | Dónde | De quién |
|---|---|---|
| Motor comentario → DM | repo ramaskere/openreply-goapple, fijado en el workflow | OpenReply |
| Puente panel ↔ motor | `openreply/puente.ts`, `openreply/panel-datos.mjs` | nuestro |
| Bot propio (DMs, historias, botones) | `scripts/responder-comentarios.mjs` | nuestro |

Se activa con la variable del repo `MOTOR_OPENREPLY=goapple.sj`. Sin ella todo funciona como antes.
Secretos necesarios: `OR_DATABASE_URL`, `OR_REDIS_URL`, `OR_ENCRYPTION_KEY`.
En los comentarios de esa cuenta no hay botones que respondan, tolerancia a errores de tipeo ni precios del CRM.
