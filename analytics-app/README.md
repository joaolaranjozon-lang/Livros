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


## Integração do Worker

O ficheiro `worker.js` é a API, não é ainda uma API publicada. Para a colocar em produção:

1. Criar um Worker gratuito na conta Cloudflare que controla o domínio do painel.
2. Publicar `analytics-app/worker.js` como código do Worker.
3. Definir as variáveis `GOATCOUNTER_SITE=diamantino`, `GA4_PROPERTY_ID=567522129` e `ALLOWED_ORIGIN` (origem HTTPS exata do painel privado).
4. Criar os secrets do Worker `GOATCOUNTER_API_TOKEN` e `GA4_SERVICE_ACCOUNT_JSON`. O primeiro deve ser copiado do secret já existente `GOATCOUNTER_API_KEY` no GitHub; o segundo deve ser o JSON integral da conta de serviço Google. Nunca colocar estes valores no código, no HTML, em commits ou em mensagens.
5. Conceder à conta de serviço acesso de leitura à propriedade GA4 567522129.
6. Criar uma aplicação Cloudflare Access para proteger o hostname do Worker e o hostname do painel, permitindo apenas a identidade autorizada. A validação CORS no Worker não substitui o Access.
7. Definir `meta[name="analytics-api"]` no HTML com a origem HTTPS do Worker, testar os três períodos e confirmar os totais antes de retirar o aviso de configuração.

O ID `567522129` é o Property ID utilizado pelo workflow de reconciliação existente. Não é o Measurement ID `G-6KMC9FWBNE`.

## Validação automática

O workflow `.github/workflows/analytics-app-check.yml` verifica a sintaxe do Worker com Node.js e procura marcadores de credenciais no frontend em cada alteração da aplicação.

## Limitação atual

O código e o painel estão versionados, mas não se deve declarar a aplicação operacional até existir um Worker publicado, uma aplicação Access ativa, credenciais configuradas como secrets e um teste real bem-sucedido. O repositório é público: relatórios com dados de visitantes nunca devem ser gravados no site ou publicados como artefactos públicos.
