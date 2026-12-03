# Documentação do workspace de vídeo

| Documento | Conteúdo |
|---|---|
| [01_Workspace.md](01_Workspace.md) | Estrutura geral, onde fica cada coisa, isolamento, ferramentas pré-existentes, requisitos |
| [02_Video_Editor.md](02_Video_Editor.md) | Iniciar, abrir episódio, preview, timeline, edição, salvar, exportar, revisão, atalhos, limitações |
| [03_Series_e_Referencias.md](03_Series_e_Referencias.md) | Criar série, personagens, vozes, cenários, estilo, referências, história, continuidade |
| [04_Episodios_e_Fluxo.md](04_Episodios_e_Fluxo.md) | Criar episódio, organizar arquivos, manifesto, revisar, corrigir, finalizar |
| [05_Manifesto.md](05_Manifesto.md) | Formato do manifesto: campos, caminhos, IDs, validação, versionamento |
| [06_Atualizacoes_e_Protecao.md](06_Atualizacoes_e_Protecao.md) | Atualizar o editor, novas funcionalidades, migrações, backups |
| **[07_Producao_Autonoma.md](07_Producao_Autonoma.md)** | **Como funciona hoje: você dirige e aprova pelo chat; o Claude produz, corrige e finaliza** |
| [08_Arsenal_Externo.md](08_Arsenal_Externo.md) | Referências por link (download, transcrição, cenas, relatório), vozes com direção vocal, 3D, cotas e custos |

> Desde a versão 1.1.0 o fluxo principal é o do documento 07. Os guias 02 e 04 descrevem as ferramentas que o
> Claude opera (o editor gráfico é opcional).

Arquitetura interna do editor: [`Video_Editor/Documentation/ARCHITECTURE.md`](../Video_Editor/Documentation/ARCHITECTURE.md).
Regras de trabalho da IA: [`CLAUDE.md`](../CLAUDE.md).

## Início rápido

No chat: *"Claude, crie a série X com …"* e depois *"Produza o próximo episódio da série X."*
O Claude abre o player de revisão quando houver algo para assistir; comente por timestamp e aprove com
*"Aprovado, pode renderizar."* — o vídeo final fica em `Series/<série>/Episodes/<episódio>/Renders/Final/`.
