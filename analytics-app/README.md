# Diamantino Analytics

Painel privado para cruzar estatísticas do GoatCounter com Google Analytics 4.

## Arquitetura

- Interface e API: Vercel (a API é uma Vercel Function em \`api/dashboard.js\`).
- Autenticação: proteção de deployment da Vercel (SSO/Deployment Protection).
- Dados: GoatCounter API e Google Analytics Data API.
- O browser comunica apenas com \`/api/dashboard\`, no mesmo domínio. Não há CORS nem chaves no frontend.
- Não utiliza Cloudflare nem TinyFish.

## Variáveis de ambiente na Vercel

Configurar no projeto \`diamantino-analytics\`, ambiente Production (e Preview apenas se necessário):

| Nome | Tipo | Valor |
|---|---|---|
| \`GOATCOUNTER_API_TOKEN\` | Sensitive | Token API do site GoatCounter \`diamantino\` |
| \`GA4_SERVICE_ACCOUNT_JSON\` | Sensitive | JSON integral da conta de serviço Google com acesso de leitura à propriedade GA4 |
| \`GA4_PROPERTY_ID\` | Plain | \`567522129\` |
| \`GOATCOUNTER_SITE\` | Plain | \`diamantino\` |

O Measurement ID \`G-6KMC9FWBNE\` não é o Property ID da Data API. O Property ID usado na API é \`567522129\`.

## Segurança

- A proteção de deployment da Vercel deve permanecer ativa para Production e Preview.
- Não adicionar domínios públicos personalizados sem confirmar que a proteção também os cobre.
- Nunca colocar tokens, service-account JSON ou dados individuais de visitantes no HTML ou no Git.
- A API não guarda dados em disco nem usa cache público.
- A API valida a origem quando o browser envia o cabeçalho Origin; esta validação é uma camada adicional, não substitui a autenticação Vercel.
- Não expor relatórios com dados de visitantes em GitHub Pages ou repositórios públicos.

## Endpoint

\`GET /api/dashboard?range=7d|30d|90d\`

Devolve métricas agregadas, páginas, eventos, origens, campanhas, cidades GA4, atividade em tempo real e reconciliação GoatCounter ↔ GA4.

### Interpretação das métricas

- **GoatCounter — visitantes:** a API de estatísticas devolve contagens de visitantes por página/evento e um total que inclui eventos. Não são pageviews brutos nem pessoas únicas identificadas.
- **GoatCounter — páginas e eventos:** as barras por página/evento representam visitantes associados a cada caminho/evento; não devem ser somadas para obter um total, pois o mesmo visitante pode surgir em vários caminhos.
- **Pageviews e eventos totais:** o painel usa as métricas `screenPageViews` e `eventCount` do GA4 para apresentar esses totais. Não converte contagens de visitantes do GoatCounter em pageviews.
- **GA4 — utilizadores ativos, sessões, visualizações e eventos:** métricas distintas; não somar nem comparar como se tivessem a mesma definição.
- **Qualidade dos dados:** o painel compara o total de sessões GA4 com as sessões de origem identificada, apresenta `(not set)` separadamente e só assinala discrepância quando as sessões atribuídas divergem do total. Os dias sem linhas no relatório diário são representados como dados ausentes (não como zero) e omitidos da curva de tendência.
- **Campanhas:** os cliques de leitura do GA4 são apresentados como eventos; os valores do GoatCounter são apresentados como visitantes associados a cada caminho de evento. Permanecem em campos e linhas separados: nunca são somados, comparados como unidades equivalentes ou usados como fallback um do outro. Diferenças de atribuição devem ser investigadas, não corrigidas por estimativas. O evento GA4 `book_click_pdf_pt/de` é enviado tanto no clique da página do autor como na página de redirecionamento do PDF; por isso, pode contar duas etapas da mesma abertura e não deve ser interpretado como número de PDFs únicos.

## Testes antes de considerar concluído

1. Confirmar autenticação Vercel no painel e endpoint.
2. Configurar as quatro variáveis acima.
3. Testar os períodos 7, 30 e 90 dias.
4. Confirmar totais e qualidade dos dados nas duas plataformas.
5. Confirmar que erros não revelam credenciais nem detalhes sensíveis.
6. Confirmar que o deployment não fica acessível sem autenticação.

O ficheiro \`worker.js\` é legado da primeira arquitetura e não é utilizado pela implementação Vercel.


### Investigação de cobertura (6 de dezembro de 2026)

- Foi confirmado que a instrumentação atual começou em 5 de dezembro de 2026. Por isso, a ausência de linhas diárias antes dessa data é esperada e não deve ser apresentada como falha de recolha. O GA4 não cria dados retroativos para períodos anteriores à ativação da medição.
- Na discriminação por `sessionSource`, o GA4 devolveu 53 sessões em linhas: 47 com origem identificada e 6 em `(not set)`. O total sem dimensão é 47. A aplicação conserva esta informação separada e não trata a linha `(not set)` como um canal conhecido nem força os valores a coincidir.
