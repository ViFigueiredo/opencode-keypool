## O que muda

<!-- Resumo curto do problema e da solução. Link da issue/spec, se houver. -->

## Checklist

- [ ] `npm test` passa localmente (e os testes novos falharam antes da implementação — TDD)
- [ ] `npm run pack:check` não inclui arquivos sensíveis nem `checks/`
- [ ] Nenhuma chave/segredo/token real adicionado ao diff (nem em log, teste ou fixture)
- [ ] Spec atualizada (`docs/specs/opencode-multikey.md`) quando o comportamento muda
- [ ] Sem escrita fora do esperado (config atômica/backup preservados) e erro de hook mantém a requisição original
