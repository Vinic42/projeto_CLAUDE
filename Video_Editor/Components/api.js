// Cliente da API local do editor.

async function handle(r) {
  let data = null;
  try {
    data = await r.json();
  } catch {
    /* corpo vazio */
  }
  if (!r.ok) throw new Error(data?.error ?? `Erro ${r.status}`);
  return data;
}

export const api = {
  async get(url, params) {
    const q = params ? `?${new URLSearchParams(params)}` : "";
    try {
      return await handle(await fetch(url + q));
    } catch (e) {
      if (e instanceof TypeError) throw new Error("Sem conexão com o servidor do editor. Ele foi fechado? Rode Iniciar_Editor.cmd.");
      throw e;
    }
  },
  async post(url, body) {
    try {
      return await handle(await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }));
    } catch (e) {
      if (e instanceof TypeError) throw new Error("Sem conexão com o servidor do editor. Ele foi fechado? Rode Iniciar_Editor.cmd.");
      throw e;
    }
  },
};
