# Reglas de negocio

Ejemplo de una tienda en línea ficticia. La app lo copia como `reglas-negocio.md` la primera vez: reemplaza su contenido por las reglas de tu portal.
El agente consulta ese archivo antes de diseñar casos y agrega ahí cada respuesta confirmada.

## Cupones de descuento

| Regla | Fuente |
|---|---|
| El cupón se aplica si el carrito llega a la compra mínima, con el monto exacto incluido | PROJ-12 |
| Un cupón vencido muestra un aviso y deja el precio completo | PROJ-12 |
| Solo se acepta un cupón por pedido | PROJ-15 |

Regresión: al quitar un producto, el descuento se mantenía aunque el carrito ya no llegara a la compra mínima (PROJ-31). Probar siempre después de cambiar el carrito.

## Pagos

| Regla | Fuente |
|---|---|
| Si la pasarela de pago no responde en 30 segundos, se muestra un aviso y el pedido queda pendiente | PROJ-20 |
| Un pago rechazado no vacía el carrito | PROJ-20 |

## Envíos

| Zona | Entrega | Fuente |
|---|---|---|
| Ciudad | 1 día hábil | PROJ-27 |
| Interior | 3 días hábiles | PROJ-27 |

## Preguntas abiertas

- [ ] Cupones: ¿se puede reutilizar un cupón si el pedido se cancela?
- [ ] Envíos: ¿qué pasa si la dirección está fuera de las zonas definidas?
