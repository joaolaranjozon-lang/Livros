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

- **GoatCounter — registos totais:** contagem de registos/hits agregados devolvida pela API; não deve ser interpretada como pessoas ou visitantes únicos.
- **Registos de páginas e registos de eventos:** apresentados separadamente para evitar misturar visualizações com ações instrumentadas.
- **GA4 — utilizadores ativos, sessões, visualizações e eventos:** métricas distintas; não somar nem comparar como se tivessem a mesma definição.
- **Qualidade dos dados:** o painel assinala quando a soma das sessões por origem diverge do total de sessões GA4 e quando o relatório diário não devolve linhas para todos os dias do período. Dias sem linhas são mostrados a zero, sem presumir automaticamente falha de recolha.
- **Campanhas:** a discriminação por origem/campanha é apresentada como devolvida pelas plataformas; diferenças de agregação devem ser investigadas e não corrigidas por estimativas.

## Testes antes de considerar concluído

1. Confirmar autenticação Vercel no painel e endpoint.
2. Configurar as quatro variáveis acima.
3. Testar os períodos 7, 30 e 90 dias.
4. Confirmar totais e qualidade dos dados nas duas plataformas.
5. Confirmar que erros não revelam credenciais nem detalhes sensíveis.
6. Confirmar que o deployment não fica acessível sem autenticação.

O ficheiro \`worker.js\` é legado da primeira arquitetura e não é utilizado pela implementação Vercel.
