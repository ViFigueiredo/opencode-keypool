# Publicação — checklist do dono

Este documento lista a ordem exata de ações para publicar o `opencode-keypool`
no GitHub e no npm. **Tudo aqui é decisão/ação do dono do repositório** — o
pacote permanece com `"private": true` no `package.json` até você executar os
passos (b) e (e). Nada disso foi publicado ainda; não há remoto configurado.

> Nota: **tag é imutável**. Depois que `v0.1.0` for publicada, qualquer correção
> sai em `0.1.1` (nova versão + nova tag). Nunca faça force-tag; e lembre que o
> workflow que roda na tag é o do commit tagueado (corrigir o pipeline em
> `develop` não conserta uma tag já publicada).

## (a) Criar o repositório vazio no GitHub — AÇÃO DO ViFigueiredo

A partir do checkout principal (não de uma worktree), com o branch `main`
contendo o código já revisado:

```sh
cd /caminho/do/checkout/opencode-keypool
git remote -v   # deve estar vazio; se não, pule a criação
gh repo create ViFigueiredo/opencode-keypool --public --source=. --remote=origin
git push -u origin main
# se usar develop:
git push -u origin develop
```

`ViFigueiredo` é o seu usuário/organização no GitHub — substitua em todos os
comandos abaixo.

## (b) Preencher metadados e remover `"private": true`

Edite `package.json`:

1. Remova a linha `"private": true`.
2. Adicione:

```json
"repository": {
  "type": "git",
  "url": "https://github.com/ViFigueiredo/opencode-keypool.git"
},
"homepage": "https://github.com/ViFigueiredo/opencode-keypool#readme",
"bugs": {
  "url": "https://github.com/ViFigueiredo/opencode-keypool/issues"
},
```

3. Sincronize o lockfile (o npm registra metadados/versão do root nele):

```sh
npm install --package-lock-only
```

4. Garanta que a versão está em `0.1.0` e rode os testes + o gate de CI local:

```sh
npm test
npm run pack:check
```

## (c) Habilitar private vulnerability reporting e branch protection

Private vulnerability reporting (usado pelo `SECURITY.md`):

```sh
gh api -X PUT repos/ViFigueiredo/opencode-keypool/private-vulnerability-reporting
```

Branch protection em `main` (exija PR + checks da CI; substitua os nomes dos
checks se necessário — eles aparecem após o primeiro run da CI):

```sh
gh api -X PUT repos/ViFigueiredo/opencode-keypool/branches/main/protection \
  -H "Accept: application/vnd.github+json" \
  -F "required_status_checks[strict]=true" \
  -F "required_status_checks[contexts][]=Node 22.x / test + audit + pack check" \
  -F "required_status_checks[contexts][]=Node 24.x / test + audit + pack check" \
  -F "enforce_admins=true" \
  -F "required_pull_request_reviews[required_approving_review_count]=0" \
  -F "restrictions="
```

(Ou configure pela UI em *Settings → Branches → Add branch protection rule*.)

## (d) Criar o secret `NPM_TOKEN`

1. No npm: crie um token (preferencialmente *Granular Access Token* com
   permissão de publish neste pacote, ou *Automation Token*), com 2FA
   configurado na conta.
2. Cadastre no repositório:

```sh
gh secret set NPM_TOKEN --repo ViFigueiredo/opencode-keypool
# cole o token quando solicitado (não passe o valor na linha de comando)
```

Sem esse secret o workflow `publish.yml` falha explicitamente na verificação.

## (e) Tag `v0.1.0` e release

Depois do merge em `main` com `package.json` já sem `"private"` e na versão
`0.1.0`:

```sh
git checkout main && git pull
git tag -a v0.1.0 -m "opencode-keypool v0.1.0"
git push origin v0.1.0
gh release create v0.1.0 --repo ViFigueiredo/opencode-keypool --generate-notes --title "v0.1.0"
```

Publicar a release dispara o workflow `publish.yml` (`on: release: published`),
que roda `npm ci`, `npm test`, recusa se `private` ainda for `true` e executa
`npm publish --provenance --access public`. Você também pode disparar
manualmente em *Actions → Publish to npm → Run workflow* (`workflow_dispatch`).

## (f) Verificar provenance no npm

```sh
npm view opencode-keypool@0.1.0 version dist.integrity dist.attestations --json
npm audit signatures
```

Confira também a página do pacote em `https://www.npmjs.com/package/opencode-keypool`:
deve exibir o selo **Provenance** apontando para `github.com/ViFigueiredo/opencode-keypool`
e o workflow `publish.yml`. Se o selo não aparecer, a release saiu sem provenance —
não reutilize a tag: publique `0.1.1`.

## (g) Teste de instalação

Em um ambiente de teste (perfil/checkout descartável do OpenCode v2+):

```sh
opencode plugin add opencode-keypool
opencode plugin add github:ViFigueiredo/opencode-keypool
```

Verifique em cada caso que o plugin aparece registrado e que `/keypool` abre a
TUI. Para desinstalar, remova o registro do `opencode.json` (e reinicie o host).

## Lembretes

- Não publique com `"private": true` — o workflow de publicação recusa.
- Não faça push de tags móvies nem `git push --force` em tags já publicadas.
- Correção pós-`0.1.0` = `npm version`/edição para `0.1.1` + nova tag `v0.1.1` + nova release.
- O README precisa conter o aviso de termos de uso da spec §6 antes de publicar.
