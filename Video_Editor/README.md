# Video_Editor

Editor e pré-visualizador permanente do workspace: abre qualquer episódio de qualquer série a partir do manifesto,
com preview, timeline, edição não destrutiva, revisão com relatório para a IA e exportação via FFmpeg.

- Iniciar: `Iniciar_Editor.cmd` (ou `npm start`) → http://127.0.0.1:3100
- Testes: `npm test`
- Ferramentas de linha de comando: `node CLI/vw.mjs`
- Guia de uso: `../Documentation/02_Video_Editor.md` · Arquitetura: `Documentation/ARCHITECTURE.md`

Requisitos: Node.js 20+, FFmpeg/FFprobe no PATH, Edge ou Chrome. Sem dependências npm.
Este diretório contém apenas código; nenhum conteúdo de séries/episódios é guardado aqui (exceto o cache descartável `Cache/`).
