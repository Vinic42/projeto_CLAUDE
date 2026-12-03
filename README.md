# Workspace de produção de vídeos com IA

Sistema para produzir séries de vídeos animados com o **Claude** como produtor e você como **diretor**:
você pede o episódio no chat, o Claude roteiriza, anima, narra, legenda e monta; você assiste no player de revisão,
comenta por timestamp e aprova; só então o vídeo final é gerado.

Este repositório traz **só o sistema** (ferramentas, modelos, documentação e instruções do Claude).
As séries e vídeos de cada pessoa ficam apenas no computador dela (`Series/` e `Shared_Resources/` são ignorados pelo git).

## O que instalar (Windows 10/11)

Abra o PowerShell e rode:

```powershell
winget install OpenJS.NodeJS.LTS
```

```powershell
winget install Gyan.FFmpeg
```

Feche e abra o PowerShell de novo (para o PATH atualizar) e instale o HyperFrames (animação HTML/GSAP → vídeo):

```powershell
npm install -g hyperframes@0.9.107
```

Também é preciso:
- **Microsoft Edge ou Google Chrome** (o player e o editor abrem como janela de aplicativo).
- **Claude Code** (app desktop do Claude, aba Code), para o Claude operar o sistema.
- **Voz em português no Windows** para a narração: Configurações → Hora e idioma → Fala → adicionar vozes →
  Português (Brasil). A voz usada pelo sistema é "Microsoft Maria Desktop".

Não há `npm install` no projeto: o editor não tem dependências.

**Opcional — arsenal externo** (vozes naturais, análise de vídeos de referência por link, 3D): o Claude instala tudo
gratuitamente com `External_ToolsConfigurationinstall.ps1` (Python 3.12 + ambientes, ~7 GB com os modelos) e
`winget install BlenderFoundation.Blender`. Veja `Documentation/08_Arsenal_Externo.md`.

## Conferir se está tudo certo

Na pasta do projeto:

```powershell
cd Video_Editor; npm test
```

Todos os testes devem passar (eles usam uma pasta temporária e não criam nada no projeto).

```powershell
node Video_Editor/CLI/vw.mjs tts --list
```

Deve listar "Microsoft Maria Desktop | pt-BR".

## Como usar

1. Abra esta pasta no **Claude Code**.
2. Peça, por exemplo: *"Crie a série Minhas Histórias, explicadores de 30 segundos em 16:9"* e depois
   *"Produza o próximo episódio da série Minhas Histórias sobre …"*.
3. O Claude abre o **player de revisão** quando houver algo para assistir. Comente no chat com o momento
   (o botão "Copiar referência", tecla C, ajuda): *"00:18.4 — o texto está cortado"*.
4. Quando estiver bom: *"Aprovado, pode renderizar."* (ou o botão "Aprovar esta versão" no player).
   O vídeo final fica em `Series/<série>/Episodes/<episódio>/Renders/Final/`.

O editor gráfico é opcional: `Abrir_Video_Editor.cmd`.

## Documentação

- [Documentation/README.md](Documentation/README.md) — índice
- [Documentation/07_Producao_Autonoma.md](Documentation/07_Producao_Autonoma.md) — o fluxo diretor/Claude
- [CLAUDE.md](CLAUDE.md) — regras que o Claude segue neste projeto
