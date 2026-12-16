# opencode-multikey — SDD

Status: rascunho para revisão · 2026-12-15 · alvo: OpenCode v2.4+ (API `@opencode/plugin` v2)

## 1. Objetivo

Um pacote npm único, com três partes, que:

1. **server** — usa várias chaves/contas do mesmo provider com redundância: round robin sticky por sessão,
   cooldown por conta e **failover na mesma chamada** (se a conta da sessão falha, o pedido é refeito com a próxima,
   sem o OpenCode ver o erro);
2. **tui** — tela dentro do OpenCode para configurar providers, contas, e o modelo/cadeia de fallback de cada subagente;
3. **preset** `opencode-go` — pré-configura o que o OpenCode Go exige.

Quando todas as contas falham, o erro sobe normalmente e o fallback entre modelos (plugin `opencode-runtime-fallback`)
assume. O projeto **não** reimplementa esse fallback entre modelos.

Não-objetivos: gateway/proxy próprio; contornar limites de provedores; armazenar chaves no `opencode.json`.

## 2. Decisões e por quê (evidência do protótipo de 2026-12-15)

| Decisão | Motivo |
|---|---|
| Troca de header por requisição (`model.request` + `http.request`), não `credential.activate` | `activate` é global: trocar a credencial ativa a cada sessão quebra sessões paralelas. O plugin de servidor só tem `credential.activate`, sem `list` (`plugin.d.ts`). |
| Chaves em arquivos próprios (`chmod 600`) ou variável de ambiente, nunca no JSON | O diálogo `prompt` do TUI **não mascara** entrada (`DialogPromptOptions` só tem title/description/placeholder/value). Logo o TUI nunca recebe a chave digitada: pede o **caminho do arquivo** ou o **nome da env var**. |
| Failover via `http.response` mutável | `SessionHttpResponse.response` é mutável: dá para devolver a resposta da conta B no lugar da 401/429 da A. Validado ao vivo (401 → B em ~0,5 s). |
| Sticky por sessão (padrão) | Preserva o cache de prompt do provedor; troca só entre sessões ou em falha. Modo `requests:N` opcional. |
| Config em `multikey.jsonc` próprio | Não mexe no `opencode.json` além do registro do plugin; leitura barata e a quente. |
| Fallback entre modelos via `opencode-fallback.jsonc` do runtime-fallback | Esse plugin já lê esse arquivo (`~/.config/opencode/opencode-fallback.jsonc`); o TUI só o gera. |

## 3. Arquitetura

```
OpenCode v2 ── hooks ──▶ server plugin (src/server)
  model.request  ─▶ pick(session) → header Authorization/x-api-key + extras do preset
  http.request   ─▶ reforça header; guarda cópia do pedido atrelada ao objeto Request (ver §11)
  http.response  ─▶ status de conta (401/402/403/429)? cooldown + refaz com a próxima conta
                    todas falharam → devolve a última resposta → runtime-fallback (modelo seguinte)
TUI plugin (src/tui) ── fs ──▶ multikey.jsonc · opencode-fallback.jsonc · agents.<n>.model
```

Módulos puros (testáveis sem host): `picker` (round robin/sticky/cooldown), `failover`, `headers`, `config`
(schema + validação), `redact`, `jsonc-edit` (escrita atômica preservando comentários).

## 4. Esquema de `multikey.jsonc`

```jsonc
{
  "version": 1,
  "providers": {
    "go": {                                   // = providerID usado no opencode.json
      "preset": "opencode-go",                // opcional: header de sessão + user agent
      "accounts": [
        { "name": "conta-a", "keyFile": "~/.config/opencode/secrets/go_a_key" },
        { "name": "conta-b", "env": "GO_KEY_B" }     // keyFile OU env, nunca o valor
      ],
      "auth": { "header": "Authorization", "scheme": "Bearer" },   // ou x-api-key sem scheme
      "sticky": "session",                    // "session" | { "requests": 3 }
      "failoverStatuses": [401, 402, 403, 429],
      "cooldownMs": { "429": 120000, "auth": 3600000 }
    }
  }
}
```

Validação: `name` único `[A-Za-z0-9_-]`; exatamente um de `keyFile`/`env`; `keyFile` fora do repo do projeto e do
`.git`; rejeita chave em claro (padrões `sk-`, `oc_`, `Bearer …`) em qualquer campo.

## 5. Segurança (OWASP/ASVS)

- **Segredos**: nunca em log, telemetria, toast, mensagem de erro nem no `opencode.json`. Log JSONL só com
  `ev`, `sid`, `account` (nome), `status`. Testes verificam ausência de chave em toda saída.
- **Arquivos**: o instalador cria `secrets/` com `0700` e verifica/ajusta `0600`; recusa chave lida de arquivo
  legível por outros (`g+r`/`o+r`) com aviso e correção opcional.
- **Escrita de config**: atômica (tmp + rename), backup datado antes, nunca sobrescreve comentário/estrutura que não
  gerencia; `--dry-run` mostra o diff.
- **Cópia do pedido** para failover fica só em memória, atrelada ao objeto `Request` (WeakMap, liberada com ele) e descartada após a resposta (ver §11).
- **Entrada**: caminhos expandidos e normalizados; nomes validados; sem `eval`/exec; sem rede além do reenvio ao
  mesmo host do pedido original (o reenvio usa a URL do próprio pedido).
- **Supply chain**: poucas dependências (`jsonc-parser`), `npm publish --provenance`, lockfile, SAST na CI.
- **Falha segura**: erro em qualquer hook → mantém a requisição original (nunca derruba o OpenCode).

## 6. Termos de uso e posicionamento (obrigatório no README)

Alguns provedores (ex.: OpenCode Go) monitoram abuso e podem restringir uso de múltiplas contas. O projeto é
**redundância para contas/chaves legítimas do próprio usuário** (ex.: pessoal + equipe), **não** uma forma de
contornar limites. O README traz esse aviso, exige que o usuário verifique os termos do provedor e o preset
mantém user agent próprio e `x-opencode-session` estável (como o Go pede).

## 7. TUI (plugin `./tui`)

Comandos de paleta/slash: `/multikey` abre o menu. Fluxos (todos com confirmação e diff antes de gravar):

1. **Provider/contas**: escolher provider (lista de `data.location.provider`), adicionar conta (nome + `keyFile`
   ou env var), testar (um `GET /models` sem corpo sensível), remover.
2. **Subagentes**: listar agentes carregados; escolher modelo primário e cadeia de fallback (select com busca,
   modelos de `data.location.model`); grava `agents.<n>.model` e `opencode-fallback.jsonc`.
3. **Estado**: contas, cooldowns ativos, última falha por conta (lê o log sem segredos).
4. **Desfazer**: restaura o último backup.

Limites conhecidos: sem input mascarado → a chave nunca é digitada no TUI; o TUI cria o arquivo vazio com `0600`
e mostra o caminho para o usuário colar a chave fora do TUI (ou aponta a env var).
Escrever config exige reiniciar o OpenCode (recarga a quente não verificada) → o TUI avisa.

## 8. Plano de testes (RED primeiro)

Unit (`node --test checks/*.check.ts`; pasta `checks/` porque o opencode.json global nega edição em `tests/`): picker (alternância, sticky, `requests:N`, cooldown/expiração, mapa limitado, sem chave),
failover (sucesso na 2ª, todas falham, status fora da lista, sem cópia, eventos), headers (caixa, duplicatas,
presets), config (schema, rejeição de segredo em claro, `keyFile` inseguro), jsonc-edit (preserva comentários,
atômico, backup), redact (nenhuma saída contém chave). Contrato: simular `Request/Response` reais.
Integração (CI opcional/manual): host OpenCode v2 com provider mock local retornando 429/401.

## 9. Distribuição

- Repo `opencode-multikey` (MIT), pacote npm com exports `.`(server), `./tui`, `./rpc` se necessário.
- Instalação: `plugins: ["opencode-multikey"]` no `opencode.json` (ou via TUI `/multikey install`).
- CI: lint, typecheck, testes, `npm audit`, SAST; matriz com a versão mínima suportada do OpenCode.
- **Publicação no GitHub/npm só após revisão do dono do repo.**

## 10. Riscos e perguntas em aberto

1. Hooks `http.*`/`model.request` são API do v2; podem mudar — declarar versão mínima e testar na CI.
2. Compatibilidade do `http.response` mutável com respostas em streaming já iniciadas (o failover só age em
   status de erro, antes do corpo ser consumido) — cobrir em teste de integração.
3. Recarga a quente do `opencode.json`/`multikey.jsonc`: o plugin relê `multikey.jsonc` por mtime; o `opencode.json`
   exige reinício.
4. `credential.list()` no TUI pode expor `value` — o projeto **não** o chama.
5. Termos dos provedores (ver §6) — decisão e texto finais do README são do dono do projeto.

## 11. Achados da integração real (OpenCode 2.4.2, container Docker, 2026-12-16)

Testado com um servidor falso compatível com OpenAI (429/401/200 por chave), `tmux` para o TUI e uma sonda de plugin.
Estes pontos corrigem ou refinam as seções acima:

1. **Conta e cópia do pedido pertencem ao `Request`, não à sessão.** O host dispara várias requisições simultâneas na
   mesma sessão (título + principal) e entrega, no `http.response`, o MESMO objeto `Request` do `http.request`
   (confirmado com sonda). Por sessão, o corpo da 2ª sobrescrevia o da 1ª e o 429 da conta A era contabilizado na B
   (B entrava em cooldown indevidamente). Agora: `WeakMap<Request, {account, copy}>` e `failover({ from })`.
   Substitui o "1 cópia por sessão, limite de sessões" da §5.
2. **Todas as contas em cooldown.** O plugin NÃO volta à chave de preenchimento do provider (inválida): reenvia pela
   última conta atribuída (o cooldown é estimativa; o retry nativo do host pode acertar quando a conta voltar). O
   `model.request` registra `no_account` e não inventa conta.
3. **Camada de comandos do TUI precisa de `mode: "global"`.** Sem isso o `/multikey` fica no modo `base` e não aparece
   no prompt ("No matching commands"). Também `palette: true`. A parte TUI do pacote é carregada automaticamente
   quando o pacote está em `plugins` do `opencode.json` e exporta `./tui` (não precisa de `cli.json`).
4. **`opencode-runtime-fallback`:** o `retry_on_errors` padrão é `[429,500,502,503,504]`; para `401/402/403` das contas
   acionarem o próximo modelo é preciso listá-los. Geração de título não é coberta por ele (decisão upstream).
5. **Distribuição:** o host carrega o TypeScript direto (Bun) e resolve `./tui` pelo `exports`; `opencode plugin add`
   aceita pacote npm ou Git. `@opencode/plugin` é peer opcional (o host fornece a cópia).
6. **Não reproduzido:** uma vez o plugin ficou inerte num servidor de longa duração depois de muitas recargas e de
   sessões de TUI encerradas à força; voltou ao reiniciar o serviço. Cinco ciclos de mudança de config depois não
   repetiram. Mantido como limite conhecido no README.
7. **Armadilha de teste:** `opencode run` lê o stdin; dentro de `docker exec -i … <<EOF` ele consome o resto do script.
   Use `</dev/null`.

8. **Revisão de padrões/segurança (2026-12-16)** — aceitos e corrigidos com teste (`checks/hardening.check.ts`):
   redação incompleta (vazavam Google `AIza`, JWT, xAI, Groq, Hugging Face, Perplexity; validada por teste empírico),
   reenvio sem prazo (agora prazo de 30 s só até os headers + sinal do host), cópia de corpo sem limite (16 MiB, em bytes),
   checagem `0600` no Windows (ignorada). **Recusado:** "race condition no picker" — o código é síncrono entre `await`s
   e JavaScript é single-thread, então `pick`/`report` são atômicos; o problema real de concorrência (várias
   requisições por sessão) era outro e já está tratado no item 1. **Adiado (baixo):** mensagem específica de erro
   do config-store em falhas posteriores.
9. **`keyFile` e o `process.cwd()` (achado na instalação limpa).** A validação recusava qualquer `keyFile` dentro do
   cwd do processo. O cwd do servidor do OpenCode depende de quem o iniciou; com cwd = home, todas as chaves em
   `~/.config/opencode/secrets` viravam "inseguras" e o plugin ficava INERTE EM SILÊNCIO. Era a causa dos episódios
   intermitentes de "plugin inerte" (e não uma corrida de recarga, como supus antes). Agora: `keyFile` absoluto ou
   `~/`, sem `.git`, nunca relativo (dependeria do cwd); a validade da config não depende de onde o processo roda.
   Config inválida deixa um evento `config_invalid` no log (uma vez por conjunto de erros). Também: o `server.ts`
   precisa repassar `errors()` do store aos hooks, e os hooks precisam chamar `get()` antes de `errors()`.
10. **Instalação:** `opencode plugin add` aceita pacote npm ou Git (testado `git+file://`), nunca pasta/tarball local;
    para Git o OpenCode instala em `~/.cache/opencode/npm/git-*/…/node_modules/<pacote>` e reaproveita o cache em
    reinstalações. Um plugin com erro de sintaxe falha em silêncio (só aparece "loading plugin" no log).
