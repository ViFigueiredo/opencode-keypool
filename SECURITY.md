# Política de Segurança — opencode-multikey

## Versões suportadas

| Versão | Suporte a correções de segurança |
| ------ | --------------------------------- |
| 0.1.x  | Sim                               |
| < 0.1  | Não (pré-lançamento)              |

## Divulgação responsável

**Não abra issues públicas para vulnerabilidades.** Reporte de forma privada pelo
**GitHub Security Advisories / private vulnerability reporting** deste repositório
(aba *Security* → *Report a vulnerability*; o mantenedor precisa manter o private
vulnerability reporting habilitado — veja `docs/PUBLISHING.md`).

Inclua no relatório:

- versão do pacote e versão do OpenCode (`@opencode/plugin`) usada;
- passos mínimos de reprodução ou prova de conceito;
- impacto observável (vazamento, escrita indevida, bypass etc.);
- se possível, uma correção sugerida.

**Nunca cole chaves, tokens ou credenciais reais em issues, PRs, advisories ou
logs.** Testes e fixtures devem usar valores sintéticos (ex.: `sk-test-...`)
que não existam em nenhum provedor. Se uma chave real foi exposta por engano,
revogue-a imediatamente no provedor antes de qualquer outra ação.

O mantenedor confirma o recebimento, avalia o impacto e coordena prazo de
correção e divulgação pelo próprio advisory. Não há e-mail de contato separado;
todo o fluxo passa pelo private vulnerability reporting do GitHub.

## Escopo

Estão no escopo relatos de:

- **Vazamento de chave/segredo** em qualquer saída do plugin: logs (`*.jsonl`),
  mensagens de erro, toasts, TUI, telemetria ou arquivos de configuração
  (`opencode.json`, `multikey.jsonc`, backups);
- **Escrita fora do esperado**: gravar em caminhos que não sejam a config do
  plugin/fallback e backups datados; sobrescrever comentários/estrutura que o
  plugin não gerencia; escrita não atômica; permissões de arquivo mais abertas
  que `0600` em segredos (ou `0700` em `secrets/`);
- **Bypass de redação**: fazer uma chave atravessar `redact`/`log` ou aparecer
  em relatório/diff/estado da TUI;
- **Bypass de validação**: aceitar chave em claro em campo de config, `keyFile`
  dentro do repo do projeto/`.git`, arquivo de chave legível por outros sem
  aviso, nome de conta fora de `[A-Za-z0-9_-]`, ou executar comando/`eval` a
  partir de dados de config;
- **Requisição fora do esperado**: o failover reenviar para host/URL diferente
  do pedido original, ou erro em hook derrubar o OpenCode em vez de manter a
  requisição original (falha segura);
- **Supply chain**: dependências comprometidas, pacote publicado sem provenance,
  ou arquivos sensíveis (`checks/`, `.worktrees/`, `.env*`, chaves, logs)
  incluídos no tarball do npm.

Fora do escopo: uso de múltiplas contas em violação dos termos de um provedor
(o projeto é redundância para contas legítimas do próprio usuário, não forma de
contornar limites), e vulnerabilidades exclusivas do host OpenCode ou de
terceiros — reporte-as aos projetos correspondentes.

## Modelo de ameaça (resumo da spec §5)

Ativos a proteger: as chaves/contas do usuário e a integridade da configuração
do OpenCode. Premissas e controles:

- **Segredos**: nunca em log, telemetria, toast, mensagem de erro nem no
  `opencode.json`. O log JSONL contém apenas `ev`, `sid`, `account` (nome) e
  `status`. Chaves vêm de arquivo próprio (`0600`, em `secrets/` com `0700`) ou
  variável de ambiente — nunca do JSON de config nem digitadas no TUI (o
  diálogo do host não mascara entrada).
- **Validação**: rejeita chave em claro (padrões `sk-`, `oc_`, `Bearer …`) em
  qualquer campo; exige exatamente um de `keyFile`/`env`; `keyFile` fora do
  repo do projeto e do `.git`; avisa e oferece correção se o arquivo for
  legível por outros.
- **Escrita de config**: atômica (tmp + rename), backup datado antes de
  alterar, preserva comentários/estrutura que não gerencia; `--dry-run` mostra
  o diff.
- **Memória**: a cópia do pedido usada no failover fica só em memória, uma por
  sessão, com limite de sessões, e é descartada após a resposta.
- **Entrada e rede**: caminhos expandidos e normalizados; nomes validados; sem
  `eval`/execução de comando; sem rede além do reenvio ao mesmo host do pedido
  original (usando a URL do próprio pedido).
- **Falha segura**: erro em qualquer hook mantém a requisição original — o
  plugin nunca derruba o OpenCode por falha própria.
- **Supply chain**: dependência única (`jsonc-parser`), lockfile, `npm audit` e
  SAST na CI, pacote publicado com `--provenance`, lista `files` restrita.

Limites conhecidos: o plugin não protege contra um adversário que já controla a
conta do usuário, o processo do OpenCode ou os arquivos de `secrets/`; não há
gateway/proxy próprio; a recarga a quente de `opencode.json` exige reinício.
