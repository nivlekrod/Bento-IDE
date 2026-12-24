# Vários repositórios Git numa mesma pasta vinculada

Estado (10/12/2026): Fases 0 a 5 feitas. O que ficou diferente do plano original:

- Criação do ambiente é tudo ou nada: se um repositório falha, o Bento desfaz o que criou. Não há "tentar de novo" nem "seguir só com os que deram certo"; basta criar de novo.
- App que cai no meio da criação: na abertura, o Bento apaga ambientes com a marca `.bento-ambiente` que nenhuma aba usa. Worktree suja fica.
- O aviso de commits que não estão em outra branch vale só para o ambiente da pasta mãe; a aba de repositório único ficou como era.
- Sem `status` por checkout (`pending`/`failed`): a aba só é registrada com o ambiente completo.

Investigação de 10/12/2026.

Vocabulário usado no código (vale para o documento todo):

- **Workspace** = entidade `Workspace` (`core-domain/src/features/workspaces/domain/Workspace.ts`).
- **Pasta vinculada** = entidade `Project` (`Project.ts`). "Vincular pasta" cria um `Project` com `path`. Um workspace pode ter várias pastas vinculadas.
- **Ambiente de trabalho** = aba de tarefa `TaskTab` (`core-domain/src/features/task-tabs/domain/TaskTab.ts`). Hoje 1 aba = 1 pasta (`workspaceDirectory`) = no máximo 1 worktree.

### Caso real de referência: pasta `flake/`

Conferido em disco (só leitura). É o caso-alvo: nomes de pasta comuns, cada filho com o próprio remoto.

- 5 repositórios de verdade (`.git` é pasta): `poc-sdd-backend`, `poc-sdd-frontend`, `fpf-metrics`, `gitlab-monitor`, `handoffs`.
- 16 worktrees feitas à mão (`wt-ANT-...-be`, `wt-ANT-...-fe`, `.git` é arquivo) apontando para o backend ou o frontend. Algumas em HEAD destacado.
- 10 pastas sem Git (`docs`, `specs`, `calendario-spec`, ...).

O que a descoberta tem que mostrar: **5 repositórios**. As 16 `wt-*` aparecem como worktrees existentes do backend ou do frontend, não como repositórios novos. As pastas sem Git não aparecem.

O `boss/` não é o caso-alvo: o `boss2.0` é um repositório só (monorepo) e continua no modo atual.

---

## 1. Diagnóstico da implementação atual

### 1.1 Vincular pasta
- Botão chama o IPC `PICK_AND_ATTACH_PROJECT` (`desktop-shell/src/main/features/workspaces/ipc/WorkspaceIpcController.ts`), abre o seletor de pasta e chama `AttachProjectFolderUseCase`.
- O use case só valida que o caminho é absoluto (`ProjectPath`), bloqueia caminho duplicado e salva. **Não olha nada de Git** na hora de vincular.
- Persistência: `JsonFileWorkspaceRepository` com `WorkspaceRegistrySchema` (versão 1). Campos por pasta: `id`, `name`, `path`, `createdAt`, `mainBranches`, `sharedPaths`.

### 1.2 Como um repositório é identificado hoje
Não existe uma etapa de "identificar repositório". Cada operação roda `git -C <pasta vinculada> ...` e trata erro como "não é git":
- `GitCliBranchAdapter.listBranches`: `git for-each-ref refs/heads refs/remotes`; erro → lista vazia.
- `GitCliWorktreeAdapter.provision`: `git rev-parse --verify HEAD`; erro → a aba nova abre na própria pasta, sem worktree e sem branch.
- `GitWorktreeDiffAdapter` (Revisão): `git status --porcelain=v1 -z` na pasta da aba.
- `SharedProjectMemory.projectRootOf`: lê o arquivo `.git` para achar o checkout principal quando a pasta é uma worktree.

Consequência direta: **a premissa "a pasta vinculada É o repositório" está espalhada em cada adaptador**, não num lugar só.

### 1.3 Seleção de branches
- "Branches principais" (`MainBranchesModal.tsx` + `useMainBranchesController.ts`) chama `ListProjectBranchesUseCase`, que lista as branches (locais + remotas sem cópia local, com `isCurrent`) e cruza com `Project.mainBranches` salvas (`selected` e `missing`).
- `SetProjectMainBranchesUseCase` salva a lista por pasta vinculada.
- No "+" da barra de abas (`NewTabBranchMenu.tsx`): sem branches principais, abre aba direto; com elas, mostra a base e passa `baseBranch`. Desde a R66 o "+" não cria worktree: a branch escolhida vira a base do `create_worktree` da aba e, na pasta mãe, os repositórios marcados viram o escopo dele (ver `ciclo-de-vida-das-abas.md`).

### 1.4 Criação de branches
- **Não existe criar branch avulsa.** A única branch criada pelo Bento é a da worktree: `bento/<slug-da-aba>-<6 chars do id>`, via `git worktree add -b`.
- A origem é resolvida em `resolveStartPoint`: local primeiro, depois `<remoto>/<branch>`; se sumiu, dá erro claro (não cai em outra branch em silêncio).

### 1.5 Worktrees
- `OpenTaskTabUseCase`: primeira aba do projeto é a "aba raiz" (pasta original, sem worktree). As outras chamam `WorktreeGateway.provision`.
- `GitCliWorktreeAdapter.provision` faz, em ordem: `worktree add -b` em `~/.local/share/bento/worktrees/<projeto>/<aba>` (no Windows, `%LOCALAPPDATA%`; ou `BENTO_WORKTREES_DIR`), copia `.env*`, liga `node_modules`/`.venv` por symlink quando os manifests batem (`SharedDependencyLinker`), liga `.claude/skills`, `.claude/commands` e as `sharedPaths` (`SharedPathsLinker`), e põe esses links no `info/exclude` (`GitInfoExclude`).
- Fechar aba (`CloseTaskTabUseCase`): checa sujeira (R20/FF-06), mata o tmux, `git worktree remove --force` e `git branch -D bento/...`.
- `remove` só age dentro da pasta gerenciada (`isManagedWorktreePath`), o que protege os repositórios originais.
- Remover pasta/workspace passa por `ReleaseProjectTabsUseCase`: se qualquer aba estiver suja, nada é fechado.

### 1.6 O que acontece hoje com `boss/` contendo `backend/.git` e `frontend/.git`
1. Vincular funciona.
2. Branches principais: lista vazia (`boss/` não é repositório).
3. Nova aba: abre de novo em `boss/`, sem worktree e sem branch.
4. Revisão: `git status` falha em `boss/`, nada aparece.

Ou seja, hoje esse cenário "funciona" só como pasta comum, sem nada de Git.

**Risco já existente:** se a pasta vinculada estiver dentro de outro repositório (ex.: a home versionada), `git -C` sobe até o repositório pai e o Bento opera no repositório errado. A descoberta nova precisa conferir `--show-toplevel`.

---

## 2. Mapa de componentes

Domínio (`core-domain`, puro, R1):
- workspaces: `Workspace`, `Project`, `ProjectPath`, `GitBranchGateway`, `AttachProjectFolderUseCase`, `ListProjectBranchesUseCase`, `SetProjectMainBranchesUseCase`, `SetProjectSharedPathsUseCase`, `RemoveProjectFromWorkspaceUseCase`.
- task-tabs: `TaskTab`, `WorktreeGateway`, `OpenTaskTabUseCase`, `CloseTaskTabUseCase`, `ReleaseProjectTabsUseCase`, `UnlinkSharedPathsUseCase`, `TaskTabErrors` (`DirtyWorktreeOnCloseError`, `DirtyTabsBlockRemovalError`).
- code-review: `WorktreeDiffGateway` (`listChangedFiles`, `acceptFile`, `rejectFile`, `acceptAll`, `currentBranch`), `BuildTurnDiffSummaryUseCase`, `ApplyFileReviewDecisionUseCase`.

Infraestrutura (`desktop-shell/src/main/features`):
- `GitCliBranchAdapter`, `GitCliWorktreeAdapter` (280 linhas), `GitInfoExclude`, `SharedDependencyLinker`, `SharedPathsLinker`, `SharedProjectMemory`, `GitWorktreeDiffAdapter`, `FileTouchLogAdapter`, `JsonFileWorkspaceRepository`, `JsonFileTaskTabRepository`.

Interface (`desktop-shell/src/renderer`):
- `ProjectPillList` (linha da pasta, botão de branch), `MainBranchesModal`, `SharedPathsSection`, `NewTabBranchMenu`, `RoundedTmuxTabBar` (mostra origem e branch da aba ativa), `PillTabItem` (tooltip com branch), `DirtyWorktreeConfirmModal`, `ReviewStatusLine`.

Consumidores de `workspaceDirectory` (pasta da aba) que não são Git mas dependem dela: Theia (`TheiaBackendProcessManager.buildTabUrl`), tmux, `ClaudeTerminalLauncher`, chat (`WorkspaceContextScanner`), MCP da IDE (`ReadTools`), `FileReferenceResolver`.

Theia não tem plugin de Git (só `@theia/scm` sem provedor). Todo Git é do Bento, então não há uma segunda camada de Git para reconciliar.

---

## 3. Limitações arquiteturais (onde mora a premissa "1 pasta = 1 repositório")

1. `Project.mainBranches` é uma lista só, sem dizer de qual repositório.
2. `GitBranchGateway.listBranches(projectPath)` e `ListProjectBranchesUseCase` recebem a pasta vinculada como se fosse o repositório.
3. `TaskTab` guarda um `workspaceDirectory`, um `branchName` e um `baseBranch`.
4. `ProvisionWorktreeRequest` calcula o destino sozinho (`<raiz>/<projeto>/<aba>`) e sempre cria `bento/<aba>`: não aceita destino nem nome de branch.
5. `CloseTaskTabUseCase` checa sujeira e remove uma pasta só.
6. `WorktreeDiffGateway` roda `git status` na pasta da aba: numa pasta de ambiente que não é repositório, a Revisão fica vazia.
7. `SharedProjectMemory.projectRootOf`: numa pasta de ambiente sem `.git`, cada ambiente ganharia memória própria do Claude (perde o compartilhamento atual).
8. `ReviewStatusLine`, `RoundedTmuxTabBar` e `PillTabItem` mostram uma branch só.
9. (Resolvido na Fase 0: consultas foram para `gitRepoQueries.ts`.) `GitCliWorktreeAdapter` tinha 280 linhas: pela R27 arquivo acima de 220 não pode crescer. Precisa ser dividido antes de qualquer mudança.
10. (Resolvido na Fase 0: `discardFreshWorktree`.) Lacuna: se algo falhava depois do `worktree add` (copiar `.env`, symlinks), a worktree e a branch ficam órfãs, sem desfazer. Em multi-repo isso vira falha parcial com frequência maior.
11. Lacuna já existente: submódulos não são inicializados na worktree nova (`git worktree add` não roda `submodule update`).

---

## 4. Descoberta automática dos repositórios

### 4.1 Onde fica
- Porta nova no domínio de workspaces: `RepositoryDiscoveryGateway.discover(linkedFolderPath)`.
- Adaptador `FsRepositoryDiscoveryAdapter` em `workspaces/infrastructure` (fs + git CLI).
- Use case `ListProjectRepositoriesUseCase` devolvendo, por repositório: caminho relativo, nome (última pasta), tipo, branch atual e se está sujo.

### 4.2 Algoritmo
1. Se a própria pasta vinculada for raiz de repositório (`.git` dentro dela e `git rev-parse --show-toplevel` igual à pasta): devolve só ela, com caminho `.`. **Para aí.** É o modo atual (`boss2.0/`), sem varredura e sem custo novo.
2. Senão, busca em largura a partir da pasta vinculada:
   - Usa `readdir` com tipo; **não segue symlinks** (evita laço e evita entrar em `node_modules` ligado pelo Bento).
   - Pula pastas ocultas e uma lista fixa: `node_modules`, `vendor`, `dist`, `build`, `out`, `target`, `.next`, `.nuxt`, `.venv`, `venv`, `__pycache__`, `.cache`, `coverage`, `.gradle`, `.idea`.
   - Pula a pasta de worktrees do Bento (se ela estiver dentro da pasta vinculada).
   - Limite de profundidade (ex.: 6) e de pastas visitadas (ex.: 5.000), com aviso na tela se o limite for atingido. Não é limite de quantidade de repositórios.
3. Ao achar uma pasta com `.git`:
   - **`.git` é pasta**: repositório comum. Registra e **não desce** dentro dele.
   - **`.git` é arquivo** (`gitdir: ...`):
     - aponta para `.../.git/worktrees/<nome>` → é uma worktree de outro repositório. Se o repositório principal também está na pasta vinculada, é listada como worktree existente dele, não como repositório novo. Se o principal está fora, entra como repositório (opera-se nele normalmente).
     - aponta para `.../.git/modules/...` → submódulo. Não aparece solto: aparece como informação do repositório pai.
   - Não desce em nenhum dos casos.
4. Validação de cada candidato: `git rev-parse --show-toplevel` tem que ser igual ao caminho real (`realpath`) da pasta. Isso descarta `.git` quebrado e o caso de repositório pai.
5. Sem duplicados: chave = `realpath` de `git rev-parse --git-common-dir` + caminho do checkout.
6. Repositório aninhado que não é submódulo (ex.: `backend/libs/x/.git`): como não descemos em repositório já encontrado, não aparece. Fica como decisão futura (ver seção 15).
7. Pastas sem Git: ignoradas na lista, mas a pasta vinculada continua abrindo normalmente.

### 4.3 Atualização sem desvincular
- A descoberta é **derivada, não salva como verdade**. O que se salva são só as escolhas do usuário por repositório (seção 5.2).
- Roda: ao abrir a tela do workspace, ao abrir o menu de novo ambiente e no botão "Atualizar" da lista de repositórios. Cache em memória curto (ex.: 30 s), igual ao padrão do `WorkspaceContextScanner`.
- Repositório que sumiu: as escolhas salvas dele aparecem como "Não encontrado" (mesma ideia do `missing` atual das branches principais) e são descartadas ao salvar.
- Watcher de sistema de arquivos fica fora da v1: recursivo no Linux é caro e a varredura sob demanda resolve.

---

## 5. Arquitetura proposta (evoluindo o que existe)

Regra geral: **o repositório vira um parâmetro dos fluxos atuais**, não um fluxo novo. As portas de Git continuam operando em um repositório por chamada; quem coordena N repositórios é o use case.

### 5.1 Domínio
- `Repository` (objeto de valor, não persistido): `relativePath`, `name`, `kind` (`root`, `nested`, `external-worktree`), `submodules`.
- `ProjectRepositories`: resultado da descoberta com `isSingle` (1 repositório) → toda a interface decide o modo a partir disso.

### 5.2 Pasta vinculada (`Project`)
- Novo campo `repositorySettings`: mapa `relativePath → { mainBranches }`.
- `mainBranches` atual continua existindo e vale para o repositório `.`. Leitura antiga: schema com `default({})`, sem migração destrutiva; quem tem `boss2.0/` não percebe nada.
- `ListProjectBranchesUseCase` e `SetProjectMainBranchesUseCase` ganham `repositoryPath` opcional (ausente = `.`, comportamento de hoje).
- `sharedPaths` continua relativo à pasta vinculada. No modo vários repositórios passa a ser também "arquivos soltos da pasta vinculada levados para o ambiente" (ex.: `boss/docker-compose.yml`), reaproveitando o `SharedPathsLinker`.

### 5.3 Ambiente (`TaskTab`)
- Novo campo `checkouts`: lista de `{ repositoryPath, directory, branchName, baseBranch, status }`, onde `status` é `ready`, `failed` ou `pending`. `baseBranch` é a branch escolhida naquele repositório; `branchName` é a `bento/...` interna da worktree.
- `workspaceDirectory` continua sendo a pasta que Theia, tmux e Claude abrem. No modo vários repositórios é a pasta do ambiente.
- `branchName` e `baseBranch` continuam preenchidos quando há um checkout só; com vários ficam `null` e a interface lê `checkouts`.
- Abas antigas: `checkouts` vazio = derivado dos campos antigos. `TaskTabRegistrySchema` com `default([])`.

### 5.4 Portas
- `WorktreeGateway.provision` ganha `targetDirectory` e `branchName` opcionais (ausentes = cálculo atual). Continua sendo "uma worktree de um repositório".
- Nova operação `WorktreeGateway.inspect(repoPath)`: lista as worktrees existentes (`git worktree list --porcelain`) e diz onde cada branch está em uso. Já existe código parecido em `resolveDependencySource`: extrair e reaproveitar.
- `GitBranchGateway` ganha `branchExists` (local/remota) e `validateName` (`git check-ref-format --branch`).
- `WorktreeDiffGateway`: o adaptador passa a juntar o `git status` de cada checkout e prefixar o caminho (`backend/src/x.ts`); aceitar/rejeitar resolve o repositório pelo prefixo. O contrato da porta muda pouco.

### 5.5 Use cases
- `OpenTaskTabUseCase` passa a receber um "plano" (repositórios participantes, base e nome de branch por repositório). Com 1 repositório o plano é montado automaticamente igual a hoje.
- Fases: **planejar → conferir → executar → registrar** (seção 9).
- `CloseTaskTabUseCase` e `ReleaseProjectTabsUseCase` percorrem `checkouts`.

### 5.6 O que muda fora do Git
- `SharedProjectMemory.projectRootOf`: pasta de ambiente → pasta vinculada, para a memória do Claude continuar compartilhada entre ambientes.
- `FileTouchLogAdapter` e Revisão: chave continua sendo a pasta do ambiente; só os caminhos ganham prefixo do repositório.
- MCP da IDE (`ReadTools.workspaceName`) e Central de Agentes: conferir o que exibem como branch (só exibição).

---

## 6. Seleção de branches

### 6.0 Branches permitidas, configuradas no workspace
É aqui que se define **de quais branches cada repositório filho pode criar worktree**. Reaproveita o "Branches principais" que já existe na linha da pasta vinculada:

1. Na tela do workspace, botão de branch da pasta mãe (`boss/`).
2. O modal lista os repositórios filhos encontrados (`backend`, `frontend`, ...), cada um com sua branch atual.
3. Cada filho tem uma chave "Pode criar worktree" (decidido 10/12). Só os ligados aparecem no "+". Ex.: no `flake/`, ligar `poc-sdd-backend` e `poc-sdd-frontend` e deixar `handoffs`, `fpf-metrics` e `gitlab-monitor` desligados. Salvo em `repositorySettings[<filho>].enabled`; padrão ligado.
3b. Escolhe um filho e marca as branches dele que podem ser origem de worktree (locais e remotas, com busca, igual hoje).
4. Salva por filho em `repositorySettings[<caminho do filho>].mainBranches`.
5. No "+" da aba, cada filho só oferece as branches marcadas para ele. Filho sem nenhuma marcada cai no comportamento atual: origem é a branch atual dele.
6. Branch marcada que sumiu do repositório aparece como removida e sai ao salvar, como hoje (`missing`).

Com a pasta vinculada sendo o próprio repositório (`boss2.0/`), o modal é exatamente o atual, sem lista de filhos.

### 6.1 Consulta e proteção

- Com 1 repositório: modal "Branches principais" idêntico ao atual.
- Com vários: o mesmo modal ganha no topo a lista de repositórios (nome, caminho relativo, branch atual). Escolher um repositório mostra as branches dele; as branches principais são salvas por repositório.
- Cada consulta chama `listBranches` só daquele repositório; nada é compartilhado entre eles.
- Para operações coordenadas, um use case de leitura junta os nomes: para cada nome de branch, em quais repositórios ela existe (local, só remota ou ausente). É isso que alimenta avisos do tipo "develop existe em backend e frontend, não em mobile".
- Cada repositório mantém a própria branch atual; o Bento nunca faz checkout na pasta original (já é assim hoje: a aba raiz não troca de branch).
- Proteção contra repositório errado: todas as chamadas de Git recebem o caminho absoluto do repositório validado na descoberta (`--show-toplevel`), nunca a pasta vinculada.

---

## 7. Criação de worktrees a partir da branch selecionada

A operação não é criar branch: é **criar worktrees a partir da branch que o usuário escolheu em cada repositório**. Isso é exatamente o fluxo de hoje ("Criar a partir de" no "+"), só que repetido por repositório.

Como funciona por repositório:
1. O usuário escolhe a branch de origem (padrão: primeira branch principal do repositório; senão a branch atual).
2. O Bento roda o mesmo `git worktree add -b bento/<ambiente>-<id> <pasta> <origem>` de hoje, com `resolveStartPoint` (local primeiro, depois remota).
3. A branch `bento/...` continua existindo só porque o Git não deixa a mesma branch aberta em duas worktrees: ela é interna, não aparece como "branch criada" para o usuário e sai ao fechar a aba, como hoje.

Por isso não há nome de branch para digitar, nem colisão de nome (o sufixo do id garante), nem "branch já existe".

Casos que a conferência trata, antes de mexer em qualquer repositório:
- branch escolhida existe local → origem é ela.
- existe só no remoto → origem é `<remoto>/<branch>` (já é o comportamento atual).
- não existe mais → bloqueia aquele repositório com a mensagem atual ("Reconfigure as branches principais").
- repositório sem commits (HEAD inválido) → não participa; aparece com o motivo.

Seleção coordenada: o modal mostra, para cada repositório, as branches dele. Para facilitar, uma escolha rápida "Usar a mesma branch em todos" preenche os repositórios onde ela existe e marca os outros como "Não tem esta branch, escolha outra". Nada é aplicado em repositório que o usuário não marcou.

---

## 8. Worktrees e ambiente lógico

### 8.1 Organização no disco
Regras do Git que pesam:
- Uma worktree pode ficar em qualquer pasta, mas cada branch só pode estar em uma worktree por vez.
- Cada repositório tem seu `.git/worktrees/`; não existe worktree conjunta.
- Worktree dentro da pasta de trabalho do próprio repositório aparece como arquivo não rastreado.

Decidido (10/12): **no modo vários repositórios, as worktrees ficam dentro da pasta vinculada**, numa pasta `worktrees/` só do Bento:

```text
flake/                              (pasta vinculada)
├── poc-sdd-backend/                (original)
├── poc-sdd-frontend/               (original)
├── wt-ANT-.../                     (suas worktrees manuais: o Bento nunca toca)
└── worktrees/                      (do Bento)
    └── ant-12000-a1b2c3/           (pasta do ambiente, sem .git, com marca .bento-ambiente)
        ├── poc-sdd-backend/        (worktree, .git é arquivo)
        ├── poc-sdd-frontend/       (worktree)
        └── .claude/                (links automáticos, se existirem em flake/)
```

Regras que isso exige:
- **Só no modo vários repositórios.** Pasta vinculada que já é repositório (`boss2.0/`) continua em `~/.local/share/bento/worktrees/`, sem mudança (evita worktree dentro do próprio repositório, que o Git mostraria como não rastreada).
- **Segurança da remoção:** `isManagedWorktreePath` hoje só aceita a pasta da home. Passa a aceitar também `<pasta vinculada>/worktrees/<ambiente>/`, e só se o caminho estiver registrado numa aba e a pasta do ambiente tiver a marca `.bento-ambiente`. Nunca por prefixo de nome: as suas `wt-*` têm nome parecido e não podem ser confundidas.
- **Descoberta:** pula `worktrees/` (e, de qualquer forma, `.git` arquivo já vira "worktree existente", nunca repositório novo).
- **Aba raiz:** abre `flake/`, então o explorador e a busca do Theia vão mostrar `worktrees/` também (igual já mostram as suas `wt-*`). Dá para esconder depois com exclusão de busca no Theia; não é bloqueante.
- **Fechar no X:** remove as worktrees do ambiente e apaga a pasta do ambiente se ficar vazia; `worktrees/` em si fica.

A pasta do ambiente é a que Theia, tmux e Claude abrem. Repositórios que não participam não entram no ambiente.

### 8.2 Fluxo de criação (Cenário F)
1. Descobrir repositórios e montar o plano.
2. Conferir, sem mudar nada, para cada participante: HEAD válido, base existe, nome válido, branch livre, pasta de destino inexistente.
3. Se a conferência falhar, nada é criado; a tela mostra o motivo por repositório.
4. Gravar a aba com todos os checkouts em `pending` (diário da operação).
5. Para cada repositório, em sequência: `worktree add`, `.env*`, dependências, links. Marca `ready` ou `failed`.
6. Links da pasta vinculada na raiz do ambiente.
7. Se houver submódulos: `git submodule update --init` na worktree (corrige também a lacuna atual).
8. Só então tmux e Theia.

### 8.3 Worktrees existentes
- `inspect` mostra, por repositório, as worktrees que já existem (do Bento ou não). As do Bento são reconhecidas pela pasta gerenciada e pelo registro de abas.
- Worktrees criadas fora do Bento não são apagadas nem adotadas automaticamente; só aparecem como informação ("branch em uso em ...").

### 8.4 Fechar e remover

**Comportamento que não pode regredir:** hoje, clicar no X da aba fecha tudo o que é dela. O caminho é: `TaskTabIpcController.closeTab` → `CloseTaskTabUseCase` → confere sujeira (R20/FF-06) → encerra as sessões `<aba>` e `<aba>_claude` com a árvore de processos (`sessionsOfTab`) → `git worktree remove` → `git branch -D bento/...` → tira a view (`viewPool.remove`) e o navegador da aba (`releaseTab`). Essa correção ainda está sem commit no working tree. Por isso nenhuma mudança deste trabalho deve começar antes de ela ser commitada, e os arquivos dela não devem ser mexidos em paralelo (R26).

Como o X fica com vários repositórios: **mesma ordem, mesmo use case, só que a etapa de worktree passa a ser um laço pelos checkouts**:
1. Conferir sujeira em todos os checkouts antes de encerrar qualquer coisa. Se algum estiver sujo, nada é fechado e o modal diz quais repositórios (R20 por repositório).
2. Encerrar as sessões tmux e a árvore de processos uma vez só, como hoje (as sessões são da aba, não do repositório).
3. Para cada checkout: `worktree remove` e `branch -D bento/...`, como hoje. A branch de origem nunca é tocada. Se um falhar, os outros continuam e a falha é registrada no checkout, para a limpeza de órfãos na abertura tentar de novo.
4. Apagar a pasta do ambiente só se ficou vazia tirando os links do Bento. Nunca `rm -rf` com sobra.
5. Aba com um checkout só (e abas antigas, sem `checkouts`) segue o código atual sem passar pelo laço.

Testes que garantem: os testes atuais do `CloseTaskTabUseCase` e o FF-06 sem alteração; teste novo "X com dois checkouts remove as duas worktrees e as duas `bento/...`"; teste novo "um checkout sujo bloqueia e nada é encerrado"; integração com dois repositórios reais em pasta temporária.

---

## 9. Falhas parciais e recuperação (Cenário G)

Modelo: plano, conferência e execução com diário.

- **Conferência antes de tudo** pega a maioria dos erros (branch em uso, base sumiu, nome inválido) sem mudar nada.
- **Diário na própria aba**: cada checkout grava `pending` antes de executar e `ready`/`failed` depois. Se o app cair no meio, a abertura do Bento reconcilia com `git worktree list` de cada repositório (mesma ideia dos órfãos de tmux que já existe).
- **Desfazer só o que o Bento fez**: remove as worktrees criadas e as branches `bento/...` delas. A branch de origem nunca é tocada.
- Ao final, a tela mostra o resultado por repositório e três ações:
  - Desfazer tudo.
  - Tentar de novo nos que falharam.
  - Seguir só com os que deram certo (o ambiente fica marcado com o repositório faltando).
- Primeiro passo obrigatório, mesmo sem multi-repo: desfazer a worktree se uma etapa depois do `worktree add` falhar (lacuna 10 da seção 3).
- Possível fitness novo: "desfazer nunca apaga branch que o Bento não criou", e o FF-06 estendido para "qualquer checkout sujo bloqueia".

---

## 10. Experiência de uso

Princípio: com 1 repositório nada muda na tela. Com vários, sempre aparece quais repositórios serão tocados antes de confirmar.

1. **Linha da pasta vinculada** (`ProjectPillList`): selo discreto "3 repositórios"; no hover, nome, caminho e branch atual de cada um; botão "Atualizar".
2. **Branches principais** (`MainBranchesModal`): seletor de repositório no topo, resto igual.
3. **"+" da barra de abas** (`NewTabBranchMenu`):
   - 1 repositório: igual hoje.
   - Vários: abre "Novo ambiente" com
     - lista de repositórios com caixa de seleção, caminho e branch atual;
     - branch de origem por repositório (padrão já preenchido), com o atalho "Usar a mesma branch em todos";
     - aviso por repositório depois da conferência ("remota", "não tem esta branch", "sem commits");
     - botão com a contagem: "Criar em 2 repositórios".
4. **Resultado**: lista por repositório com ✓ ou ✗ e o motivo, e as ações da seção 9.
5. **Barra da aba ativa** (`RoundedTmuxTabBar`): com 1 checkout, igual; com vários, "2 repositórios" e, ao passar o mouse, a branch de cada um.
6. **Fechar aba suja** (`DirtyWorktreeConfirmModal`): lista os repositórios sujos.
7. **Revisão**: arquivos agrupados por repositório; `ReviewStatusLine` mostra as branches.

Visual: seguir `docs/system-design.md` (estilo tmux, fonte do app nos títulos, mono só em branch e caminho, paleta existente, R37 para botões pequenos). Ler o documento antes de desenhar.

---

## 11. Matriz de cenários

**A. Um repositório dentro de pasta sem Git (`boss/projeto/.git`)**
- Hoje: sem Git nenhum (pasta comum).
- Proposta: detectado como único repositório; sem tela de escolha; novo ambiente cria worktree dele dentro da pasta do ambiente. É ganho, não regressão.

**A'. Pasta vinculada é o repositório (`boss2.0/.git`)**
- Comportamento idêntico ao atual: sem varredura, mesmas telas, mesma pasta de worktree, mesmo nome de branch.

**B. Dois repositórios**
- Ambos listados; modal pergunta quais participam; um ambiente com duas worktrees.

**C. Três ou mais**
- Mesmo fluxo; sem limite de quantidade (só limite de varredura de pastas, com aviso).

**D. Níveis diferentes**
- Encontrados em qualquer profundidade até o limite; a pasta do ambiente espelha `projetos/backend`, `ferramentas/automacao`.

**E. Branches diferentes**
- Cada repositório mostra a própria branch atual e tem as próprias branches principais; o ambiente guarda base e branch por checkout.

**F. Ambiente coordenado**
- Seção 8.2: conferir tudo, criar em sequência, registrar por checkout, abrir só no fim.

**G. Falha parcial**
- Seção 9: conferência evita a maioria; diário mais desfazer, tentar de novo ou seguir com os que deram certo.

**H. Estruturas especiais**
- Submódulo: informação do pai; inicializado na worktree.
- Aninhado (não submódulo): não descoberto na v1.
- Worktree existente: agrupada no repositório principal, nunca apagada.
- Pasta sem Git: ignorada na lista.
- Pasta vinculada dentro de repositório pai: barrada pela checagem de `--show-toplevel`.

---

## 12. Riscos de regressão

0. Fechar pelo X deixar de apagar worktree, ou apagar só parte delas → seção 8.4: mesmo use case, testes atuais intactos, testes novos para vários checkouts.
1. Mudar `mainBranches` e quebrar quem já tem branches salvas → manter o campo e só acrescentar.
2. Mudar os schemas JSON de workspaces e abas → só campos novos com `default`, versão 1 mantida.
3. Varredura cara em pasta grande → só roda quando a raiz não é repositório; limites e lista de pastas ignoradas.
4. Revisão de código deixar de achar arquivos (caminho com prefixo) → testes de integração com repositório real em pasta temporária.
5. Memória do Claude dividir por ambiente → ajustar `projectRootOf` junto.
6. Fechar ambiente apaga as `bento/...` de todos os repositórios, como hoje com um só. Commits feitos nessas branches e não levados para outra se perdem: é o comportamento atual, só que agora em vários repositórios de uma vez. Vale um aviso no fechar quando houver commits.
6b. Proteção de remoção mais aberta (pasta dentro da pasta vinculada) → só caminho registrado em aba e com marca `.bento-ambiente`; teste novo garantindo que `wt-*` manual nunca é removida.
7. `GitCliWorktreeAdapter` passar do limite de linhas (R27) → dividir antes.
8. Repositório pai envolvendo a pasta vinculada (já é risco hoje) → checagem de `--show-toplevel`.
9. Theia abrindo pasta de ambiente sem `.git` → não depende de Git (não há plugin), mas conferir explorador e busca.
10. Portas e tmux por aba → não mudam (continuam por aba, não por repositório).

---

## 13. Como preservar o que existe

- Modo é decidido por `isSingle`: com 1 repositório, todos os caminhos de código atuais rodam sem mudança de entrada.
- Todo parâmetro novo é opcional, com o padrão igual ao comportamento atual (`repositoryPath = '.'`, `targetDirectory` e `branchName` calculados como hoje).
- Testes atuais de `GitCliWorktreeAdapter`, `GitCliBranchAdapter`, use cases e FF-06 precisam passar sem alteração. Se algum precisar mudar, é sinal de regressão.
- Testes novos: descoberta com repositórios reais em pasta temporária (cenários A a H), conferência, falha parcial com desfazer, fechamento com checkout sujo.
- `yarn check:all` verde em cada fase.

---

## 14. Estimativa de complexidade

- **Fase 0, base (pequena, 1 a 2 dias):** dividir `GitCliWorktreeAdapter`; desfazer worktree em falha; checagem de repositório pai. Vale mesmo sem multi-repo.
- **Fase 1, descoberta e exibição (média, 2 a 3 dias):** porta, adaptador, use case, selo na linha da pasta.
- **Fase 2, branches por repositório (média, 2 a 3 dias):** `repositorySettings`, modal com seletor.
- **Fase 3, ambiente com várias worktrees (grande, 5 a 8 dias):** plano, conferência, diário, `checkouts` na aba, modal "Novo ambiente", fechar e remover.
- **Fase 4, Revisão, memória e exibição (média, 3 a 4 dias):** diff com prefixo, `projectRootOf`, barra da aba, agentes.
- **Fase 5, recuperação (média, 2 a 3 dias):** reconciliação na abertura, tentar de novo, desfazer.

Total aproximado: 3 a 4 semanas. A fase 3 é a de maior risco.

---

## 15. Recomendação final

1. É viável **sem estrutura paralela**: as portas de Git atuais já operam em um repositório por chamada; basta passar o repositório como parâmetro e colocar a coordenação nos use cases.
2. Fazer a Fase 0 primeiro: ela corrige riscos que já existem hoje (worktree órfã, repositório pai) e abre espaço no adaptador.
3. Descoberta sob demanda, não salva, parando no primeiro `.git` de cada ramo. Quando a raiz é repositório, nem varrer.
4. Ambiente = pasta comum na área gerenciada do Bento, com uma worktree por repositório, espelhando a estrutura da pasta vinculada.
5. A operação coordenada é criar worktrees a partir da branch escolhida em cada repositório, reaproveitando o fluxo atual de "Criar a partir de".
6. Falha parcial tratada com conferência antes, diário durante e desfazer só do que o Bento criou.

Decisões que são suas antes de planejar:
1. ~~Aninhado e submódulo~~ Decidido (10/12): fora do escopo. A busca para no primeiro `.git` de cada ramo e não trata submódulo.
4. ~~Onde ficam as worktrees~~ Decidido (10/12): dentro da pasta vinculada, em `worktrees/<ambiente>/<repositório>`, só no modo vários repositórios.
2. ~~Aviso ao fechar~~ Decidido (10/12): sim, o X avisa quando alguma `bento/...` tiver commits que não estão em outra branch, antes de apagar.
3. ~~Filhos fora do ambiente~~ Decidido (10/12): no "+" a lista mostra **todos** os filhos com caixa de seleção; worktree só é criada para os marcados. Os não marcados não entram no ambiente.
