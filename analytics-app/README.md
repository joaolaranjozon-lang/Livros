# Diamantino Analytics — interface

Interface autónoma para o painel privado de métricas do projeto Diamantino.

## Estado

- Interface responsiva criada em `analytics-app/index.html`.
- Não inclui chaves nem credenciais no browser.
- Não está publicada em GitHub Pages: este repositório é público e o painel tem de permanecer privado.
- A ligação depende de uma API Cloudflare Worker protegida por Cloudflare Access.

## Contrato esperado da API

`GET /api/dashboard?range=7d|30d|90d`

Resposta JSON:

```json
{
  "generated_at": "2026-12-06T09:00:00+01:00",
  "period": {"start": "2026-11-07", "end": "2026-12-06"},
  "goatcounter": {
    "pageviews": 120,
    "events": 35,
    "total": 155,
    "pages": [{"path": "/Livros/", "count": 80}],
    "sources": [{"name": "Google", "count": 30}],
    "campaigns": [{"name": "Instagram", "count": 12}],
    "countries": [{"name": "Germany", "count": 20}]
  },
  "ga4": {
    "sessions": 95,
    "activeUsers": 72,
    "pageviews": 110,
    "eventCount": 140,
    "daily": [{"date": "2026-12-06", "pageviews": 10, "sessions": 8, "activeUsers": 7}],
    "sources": [{"name": "google", "sessions": 25}],
    "campaigns": [{"name": "instagram / social", "sessions": 12}],
    "cities": [{"name": "Bremen", "users": 5, "sessions": 7}],
    "realtime": [{"page": "/Livros/", "country": "Germany", "activeUsers": 1}]
  },
  "reconciliation": {
    "pageviews": {"goatcounter": 120, "ga4": 110, "difference": -10},
    "events": {"goatcounter": 35, "ga4": 140, "difference": 105}
  }
}
```

Os valores acima são apenas um exemplo de estrutura, não dados reais.

## Requisitos de segurança e publicação

1. Hospedar a interface numa rota privada protegida por Cloudflare Access.
2. Configurar o endereço da API no elemento `meta[name="analytics-api"]`; nunca inserir tokens no HTML ou JavaScript.
3. A API deve validar a sessão Access e manter as credenciais GoatCounter e GA4 apenas como secrets do Worker.
4. Restringir CORS ao domínio privado da interface.
5. Validar os intervalos permitidos e limitar pedidos.
6. Confirmar que os totais, períodos e definições das métricas são preservados na resposta.

## Fontes de dados já existentes

O workflow `.github/workflows/goatcounter-report.yml` já recolhe dados GoatCounter e GA4, gera relatórios JSON e reconcilia os períodos em Europe/Berlin. O painel deve reutilizar essa lógica e não expor os artefactos de relatório num site público.
