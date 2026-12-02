// Versões do editor e dos formatos de dados.
// Regra: mudou o formato de um arquivo de forma incompatível -> aumente a versão do formato
// e registre uma migração (ver Core/manifest.mjs e Core/editModel.mjs). Nunca reaproveite um número.
// Este arquivo é isomórfico (usado no servidor e na interface).

export const EDITOR_VERSION = "1.1.0";

export const MANIFEST_VERSION = 1; // Project_Data/manifest.json
export const EDIT_FORMAT_VERSION = 1; // Project_Data/edit.json
export const REVIEW_FORMAT_VERSION = 1; // Review/review.json
export const WORKSPACE_FORMAT_VERSION = 1; // Workspace_Configuration/workspace.json
