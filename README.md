# App del gym del equipo · Samuel, Anderson, Lorena, Nayaira, Alejandro y Paula

App de un solo archivo (`index.html`, sin build). Los datos se guardan en Supabase y se sincronizan en vivo entre los celulares.

## 1. Base de datos (Supabase, gratis)
1. Crea un proyecto en https://supabase.com (región São Paulo, la más cercana a Bogotá).
2. SQL Editor → New query → pega `schema.sql` → **Run** (se puede correr varias veces sin error).
   La última consulta del script debe devolver una fila con `kv` (tabla en la publicación `supabase_realtime`).
3. Project Settings → API → copia **Project URL** y la llave **anon public** (nunca la `service_role`).
4. Abre `index.html` y pégalas en `SB_URL` y `SB_KEY` (al inicio del script).

## 2. Publicar en GitHub Pages
1. Crea un repositorio **público** (ej. `gym-equipo`) y sube `index.html`.
2. Settings → Pages → Source: *Deploy from a branch* → `main` / `root` → Save.
3. En 1–2 minutos queda en: `https://TU_USUARIO.github.io/gym-equipo/`

## 3. Usar
- Manda el link a Anderson, Lorena, Nayaira, Alejandro y Paula. Cada uno elige su nombre arriba.
- Samuel, Anderson y Lorena comparten la rutina del equipo (`DAYS`).
- **Nayaira** tiene su propia rutina (`DAYS_NAYAIRA`, ids `nay-`): martes a sábado (glúteo + pierna A, pecho + bíceps, ABS + core, glúteo + pierna B, espalda + tríceps + hombros), con las clases grupales de cada día. Su historial de la rutina del equipo sigue en Semana.
- **Paula** (21 años, recomposición) tiene su propia rutina (`DAYS_PAULA`, ids `pau-`): lunes a viernes, glúteo 3 días, core 3 días y cardio, sesiones de 55–75 minutos. Su comida (1.750 kcal, 3 comidas) y su plan están en `FOOD.paula` y `PLAN.paula`.
- Quien entrena a otra hora (Nayaira, Paula y Alejandro) ve textos individuales y no ve el modo post-turno (que es solo de Lorena).
- **Alejandro (14 años)** tiene su propia rutina juvenil (`DAYS_ALEJANDRO`): técnica primero, nada al fallo, sin calorías, suplementos ni seguimiento de peso corporal. Ve solo su rutina, un aviso de entrenar con un adulto, la activación de core opcional con racha y su "Nivel de poder" (XP). Los ejercicios marcados como opcionales se pueden ocultar.
- Arriba debe decir **"Progreso compartido: se guarda para el equipo"**.
- **Unidades**: en cada ejercicio, junto al nombre de cada persona, se elige `kg | lb | placas`.
  Si cambias de unidad con historial, la meta se convierte sola (1 lb = 0,4536 kg) a una carga que se pueda armar.
- **Plan → Mi gym** (compartido para el equipo): nivel de cada uno (principiante o intermedio), unidad preferida, peso de las barras,
  discos disponibles, rango y salto de las mancuernas, y cuánto pesa cada placa en las máquinas.
  Con esto la app calcula los discos por lado ("Por lado: 20 + 5 + 1,25") y convierte placas a kg para el volumen.
- Para pasar lo que ya registraste: en la versión vieja, Progreso → *Descargar app con el progreso*;
  en la nueva, Progreso → *Importar progreso de otro archivo*. El archivo lleva también la configuración de Mi gym.
- En el celular: menú del navegador → *Agregar a pantalla de inicio*.

## Actualizar la app
1. Edita `index.html` (o pídele los cambios a Claude).
2. `git add index.html && git commit -m "Describe el cambio" && git push`
3. GitHub Pages publica solo en 1–2 minutos. Los datos viven en Supabase, no se pierden.

## Seguridad y ejercicios sin peso
- **Cargas altas**: cuando la carga de un ejercicio pasa cierto múltiplo del peso corporal (por ejemplo, sentadilla ≈1×, banca ≈0,75×, hip thrust 0,5× / 1× / 1,5×), la tarjeta muestra 🛡️ con cinturón, muñequeras, correas, protector o seguros, y qué hacer antes de la primera serie (`GEAR` y `GEARK` en `index.html`). A Alejandro le dice que baje el peso y avise a un adulto.
- **Peso corporal** (plancha, crunch, dead bug, fondos…): suben de a 2 reps o 5 s y, al llegar al tope (`nx.cap`), la meta se pone en ⇪ y propone la variante más difícil o agregar un disco.

## Diseño
- CSS moderno sin librerías: encabezado y barra de navegación de vidrio, `color-mix`, `:has()`, `@starting-style`, container queries, tarjetas que entran con el scroll, transiciones entre vistas, confeti al cerrar la sesión y barra de avance en el temporizador. Todo respeta "reducir movimiento" del celular.

## Notas
- La llave `anon` es pública por diseño; cualquiera con el link puede escribir. Para datos de gym está bien;
  no compartas el link fuera del equipo. No pongas nunca la `service_role` en el repo.
- Proyectos gratis de Supabase se pausan tras 7 días sin uso; si pasa, entra al panel y dale *Restore*.
- Los datos viejos (sin unidad) se leen como kg; no hay que migrar nada.
- **Nivel principiante**: variantes en máquina o mancuernas, rangos más altos y subidas de máximo 2,5 kg (5 lb o 1 placa). Al cambiar el nivel se conserva el historial.
- El plan de comida y hábitos de Nayaira está pendiente: se llena en `FOOD.nayaira` y `PLAN.nayaira` dentro de `index.html`; mientras estén vacíos la app muestra los datos que faltan.
