# Auditoría de seguridad de Camba

Ejecutá Codex desde este repositorio y pedí `$security-audit Revisá Camba según OWASP Top 10:2025, con evidencia por archivo y línea`. Codex carga la guía de Cloudflare desde [`.agents/skills/security-audit`](../.agents/skills/security-audit/SKILL.md).

El alcance para una revisión previa al despliegue incluye la API Laravel, Tienda y Admin, Docker y GitHub Actions. Indicá el commit revisado, distinguí los hallazgos verificados en código de los controles del VPS que quedan por comprobar y mantené los detalles sensibles en un informe privado fuera del repositorio. Para comprobaciones de regresión, usá un entorno descartable con datos de prueba, red aislada y recursos limitados.

La copia conserva los archivos originales y la licencia MIT de Cloudflare. Está fijada al [commit `c1c8a8c`](https://github.com/cloudflare/security-audit-skill/tree/c1c8a8c1471069fb0e188eeaff69b8e8db6564a8). Al actualizarla, revisá el diff del nuevo commit y ejecutá los tests de sus validadores:

```sh
node --test .agents/skills/security-audit/validate-findings.test.cjs .agents/skills/security-audit/validate-coverage-ledger.test.cjs
```
