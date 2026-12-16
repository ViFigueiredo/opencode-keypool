# opencode-keypool

Use **várias chaves de API / contas do mesmo provider** no [OpenCode](https://opencode.ai) v2+ com
**redundância**: quando uma conta leva rate limit ou é recusada, o plugin refaz de forma transparente a
*mesma requisição* com a próxima conta, **dentro da mesma chamada**. Inclui um TUI `/keypool` para gerenciar
providers, contas e a cadeia de modelo/fallback de cada subagente.

> English: [README.md](README.md)

- **Round robin com sticky por sessão** – a sessão mantém a conta (bom para o cache de prompt do provedor);
  sessões novas se revezam entre as contas.
- **Failover na mesma chamada** – em `401/402/403/429` (configurável) o pedido é reenviado com a próxima conta;
  o OpenCode só vê a falha se *todas* as contas falharem.
- **Cooldown por conta** – a conta que falha descansa (padrão: 2 min no `429`, 1 h em erro de autenticação) e volta.
- **Seguro por construção** – as chaves ficam em arquivos (`chmod 600`) ou variáveis de ambiente, nunca no
  `opencode.json`, em logs, toasts ou mensagens de erro. O TUI nunca pede para você digitar uma chave.
- **Funciona com o `opencode-runtime-fallback`** – quando todas as contas falham, o erro sobe e o próximo
  *modelo* da sua cadeia assume (veja [Fallback para outro modelo](#fallback-para-outro-modelo)).
- **Presets** – `opencode-go` envia o header `x-opencode-session` e um user agent próprio, exigidos pelo OpenCode Go.

> **Atenção – termos dos provedores.** Alguns provedores (ex.: OpenCode Go) monitoram abuso e podem restringir o
> uso de várias contas. Este plugin é **redundância para contas/chaves que você possui legitimamente** (pessoal +
> equipe, principal + reserva), **não** um jeito de contornar limites. Leia os termos do seu provedor antes de usar.

## Projeto relacionado

O [`opencode-multikey`](https://github.com/AB6162/opencode-multikey) (npm: `opencode-multikey`, de AB6162) tem objetivo parecido e é
mais maduro no que o OpenCode Go tem de específico: guarda as chaves no banco de credenciais nativo do OpenCode, entende as
janelas de quota de 5 horas / semanal / mensal por modelo e traz dashboard completo, uma ferramenta headless e migração do v1.
O `opencode-keypool` segue outro caminho: chaves em arquivos `0600` ou variáveis de ambiente para **qualquer** provider,
rodízio sticky por sessão, reenvio dentro da mesma chamada (sem depender do orçamento de tentativas do host) e um TUI
para editar o modelo e a cadeia de fallback de cada agente. Escolha o que servir. **Não habilite os dois no mesmo provider** –
ambos reescrevem o header `Authorization`.

## Requisitos

- OpenCode **v2.4+** (desenvolvido e verificado na **2.4.2**). O plugin usa a API de plugins v2
  (`@opencode/plugin`), incluindo hooks HTTP de sessão que são experimentais e podem mudar entre versões.
- O OpenCode executa o TypeScript direto (Bun) – não há build.
- Node ≥ 22.6 só é necessário para rodar os testes.

## Instalação

Adicione o pacote ao `opencode.json` (isso também carrega a parte TUI `/keypool` automaticamente):

```jsonc
{
  "plugins": [
    {
      "package": "opencode-keypool",
      "options": { "configFile": "~/.config/opencode/keypool.jsonc" } // opcional, este é o padrão
    }
  ]
}
```

ou deixe o OpenCode fazer isso: `opencode plugin add opencode-keypool` (npm) ou
`opencode plugin add git+https://github.com/ViFigueiredo/opencode-keypool.git` (Git; troque `ViFigueiredo`). O `plugin add` só aceita
nome de pacote npm ou especificador Git – não aceita pasta local nem tarball. A partir de um checkout local, ponha o
caminho absoluto em `plugins` (`"package": "/caminho/para/opencode-keypool"`).

**Reinicie o OpenCode** depois de alterar a lista `plugins`. Ao atualizar um plugin instalado por Git, o OpenCode
reaproveita o cache: rode `opencode plugin remove <spec>`, apague a pasta dele em `~/.cache/opencode/npm/` e adicione de novo.

## Início rápido (OpenCode Go com duas contas)

1. Declare **um** provider no `opencode.json`. O `apiKey` dele é só um valor de preenchimento – o plugin o troca por requisição:

   ```jsonc
   {
     "providers": {
       "go": {
         "name": "OpenCode Go",
         "package": "aisdk:@ai-sdk/openai-compatible",
         "settings": { "baseURL": "https://opencode.ai/inference/go/v1", "apiKey": "unused" },
         "models": { "deepseek-v4.1-flash": { "name": "DeepSeek V4.1 Flash" } }
       }
     }
   }
   ```

2. Coloque cada chave em um arquivo próprio, legível só por você (nunca cole chaves em config nem em issues):

   ```sh
   mkdir -p -m 700 ~/.config/opencode/secrets
   install -m 600 /dev/null ~/.config/opencode/secrets/go_pessoal_key
   install -m 600 /dev/null ~/.config/opencode/secrets/go_equipe_key
   # cole cada chave no respectivo arquivo com o seu editor
   ```

3. Crie `~/.config/opencode/keypool.jsonc`:

   ```jsonc
   {
     "version": 1,
     "providers": {
       "go": {
         "preset": "opencode-go",
         "accounts": [
           { "name": "pessoal", "keyFile": "~/.config/opencode/secrets/go_pessoal_key" },
           { "name": "equipe",  "env": "GO_EQUIPE_KEY" }            // ou leia de uma variável de ambiente
         ]
       }
     }
   }
   ```

4. Reinicie o OpenCode e use `go/deepseek-v4.1-flash`. Ou pule os passos 2–3 e rode **`/keypool`** no TUI.

## Referência de configuração (`keypool.jsonc`)

| Campo | Onde | Padrão | Significado |
|---|---|---|---|
| `version` | raiz | – | Deve ser `1`. |
| `providers.<id>` | raiz | – | `<id>` é o id do provider no `opencode.json`. Providers não listados não são tocados. |
| `accounts[].name` | provider | – | Único, `[A-Za-z0-9_-]+`. Aparece em logs/TUI. |
| `accounts[].keyFile` / `.env` | provider | – | **Exatamente um** dos dois. `keyFile` deve ser **caminho absoluto ou começar com `~/`** (relativo é recusado – dependeria de onde o OpenCode foi iniciado), sem segmento `.git`, e com modo `0600` (arquivo legível por grupo/outros é recusado). |
| `preset` | provider | nenhum | `"opencode-go"`: adiciona `x-opencode-session` + `User-Agent` próprio. |
| `auth` | provider | `{header:"Authorization",scheme:"Bearer"}` | ex.: `{ "header": "x-api-key" }` (sem scheme → chave pura). |
| `sticky` | provider/raiz | `"session"` | `"session"` ou `{ "requests": N }` (troca após N requisições). |
| `failoverStatuses` | provider/raiz | `[401,402,403,429]` | Status HTTP que disparam o failover. |
| `cooldownMs` | provider/raiz | `{ "429": 120000, "auth": 3600000 }` | Cooldown por tipo de falha. |

O arquivo é relido quando muda (pela data de modificação); uma edição inválida mantém a última config válida. Os erros de
validação **nunca são silenciosos**: vão uma vez para o log como evento `config_invalid` (só mensagens – nunca chaves) e
aparecem em `/keypool → Estado`. Opção: `KEYPOOL_OFF=1` (no ambiente do servidor do OpenCode) desliga o plugin.

## Como o failover funciona

```
requisição ──▶ conta da sessão (sticky)
                 │ 401/402/403/429
                 ▼
          cooldown nessa conta ──▶ reenvia a MESMA requisição com a próxima conta ──▶ resposta
                                    todas falharam ──▶ o último erro vai para o OpenCode
```

Conta e cópia do pedido ficam atreladas a cada requisição HTTP (o OpenCode pode disparar várias ao mesmo tempo na mesma
sessão, como título + principal). Se todas as contas estiverem em cooldown, o plugin ainda usa a última conta da sessão
como último recurso, em vez de uma chave de preenchimento. Os eventos (`assign`, `failover`, `exhausted`, `no_account`)
vão para `~/.local/share/opencode/telemetry/keypool.jsonl` – só *nomes* de conta e status, nunca chaves nem corpos.

### Fallback para outro modelo

Quando todas as contas falham, roda o retry nativo do OpenCode e depois o erro aparece. Combine o plugin com o
[`opencode-runtime-fallback`](https://www.npmjs.com/package/opencode-runtime-fallback) para continuar em outro modelo.
**Importante:** o `retry_on_errors` padrão dele é `[429,500,502,503,504]`; sem acrescentar os status de autenticação, um
`401/402/403` das duas contas *não* aciona o próximo modelo:

```jsonc
{ "package": "opencode-runtime-fallback",
  "options": { "retry_on_errors": [401,402,403,429,500,502,503,504],
               "fallback_models": ["outro-provider/modelo"], "foreground_task_fallback": false } }
```

## O TUI `/keypool`

Digite `/keypool` (ou abra a paleta de comandos). Tudo mostra um diff e pede confirmação antes de gravar; um backup
datado é feito antes, e **Desfazer** o restaura.

- **Contas e providers** – adicionar/remover contas. Para um *arquivo* de chave, o TUI cria o arquivo vazio com modo
  `0600` (sem nunca sobrescrever um existente) e manda você colar a chave **fora do TUI**.
- **Subagentes e fallback** – escolha um agente, o modelo primário e a cadeia de fallback (grava o `.md` do agente e o
  `opencode-fallback.jsonc`).
- **Estado** – contas por provider (só nomes), erros de configuração e linhas recentes do log.

## Comportamento verificado e limites conhecidos

Verificado no OpenCode 2.4.2 em um container limpo com um servidor falso compatível com OpenAI: failover
`A(429) → B`, as duas contas falhando, requisições simultâneas na mesma sessão, a cadeia
`bad(401) → a(429) → outro modelo`, mudanças repetidas de config, e o menu `/keypool` real com o fluxo de **adicionar
conta** (diff, confirmação, arquivo de chave `0600`, backup datado). A tela de **Estado** também foi
conduzida em um TUI real. Os fluxos de remover / subagentes / desfazer são cobertos por testes unitários com um host
falso, mas não foram conduzidos em um TUI real. Limites:

- Só a 2.4.2 foi testada; os hooks HTTP são experimentais no OpenCode.
- Se o failover nunca acontece, olhe `~/.local/share/opencode/telemetry/keypool.jsonl`: uma linha `config_invalid` diz o motivo.
- Mudanças de config/`plugins` exigem reiniciar o OpenCode (o próprio arquivo de config é relido ao vivo).
- O estado (cooldowns, sessão→conta) fica em memória e zera ao reiniciar.
- A geração de título não é coberta pelo `opencode-runtime-fallback` (decisão dele); o título pode falhar enquanto a resposta funciona.
- Editar pelo TUI um `keypool.jsonc` compacto em uma linha reformata as entradas vizinhas (os comentários são mantidos).
- O reenvio tem prazo de 30 s para receber os *headers* da resposta (um corpo em streaming lento nunca é cortado) e
  respeita o cancelamento do host. Corpos acima de 16 MiB não são copiados e, por isso, não têm failover.
- Permissões de arquivo: a checagem `0600` usa os bits POSIX; no Windows ela é ignorada – proteja o arquivo de chave com ACLs do NTFS.
- A redação cobre formatos comuns de chave (`sk-`, `sk-ant-`, `oc_`, GitHub, AWS, Slack, Google `AIza`, JWT, xAI, Groq,
  Hugging Face, Perplexity, `Bearer …`); é a última linha de defesa – o código evita logar chaves desde o início.

## Segurança

As chaves são lidas de arquivos `0600` ou variáveis de ambiente na hora da requisição e nunca vão para log. Veja
[SECURITY.md](SECURITY.md) para reportar vulnerabilidades (advisory privado – não cole chaves reais em issues).

## Desenvolvimento

```sh
npm ci
npm test            # node --test checks/*.check.ts  (Node >= 22.6)
npm run pack:check  # o que seria publicado
```

O desenho está em [`docs/specs/opencode-keypool.md`](docs/specs/opencode-keypool.md); os testes ficam em `checks/`
(testes primeiro; as camadas voltadas ao host são exercitadas com um `ctx` falso em `checks/helpers/fake-tui.ts`).
Passos de publicação para mantenedores: [`docs/PUBLISHING.md`](docs/PUBLISHING.md).

## Licença

MIT – veja [LICENSE](LICENSE).
