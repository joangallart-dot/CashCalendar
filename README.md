# CashCalendar v2

Control financiero personal en forma de calendario: cada día contiene los
movimientos y la barra lateral resume el periodo, las cuentas, los préstamos
y el patrimonio. Node + Express, un `data.json`, Docker en el puerto 2098.

## Cómo funciona el modelo

- **Una sola lista de movimientos** manda. Saldos, totales del día/mes/año,
  deuda y patrimonio se calculan siempre desde ahí; nunca se guardan a mano.
- Importes en **céntimos enteros**, sin decimales que descuadren.
- **Traspaso = un solo movimiento** con cuenta origen y destino. No cuenta
  como ingreso ni gasto, y al arrastrarlo, editarlo o borrarlo se mueve
  entero: no puede quedar una pata suelta.
- **Préstamos**: al introducirlo (nombre, capital pendiente, cuota, fecha de
  la primera cuota y cuenta de cargo) se generan todas las cuotas en el
  calendario como *previstas*. Antes de pagarse se ven y cuentan en la deuda
  y en la previsión de la barra lateral, pero **no bajan el saldo de hoy**.
  Al llegar su fecha pasan a *pagadas* (salvo que las marques a mano como
  previstas) y entonces bajan la cuenta de cargo y la deuda, y cuentan en el
  total del día y en el mes. La última cuota se ajusta para llegar a cero,
  y un día de pago 29–31 se recorta en meses cortos (31 ene → 28 feb → 31 mar).
  Una cuota concreta se puede editar; al regenerar el préstamo se respetan
  las pagadas y las editadas a mano.
- **TIN opcional y amortización visual**: al crear o editar un préstamo, el
  formulario muestra en vivo la amortización (nº de cuotas, fecha de fin,
  total a pagar, mini-gráfica del pendiente y tabla cuota a cuota). Si
  indicas el **TIN anual**, cada cuota se reparte entre intereses y capital
  (amortización francesa): de la cuenta sale la cuota entera, pero la deuda
  baja solo por la parte de capital. Sin TIN, toda la cuota es capital,
  como hasta ahora. Si la cuota no cubre ni los intereses del primer mes,
  avisa y no genera nada. Pulsando un préstamo en la barra lateral se abre
  su ficha en la pantalla de Préstamos: progreso amortizado,
  pendiente, próxima cuota, fecha de fin, gráfica del pendiente y tabla
  completa con estados pagada/prevista.
- **Pantalla de Préstamos** (botón «💳 Préstamos»): resumen de todos los
  préstamos (total concedido, amortizado y pendiente, con barra de
  progreso), selector desplegable y tarjetas para escoger uno, y su ficha
  completa: cuenta de cargo, capital inicial y pendiente, cuota, cuotas
  pendientes, próxima cuota, vencimiento final, periodicidad mensual, TIN
  y tipo de interés (fijo/variable), referencia opcional y tabla de pagos
  hechos y previstos (fecha de cargo, intereses, capital, total,
  pendiente tras cada cuota y estado). Botón para añadir un préstamo nuevo.
  Al crear/editar se pueden rellenar capital inicial, tipo de interés y
  referencia (solo queda en tu `data.json`).
- **Día hábil**: cada préstamo tiene la opción (activada por defecto en
  los nuevos) «si la cuota cae en fin de semana, cobrarla el último día
  hábil anterior». En el calendario la cuota se ve el viernes; la tabla muestra la
  fecha de cargo y, si difiere, el vencimiento nominal. Intereses y
  amortización siguen el calendario nominal mensual. Una cuota movida a
  mano a otro día se respeta al regenerar el préstamo.
- **Pantalla de Cuentas** (botón «🏦 Cuentas») y **filtro por cuenta**:
  pulsando una cuenta (en la barra lateral o en las tarjetas) se ven solo
  sus movimientos del mes visible, editables, con saldo de hoy, previsto a
  fin de mes e ingresos/gastos/cuotas/traspasos del mes. En el calendario
  (día/semana/mes/año) el selector «Ver solo la cuenta» filtra movimientos
  y totales por una cuenta. Botones para añadir cuenta o préstamo nuevos
  también en la barra lateral.
- **Gráficas** (botón «📈 Gráficas»): apartado único con gráficas separadas por tema (mezclarlas
  en una sola confundiría las escalas): saldo por cuenta y total, deuda por
  préstamo y total, ingresos frente a gastos+cuotas por mes, y patrimonio
  neto (cuentas − préstamos) como línea combinada. Rango a elegir: año
  visible, últimos 12 meses o todo. La parte prevista va en línea
  discontinua. SVG propio, sin librerías: funciona sin internet en el NAS.
- La barra lateral distingue **saldo de hoy** y **saldo previsto** a fin de
  mes (o de año en la vista anual), y patrimonio neto hoy y previsto.
- **Temas visuales** (selector «🎨 Tema» en la cabecera, se recuerda en el
  navegador): **Color** por defecto — fondo degradado bien visible (menta → cielo → crema, con tarjetas translúcidas), cabecera degradada
  verde/teal, tarjetas con acento por sección y cada cuenta/préstamo con su
  color identificativo, el mismo que en las gráficas —, **Suave** (parecido
  al diseño original, casi blanco) y **Oscuro** (fondo azul noche). El código
  de colores contable no cambia: ingreso verde, gasto rojo, traspaso azul,
  préstamo naranja.
- Vistas **día / semana / mes / año** sobre los mismos datos. En el mes cada
  día muestra el total diario y hasta 4 movimientos, con «+N más» que abre
  la vista de día. Arrastrar mueve entre días y reordena dentro del día;
  en táctil, la vista de día tiene botones ↑ ↓ y el editor permite cambiar
  la fecha. Los conceptos se recuerdan: al escribir uno conocido se propone
  el tipo y la cuenta de la última vez.

## Actualizar una copia ya instalada

Copia **siempre los dos archivos** de `public/` juntos: `index.html` **y**
`core.js`. Si solo se copia `index.html`, la página nueva puede pedir
funciones que un `core.js` antiguo no tiene; en ese caso la app muestra un
aviso rojo en pantalla pidiendo actualizar también `core.js` (antes fallaba
en silencio y Gráficas parecía no hacer nada). Después recarga con
Ctrl+F5. El `data.json` no se toca.

## Probarla con datos de ejemplo

Sin Docker, con Node:

```bash
npm install
cp data.example.json data.json   # datos ficticios
npm start                        # http://localhost:80 (PORT=3000 npm start para otro puerto)
```

Si no existe `data.json`, el servidor arranca con `data.example.json` y el
primer guardado crea el `data.json` real. Ojo: no confundas el de ejemplo
con tus datos.

Tests de la lógica (traspasos, cuotas, totales, migración):

```bash
npm test
```

## Desplegar en el NAS sin perder datos

1. **Copia previa**: guarda una copia de tu `data.json` actual fuera de la
   carpeta de la app (por ejemplo en tu nube). No sigas sin esa copia.
2. Migra tus datos v1 a v2:

   ```bash
   node tools/migrar.js /ruta/a/tu/data.json-v1 ./data.json
   ```

   El script fusiona las dos patas de cada traspaso, pasa los importes a
   céntimos y comprueba que los saldos coinciden con el cálculo v1. Solo
   imprime conteos, nunca importes.
3. Copia esta carpeta al NAS (con el `data.json` ya migrado dentro y una
   carpeta `backups/` vacía) y levanta:

   ```bash
   docker compose up -d --build
   ```

   Queda en el puerto **2098**, como antes. `data.json` y `backups/` son
   volúmenes: reconstruir el contenedor no pierde datos.
4. Cada guardado deja una copia rotativa en `backups/` (últimas 20) y el
   fichero se escribe de forma atómica.
5. Contraseña opcional: descomenta `CASHCALENDAR_PASSWORD` en
   `docker-compose.yml` y pon la tuya; al entrar pedirá contraseña
   (usuario cualquiera).

## Pendiente de decidir (datos reales migrados)

- **Cada préstamo migrado** queda marcado «pendiente de configurar»: hay que
  confirmar su **cuenta de cargo** y la **fecha de la próxima cuota** en la
  pantalla de Préstamos para que se genere su calendario de cuotas. El
  capital pendiente y la cuota ya vienen de v1.
- **Cuotas ya metidas en v1**: quedan como pagadas «históricas» y no vuelven
  a bajar la cuenta, porque en v1 no bajaban ningún saldo. Si en realidad
  esas cuotas **no** estaban descontadas en el saldo inicial de la cuenta,
  hay que ajustar ese saldo inicial (o quitar la marca histórica) para que
  el saldo sea el real. Es la única cifra a comprobar al estrenar la v2.
- **TIN de tus préstamos reales**: si conoces el TIN de cada uno, ponlo al
  configurarlo y el desglose capital/intereses será como el del banco. Si
  no lo sabes, déjalo vacío: la deuda bajará por la cuota entera, que es
  una aproximación suficiente para el día a día. Ojo al poner TIN a un
  préstamo ya en marcha: el «capital pendiente a repartir» debe ser el
  capital que queda, no el total que queda por pagar con intereses.
