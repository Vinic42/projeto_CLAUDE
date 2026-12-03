// Composições do motor. Cada short novo: copie src/videos/bridge/ para src/videos/<nome>/ e registre aqui.
import React from "react";
import { Composition } from "remotion";
import { BridgeShort, BRIDGE_FRAMES } from "./videos/bridge/Bridge";
import { CorreioShort, CORREIO_FRAMES } from "./videos/correio/Correio";

export const Root: React.FC = () => (
  <>
    {/* Exemplo original do autor (prova de vida / referência de visual) */}
    <Composition id="BridgeShort" component={BridgeShort} durationInFrames={BRIDGE_FRAMES} fps={30} width={1080} height={1920} />
    {/* Testes/Episode_001 — "A menina enviada pelo correio" */}
    <Composition id="CorreioShort" component={CorreioShort} durationInFrames={CORREIO_FRAMES} fps={30} width={1080} height={1920} />
  </>
);
