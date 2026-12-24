# Plantillas

Coloca aquí las plantillas del equipo. Las de Word (.docx) se llenan con estas marcas:

| Marca | Contenido |
|---|---|
| `{{historia}}` `{{tituloHistoria}}` | Clave y título de Jira |
| `{{requerimiento}}` | Qué pide la historia, tomado de `requerimiento` en el archivo de casos |
| `{{ambiente}}` `{{version}}` `{{base}}` `{{fecha}}` `{{run}}` | Datos de la ejecución, base de datos usada y número del test run |
| `{{responsable}}` `{{cargo}}` | Nombre y cargo del perfil de quien usa la app |
| `{{resumen.total}}` `{{resumen.Passed}}` `{{resumen.Failed}}` `{{resumen.Blocked}}` `{{resumen.Retest}}` `{{resumen.Untested}}` | Cantidades |
| `{{FOR c IN casos}}` ... `{{END-FOR c}}` | Repite un bloque por cada caso. En una tabla, cada marca va sola en su propia fila |
| `{{$c.id}}` `{{$c.titulo}}` `{{$c.testrail}}` `{{$c.prioridad}}` `{{$c.seccion}}` | Datos del caso |
| `{{$c.precondiciones}}` `{{$c.datos}}` `{{$c.regla}}` | Contexto del caso |
| `{{$c.resultado}}` | Resultado en español: Aprobado, Fallido, Bloqueado, Por repetir o Sin ejecutar |
| `{{$c.estado}}` `{{$c.comentario}}` `{{$c.archivos}}` | Resultado, y evidencias que no son imágenes |
| `{{FOR p IN $c.pasos}}` `{{$p.accion}}` `{{$p.esperado}}` `{{END-FOR p}}` | Pasos |
| `{{FOR e IN $c.capturas}}` `{{IMAGE captura($e)}}` `{{END-FOR e}}` | Capturas, a un máximo de 15 x 18 cm |
